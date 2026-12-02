# -*- coding: utf-8 -*-
"""Local GigaAM transcription, punctuation restoration, and diarization service."""

from __future__ import annotations

import gc
import io
import math
import os
import sys
import tempfile
import threading
import time
from pathlib import Path
from typing import Any, Iterable

from flask import Flask, jsonify, request


def _configure_stdio() -> None:
    for stream_name in ("stdout", "stderr"):
        stream = getattr(sys, stream_name, None)
        if stream is not None and hasattr(stream, "buffer"):
            setattr(
                sys,
                stream_name,
                io.TextIOWrapper(
                    stream.buffer,
                    encoding="utf-8",
                    errors="replace",
                    line_buffering=True,
                ),
            )


def _configure_environment() -> None:
    for key in (
        "HTTP_PROXY",
        "HTTPS_PROXY",
        "ALL_PROXY",
        "http_proxy",
        "https_proxy",
        "all_proxy",
    ):
        if os.environ.get(key, "").lower().startswith("socks4://"):
            os.environ.pop(key, None)
    os.environ.setdefault("NO_PROXY", "127.0.0.1,localhost")
    os.environ.setdefault("no_proxy", os.environ["NO_PROXY"])
    os.environ.setdefault("PYANNOTE_METRICS_ENABLED", "0")
    os.environ.setdefault("PYTORCH_CUDA_ALLOC_CONF", "expandable_segments:True")


_configure_stdio()
_configure_environment()

app = Flask(__name__)

ASR_MODEL_ID = (os.environ.get("TRANSCRIPTOR_ASR_MODEL") or "v3_rnnt").strip()
ASR_MODEL_LABELS = {
    "v4_rnnt": "GigaAM-v4-RNNT",
    "v4_ctc": "GigaAM-v4-CTC",
    "v3_rnnt": "GigaAM-v3-RNNT",
    "v3_ctc": "GigaAM-v3-CTC",
    "v3_e2e_rnnt": "GigaAM-v3-E2E-RNNT",
    "multilingual_v2_rnnt": "GigaAM-Multilingual-v2-RNNT",
}
ASR_MODEL_LABEL = ASR_MODEL_LABELS.get(ASR_MODEL_ID, f"GigaAM {ASR_MODEL_ID}")
# У e2e-моделей пунктуация и регистр уже внутри второй головы:
# отдельная модель пунктуации для них не нужна.
E2E_MODELS = {
    "v4_rnnt",
    "v4_ctc",
    "v3_e2e_rnnt",
    "v3_e2e_ctc",
    "multilingual_v2_rnnt",
}
USE_BUILTIN_PUNCTUATION = ASR_MODEL_ID in E2E_MODELS
PUNCTUATION_MODEL_ID = "RUPunct/RUPunct_medium"
PUNCTUATION_MODEL_REVISION = "af9d9fb7fbd9077aed7c4aafb78fdb3bb3b4c2b7"
PUNCTUATION_MODEL_LABEL = "RUPunct Medium"
DIARIZATION_MODEL_ID = "pyannote/speaker-diarization-community-1"
SERVICE_PORT = int(os.environ.get("GIGAAM_SERVICE_PORT", "17801"))
CPU_DEVICE = "cpu"
MIN_OVERLAP_DURATION = 0.45
MIN_UTTERANCE_OVERLAP_SECONDS = 0.5
MIN_UTTERANCE_OVERLAP_RATIO = 0.08
MAX_UTTERANCE_SECONDS = 9.0
UTTERANCE_PAUSE_SECONDS = 0.3
SENTENCE_PAUSE_SECONDS = 1.4
MAX_ATTRIBUTED_OVERLAP_SECONDS = 0.5
UNKNOWN_SPEAKER_LABEL = "Автор не определён"

# ─── Словарь предметной области ──────────────────────────────────────────────
# GigaAM-v3 RNNT (ревизия 559d88d) не поддерживает горячие слова и подсказки:
# transcribe() и transcribe_longform() не принимают prompt/context/hotwords
# (site-packages/gigaam/model.py:127 и :196). Поэтому термины восстанавливаются
# пост-коррекцией по словарю ниже.
DOMAIN_STEM_CASING: tuple[tuple[str, str], ...] = (
    ("крлс", "КРЛС"),
    ("крс", "КРЛС"),
    ("битрикс24", "Битрикс24"),
    ("битрикс", "Битрикс"),
    ("вячеслав", "Вячеслав"),
    ("лда", "ЛДА"),
)
DOMAIN_WORD_FIXES: dict[str, str] = {
    "артифакт": "артефакт",
    "артефак": "артефакт",
    "сушность": "сущность",
    "сушности": "сущности",
    "сушностей": "сущностей",
    "дикомпозиция": "декомпозиция",
    "декомпозицыя": "декомпозиция",
}
DOMAIN_PHRASES: tuple[tuple[tuple[str, ...], str], ...] = (
    (("эль", "дэ", "а", "360"), "ЛДА 360"),
    (("эль", "дэ", "а"), "ЛДА"),
    (("лда", "360"), "ЛДА 360"),
    (("при", "распивке"), "при разборе"),
    (("при", "распивку"), "при разборе"),
)
DOMAIN_PROTECTED_SUFFIXES = "аеиоуыэюяйьъ"

# ─── Числа прописью → цифры ──────────────────────────────────────────────────
NUMERAL_UNITS: dict[str, int] = {
    "ноль": 0,
    "нуль": 0,
    "один": 1,
    "одна": 1,
    "одно": 1,
    "два": 2,
    "две": 2,
    "три": 3,
    "четыре": 4,
    "пять": 5,
    "шесть": 6,
    "семь": 7,
    "восемь": 8,
    "девять": 9,
}
NUMERAL_TEENS: dict[str, int] = {
    "десять": 10,
    "одиннадцать": 11,
    "двенадцать": 12,
    "тринадцать": 13,
    "четырнадцать": 14,
    "пятнадцать": 15,
    "шестнадцать": 16,
    "семнадцать": 17,
    "восемнадцать": 18,
    "девятнадцать": 19,
}
NUMERAL_TENS: dict[str, int] = {
    "двадцать": 20,
    "тридцать": 30,
    "сорок": 40,
    "пятьдесят": 50,
    "шестьдесят": 60,
    "семьдесят": 70,
    "восемьдесят": 80,
    "девяносто": 90,
}
NUMERAL_HUNDREDS: dict[str, int] = {
    "сто": 100,
    "двести": 200,
    "триста": 300,
    "четыреста": 400,
    "пятьсот": 500,
    "шестьсот": 600,
    "семьсот": 700,
    "восемьсот": 800,
    "девятьсот": 900,
}
NUMERAL_THOUSANDS: dict[str, int] = {
    "тысяча": 1000,
    "тысячи": 1000,
    "тысяч": 1000,
}
NUMERAL_DECIMAL_MARKERS = {"целая", "целых", "целое", "запятая", "точка"}
NUMERAL_FRACTION_ORDINALS: dict[str, int] = {
    "десятая": 10,
    "десятых": 10,
    "десятые": 10,
    "сотая": 100,
    "сотых": 100,
    "сотые": 100,
}
NUMERAL_TOKENS = (
    set(NUMERAL_UNITS)
    | set(NUMERAL_TEENS)
    | set(NUMERAL_TENS)
    | set(NUMERAL_HUNDREDS)
    | set(NUMERAL_THOUSANDS)
)
NUMBER_UNIT_NOUN_STEMS = (
    "процент",
    "рубл",
    "тысяч",
    "миллион",
    "миллиард",
    "минут",
    "час",
    "день",
    "дня",
    "дней",
    "недел",
    "месяц",
    "лет",
    "год",
    "года",
    "человек",
    "раз",
    "раза",
    "штук",
    "метр",
    "километр",
    "балл",
    "задач",
    "сегмент",
    "слайд",
    "страниц",
    "шаг",
    "пункт",
    "этап",
    "уровн",
    "процент",
)
SENTENCE_ENDINGS = (".", "?", "!", "…")

MODEL_LOCK = threading.Lock()
ASR_MODEL: Any = None
PUNCTUATION_MODEL: Any = None
PUNCTUATION_TOKENIZER: Any = None
DIARIZER: Any = None
TORCH: Any = None
ACCELERATION_DEVICE = CPU_DEVICE
MODEL_LOAD_ERROR: str | None = None
PUNCTUATION_LOAD_ERROR: str | None = None
DIARIZATION_LOAD_ERROR: str | None = None

# Оценка уверенности: пары (абсолютное время токена, вероятность токена).
ASR_TOKEN_CONFIDENCE: list[tuple[float, float]] = []
ASR_BOUNDARIES: list[tuple[float, float]] = []
ASR_DECODE_CURSOR = 0
CONFIDENCE_ERROR: str | None = None


def _speaker_options(mode: str | None) -> dict[str, int]:
    normalized = str(mode or "auto").strip().lower()
    if normalized in {"1", "2", "3", "4"}:
        return {"num_speakers": int(normalized)}
    if normalized in {"4+", "4plus", "many"}:
        return {"min_speakers": 4, "max_speakers": 8}
    return {"min_speakers": 1, "max_speakers": 6}


def _safe_longform_segmenter(
    wav_file: str,
    sr: int,
    max_duration: float = 22.0,
    min_duration: float = 15.0,
    strict_limit_duration: float = 30.0,
    new_chunk_threshold: float = 0.2,
    device: Any = None,
    **kwargs: Any,
) -> tuple[list[Any], list[tuple[float, float]]]:
    """GigaAM long-form VAD that bypasses broken TorchCodec on Windows."""
    global ASR_BOUNDARIES
    global ASR_DECODE_CURSOR

    import gigaam
    import gigaam.vad_utils as vad_utils

    target_device = device or TORCH.device(CPU_DEVICE)
    audio = gigaam.load_audio(wav_file, sample_rate=sr)
    pipeline = vad_utils.get_pipeline(target_device)
    vad_result = pipeline({"waveform": audio.unsqueeze(0), "sample_rate": sr})

    segments: list[Any] = []
    boundaries: list[tuple[float, float]] = []

    def append_range(start: float, end: float) -> None:
        duration = max(0.0, end - start)
        if duration <= new_chunk_threshold:
            return
        parts = max(1, math.ceil(duration / strict_limit_duration))
        part_duration = duration / parts
        for part_index in range(parts):
            part_start = start + part_index * part_duration
            part_end = end if part_index == parts - 1 else part_start + part_duration
            segments.append(audio[int(part_start * sr) : int(part_end * sr)])
            boundaries.append((part_start, part_end))

    current_start: float | None = None
    current_end = 0.0
    audio_duration = audio.shape[0] / sr

    for speech in vad_result.get_timeline().support():
        start = max(0.0, float(speech.start))
        end = min(audio_duration, float(speech.end))
        if current_start is None:
            current_start = start
        else:
            current_duration = current_end - current_start
            prospective_duration = end - current_start
            if current_duration > new_chunk_threshold and (
                prospective_duration > max_duration or current_duration > min_duration
            ):
                append_range(current_start, current_end)
                current_start = start
        current_end = end

    if current_start is not None:
        append_range(current_start, current_end)

    ASR_BOUNDARIES = list(boundaries)
    ASR_DECODE_CURSOR = 0
    return segments, boundaries


def _install_safe_gigaam_vad() -> None:
    import gigaam.vad_utils as vad_utils

    if not hasattr(vad_utils, "get_pipeline"):
        # GigaAM v4 использует собственный VAD, старый обход не нужен.
        print("GigaAM v4: используется встроенный VAD", flush=True)
        return

    vad_utils.segment_audio_file = _safe_longform_segmenter


def _move_pipeline(pipeline: Any, device: str) -> None:
    if pipeline is not None:
        pipeline.to(TORCH.device(device))


def _release_cuda() -> None:
    if TORCH is None or not TORCH.cuda.is_available():
        return
    gc.collect()
    TORCH.cuda.empty_cache()


def _move_gigaam_vad_to_cpu() -> None:
    try:
        import gigaam.vad_utils as vad_utils

        if getattr(vad_utils, "_PIPELINE", None) is not None:
            vad_utils._PIPELINE.to(TORCH.device(CPU_DEVICE))
    except Exception as exc:
        print(f"Could not move GigaAM VAD to CPU: {exc}", flush=True)


GIGAAM_CDN_BASE = "https://cdn.chatwm.opensmodel.sberdevices.ru/GigaAM"


def _remote_size(url: str) -> int | None:
    try:
        import urllib.request

        request = urllib.request.Request(url, method="HEAD")
        with urllib.request.urlopen(request, timeout=30) as response:
            length = response.headers.get("Content-Length")
            return int(length) if length else None
    except Exception:
        return None


def _download_checkpoint(url: str, path: str, expected: int | None) -> None:
    """Докачивает веса по Range: частично скачанный файл продолжается, битый — перекачивается."""
    import urllib.request

    os.makedirs(os.path.dirname(path), exist_ok=True)
    for attempt in range(1, 6):
        size = os.path.getsize(path) if os.path.exists(path) else 0
        if expected is not None and size == expected:
            return
        if expected is not None and size > expected:
            os.remove(path)
            size = 0
        headers = {"Range": f"bytes={size}-"} if size else {}
        try:
            request = urllib.request.Request(url, headers=headers)
            with urllib.request.urlopen(request, timeout=120) as response:
                status = getattr(response, "status", 200)
                mode = "ab" if size and status == 206 else "wb"
                with open(path, mode) as output:
                    while True:
                        chunk = response.read(1024 * 512)
                        if not chunk:
                            break
                        output.write(chunk)
            if expected is None:
                return
        except Exception as exc:
            print(f"Checkpoint download failed (attempt {attempt}): {exc}", flush=True)
            time.sleep(2)
    if expected is not None and os.path.exists(path) and os.path.getsize(path) == expected:
        return
    raise RuntimeError("Не удалось скачать веса модели распознавания")


def _asr_checkpoint_path() -> str:
    return os.path.join(os.path.expanduser("~/.cache/gigaam"), f"{ASR_MODEL_ID}.ckpt")


def _ensure_asr_checkpoint() -> None:
    url = f"{GIGAAM_CDN_BASE}/{ASR_MODEL_ID}.ckpt"
    path = _asr_checkpoint_path()
    expected = _remote_size(url)
    local = os.path.getsize(path) if os.path.exists(path) else 0
    if expected is not None and local == expected:
        return
    print(
        f"Downloading {ASR_MODEL_LABEL}: {local} / {expected or '?'} bytes",
        flush=True,
    )
    _download_checkpoint(url, path, expected)


def initialize_models() -> None:
    global ASR_MODEL
    global PUNCTUATION_MODEL
    global PUNCTUATION_TOKENIZER
    global DIARIZER
    global TORCH
    global ACCELERATION_DEVICE
    global MODEL_LOAD_ERROR
    global PUNCTUATION_LOAD_ERROR
    global DIARIZATION_LOAD_ERROR

    try:
        import gigaam
        import torch

        TORCH = torch
        if torch.cuda.is_available():
            ACCELERATION_DEVICE = "cuda"
            torch.backends.cuda.matmul.allow_tf32 = True
            torch.backends.cudnn.allow_tf32 = True

        _install_safe_gigaam_vad()
        _ensure_asr_checkpoint()
        print(f"Loading {ASR_MODEL_LABEL} on {ACCELERATION_DEVICE}...", flush=True)

        def _load_asr():
            return gigaam.load_model(
                ASR_MODEL_ID,
                device=ACCELERATION_DEVICE,
                fp16_encoder=ACCELERATION_DEVICE == "cuda",
                use_flash=False,
            )

        try:
            ASR_MODEL = _load_asr()
        except AssertionError as checksum_error:
            if "checksum" not in str(checksum_error).lower():
                raise
            print("Model checksum failed, re-downloading weights", flush=True)
            try:
                os.remove(_asr_checkpoint_path())
            except OSError:
                pass
            _ensure_asr_checkpoint()
            ASR_MODEL = _load_asr()
        if ACCELERATION_DEVICE == "cuda":
            ASR_MODEL.to(TORCH.device(CPU_DEVICE))
            _release_cuda()
        print(f"{ASR_MODEL_LABEL} ready", flush=True)
    except Exception as exc:
        MODEL_LOAD_ERROR = str(exc)
        print(f"GigaAM load failed: {exc}", flush=True)

    if USE_BUILTIN_PUNCTUATION:
        print(f"{ASR_MODEL_LABEL}: пунктуация встроена в модель", flush=True)
    else:
        try:
            from transformers.models.electra.modeling_electra import (
                ElectraForTokenClassification,
            )
            from transformers.models.electra.tokenization_electra_fast import (
                ElectraTokenizerFast,
            )

            print(f"Loading {PUNCTUATION_MODEL_LABEL} on CPU...", flush=True)
            PUNCTUATION_TOKENIZER = ElectraTokenizerFast.from_pretrained(
                PUNCTUATION_MODEL_ID,
                revision=PUNCTUATION_MODEL_REVISION,
                strip_accents=False,
                add_prefix_space=True,
            )
            PUNCTUATION_MODEL = ElectraForTokenClassification.from_pretrained(
                PUNCTUATION_MODEL_ID,
                revision=PUNCTUATION_MODEL_REVISION,
                use_safetensors=False,
            )
            PUNCTUATION_MODEL.eval()
            PUNCTUATION_MODEL.to(TORCH.device(CPU_DEVICE))
            print(f"{PUNCTUATION_MODEL_LABEL} ready", flush=True)
        except Exception as exc:
            PUNCTUATION_LOAD_ERROR = str(exc)
            print(f"Punctuation model load failed: {exc}", flush=True)

    token = os.environ.get("HF_TOKEN")
    if not token:
        DIARIZATION_LOAD_ERROR = "HF_TOKEN не задан"
        print("HF_TOKEN not set: diarization is disabled", flush=True)
        return

    try:
        from pyannote.audio import Pipeline

        print(f"Loading {DIARIZATION_MODEL_ID}...", flush=True)
        DIARIZER = Pipeline.from_pretrained(DIARIZATION_MODEL_ID, token=token)
        print("Community-1 ready", flush=True)
    except Exception as exc:
        DIARIZATION_LOAD_ERROR = str(exc)
        print(f"Community-1 load failed: {exc}", flush=True)


def _run_asr(audio_path: str) -> tuple[str, list[dict[str, Any]], list[dict[str, Any]]]:
    global ASR_BOUNDARIES
    global ASR_DECODE_CURSOR
    global CONFIDENCE_ERROR

    if ASR_MODEL is None:
        raise RuntimeError(MODEL_LOAD_ERROR or "GigaAM model is not loaded")

    ASR_TOKEN_CONFIDENCE.clear()
    ASR_BOUNDARIES = []
    ASR_DECODE_CURSOR = 0
    CONFIDENCE_ERROR = None
    _install_confidence_decoder()
    _move_pipeline(ASR_MODEL, ACCELERATION_DEVICE)
    try:
        result = ASR_MODEL.transcribe_longform(
            audio_path,
            word_timestamps=True,
            fr_batch_size=1,
            fr_num_workers=0,
        )
        if isinstance(result, dict):
            # Двухголовые модели (v4 / multilingual_v2) возвращают обе головы:
            # берём e2e — в ней уже есть пунктуация и регистр.
            result = result.get("e2e") or next(iter(result.values()))
        words = [
            {
                "text": word.text.strip(),
                "start": round(float(word.start), 3),
                "end": round(float(word.end), 3),
            }
            for word in result.words
            if word.text.strip()
        ]
        source_segments = [
            {
                "text": segment.text.strip(),
                "start": round(float(segment.start), 3),
                "end": round(float(segment.end), 3),
                "words": [
                    {
                        "text": word.text.strip(),
                        "start": round(float(word.start), 3),
                        "end": round(float(word.end), 3),
                    }
                    for word in (segment.words or [])
                    if word.text.strip()
                ],
            }
            for segment in result.segments
            if segment.text.strip()
        ]
        return result.text.strip(), words, source_segments
    finally:
        if ACCELERATION_DEVICE == "cuda":
            ASR_MODEL.to(TORCH.device(CPU_DEVICE))
            _move_gigaam_vad_to_cpu()
            _release_cuda()


def _capitalize_word(text: str) -> str:
    for index, character in enumerate(text):
        if character.isalpha():
            return text[:index] + character.upper() + text[index + 1 :]
    return text


def _apply_punctuation_label(text: str, label: str) -> str:
    base = text.strip().rstrip(".,!?;:…—")
    if not base:
        return ""

    if label.startswith("UPPER_TOTAL_"):
        punctuation_name = label[len("UPPER_TOTAL_") :]
        base = base.upper()
    elif label.startswith("UPPER_"):
        punctuation_name = label[len("UPPER_") :]
        base = _capitalize_word(base)
    elif label.startswith("LOWER_"):
        punctuation_name = label[len("LOWER_") :]
        base = base.lower()
    else:
        punctuation_name = "O"

    punctuation = {
        "O": "",
        "PERIOD": ".",
        "COMMA": ",",
        "QUESTION": "?",
        "TIRE": " —",
        "VOSKL": "!",
        "DVOETOCHIE": ":",
        "PERIODCOMMA": ";",
        "DEFIS": "-",
        "QUESTIONVOSKL": "?!",
        "MNOGOTOCHIE": "…",
    }.get(punctuation_name, "")
    return base + punctuation


def _punctuation_chunks(
    words: list[dict[str, Any]],
    max_words: int = 100,
    max_duration: float = 25.0,
    pause_boundary: float = 1.6,
) -> list[tuple[int, int]]:
    if not words:
        return []

    chunks: list[tuple[int, int]] = []
    chunk_start = 0
    for index in range(1, len(words)):
        gap = float(words[index]["start"]) - float(words[index - 1]["end"])
        duration = float(words[index - 1]["end"]) - float(words[chunk_start]["start"])
        if (
            index - chunk_start >= max_words
            or duration >= max_duration
            or gap >= pause_boundary
        ):
            chunks.append((chunk_start, index))
            chunk_start = index
    chunks.append((chunk_start, len(words)))
    return chunks


def _restore_punctuation(
    words: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    clean_words = [
        {**word, "text": str(word.get("text", "")).strip()}
        for word in words
        if str(word.get("text", "")).strip().strip(".,!?;:…—-")
    ]
    if not clean_words:
        return []

    if PUNCTUATION_MODEL is None or PUNCTUATION_TOKENIZER is None:
        clean_words[0]["text"] = _capitalize_word(clean_words[0]["text"])
        return clean_words

    target_device = (
        ACCELERATION_DEVICE
        if TORCH is not None and TORCH.cuda.is_available()
        else CPU_DEVICE
    )
    PUNCTUATION_MODEL.to(TORCH.device(target_device))
    try:
        for chunk_start, chunk_end in _punctuation_chunks(clean_words):
            chunk = clean_words[chunk_start:chunk_end]
            chunk_texts = [word["text"] for word in chunk]
            encoded = PUNCTUATION_TOKENIZER(
                chunk_texts,
                is_split_into_words=True,
                return_tensors="pt",
                truncation=True,
                max_length=512,
            )
            model_inputs = {
                key: value.to(TORCH.device(target_device))
                for key, value in encoded.items()
            }
            with TORCH.inference_mode():
                predictions = (
                    PUNCTUATION_MODEL(**model_inputs)
                    .logits[0]
                    .argmax(dim=-1)
                    .detach()
                    .cpu()
                    .tolist()
                )

            seen_word_ids: set[int] = set()
            for token_index, word_index in enumerate(encoded.word_ids()):
                if word_index is None or word_index in seen_word_ids:
                    continue
                seen_word_ids.add(word_index)
                label = PUNCTUATION_MODEL.config.id2label[predictions[token_index]]
                chunk[word_index]["text"] = _apply_punctuation_label(
                    chunk[word_index]["text"],
                    label,
                )
            chunk[0]["text"] = _capitalize_word(chunk[0]["text"])
    except Exception as exc:
        print(f"Punctuation restoration failed: {exc}", flush=True)
        clean_words[0]["text"] = _capitalize_word(clean_words[0]["text"])
    finally:
        if target_device == "cuda":
            PUNCTUATION_MODEL.to(TORCH.device(CPU_DEVICE))
            _release_cuda()
    return clean_words


_LEADING_QUOTES = "«\"'("
_TRAILING_CHARS = ".,!?;:…»\"')%—–-"


def _split_word_token(text: str) -> tuple[str, str, str]:
    """Split a token into (leading quotes, core, trailing punctuation).

    A dash and a space may follow a word inside one token («слово —»):
    the space belongs to the suffix so the core stays a clean word.
    """
    raw = str(text).rstrip()
    index = 0
    while index < len(raw) and raw[index] in _LEADING_QUOTES:
        index += 1
    end = len(raw)
    while end > index and raw[end - 1] in _TRAILING_CHARS:
        end -= 1
    segment = raw[index:end]
    core = segment.strip()
    if not core:
        return raw[:index], "", segment + raw[end:]
    leading = segment[: len(segment) - len(segment.lstrip())]
    spacer = segment[len(segment.rstrip()) :]
    return raw[:index] + leading, core, spacer + raw[end:]


def _lowercase_word(text: str) -> str:
    for index, character in enumerate(text):
        if character.isalpha():
            return text[:index] + character.lower() + text[index + 1 :]
    return text


def _dictionary_canonical(core: str) -> str | None:
    """Return the canonical spelling of a domain term, or None."""
    lowered = core.lower()
    for stem, canonical in DOMAIN_STEM_CASING:
        if lowered == stem:
            return canonical
        if lowered.startswith(stem):
            rest = core[len(stem) :]
            if rest and (
                rest[0] in DOMAIN_PROTECTED_SUFFIXES
                or rest[0].isdigit()
                or rest[0] in "-–"
            ):
                return canonical + rest
    return DOMAIN_WORD_FIXES.get(lowered)


def _is_case_protected(text: str) -> bool:
    """Terms and acronyms keep their case inside a sentence."""
    _, core, _ = _split_word_token(text)
    if not core:
        return True
    if len(core) > 1 and core.isupper():
        return True
    lowered = core.lower()
    return any(
        lowered.startswith(stem) and canonical[:1].isupper()
        for stem, canonical in DOMAIN_STEM_CASING
    )


def _match_domain_phrase(
    words: list[dict[str, Any]],
    index: int,
) -> tuple[dict[str, Any], int] | None:
    for tokens, replacement in DOMAIN_PHRASES:
        if index + len(tokens) > len(words):
            continue
        matched = True
        for offset, expected in enumerate(tokens):
            core = _split_word_token(str(words[index + offset].get("text", "")))[1]
            if core.lower() != expected:
                matched = False
                break
        if not matched:
            continue
        first = words[index]
        last = words[index + len(tokens) - 1]
        suffix = _split_word_token(str(last.get("text", "")))[2]
        return {**first, "text": replacement + suffix, "end": last["end"]}, len(tokens)
    return None


def _parse_numeral_group(tokens: list[str]) -> int | None:
    items = [token for token in tokens if token != "и"]
    if not items:
        return None
    index = 0
    value = 0
    if index < len(items) and items[index] in NUMERAL_HUNDREDS:
        value += NUMERAL_HUNDREDS[items[index]]
        index += 1
    if index < len(items) and items[index] in NUMERAL_TENS:
        value += NUMERAL_TENS[items[index]]
        index += 1
        if index < len(items) and items[index] in NUMERAL_UNITS:
            value += NUMERAL_UNITS[items[index]]
            index += 1
    elif index < len(items) and items[index] in NUMERAL_TEENS:
        value += NUMERAL_TEENS[items[index]]
        index += 1
    elif index < len(items) and items[index] in NUMERAL_UNITS:
        value += NUMERAL_UNITS[items[index]]
        index += 1
    if index != len(items):
        return None
    return value


def _parse_numeral(tokens: list[str]) -> int | None:
    """Parse a run of Russian numeral words into an int, or None if not a numeral."""
    if not tokens:
        return None
    if any(token not in NUMERAL_TOKENS and token != "и" for token in tokens):
        return None
    if "и" in tokens:
        # «сто и один» — числительное, «два и три» — перечисление.
        significant = [token for token in tokens if token != "и"]
        if tokens.count("и") > 1 or len(significant) < 2:
            return None
        if not any(
            token in NUMERAL_HUNDREDS
            or token in NUMERAL_TENS
            or token in NUMERAL_THOUSANDS
            for token in significant
        ):
            return None

    thousand_value: int | None = None
    group: list[str] = []
    for token in tokens:
        if token in NUMERAL_THOUSANDS:
            if thousand_value is not None:
                return None
            value = _parse_numeral_group(group) if group else 1
            if value is None:
                return None
            thousand_value = value
            group = []
        else:
            group.append(token)
    tail = _parse_numeral_group(group) if group else 0
    if tail is None:
        return None
    if thousand_value is None:
        return tail
    return thousand_value * 1000 + tail


def _fraction_digits(value: int, divisor: int) -> str | None:
    if value >= divisor:
        return None
    return str(value).zfill(len(str(divisor)) - 1)


def _is_unit_noun(core: str) -> bool:
    lowered = core.lower()
    return any(lowered.startswith(stem) for stem in NUMBER_UNIT_NOUN_STEMS)


def _neighbour_core(words: list[dict[str, Any]], index: int, step: int) -> str:
    """Core of the nearest previous/next token that carries a word."""
    cursor = index + step
    while 0 <= cursor < len(words):
        core = _split_word_token(str(words[cursor].get("text", "")))[1]
        if core:
            return core
        cursor += step
    return ""


def _try_decimal(
    words: list[dict[str, Any]],
    index: int,
) -> tuple[dict[str, Any], int] | None:
    """«один целая один» / «один запятая один» → 1.1."""
    total = len(words)
    cursor = index
    integer_tokens: list[str] = []
    while cursor < total:
        core = _split_word_token(str(words[cursor].get("text", "")))[1].lower()
        if core not in NUMERAL_TOKENS:
            break
        integer_tokens.append(core)
        cursor += 1
    if not integer_tokens or cursor >= total:
        return None
    marker = _split_word_token(str(words[cursor].get("text", "")))[1].lower()
    if marker not in NUMERAL_DECIMAL_MARKERS:
        return None
    cursor += 1
    fraction_tokens: list[str] = []
    while cursor < total:
        core = _split_word_token(str(words[cursor].get("text", "")))[1].lower()
        if core not in NUMERAL_UNITS:
            break
        fraction_tokens.append(core)
        cursor += 1
        break
    if len(integer_tokens) != 1 or len(fraction_tokens) != 1:
        return None
    integer_value = _parse_numeral(integer_tokens)
    fraction_value = NUMERAL_UNITS[fraction_tokens[0]]
    if integer_value is None:
        return None
    divisor = 10
    if cursor < total:
        ordinal = _split_word_token(str(words[cursor].get("text", "")))[1].lower()
        if ordinal in NUMERAL_FRACTION_ORDINALS:
            divisor = NUMERAL_FRACTION_ORDINALS[ordinal]
            cursor += 1
    digits = _fraction_digits(fraction_value, divisor)
    if digits is None:
        return None
    first = words[index]
    last = words[cursor - 1]
    suffix = _split_word_token(str(last.get("text", "")))[2]
    text = f"{integer_value}.{digits}{suffix}"
    return {**first, "text": text, "end": last["end"]}, cursor - index


def _compose_numerals(words: list[dict[str, Any]]) -> tuple[list[dict[str, Any]], int]:
    """Compose runs of numeral words into digits, keeping one token per number."""
    result: list[dict[str, Any]] = []
    index = 0
    total = len(words)
    hits = 0
    while index < total:
        word = words[index]
        core = _split_word_token(str(word.get("text", "")))[1]
        if not core or core.lower() not in NUMERAL_TOKENS:
            result.append(word)
            index += 1
            continue

        decimal = _try_decimal(words, index)
        if decimal is not None:
            number_word, consumed = decimal
            hits += 1
            index += consumed
            percent = _merge_percent(words, index, number_word)
            if percent is not None:
                number_word, index = percent
                hits += 1
            result.append(number_word)
            continue

        run_tokens: list[str] = []
        run_end = index
        while run_end < total:
            token_core, token_suffix = _split_word_token(
                str(words[run_end].get("text", ""))
            )[1:]
            key = token_core.lower()
            if key == "и":
                next_core = (
                    _split_word_token(str(words[run_end + 1].get("text", "")))[1].lower()
                    if run_end + 1 < total
                    else ""
                )
                if run_tokens and next_core in NUMERAL_TOKENS:
                    run_tokens.append(key)
                    run_end += 1
                    continue
                break
            if key not in NUMERAL_TOKENS:
                break
            run_tokens.append(key)
            run_end += 1
            if token_suffix:
                break

        value = _parse_numeral(run_tokens)
        if value is None:
            result.append(word)
            index += 1
            continue
        significant = [token for token in run_tokens if token != "и"]
        next_index = run_end
        next_core = (
            _split_word_token(str(words[next_index].get("text", "")))[1]
            if next_index < total
            else ""
        )
        should_convert = (
            len(significant) >= 2
            or value >= 10
            or _is_unit_noun(next_core)
            or _is_unit_noun(_neighbour_core(words, index, -1))
        )
        if not should_convert:
            result.append(word)
            index += 1
            continue

        last = words[run_end - 1]
        suffix = _split_word_token(str(last.get("text", "")))[2]
        base_word = word
        if result:
            previous = result[-1]
            previous_core = _split_word_token(str(previous.get("text", "")))[1]
            if (
                previous_core.isdigit()
                and int(previous_core) % 100 == 0
                and 10 <= value < 100
            ):
                # ASR иногда выдаёт «300 шестьдесят» вместо «триста шестьдесят».
                value += int(previous_core)
                base_word = result.pop()
        number_word = {**base_word, "text": f"{value}{suffix}", "end": last["end"]}
        hits += 1
        index = run_end
        percent = _merge_percent(words, index, number_word)
        if percent is not None:
            number_word, index = percent
            hits += 1
        result.append(number_word)
    return result, hits


def _merge_percent(
    words: list[dict[str, Any]],
    index: int,
    number_word: dict[str, Any],
) -> tuple[dict[str, Any], int] | None:
    """«100 процентов» → 100%."""
    if index >= len(words):
        return None
    prefix, core, suffix = _split_word_token(str(words[index].get("text", "")))
    if core.lower() not in {"процент", "процента", "процентов", "проценты"}:
        return None
    base = _split_word_token(str(number_word["text"]))[2]
    text = str(number_word["text"])[: len(str(number_word["text"])) - len(base)]
    merged = {**number_word, "text": f"{text}%{suffix}", "end": words[index]["end"]}
    return merged, index + 1


def _normalize_sentence_case(words: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Capitalise only at the start of a sentence; keep terms and acronyms."""
    normalized: list[dict[str, Any]] = []
    at_sentence_start = True
    for word in words:
        prefix, core, suffix = _split_word_token(str(word.get("text", "")))
        if not core:
            normalized.append(word)
            continue
        if at_sentence_start:
            new_core = _capitalize_word(core)
        elif _is_case_protected(str(word.get("text", ""))):
            new_core = core
        else:
            new_core = _lowercase_word(core)
        normalized.append({**word, "text": prefix + new_core + suffix})
        at_sentence_start = any(char in "?!…" for char in suffix) or "." in suffix
    return normalized


def _normalize_transcript_text(
    words: list[dict[str, Any]],
) -> tuple[list[dict[str, Any]], dict[str, int]]:
    """Apply the domain vocabulary, digit numbers and sentence-level case."""
    if not words:
        return words, {"dictionary": 0, "numbers": 0}

    hits = 0
    dictionary_words: list[dict[str, Any]] = []
    index = 0
    while index < len(words):
        phrase = _match_domain_phrase(words, index)
        if phrase is not None:
            phrase_word, consumed = phrase
            dictionary_words.append(phrase_word)
            hits += 1
            index += consumed
            continue
        word = words[index]
        prefix, core, suffix = _split_word_token(str(word.get("text", "")))
        canonical = _dictionary_canonical(core) if core else None
        if canonical is not None and canonical != core:
            dictionary_words.append({**word, "text": prefix + canonical + suffix})
            hits += 1
        else:
            dictionary_words.append(dict(word))
        index += 1

    numbered_words, number_hits = _compose_numerals(dictionary_words)
    normalized_words = _normalize_sentence_case(numbered_words)
    return normalized_words, {"dictionary": hits, "numbers": number_hits}


def _join_word_texts(words: Iterable[dict[str, Any]]) -> str:
    text = ""
    for word in words:
        token = str(word.get("text", "")).strip()
        if not token:
            continue
        token_base = token.rstrip(".,!?;:…").lower()
        if text.endswith(" —") and token_base in {"то", "либо", "нибудь", "ка"}:
            text = text[:-2] + "-" + token
            continue
        separator = "" if text.endswith("-") else " "
        text = token if not text else text + separator + token
    return text


def _ensure_utterance_boundaries(
    words: list[dict[str, Any]],
    max_gap: float = SENTENCE_PAUSE_SECONDS,
) -> list[dict[str, Any]]:
    normalized = [dict(word) for word in words if str(word.get("text", "")).strip()]
    if not normalized:
        return []

    normalized[0]["text"] = _capitalize_word(normalized[0]["text"])
    for index, word in enumerate(normalized):
        is_last = index == len(normalized) - 1
        next_word = None if is_last else normalized[index + 1]
        is_boundary = (
            is_last
            or next_word.get("speaker") != word.get("speaker")
            or float(next_word["start"]) - float(word["end"]) > max_gap
        )
        if not is_boundary:
            continue

        text = str(word["text"]).rstrip()
        if not text.endswith((".", "?", "!", "…")):
            text = text.rstrip(",;:—- ") + "."
        word["text"] = text
        if next_word is not None:
            next_word["text"] = _capitalize_word(next_word["text"])
    return normalized


def _annotation_turns(annotation: Any) -> list[dict[str, Any]]:
    return [
        {
            "start": float(turn.start),
            "end": float(turn.end),
            "raw_speaker": str(speaker),
        }
        for turn, _, speaker in annotation.itertracks(yield_label=True)
    ]


def _best_speaker(
    start: float,
    end: float,
    turns: Iterable[dict[str, Any]],
) -> str | None:
    best_raw: str | None = None
    best_overlap = 0.0
    midpoint = (start + end) / 2
    nearest_distance = float("inf")
    nearest_raw: str | None = None

    for turn in turns:
        overlap = min(end, turn["end"]) - max(start, turn["start"])
        if overlap > best_overlap:
            best_overlap = overlap
            best_raw = turn["raw_speaker"]
        if midpoint < turn["start"]:
            distance = turn["start"] - midpoint
        elif midpoint > turn["end"]:
            distance = midpoint - turn["end"]
        else:
            distance = 0.0
        if distance < nearest_distance:
            nearest_distance = distance
            nearest_raw = turn["raw_speaker"]

    # ASR and diarization boundaries can differ by more than a second around
    # pauses. The nearest known turn is still safer than inventing a new speaker.
    return best_raw or nearest_raw


def _create_speaker_mapper(turns: Iterable[dict[str, Any]]):
    mapping: dict[str, str] = {}

    def label(raw_speaker: str | None) -> str:
        raw = raw_speaker or "UNKNOWN"
        if raw not in mapping:
            mapping[raw] = f"Собеседник {len(mapping) + 1}"
        return mapping[raw]

    for turn in sorted(turns, key=lambda item: (item["start"], item["end"])):
        label(turn["raw_speaker"])
    return label, mapping


def _assign_words(
    words: list[dict[str, Any]],
    exclusive_turns: list[dict[str, Any]],
    speaker_label: Any,
) -> list[dict[str, Any]]:
    assigned = []
    for word in words:
        raw_speaker = _best_speaker(word["start"], word["end"], exclusive_turns)
        assigned.append({**word, "speaker": speaker_label(raw_speaker)})
    return assigned


def _build_utterances(
    words: list[dict[str, Any]],
    max_gap: float = UTTERANCE_PAUSE_SECONDS,
    max_duration: float = MAX_UTTERANCE_SECONDS,
    max_chars: int = 900,
) -> list[dict[str, Any]]:
    clean_words = [
        dict(word)
        for word in words
        if str(word.get("text", "")).strip().strip(".,!?;:…—-")
    ]
    if not clean_words:
        return []

    utterances: list[dict[str, Any]] = []
    current = {
        "start": clean_words[0]["start"],
        "end": clean_words[0]["end"],
        "speaker": clean_words[0].get("speaker"),
        "text": clean_words[0]["text"],
        "words": [dict(clean_words[0])],
    }

    for word in clean_words[1:]:
        gap = word["start"] - current["end"]
        new_length = len(current["text"]) + 1 + len(word["text"])
        new_duration = float(word["end"]) - float(current["start"])
        same_speaker = word.get("speaker") == current.get("speaker")
        if (
            same_speaker
            and gap <= max_gap
            and new_length <= max_chars
            and new_duration <= max_duration
        ):
            current["end"] = word["end"]
            current["words"].append(dict(word))
            current["text"] = _join_word_texts(current["words"])
        else:
            if current["text"].strip():
                utterances.append(current)
            current = {
                "start": word["start"],
                "end": word["end"],
                "speaker": word.get("speaker"),
                "text": word["text"],
                "words": [dict(word)],
            }
    if current["text"].strip():
        utterances.append(current)
    return utterances


def _mark_speaker_certainty(utterances: list[dict[str, Any]]) -> int:
    """Overlapping voices longer than the limit mean the author is unknown."""
    unknown = 0
    for utterance in utterances:
        if "speaker_uncertain" in utterance:
            if utterance.get("speaker") == UNKNOWN_SPEAKER_LABEL:
                unknown += 1
            continue
        speaker = utterance.get("speaker")
        utterance["speaker_original"] = speaker
        overlap_seconds = float(utterance.get("overlap_seconds") or 0.0)
        uncertain = (
            bool(speaker)
            and speaker != UNKNOWN_SPEAKER_LABEL
            and overlap_seconds > MAX_ATTRIBUTED_OVERLAP_SECONDS
        )
        utterance["speaker_uncertain"] = uncertain
        if uncertain:
            utterance["speaker"] = UNKNOWN_SPEAKER_LABEL
            unknown += 1
    return unknown


def _merge_flapping_turns(
    utterances: list[dict[str, Any]],
    min_duration: float = 0.4,
) -> list[dict[str, Any]]:
    """Склеить соседние короткие реплики, где подпись автора «мигает».

    Слово-уровневая разметка иногда ставит двум соседним репликам короче
    0,4 с разных авторов. Такая пара — не диалог, а шум разметки: обе части
    получают подпись «Автор не определён», а не ложного автора.
    """
    merged: list[dict[str, Any]] = []
    index = 0
    while index < len(utterances):
        current = utterances[index]
        if index + 1 >= len(utterances):
            merged.append(current)
            break
        following = utterances[index + 1]
        current_duration = float(current["end"]) - float(current["start"])
        following_duration = float(following["end"]) - float(following["start"])
        if (
            current_duration < min_duration
            and following_duration < min_duration
            and current.get("speaker") != following.get("speaker")
        ):
            words = list(current.get("words") or []) + list(following.get("words") or [])
            text = _join_word_texts(words) or f"{current['text']} {following['text']}".strip()
            duration = max(0.001, float(following["end"]) - float(current["start"]))
            overlap_seconds = float(current.get("overlap_seconds") or 0.0) + float(
                following.get("overlap_seconds") or 0.0
            )
            merged.append(
                {
                    **current,
                    "start": current["start"],
                    "end": following["end"],
                    "speaker": UNKNOWN_SPEAKER_LABEL,
                    "speaker_original": None,
                    "speaker_uncertain": True,
                    "text": text,
                    "words": words,
                    "overlap_seconds": round(overlap_seconds, 2),
                    "overlap_ratio": round(min(1.0, overlap_seconds / duration), 3),
                    "has_overlap": bool(current.get("has_overlap") or following.get("has_overlap")),
                }
            )
            index += 2
            continue
        merged.append(current)
        index += 1
    return merged


def _audio_duration_seconds(audio_path: str) -> float | None:
    """Container duration of the uploaded file; None when it cannot be probed."""
    try:
        import av

        with av.open(audio_path) as container:
            if container.duration:
                return round(float(container.duration) / 1_000_000.0, 2)
    except Exception as exc:
        print(f"Audio duration probe failed: {exc}", flush=True)
    return None


def _frame_shift(samples: int, encoded_len: int) -> float:
    from gigaam.timestamps_utils import compute_frame_shift

    return compute_frame_shift(samples, encoded_len)


def _teacher_forced_probs(
    head: Any,
    encoded_sample: Any,
    token_ids: list[int],
    token_frames: list[int],
) -> list[float]:
    """Probabilities of the tokens the greedy decoder actually emitted.

    GigaAM's RNNT greedy decoder returns no scores (gigaam/decoding.py:162 takes
    argmax only), so the probability of each emitted token is recomputed here by
    teacher forcing: the prediction network runs over the decoded prefix in one
    LSTM pass and the joint network is evaluated at the token's encoder frame.
    """
    import torch

    decoder = head.decoder
    device = next(decoder.parameters()).device
    labels = torch.tensor(token_ids, dtype=torch.long, device=device)
    frames = torch.tensor(token_frames, dtype=torch.long, device=device)
    limit = int(encoded_sample.shape[0]) - 1
    if limit < 0:
        return []
    frames = frames.clamp(0, limit)
    with torch.inference_mode():
        embedded = decoder.embed(labels)
        inputs = torch.cat([torch.zeros_like(embedded[:1]), embedded[:-1]], dim=0)
        hidden = torch.zeros(
            decoder.lstm.num_layers,
            1,
            decoder.pred_hidden,
            device=device,
            dtype=embedded.dtype,
        )
        predicted, _ = decoder.lstm(inputs.unsqueeze(1), (hidden, torch.zeros_like(hidden)))
        encoder_frames = encoded_sample.to(predicted.dtype)[frames].unsqueeze(1)
        log_probs = head.joint.joint(encoder_frames, predicted)[:, 0, 0, :]
        probs = log_probs.exp().gather(1, labels.unsqueeze(1)).squeeze(1)
    return [float(value) for value in probs.cpu().tolist()]


def _record_token_confidence(
    encoded: Any,
    encoded_len: Any,
    wav_lens: Any,
    decoded: list[tuple[str, list[int], list[int]]],
) -> None:
    global ASR_DECODE_CURSOR

    batch = len(decoded)
    offsets = ASR_BOUNDARIES[ASR_DECODE_CURSOR : ASR_DECODE_CURSOR + batch]
    ASR_DECODE_CURSOR += batch
    for position, (_text, token_ids, token_frames) in enumerate(decoded):
        if not token_ids or not token_frames:
            continue
        offset = offsets[position][0] if position < len(offsets) else 0.0
        shift = _frame_shift(
            int(wav_lens[position].item()),
            int(encoded_len[position].item()),
        )
        probs = _teacher_forced_probs(
            ASR_MODEL.head,
            encoded[position].transpose(0, 1),
            token_ids,
            token_frames,
        )
        for frame, prob in zip(token_frames, probs):
            ASR_TOKEN_CONFIDENCE.append(
                (round(offset + frame * shift, 3), round(prob, 4))
            )


def _install_confidence_decoder() -> None:
    """Wrap the model decoder to also record token probabilities."""
    if ASR_MODEL is None or getattr(ASR_MODEL, "_confidence_hooked", False):
        return
    original_decode = ASR_MODEL._decode

    def _decode_with_confidence(encoded, encoded_len, wav_lens, word_timestamps=False):
        global CONFIDENCE_ERROR

        try:
            decoded = ASR_MODEL.decoding.decode(ASR_MODEL.head, encoded, encoded_len)
        except Exception:
            return original_decode(encoded, encoded_len, wav_lens, word_timestamps)
        try:
            _record_token_confidence(encoded, encoded_len, wav_lens, decoded)
        except Exception as exc:
            CONFIDENCE_ERROR = str(exc)
            print(f"Confidence estimate failed: {exc}", flush=True)
        try:
            if not word_timestamps:
                return [(text, None) for text, _, _ in decoded]
            from gigaam.timestamps_utils import frames_to_words

            output = []
            for index, (text, token_ids, token_frames) in enumerate(decoded):
                shift = _frame_shift(
                    int(wav_lens[index].item()),
                    int(encoded_len[index].item()),
                )
                output.append(
                    (
                        text,
                        frames_to_words(
                            ASR_MODEL.decoding.tokenizer,
                            token_ids,
                            token_frames,
                            shift,
                        ),
                    )
                )
            return output
        except Exception as exc:
            CONFIDENCE_ERROR = str(exc)
            print(f"Confidence word mapping failed: {exc}", flush=True)
            return original_decode(encoded, encoded_len, wav_lens, word_timestamps)

    ASR_MODEL._decode = _decode_with_confidence
    ASR_MODEL._confidence_hooked = True


def _confidence_summary(segments: list[dict[str, Any]]) -> dict[str, Any]:
    """Mean emitted-token probability overall and per segment."""
    if not ASR_TOKEN_CONFIDENCE:
        return {
            "value": None,
            "method": "unavailable",
            "tokens": 0,
            "error": CONFIDENCE_ERROR,
        }
    probabilities = [probability for _time, probability in ASR_TOKEN_CONFIDENCE]
    summary = {
        "value": round(sum(probabilities) / len(probabilities), 3),
        "method": "teacher_forced_token_probability",
        "tokens": len(probabilities),
        "error": CONFIDENCE_ERROR,
    }
    for segment in segments:
        start = float(segment.get("start", 0.0))
        end = float(segment.get("end", 0.0))
        inside = [
            probability
            for time, probability in ASR_TOKEN_CONFIDENCE
            if start <= time < end
        ]
        segment["confidence"] = (
            round(sum(inside) / len(inside), 3) if inside else None
        )
    return summary


def _extract_overlaps(
    regular_turns: list[dict[str, Any]],
    speaker_label: Any,
    minimum_duration: float = MIN_OVERLAP_DURATION,
) -> list[dict[str, Any]]:
    events: dict[float, dict[str, list[str]]] = {}
    for turn in regular_turns:
        events.setdefault(turn["start"], {"start": [], "end": []})["start"].append(
            turn["raw_speaker"]
        )
        events.setdefault(turn["end"], {"start": [], "end": []})["end"].append(
            turn["raw_speaker"]
        )

    active_counts: dict[str, int] = {}
    overlaps: list[dict[str, Any]] = []
    previous_time: float | None = None
    for event_time in sorted(events):
        active_speakers = sorted(
            speaker for speaker, count in active_counts.items() if count > 0
        )
        if (
            previous_time is not None
            and event_time - previous_time >= minimum_duration
            and len(active_speakers) >= 2
        ):
            overlaps.append(
                {
                    "start": round(previous_time, 3),
                    "end": round(event_time, 3),
                    "speakers": sorted(
                        speaker_label(speaker) for speaker in active_speakers
                    ),
                }
            )

        for speaker in events[event_time]["end"]:
            active_counts[speaker] = max(0, active_counts.get(speaker, 0) - 1)
        for speaker in events[event_time]["start"]:
            active_counts[speaker] = active_counts.get(speaker, 0) + 1
        previous_time = event_time

    merged: list[dict[str, Any]] = []
    for overlap in sorted(overlaps, key=lambda item: (item["start"], item["end"])):
        if (
            merged
            and merged[-1]["speakers"] == overlap["speakers"]
            and overlap["start"] - merged[-1]["end"] <= 0.1
        ):
            merged[-1]["end"] = max(merged[-1]["end"], overlap["end"])
        else:
            merged.append(overlap)
    return merged


def _mark_overlaps(
    utterances: list[dict[str, Any]],
    overlaps: list[dict[str, Any]],
) -> None:
    for utterance in utterances:
        utterance_duration = max(
            0.001,
            float(utterance["end"]) - float(utterance["start"]),
        )
        overlap_seconds = sum(
            max(
                0.0,
                min(float(utterance["end"]), float(overlap["end"]))
                - max(float(utterance["start"]), float(overlap["start"])),
            )
            for overlap in overlaps
        )
        overlap_ratio = min(1.0, overlap_seconds / utterance_duration)
        utterance["overlap_seconds"] = round(overlap_seconds, 2)
        utterance["overlap_ratio"] = round(overlap_ratio, 3)
        utterance["has_overlap"] = (
            overlap_seconds >= MIN_UTTERANCE_OVERLAP_SECONDS
            and overlap_ratio >= MIN_UTTERANCE_OVERLAP_RATIO
        )


def _run_diarization(
    audio_path: str,
    words: list[dict[str, Any]],
    speaker_mode: str,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]], list[dict[str, Any]], int]:
    if DIARIZER is None:
        raise RuntimeError(DIARIZATION_LOAD_ERROR or "Community-1 is not loaded")

    import gigaam

    waveform = gigaam.load_audio(audio_path, sample_rate=16000).unsqueeze(0)
    audio_input = {"waveform": waveform, "sample_rate": 16000}
    target_device = ACCELERATION_DEVICE if TORCH.cuda.is_available() else CPU_DEVICE
    _move_pipeline(DIARIZER, target_device)
    try:
        output = DIARIZER(audio_input, **_speaker_options(speaker_mode))
        regular_annotation = output.speaker_diarization
        exclusive_annotation = getattr(
            output,
            "exclusive_speaker_diarization",
            regular_annotation,
        )
        regular_turns = _annotation_turns(regular_annotation)
        exclusive_turns = _annotation_turns(exclusive_annotation)
        if not exclusive_turns:
            raise RuntimeError("Community-1 не обнаружила речевых сегментов")
        speaker_label, mapping = _create_speaker_mapper(exclusive_turns)
        assigned_words = _assign_words(words, exclusive_turns, speaker_label)
        assigned_words = _ensure_utterance_boundaries(assigned_words)
        overlaps = _extract_overlaps(regular_turns, speaker_label)
        utterances = _build_utterances(assigned_words)
        _mark_overlaps(utterances, overlaps)
        utterances = _merge_flapping_turns(utterances)
        _mark_speaker_certainty(utterances)
        return assigned_words, utterances, overlaps, len(mapping)
    finally:
        if target_device == "cuda":
            _move_pipeline(DIARIZER, CPU_DEVICE)
            _release_cuda()


def _plain_segments(
    words: list[dict[str, Any]],
    source_segments: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    return _build_utterances(_ensure_utterance_boundaries(words))


@app.get("/health")
def health():
    status = "ok" if ASR_MODEL is not None else "error"
    return (
        jsonify(
            {
                "status": status,
                "model": ASR_MODEL_LABEL,
                "model_id": ASR_MODEL_ID,
                "device": ACCELERATION_DEVICE,
                "word_timestamps": True,
                "language": "ru",
                "punctuation": PUNCTUATION_MODEL is not None or USE_BUILTIN_PUNCTUATION,
                "punctuation_model": (
                    "встроенная (e2e)" if USE_BUILTIN_PUNCTUATION else PUNCTUATION_MODEL_LABEL
                ),
                "diarization": DIARIZER is not None,
                "diarization_model": DIARIZATION_MODEL_ID,
                "model_error": MODEL_LOAD_ERROR,
                "punctuation_error": PUNCTUATION_LOAD_ERROR,
                "diarization_error": DIARIZATION_LOAD_ERROR,
            }
        ),
        200 if status == "ok" else 503,
    )


@app.post("/transcribe")
def transcribe():
    if "audio" not in request.files:
        return jsonify({"success": False, "error": "Аудиофайл не передан"}), 400
    if ASR_MODEL is None:
        return jsonify({"success": False, "error": MODEL_LOAD_ERROR}), 503

    audio_file = request.files["audio"]
    speaker_mode = request.form.get("speaker_mode", "auto")
    suffix = Path(audio_file.filename or "audio.wav").suffix or ".wav"
    started = time.perf_counter()

    with tempfile.NamedTemporaryFile(delete=False, suffix=suffix) as temp_file:
        audio_file.save(temp_file.name)
        audio_path = temp_file.name

    try:
        with MODEL_LOCK:
            asr_started = time.perf_counter()
            transcript, words, source_segments = _run_asr(audio_path)
            asr_seconds = time.perf_counter() - asr_started

            punctuation_started = time.perf_counter()
            if PUNCTUATION_MODEL is not None and not USE_BUILTIN_PUNCTUATION:
                words = _restore_punctuation(words)
            words, correction_stats = _normalize_transcript_text(words)
            punctuation_seconds = time.perf_counter() - punctuation_started

            diarization_seconds = 0.0
            diarization_error = None
            overlaps: list[dict[str, Any]] = []
            detected_speakers = 0
            diarized = False

            if words and DIARIZER is not None:
                diarization_started = time.perf_counter()
                try:
                    words, segments, overlaps, detected_speakers = _run_diarization(
                        audio_path,
                        words,
                        speaker_mode,
                    )
                    diarized = bool(segments)
                except Exception as exc:
                    diarization_error = str(exc)
                    print(f"Diarization failed: {exc}", flush=True)
                    words = _ensure_utterance_boundaries(words)
                    segments = _build_utterances(words)
                diarization_seconds = time.perf_counter() - diarization_started
            else:
                words = _ensure_utterance_boundaries(words)
                segments = _build_utterances(words)
                diarization_error = (
                    DIARIZATION_LOAD_ERROR if DIARIZER is None else None
                )

            transcript = _join_word_texts(words)
            unknown_speaker_segments = _mark_speaker_certainty(segments)
            confidence = _confidence_summary(segments)
            audio_duration = _audio_duration_seconds(audio_path)
            speech_duration = (
                round(float(segments[-1]["end"]), 2) if segments else 0.0
            )

        return jsonify(
            {
                "success": True,
                "transcript": transcript,
                "words": words,
                "segments": segments,
                "overlaps": overlaps,
                "diarized": diarized,
                "speaker_count": detected_speakers,
                "speakers_count": detected_speakers,
                "speaker_mode": speaker_mode,
                "language": "ru",
                "model": ASR_MODEL_LABEL,
                "duration_seconds": audio_duration,
                "speech_seconds": speech_duration,
                "unknown_speaker_segments": unknown_speaker_segments,
                "text_corrections": correction_stats,
                "confidence": confidence,
                "punctuation_model": (
                    PUNCTUATION_MODEL_LABEL
                    if PUNCTUATION_MODEL is not None
                    else None
                ),
                "punctuation_error": PUNCTUATION_LOAD_ERROR,
                "diarization_model": (
                    DIARIZATION_MODEL_ID if diarized else None
                ),
                "diarization_error": diarization_error,
                "timing": {
                    "asr_seconds": round(asr_seconds, 2),
                    "punctuation_seconds": round(punctuation_seconds, 2),
                    "diarization_seconds": round(diarization_seconds, 2),
                    "total_seconds": round(time.perf_counter() - started, 2),
                },
            }
        )
    except Exception as exc:
        print(f"Transcription failed: {exc}", flush=True)
        return jsonify({"success": False, "error": str(exc)}), 500
    finally:
        try:
            os.unlink(audio_path)
        except OSError:
            pass


if __name__ == "__main__":
    if os.environ.get("GIGAAM_SKIP_MODEL_LOAD") != "1":
        initialize_models()
    app.run(
        host="127.0.0.1",
        port=SERVICE_PORT,
        debug=False,
        threaded=False,
        use_reloader=False,
    )
