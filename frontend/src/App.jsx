import React, { useEffect, useState } from 'react';
import {
  Briefcase,
  Chats,
  SlidersHorizontal,
  UploadSimple,
  CheckCircle,
  Waveform,
  ArrowsClockwise,
  DownloadSimple,
  Cpu,
  Brain,
  GearSix,
  User,
  TelegramLogo,
  Sparkle,
} from '@phosphor-icons/react';

function StatusDot({ warn, bad }) {
  return (
    <i
      className="inline-block"
      style={{
        width: 7,
        height: 7,
        borderRadius: '50%',
        background: bad ? '#b3261e' : warn ? 'var(--warn)' : 'var(--accent)',
      }}
    />
  );
}
import './App.css';

const BACKEND = 'http://localhost:3000';

const AI_ANALYSIS_ENABLED = true;

const PI_MODELS = [
  'gpt-5.3-codex-spark',
  'gpt-5.4',
  'gpt-5.4-mini',
  'gpt-5.5',
  'gpt-5.6-luna',
  'gpt-5.6-sol',
  'gpt-5.6-terra',
];

const PI_THINKING_LEVELS = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];

const KNOWLEDGE_KIND_LABELS = {
  fact: 'Факт',
  metric: 'Метрика',
  decision: 'Решение',
  principle: 'Принцип',
  process: 'Процесс',
  script: 'Скрипт',
  risk: 'Риск',
  open_question: 'Открытый вопрос',
};

const KNOWLEDGE_STATUS_LABELS = {
  direct: 'Прямо сказано',
  inferred: 'Следует из контекста',
  needs_confirmation: 'Требует подтверждения',
  asr_risk: 'ASR-риск',
};

const SPEAKER_STYLES = [
  { block: 'border-blue-200 bg-blue-50', label: 'text-blue-700', text: 'text-blue-900' },
  { block: 'border-orange-200 bg-orange-50', label: 'text-orange-700', text: 'text-orange-900' },
  { block: 'border-emerald-200 bg-emerald-50', label: 'text-emerald-700', text: 'text-emerald-900' },
  { block: 'border-purple-200 bg-purple-50', label: 'text-purple-700', text: 'text-purple-900' },
  { block: 'border-pink-200 bg-pink-50', label: 'text-pink-700', text: 'text-pink-900' },
  { block: 'border-cyan-200 bg-cyan-50', label: 'text-cyan-700', text: 'text-cyan-900' },
];

const formatTimestamp = (seconds, precise = false) => {
  const value = Number(seconds);
  if (!Number.isFinite(value)) return null;
  const totalTenths = Math.max(0, Math.round(value * 10));
  const totalSeconds = precise
    ? Math.floor(totalTenths / 10)
    : Math.floor(value);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const secs = totalSeconds % 60;
  const secondsLabel = precise
    ? `${String(secs).padStart(2, '0')}.${totalTenths % 10}`
    : String(secs).padStart(2, '0');
  return hours > 0
    ? `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${secondsLabel}`
    : `${String(minutes).padStart(2, '0')}:${secondsLabel}`;
};

const formatDuration = (seconds) => {
  const value = Number(seconds);
  if (!Number.isFinite(value) || value <= 0) return null;
  const totalSeconds = Math.round(value);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const secs = totalSeconds % 60;
  return hours > 0
    ? `${hours} ч ${String(minutes).padStart(2, '0')} мин`
    : `${minutes}:${String(secs).padStart(2, '0')}`;
};

const getSegmentTimeLabel = (segment) => {
  const startValue = Number(segment?.start);
  const endValue = Number(segment?.end);
  const precise = (
    Number.isFinite(startValue)
    && Number.isFinite(endValue)
    && endValue > startValue
    && Math.floor(startValue) === Math.floor(endValue)
  );
  const start = formatTimestamp(startValue, precise);
  const end = formatTimestamp(endValue, precise);
  return start && end ? `[${start}–${end}]` : '';
};

const formatSegmentsForExport = (items) => items
  .map((segment) => {
    const timestamp = getSegmentTimeLabel(segment);
    const overlapSeconds = Number(segment.overlap_seconds);
    const overlap = segment.has_overlap
      ? ` ⚠ заметное наложение${Number.isFinite(overlapSeconds) ? ` ~${overlapSeconds.toFixed(1)} с` : ''}`
      : '';
    const prefix = [timestamp, segment.speaker || 'Речь'].filter(Boolean).join(' ');
    return `${prefix}${overlap}:\n${segment.text}`;
  })
  .join('\n\n');

function App() {
  const [backendReady, setBackendReady] = useState(false);
  const [asrReady, setAsrReady] = useState(false);
  const [asrStartupError, setAsrStartupError] = useState('');
  const [loading, setLoading] = useState(true);
  const [startupFailed, setStartupFailed] = useState(false);
  const [asrWaitSeconds, setAsrWaitSeconds] = useState(0);
  const [modelProgress, setModelProgress] = useState(null);
  const [modelStalled, setModelStalled] = useState(false);
  const [audioFile, setAudioFile] = useState(null);
  const [transcribing, setTranscribing] = useState(false);
  const [status, setStatus] = useState('');
  const [transcript, setTranscript] = useState('');
  const [segments, setSegments] = useState([]); // speaker diarization blocks
  const [overlaps, setOverlaps] = useState([]);
  const [transcriptionMeta, setTranscriptionMeta] = useState(null);
  const [diarizationNotice, setDiarizationNotice] = useState('');
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [lastElapsed, setLastElapsed] = useState(null); // итоговое время последней транскрипции
  const [asrDevice, setAsrDevice] = useState(null); // 'cuda' | 'cpu'
  const [asrModel, setAsrModel] = useState(null);
  const [diarizationModel, setDiarizationModel] = useState(null);
  const [diarizationReady, setDiarizationReady] = useState(false);

  // AI состояние
  const [ollamaReady, setOllamaReady] = useState(false);
  const [aiProvider, setAiProvider] = useState('none'); // 'pi' | 'custom-api' | 'none'
  const [aiModel, setAiModel] = useState(null);
  const [piStatus, setPiStatus] = useState(null);
  const [botUsername, setBotUsername] = useState(null);
  const [analyzing, setAnalyzing] = useState(null); // 'correct' | 'tasks' | 'keypoints' | null
  const [aiResults, setAiResults] = useState({ correct: null, tasks: null, keypoints: null });
  const [aiError, setAiError] = useState('');
  const [analyzeElapsed, setAnalyzeElapsed] = useState(0);
  const [obsidianStatus, setObsidianStatus] = useState(null);
  const [contextProject, setContextProject] = useState(
    () => localStorage.getItem('contextProject') || ''
  );
  const [agentContext, setAgentContext] = useState(null);
  const [aiEnabled, setAiEnabled] = useState(() => localStorage.getItem('aiAnalysisEnabled') === '1');
  const toggleAiEnabled = () => {
    setAiEnabled(prev => {
      const next = !prev;
      localStorage.setItem('aiAnalysisEnabled', next ? '1' : '0');
      return next;
    });
  };
  const [transcriptArchive, setTranscriptArchive] = useState(null);
  const [transcriptArchiveError, setTranscriptArchiveError] = useState('');
  const [taskProposals, setTaskProposals] = useState([]);
  const [proposalDrafts, setProposalDrafts] = useState({});
  const [proposalBusy, setProposalBusy] = useState(null);
  const [transcriptTopic, setTranscriptTopic] = useState('');
  const [analysisSummary, setAnalysisSummary] = useState('');
  const [keyKnowledge, setKeyKnowledge] = useState([]);
  const [extractionMetrics, setExtractionMetrics] = useState(null);
  const [setupInProgress, setSetupInProgress] = useState(false);
  const [setupProgress, setSetupProgress] = useState({ msg: '', pct: 0 });
  const [updateAvailable, setUpdateAvailable] = useState(null); // {version}
  const [updateReady, setUpdateReady] = useState(null); // {version}
  const [showAiOnboarding, setShowAiOnboarding] = useState(false);
  const [appConfig, setAppConfig] = useState(null);
  const [configSaving, setConfigSaving] = useState(false);
  const [configError, setConfigError] = useState('');
  const [appInfo, setAppInfo] = useState(null);
  const [updateState, setUpdateState] = useState(null);
  const [updateError, setUpdateError] = useState('');
  const [checkingUpdates, setCheckingUpdates] = useState(false);
  const [diagBusy, setDiagBusy] = useState(false);
  const [diagPath, setDiagPath] = useState('');
  const [diagError, setDiagError] = useState('');

  // API настройки
  const [showApiSettings, setShowApiSettings] = useState(false);
  const [aiModeDraft, setAiModeDraft] = useState('pi');
  const [piModelDraft, setPiModelDraft] = useState('gpt-5.6-sol');
  const [piThinkingDraft, setPiThinkingDraft] = useState('high');
  const [apiKeyDraft, setApiKeyDraft] = useState('');
  const [apiEndpointDraft, setApiEndpointDraft] = useState('https://api.openai.com/v1');
  const [apiModelDraft, setApiModelDraft] = useState('gpt-4o-mini');

  const saveAgentSettings = async () => {
    if (!window.electronAPI?.saveAppConfig) return;
    setConfigSaving(true);
    setConfigError('');
    try {
      const payload = {
        aiMode: aiModeDraft,
        piModel: piModelDraft,
        piThinking: piThinkingDraft,
        apiEndpoint: apiEndpointDraft,
        apiModel: apiModelDraft,
        onboardingComplete: true,
      };
      if (aiModeDraft === 'custom-api' && apiKeyDraft) payload.apiKey = apiKeyDraft;
      const saved = await window.electronAPI.saveAppConfig(payload);
      setAppConfig(saved);
      setApiKeyDraft('');
      setShowAiOnboarding(false);
      setShowApiSettings(false);
      if (aiModeDraft === 'pi' && !piStatus?.authConfigured) await window.electronAPI.openPiLogin();
      setTimeout(() => window.location.reload(), 1500);
    } catch (error) {
      setConfigError(error.message || String(error));
    } finally {
      setConfigSaving(false);
    }
  };

  // Диаризация — настройки
  const [diarizeStatus, setDiarizeStatus] = useState(null); // {python, pyannote, hfToken, ready}
  const [hfTokenDraft, setHfTokenDraft] = useState('');
  const [hfTokenSaved, setHfTokenSaved] = useState(false);
  const [diarizeInstalling, setDiarizeInstalling] = useState(false);
  const [diarizeInstallMsg, setDiarizeInstallMsg] = useState('');
  const [diarizeInstallPct, setDiarizeInstallPct] = useState(0);

  const checkDiarizeStatus = async () => {
    try {
      const res = await fetch(`${BACKEND}/api/diarize/status`);
      const data = await res.json();
      setDiarizeStatus(data);
    } catch {}
  };

  const saveHfToken = async () => {
    if (!hfTokenDraft.startsWith('hf_')) return;
    try {
      const saved = await window.electronAPI.saveAppConfig({ hfToken: hfTokenDraft });
      setAppConfig(saved);
      setHfTokenDraft('');
      setHfTokenSaved(true);
      setTimeout(() => window.location.reload(), 1800);
    } catch (error) {
      setConfigError(error.message || String(error));
    }
  };

  const installDiarize = async () => {
    setDiarizeInstalling(true);
    setDiarizeInstallMsg('Запускаем установку...');
    setDiarizeInstallPct(5);
    try {
      const res = await fetch(`${BACKEND}/api/diarize/install`, { method: 'POST' });
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const text = decoder.decode(value);
        const lines = text.split('\n').filter(l => l.startsWith('data: '));
        for (const line of lines) {
          const data = JSON.parse(line.slice(6));
          if (data.msg) { setDiarizeInstallMsg(data.msg); setDiarizeInstallPct(data.pct || 0); }
          if (data.done) { checkDiarizeStatus(); }
        }
      }
    } catch (e) {
      setDiarizeInstallMsg('Ошибка: ' + e.message);
    } finally {
      setDiarizeInstalling(false);
    }
  };

  // Тип диалога
  const [dialogType, setDialogType] = useState(() => localStorage.getItem('dialogType') || 'own');
  const setAndSaveDialogType = (type) => { setDialogType(type); localStorage.setItem('dialogType', type); };
  const setAndSaveContextProject = (projectId) => {
    setContextProject(projectId);
    if (projectId) localStorage.setItem('contextProject', projectId);
    else localStorage.removeItem('contextProject');
  };

  // Количество спикеров для Community-1
  const [speakerMode, setSpeakerMode] = useState(() => {
    const saved = localStorage.getItem('speakerMode') || 'auto';
    return ['auto', '2', '3', '4+'].includes(saved) ? saved : 'auto';
  });
  const setAndSaveSpeakerMode = (mode) => {
    setSpeakerMode(mode);
    localStorage.setItem('speakerMode', mode);
  };

  // Профиль пользователя
  const [userProfile, setUserProfile] = useState(() => localStorage.getItem('userProfile') || '');
  const [showProfile, setShowProfile] = useState(false);
  const [profileDraft, setProfileDraft] = useState('');

  const openProfile = () => { setProfileDraft(userProfile); setShowProfile(true); };
  const saveProfile = () => { localStorage.setItem('userProfile', profileDraft); setUserProfile(profileDraft); setShowProfile(false); };

  // Пул моделей: веса лежат отдельно от приложения, оболочка управляет ими.
  const [showModels, setShowModels] = useState(false);
  const [models, setModels] = useState([]);
  const [modelsBusy, setModelsBusy] = useState('');
  const [modelsError, setModelsError] = useState('');
  const [modelsProgress, setModelsProgress] = useState({});

  const refreshModels = async () => {
    try {
      const list = await window.electronAPI?.listModels?.();
      if (Array.isArray(list)) setModels(list);
    } catch (e) {
      setModelsError(e?.message || 'Не удалось получить список моделей');
    }
  };

  useEffect(() => {
    const unsubscribe = window.electronAPI?.onModelsProgress?.((payload) => {
      setModelsProgress(prev => ({ ...prev, [payload.id]: payload }));
      if (payload.percent === 100 || String(payload.stage || '').startsWith('Ошибка')) {
        refreshModels();
      }
    });
    return () => { if (unsubscribe) unsubscribe(); };
  }, []);

  const openModels = () => { setShowModels(true); setModelsError(''); refreshModels(); };

  const runModelAction = async (action, modelId) => {
    setModelsBusy(modelId);
    setModelsError('');
    try {
      let list = null;
      if (action === 'download') list = await window.electronAPI.downloadModel(modelId);
      if (action === 'delete') list = await window.electronAPI.deleteModel(modelId);
      if (action === 'activate') {
        await window.electronAPI.setActiveModel(modelId);
        list = await window.electronAPI.listModels();
      }
      if (Array.isArray(list)) setModels(list);
    } catch (e) {
      setModelsError(e?.message || 'Действие не выполнено');
    } finally {
      setModelsBusy('');
    }
  };

  // История сессий
  const getHistory = () => { try { return JSON.parse(localStorage.getItem('analysisHistory') || '[]'); } catch { return []; } };
  const addToHistory = (filename, summary) => {
    const history = getHistory();
    history.unshift({ date: new Date().toISOString(), filename: filename || 'unknown', summary: summary.slice(0, 500) });
    localStorage.setItem('analysisHistory', JSON.stringify(history.slice(0, 10)));
  };

  useEffect(() => {
    localStorage.removeItem('apiKey');
    localStorage.removeItem('apiEndpoint');
    localStorage.removeItem('apiModel');
    if (window.electronAPI?.getAppConfig) {
      window.electronAPI.getAppConfig().then(config => {
        setAppConfig(config);
        setAiModeDraft(config.aiMode === 'none' ? 'pi' : config.aiMode);
        setPiModelDraft(config.piModel || 'gpt-5.6-sol');
        setPiThinkingDraft(config.piThinking || 'high');
        setApiEndpointDraft(config.apiEndpoint || 'https://api.openai.com/v1');
        setApiModelDraft(config.apiModel || 'gpt-4o-mini');
        if (!config.onboardingComplete) {
          setShowAiOnboarding(true);
          setShowApiSettings(true);
        }
      }).catch(error => setConfigError(error.message || String(error)));
    }
    if (window.electronAPI?.getBotUsername) {
      window.electronAPI.getBotUsername().then(u => { if (u) setBotUsername(u); });
      window.electronAPI.onBotUsername(u => setBotUsername(u));
    }
    if (window.electronAPI?.onUpdateAvailable) {
      window.electronAPI.onUpdateAvailable(info => setUpdateAvailable(info));
    }
    if (window.electronAPI?.onUpdateDownloaded) {
      window.electronAPI.onUpdateDownloaded(info => setUpdateReady(info));
    }
    if (window.electronAPI?.getAppInfo) {
      window.electronAPI.getAppInfo().then(info => setAppInfo(info)).catch(() => {});
    }
    if (window.electronAPI?.onUpdateState) {
      window.electronAPI.onUpdateState(state => {
        setUpdateState(state);
        if (state?.status !== 'error') setUpdateError('');
      });
    }
  }, []);

  const checkUpdates = async () => {
    setCheckingUpdates(true);
    setUpdateError('');
    try {
      const state = await window.electronAPI.checkForUpdates();
      setUpdateState(state);
    } catch (error) {
      setUpdateError(error.message || String(error));
    } finally {
      setCheckingUpdates(false);
    }
  };

  const makeReport = async () => {
    setDiagBusy(true);
    setDiagError('');
    setDiagPath('');
    try {
      const savedPath = await window.electronAPI.saveDiagnostics();
      setDiagPath(savedPath);
    } catch (error) {
      setDiagError(error.message || String(error));
    } finally {
      setDiagBusy(false);
    }
  };

  const skipAiOnboarding = async () => {
    try {
      const saved = await window.electronAPI.saveAppConfig({ aiMode: 'none', onboardingComplete: true });
      setAppConfig(saved);
      setShowAiOnboarding(false);
      setShowApiSettings(false);
    } catch (error) {
      setConfigError(error.message || String(error));
    }
  };

  useEffect(() => {
    let cancelled = false;
    let attempts = 0;
    const checkHealth = async () => {
      if (cancelled) return;
      try {
        const res = await fetch(`${BACKEND}/health`);
        if (res.ok) {
          setBackendReady(true);
          setStartupFailed(false);
          setLoading(false);
          const [aiRes, agentRes] = await Promise.all([
            fetch(`${BACKEND}/api/analyze/health`),
            fetch(`${BACKEND}/api/agent/health`),
          ]);
          const aiData = await aiRes.json();
          setOllamaReady(aiData.hasModel);
          setAiProvider(aiData.provider || 'none');
          setAiModel(aiData.model || null);
          setPiStatus(aiData.pi || null);
          if (agentRes.ok) {
            const agentData = await agentRes.json();
            setObsidianStatus(agentData);
            const savedProjectExists = agentData.projects?.some(
              project => project.id === contextProject
            );
            if (contextProject && !savedProjectExists) {
              setContextProject('');
              localStorage.removeItem('contextProject');
            }
          }
          return;
        }
      } catch {
        // сервис ещё стартует — пробуем снова
      }
      attempts += 1;
      if (attempts >= 60) {
        setBackendReady(false);
        setStartupFailed(true);
        setLoading(false);
        return;
      }
      setTimeout(checkHealth, 1500);
    };
    checkHealth();
    return () => { cancelled = true; };
  }, []);

  // Поллинг GigaAM до готовности
  useEffect(() => {
    if (!backendReady) return;
    const poll = async () => {
      try {
        const res = await fetch(`${BACKEND}/api/transcribe/health`);
        const data = await res.json();
        if (data.status === 'ok') {
          setAsrReady(true);
          setAsrStartupError('');
          setAsrDevice(data.asr?.device || null);
          setAsrModel(data.asr?.model || 'GigaAM');
          setDiarizationModel(data.asr?.diarization_model || null);
          setDiarizationReady(Boolean(data.asr?.diarization));
          return;
        }
        if (data.code === 'GIGAAM_PORT_CONFLICT') {
          setAsrStartupError(data.asr?.error || 'Порт GigaAM занят другим приложением');
          return;
        }
      } catch {}
      setTimeout(poll, 2000);
    };
    poll();
  }, [backendReady]);

  // Счётчик ожидания модели: видно, что загрузка идёт
  useEffect(() => {
    if (!backendReady || asrReady) { setAsrWaitSeconds(0); return; }
    const id = setInterval(() => setAsrWaitSeconds(value => value + 1), 1000);
    return () => clearInterval(id);
  }, [backendReady, asrReady]);

  // Прогресс скачивания моделей: считаем по размеру кеша на диске
  useEffect(() => {
    if (!backendReady || asrReady) { setModelStalled(false); return; }
    let cancelled = false;
    let lastPercent = -1;
    let lastChange = Date.now();
    const tick = async () => {
      if (cancelled) return;
      try {
        const progress = await window.electronAPI?.getModelProgress?.();
        if (progress) {
          if (progress.percent !== lastPercent) {
            lastPercent = progress.percent;
            lastChange = Date.now();
          }
          setModelProgress(progress);
          setModelStalled(progress.percent < 100 && Date.now() - lastChange > 90000);
        }
      } catch {}
      if (!cancelled) setTimeout(tick, 3000);
    };
    tick();
    return () => { cancelled = true; };
  }, [backendReady, asrReady]);

  const handleFileChange = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const allowedExts = ['mp3', 'wav', 'ogg', 'm4a', 'aac', 'mp4', 'mov', 'mkv', 'avi', 'webm'];
    const ext = file.name.split('.').pop().toLowerCase();
    if (!allowedExts.includes(ext)) {
      setError(`Формат не поддерживается. Допустимые: ${allowedExts.join(', ').toUpperCase()}`);
      setAudioFile(null);
      return;
    }
    setAudioFile(file);
    setError('');
    setTranscript('');
    setSegments([]);
    setOverlaps([]);
    setDiarizationNotice('');
    setStatus('');
    setAiResults({ correct: null, tasks: null, keypoints: null });
    setAgentContext(null);
    setTranscriptArchive(null);
    setTranscriptArchiveError('');
    setTaskProposals([]);
    setProposalDrafts({});
    setTranscriptTopic('');
    setAnalysisSummary('');
    setKeyKnowledge([]);
    setExtractionMetrics(null);
  };

  const handleDrop = (e) => {
    e.preventDefault();
    const file = e.dataTransfer.files?.[0];
    if (file) handleFileChange({ target: { files: [file] } });
  };

  useEffect(() => {
    if (!analyzing) { setAnalyzeElapsed(0); return; }
    setAnalyzeElapsed(0);
    const t = setInterval(() => setAnalyzeElapsed(s => s + 1), 1000);
    return () => clearInterval(t);
  }, [analyzing]);

  const runAutoAnalysis = async (text) => {
    const action = dialogType === 'mentor' ? 'full_mentor' : dialogType === 'own' ? 'full' : 'full_client';
    setAnalyzing(action);
    setAiError('');
    const history = getHistory().slice(0, 3);
    try {
      const response = await fetch(`${BACKEND}/api/analyze`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          transcript: text,
          action,
          userContext: userProfile || undefined,
          history: history.length ? history : undefined,
          preferredProject: contextProject || undefined,
          sourceFilename: audioFile?.name || undefined,
          speakersCount: uniqueSpeakers.length || undefined,
        })
      });
      const data = await response.json();
      if (data.transcriptArchive) setTranscriptArchive(data.transcriptArchive);
      setTranscriptArchiveError(data.transcriptArchiveError || '');
      if (data.success) {
        setAiResults(prev => ({ ...prev, full: data.result }));
        if (data.provider) setAiProvider(data.provider);
        if (data.model) setAiModel(data.model);
        if (data.agentContext) setAgentContext(data.agentContext);
        setTranscriptTopic(data.topic || '');
        setAnalysisSummary(data.summary || '');
        setKeyKnowledge(Array.isArray(data.knowledge) ? data.knowledge : []);
        setExtractionMetrics(data.extractionMetrics || null);
        if (Array.isArray(data.proposals)) {
          setTaskProposals(data.proposals);
          setProposalDrafts(Object.fromEntries(data.proposals.map(proposal => [
            proposal.id,
            {
              task: proposal.task,
              projectId: proposal.projectId || '',
              due: proposal.due || '',
            },
          ])));
        }
        addToHistory(audioFile?.name, data.result);
      } else {
        setAiError(data.error || 'Ошибка AI анализа');
      }
    } catch (err) {
      setAiError(`Ошибка AI: ${err.message}`);
    } finally {
      setAnalyzing(null);
    }
  };

  const DIALOG_TYPES = [
    { value: 'own', label: 'Своё', desc: 'Задачи, ключевые выводы, зоны роста — без шаблона' },
    { value: 'client', label: 'Клиент', desc: 'Переговоры с клиентом' },
    { value: 'mentor', label: 'Ментор', desc: 'Коучинговая беседа' },
  ];

  const SPEAKER_MODES = [
    { value: 'auto', label: 'Авто', desc: 'Community-1 определит число спикеров' },
    { value: '2', label: '2', desc: 'Ровно два спикера' },
    { value: '3', label: '3', desc: 'Ровно три спикера' },
    { value: '4+', label: '4+', desc: 'Четыре или больше спикеров' },
  ];

  const handleTranscribe = async () => {
    if (!audioFile) return;
    setTranscribing(true);
    setError('');
    setTranscript('');
    setSegments([]);
    setOverlaps([]);
    setTranscriptionMeta(null);
    setDiarizationNotice('');
    setElapsed(0);
    setStatus('Загружаем файл...');
    setAiResults({ correct: null, tasks: null, keypoints: null, full: null });
    setAgentContext(null);
    setTranscriptArchive(null);
    setTranscriptArchiveError('');
    setTaskProposals([]);
    setProposalDrafts({});
    setTranscriptTopic('');
    setAnalysisSummary('');
    setKeyKnowledge([]);
    setExtractionMetrics(null);

    const startTime = Date.now();
    const timer = setInterval(() => {
      setElapsed(Math.floor((Date.now() - startTime) / 1000));
    }, 1000);

    try {
      const formData = new FormData();
      formData.append('audio', audioFile);
      formData.append('speakerMode', speakerMode);

      setStatus('Транскрибируем...');

      const response = await fetch(`${BACKEND}/api/transcribe`, {
        method: 'POST',
        body: formData
      });

      const data = await response.json();

      const finalElapsed = Math.floor((Date.now() - startTime) / 1000);
      setLastElapsed(finalElapsed);

      if (data.success) {
        if (!data.transcript?.trim()) {
          setError('Транскрипция пуста — речь не найдена в файле. Проверьте аудио или смените язык.');
        } else {
          setTranscript(data.transcript);
          setSegments(data.segments || []);
          setOverlaps(data.overlaps || []);
          setTranscriptionMeta({
            speakersCount: data.speakers_count ?? data.speaker_count ?? null,
            durationSeconds: data.duration_seconds ?? null,
            language: data.language || null,
            confidence: data.confidence?.value ?? null,
            confidenceMethod: data.confidence?.method || null,
          });
          if (data.diarized) {
            setDiarizationNotice('');
          } else if (data.diarization_error) {
            setDiarizationNotice(`Диаризация не выполнена: ${data.diarization_error}`);
          } else if (data.diarization_skipped_reason) {
            setDiarizationNotice(`Диаризация пропущена: ${data.diarization_skipped_reason}`);
          } else {
            setDiarizationNotice('Диаризация не выполнена');
          }
          if (AI_ANALYSIS_ENABLED && aiEnabled) {
            setStatus('Анализируем...');
            const analysisText = data.segments?.length > 0
              ? formatSegmentsForExport(data.segments)
              : data.transcript;
            await runAutoAnalysis(analysisText);
          }
        }
        setStatus('');
      } else {
        setError(data.error || 'Ошибка транскрибации');
        setStatus('');
      }
    } catch (err) {
      setError(`Ошибка соединения: ${err.message}`);
      setStatus('');
    } finally {
      clearInterval(timer);
      setTranscribing(false);
      setElapsed(0);
    }
  };

  const handleAnalyze = async (action) => {
    setAnalyzing(action);
    setAiError('');
    const history = action.startsWith('full') ? getHistory().slice(0, 3) : undefined;
    const analysisTranscript = segments.length > 0
      ? formatSegmentsForExport(segments)
      : transcript;
    try {
      const response = await fetch(`${BACKEND}/api/analyze`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          transcript: analysisTranscript,
          action,
          userContext: userProfile || undefined,
          history: history?.length ? history : undefined,
          preferredProject: contextProject || undefined,
          sourceFilename: audioFile?.name || undefined,
          speakersCount: uniqueSpeakers.length || undefined,
        })
      });
      const data = await response.json();
      if (data.transcriptArchive) setTranscriptArchive(data.transcriptArchive);
      setTranscriptArchiveError(data.transcriptArchiveError || '');
      if (data.success) {
        setAiResults(prev => ({ ...prev, [action]: data.result }));
        if (data.provider) setAiProvider(data.provider);
        if (data.model) setAiModel(data.model);
        if (data.agentContext) setAgentContext(data.agentContext);
        if (data.topic) setTranscriptTopic(data.topic);
        if (data.summary) setAnalysisSummary(data.summary);
        if (Array.isArray(data.knowledge) && data.knowledge.length > 0) {
          setKeyKnowledge(data.knowledge);
        }
        if (data.extractionMetrics) setExtractionMetrics(data.extractionMetrics);
        if (Array.isArray(data.proposals) && ['tasks', 'full', 'full_client', 'full_mentor'].includes(action)) {
          setTaskProposals(data.proposals);
          setProposalDrafts(Object.fromEntries(data.proposals.map(proposal => [
            proposal.id,
            {
              task: proposal.task,
              projectId: proposal.projectId || '',
              due: proposal.due || '',
            },
          ])));
        }
        if (action.startsWith('full')) addToHistory(audioFile?.name, data.result);
      } else {
        setAiError(data.error || 'Ошибка анализа');
      }
    } catch (err) {
      setAiError(`Ошибка: ${err.message}`);
    } finally {
      setAnalyzing(null);
    }
  };

  const handleCopy = (text) => {
    navigator.clipboard.writeText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  };

  const updateProposalDraft = (id, field, value) => {
    setProposalDrafts(previous => ({
      ...previous,
      [id]: { ...previous[id], [field]: value },
    }));
  };

  const moderateProposal = async (proposal, decision) => {
    setProposalBusy(proposal.id);
    setAiError('');
    try {
      const draft = proposalDrafts[proposal.id] || {};
      const response = await fetch(
        `${BACKEND}/api/agent/proposals/${proposal.id}/${decision}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: decision === 'approve'
            ? JSON.stringify({
                task: draft.task,
                projectId: draft.projectId,
                due: draft.due || null,
              })
            : '{}',
        }
      );
      const data = await response.json();
      if (!data.success) throw new Error(data.error || 'Не удалось обновить задачу');
      setTaskProposals(previous => previous.map(item =>
        item.id === proposal.id ? data.proposal : item
      ));
    } catch (error) {
      setAiError(`Obsidian: ${error.message}`);
    } finally {
      setProposalBusy(null);
    }
  };

  const handleSave = (content, filename) => {
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const getFilename = (suffix) => {
    const base = audioFile ? audioFile.name.replace(/\.[^.]+$/, '') : 'transcript';
    return `${base}_${suffix}.txt`;
  };

  const formatSize = (bytes) => {
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} КБ`;
    return `${(bytes / 1024 / 1024).toFixed(1)} МБ`;
  };

  const handleSetupAI = async () => {
    if (!window.electronAPI?.setupAI) return;
    setSetupInProgress(true);
    setSetupProgress({ msg: 'Начинаем...', pct: 0 });
    window.electronAPI.onSetupProgress((data) => setSetupProgress(data));
    const result = await window.electronAPI.setupAI();
    if (result.success) {
      setOllamaReady(true);
      setShowAiOnboarding(false);
      setSetupProgress({ msg: '', pct: 0 });
    } else {
      setSetupProgress({ msg: `Ошибка: ${result.error}`, pct: 0, error: true });
    }
    setSetupInProgress(false);
  };

  const AI_ACTIONS = [
    { key: 'correct', label: 'Исправить текст', icon: '✏️', desc: 'Исправить ошибки распознавания' },
    { key: 'tasks', label: 'Задачи', icon: '✅', desc: 'Вытащить задачи и договорённости' },
    { key: 'keypoints', label: 'Ключевые знания', icon: '💡', desc: 'Устойчивые знания с источниками и статусом' },
  ];

  const ChipIcon = () => (
    <svg width="36" height="36" viewBox="0 0 36 36" fill="none" xmlns="http://www.w3.org/2000/svg" className="inline-block align-middle">
      <rect x="9" y="9" width="18" height="18" rx="3" fill="white" fillOpacity="0.15" stroke="white" strokeWidth="1.5"/>
      <rect x="13" y="13" width="10" height="10" rx="1.5" fill="white" fillOpacity="0.3"/>
      {/* Pins left */}
      <line x1="5" y1="13" x2="9" y2="13" stroke="white" strokeWidth="1.5" strokeLinecap="round"/>
      <line x1="5" y1="18" x2="9" y2="18" stroke="white" strokeWidth="1.5" strokeLinecap="round"/>
      <line x1="5" y1="23" x2="9" y2="23" stroke="white" strokeWidth="1.5" strokeLinecap="round"/>
      {/* Pins right */}
      <line x1="27" y1="13" x2="31" y2="13" stroke="white" strokeWidth="1.5" strokeLinecap="round"/>
      <line x1="27" y1="18" x2="31" y2="18" stroke="white" strokeWidth="1.5" strokeLinecap="round"/>
      <line x1="27" y1="23" x2="31" y2="23" stroke="white" strokeWidth="1.5" strokeLinecap="round"/>
      {/* Pins top */}
      <line x1="13" y1="5" x2="13" y2="9" stroke="white" strokeWidth="1.5" strokeLinecap="round"/>
      <line x1="18" y1="5" x2="18" y2="9" stroke="white" strokeWidth="1.5" strokeLinecap="round"/>
      <line x1="23" y1="5" x2="23" y2="9" stroke="white" strokeWidth="1.5" strokeLinecap="round"/>
      {/* Pins bottom */}
      <line x1="13" y1="27" x2="13" y2="31" stroke="white" strokeWidth="1.5" strokeLinecap="round"/>
      <line x1="18" y1="27" x2="18" y2="31" stroke="white" strokeWidth="1.5" strokeLinecap="round"/>
      <line x1="23" y1="27" x2="23" y2="31" stroke="white" strokeWidth="1.5" strokeLinecap="round"/>
    </svg>
  );

  const UNKNOWN_SPEAKER = 'Автор не определён';
  const uniqueSpeakers = [
    ...new Set(
      segments
        .map(segment => segment.speaker)
        .filter(speaker => speaker && speaker !== UNKNOWN_SPEAKER)
    ),
  ];
  const metadataSpeakers = Number.isFinite(Number(transcriptionMeta?.speakersCount))
    ? Number(transcriptionMeta.speakersCount)
    : null;
  const speakersTotal = metadataSpeakers ?? uniqueSpeakers.length;
  const unknownSpeakerCount = segments.filter(segment => segment.speaker === UNKNOWN_SPEAKER).length;
  const transcriptionDuration = formatDuration(transcriptionMeta?.durationSeconds);
  const transcriptionConfidence = Number(transcriptionMeta?.confidence);
  const confidenceLabel = Number.isFinite(transcriptionConfidence)
    ? `${Math.round(transcriptionConfidence * 100)}%`
    : null;
  const meaningfulOverlapCount = segments.filter(segment => segment.has_overlap).length;
  const ASR_DISPLAY_NAMES = {
    'GigaAM-v4-RNNT': 'GigaAM v4 RNNT',
    'GigaAM-v4-CTC': 'GigaAM v4 CTC',
    'GigaAM-v3-RNNT': 'GigaAM v3 RNNT',
    'GigaAM-v3-CTC': 'GigaAM v3 CTC',
    'GigaAM-v3-E2E-RNNT': 'GigaAM v3 E2E',
    'GigaAM-Multilingual-v2-RNNT': 'GigaAM Multilingual v2',
  };
  const asrDisplayName = ASR_DISPLAY_NAMES[asrModel] || asrModel || 'GigaAM';
  const aiDisplayName = aiProvider === 'pi'
    ? `Pi · ${aiModel || 'GPT-5.6 Sol'}`
    : aiProvider === 'custom-api'
      ? (aiModel || 'Custom API')
      : 'AI';

  return (
    <div className="min-h-screen" style={{ background: 'var(--paper)' }}>
      {/* Header */}
      <header style={{ background: 'var(--paper-raised)', borderBottom: '1px solid var(--line)' }}>
        <div className="max-w-6xl mx-auto px-6 py-4 flex items-center justify-between gap-6">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl grid place-items-center" style={{ background: 'var(--accent)', color: '#f4efe4' }}>
              <Waveform size={22} weight="light" />
            </div>
            <div>
              <h1 className="text-[27px] leading-none" style={{ fontFamily: 'var(--serif)', fontWeight: 600, color: 'var(--ink)' }}>Транскрибатор</h1>
              <p className="mt-1.5 text-[9.5px] tracking-[0.22em]" style={{ color: 'var(--ink-muted)' }}>SPEECH TO TEXT · AI ANALYSIS</p>
            </div>
          </div>
          <div className="flex items-center gap-2 flex-wrap justify-end">
            {updateReady ? (
              <button
                onClick={() => window.electronAPI?.installUpdate()}
                className="paper-chip inline-flex items-center gap-2 px-3 text-xs font-semibold"
                style={{ background: 'var(--accent)', color: '#fff', borderColor: 'var(--accent)' }}
              >
                <ArrowsClockwise size={15} weight="bold" /> Обновить
              </button>
            ) : updateState?.status === 'downloading' ? (
              <span className="paper-chip inline-flex items-center gap-2 px-3 text-xs font-semibold" style={{ color: 'var(--accent)' }}>
                <DownloadSimple size={15} /> Обновление · {updateState.percent}%
              </span>
            ) : updateAvailable ? (
              <span className="paper-chip inline-flex items-center gap-2 px-3 text-xs font-semibold" style={{ color: 'var(--warn)' }}>
                <DownloadSimple size={15} /> v{updateAvailable.version}
              </span>
            ) : null}
            <span
              className="paper-chip inline-flex items-center gap-2 px-3 text-xs font-medium"
              title={appInfo?.logFile ? 'Лог: ' + appInfo.logFile : undefined}
              style={{ fontFamily: 'ui-monospace, Consolas, monospace' }}
            >
              <Cpu size={15} /> v{appInfo?.version || '—'} · {appInfo?.variant === 'cpu' ? 'CPU' : 'GPU'}
            </span>
            {botUsername && (
              <a
                href={'https://t.me/' + botUsername.replace('@', '')}
                target="_blank"
                rel="noreferrer"
                className="paper-chip inline-flex items-center gap-2 px-3 text-xs font-semibold"
                style={{ textDecoration: 'none' }}
              >
                <TelegramLogo size={15} /> {botUsername}
              </a>
            )}
            <button onClick={openModels} className="paper-chip inline-flex items-center gap-2 px-3 text-xs font-semibold">
              <Brain size={15} /> Модели
            </button>
            <button onClick={() => { setShowApiSettings(true); checkDiarizeStatus(); }} className="paper-chip inline-flex items-center gap-2 px-3 text-xs font-semibold">
              <GearSix size={15} /> Настройки
            </button>
            <button
              onClick={openProfile}
              className="paper-chip inline-flex items-center gap-2 px-3 text-xs font-semibold"
              style={userProfile ? { background: 'var(--accent-soft)', color: 'var(--accent)' } : undefined}
            >
              <User size={15} /> Профиль
            </button>
          </div>
        </div>
      </header>

      <div style={{ background: 'var(--paper)', borderBottom: '1px solid var(--line)' }}>
        <div className="max-w-6xl mx-auto px-6 py-2.5 flex items-center gap-5 flex-wrap" style={{ fontSize: 12, color: 'var(--ink-soft)' }}>
          {loading ? (
            <span style={{ color: 'var(--ink-muted)' }}>Запускаем сервис…</span>
          ) : backendReady ? (
            <span className="inline-flex items-center gap-2"><StatusDot /> Сервер готов</span>
          ) : (
            <span className="inline-flex items-center gap-2" style={{ color: '#b3261e' }}><StatusDot bad /> Сервер недоступен</span>
          )}
          {backendReady && asrDevice && (
            <span className="inline-flex items-center gap-2"><StatusDot /> {asrDevice === 'cuda' ? 'GPU (CUDA)' : 'CPU'} · {asrDisplayName}</span>
          )}
          {backendReady && asrReady && (
            <span className="inline-flex items-center gap-2" title={diarizationModel || 'pyannote/speaker-diarization-community-1'}>
              <StatusDot warn={!diarizationReady} /> Диаризация · Community-1{diarizationReady ? '' : ' недоступна'}
            </span>
          )}
          {backendReady && aiProvider !== 'none' && (
            <span className="inline-flex items-center gap-2"><StatusDot /> AI · {aiDisplayName}</span>
          )}
          {backendReady && obsidianStatus && (
            <span className="inline-flex items-center gap-2" title={obsidianStatus.vaultPath}>
              <StatusDot warn={!obsidianStatus.connected} /> Obsidian · {obsidianStatus.connected ? obsidianStatus.documentsCount + ' заметок' : 'vault недоступен'}
            </span>
          )}
        </div>
      </div>

      <main className="max-w-5xl mx-auto px-6 py-6">
        {!backendReady && !startupFailed && (
          <div className="rounded-lg px-4 py-2.5 mb-3 text-sm" style={{ background: 'var(--accent-soft)', color: '#0c3b26', border: '1px solid #b6d5c4' }}>
            Запускаем локальный сервис — обычно 2–5 секунд. При первом запуске это дольше: загружаются модели.
          </div>
        )}
        {!backendReady && startupFailed && (
          <div className="bg-red-50 border border-red-200 rounded-lg p-3 mb-3 text-sm text-red-800">
            Не удалось запустить сервис. Закройте окно и откройте приложение снова; если повторяется — «Настройки» → «Отчёт о проблеме».
          </div>
        )}


        <div className="paper-card p-6 mb-4">
          <h2 className="paper-title text-3xl mb-1" style={{ color: 'var(--ink)' }}>Загрузить аудио</h2>
          <p className="mb-5 text-sm" style={{ color: 'var(--ink-soft)' }}>
            Перетащите запись — расшифровка начнётся локально, без отправки в облако.
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-5">
            {/* Язык */}
            <div>
              <label className="paper-label">Язык аудио</label>
              <div className="paper-value">
                <svg width="18" height="12" viewBox="0 0 20 14" xmlns="http://www.w3.org/2000/svg" className="rounded-sm overflow-hidden flex-shrink-0">
                  <rect width="20" height="14" fill="#fff"/>
                  <rect y="4.67" width="20" height="4.67" fill="#0039A6"/>
                  <rect y="9.33" width="20" height="4.67" fill="#D52B1E"/>
                </svg>
                Русский <span style={{ color: 'var(--ink-muted)' }}>· {asrDisplayName}</span>
              </div>
            </div>

            {/* Тип диалога */}
            <div>
              <label className="paper-label">Тип диалога</label>
              <div className="segment-track">
                {DIALOG_TYPES.map(({ value, label, desc }) => {
                  const Icon = value === 'client' ? Briefcase : value === 'mentor' ? Chats : SlidersHorizontal;
                  return (
                    <button
                      key={value}
                      type="button"
                      onClick={() => setAndSaveDialogType(value)}
                      title={desc}
                      className={dialogType === value ? 'on' : ''}
                    >
                      <Icon size={15} weight="regular" />
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Количество спикеров */}
            <div>
              <label className="paper-label">Количество спикеров</label>
              <div className="segment-track small">
                {SPEAKER_MODES.map(({ value, label, desc }) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => setAndSaveSpeakerMode(value)}
                    title={desc}
                    className={speakerMode === value ? 'on' : ''}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {/* Проект Obsidian */}
            <div>
              <label className="paper-label">Проект для контекста</label>
              <select
                value={contextProject}
                onChange={(event) => setAndSaveContextProject(event.target.value)}
                disabled={!obsidianStatus?.connected}
                className="paper-select"
              >
                <option value="">Определить автоматически</option>
                {(obsidianStatus?.projects || []).map(project => (
                  <option key={project.id} value={project.id}>{project.name}</option>
                ))}
              </select>
            </div>
          </div>

          {/* Загрузка файла */}
          <div className="mt-6 mb-4">
            <label className="paper-label">Файл (аудио или видео · до 500 МБ)</label>
            <div
              onDrop={handleDrop}
              onDragOver={(e) => e.preventDefault()}
              className="paper-drop p-6 text-center cursor-pointer transition"
              onClick={() => document.getElementById('audioInput').click()}
            >
              <input
                type="file"
                accept="audio/*,video/*"
                onChange={handleFileChange}
                className="hidden"
                id="audioInput"
              />
              {audioFile ? (
                <div>
                  <CheckCircle size={30} weight="duotone" style={{ color: 'var(--accent)', margin: '0 auto' }} />
                  <p className="mt-2 text-sm font-semibold" style={{ color: 'var(--accent)' }}>{audioFile.name}</p>
                  <p className="mt-1 text-xs" style={{ color: 'var(--ink-muted)' }}>{formatSize(audioFile.size)}</p>
                </div>
              ) : (
                <div>
                  <UploadSimple size={30} weight="light" style={{ color: 'var(--accent)', margin: '0 auto' }} />
                  <p className="mt-2 text-sm font-semibold" style={{ color: 'var(--ink)' }}>Перетащите аудио или видео</p>
                  <p className="mt-1 text-xs" style={{ color: 'var(--ink-muted)' }}>MP3, WAV, OGG, M4A, AAC, MP4, MOV, MKV, AVI · до 500 МБ</p>
                </div>
              )}
            </div>
          </div>

          <div className="ai-toggle">
            <div className="ai-toggle-left">
              <Sparkle size={20} weight="duotone" style={{ color: 'var(--accent)' }} />
              <div>
                <b>AI-анализ</b>
                <span>{aiProvider === 'none' ? 'Не настроен' : `${aiDisplayName} · разбор после расшифровки`}</span>
              </div>
            </div>
            <button
              type="button"
              onClick={toggleAiEnabled}
              className={`switch ${aiEnabled ? 'on' : ''}`}
              aria-label="AI-анализ"
            />
          </div>

          {/* Кнопка */}
          <button
            onClick={handleTranscribe}
            disabled={!audioFile || transcribing || !backendReady || !asrReady}
            className="paper-btn mt-5 w-full flex items-center justify-center gap-2 transition disabled:opacity-50"
            style={{ height: 46 }}
          >
            <Waveform size={18} weight="bold" />
            {transcribing ? 'Обрабатываем…' : !asrReady && backendReady ? 'Запуск GigaAM…' : 'Транскрибировать'}
          </button>
          {!asrReady && backendReady && (
            <div style={{ marginTop: 8 }}>
              <div style={{ background: 'var(--accent-soft)', borderRadius: 8, overflow: 'hidden', height: 8 }}>
                <div style={{
                  height: '100%', background: '#0c3b26', borderRadius: 8,
                  width: `${modelProgress?.percent ?? 0}%`,
                  transition: 'width 0.6s ease'
                }} />
              </div>
              <p className="text-xs text-center mt-1" style={{ color: '#6b7280' }}>
                {modelProgress
                  ? `${modelProgress.stage} · ${modelProgress.percent}% · ${Math.round(modelProgress.bytes / 1048576)} из ${Math.round(modelProgress.total / 1048576)} МБ`
                  : 'Проверяем модели…'}
                {asrWaitSeconds > 0 ? ` · ${asrWaitSeconds} с` : ''}
              </p>
              <p className="text-xs text-center" style={{ color: '#9ca3af' }}>
                {modelStalled
                  ? 'Загрузка не двигается больше минуты — проверьте интернет и файрвол. Приложение можно закрыть: скачивание продолжится с того же места.'
                  : 'Первый запуск скачивает модели один раз. Можно прервать — продолжится с того же места.'}
              </p>
              {asrStartupError && (
                <p className="text-xs text-red-600 mt-2">{asrStartupError}</p>
              )}
            </div>
          )}

          {status && (
            <div className="mt-4 text-sm rounded-lg p-3" style={{ color: '#0c3b26', background: 'var(--accent-soft)', border: '1px solid #b6d5c4' }}>
              {status}{elapsed > 0 ? ` (${elapsed} сек)` : ''}
            </div>
          )}

          {error && (
            <div className="mt-4 bg-red-50 border border-red-200 rounded-lg p-3">
              <p className="text-red-800 text-sm">{error}</p>
            </div>
          )}
        </div>

        {/* Результат транскрипции */}
        {lastElapsed !== null && !transcribing && (
          <div className="mb-3 text-xs text-center" style={{ color: '#6b7280' }}>
            ⏱ Транскрибировано за {lastElapsed} сек
            {asrDevice && <span> · {asrDevice === 'cuda' ? '🟢 GPU (CUDA)' : '🟡 CPU'}</span>}
          </div>
        )}
        {transcript && (
          <div className="paper-card p-5 mb-3">
            <h2 className="text-xl font-bold mb-4 text-gray-800">
              📄 Транскрипция
              {speakersTotal > 0 && (
                <span className="ml-2 text-xs font-normal px-2 py-0.5 rounded-full" style={{ background: 'var(--accent-soft)', color: '#0c3b26' }}>
                  👥 {speakersTotal} спикеров
                </span>
              )}
              {transcriptionDuration && (
                <span className="ml-2 text-xs font-normal px-2 py-0.5 rounded-full" style={{ background: '#eef2ff', color: '#3730a3' }}>
                  ⏱ {transcriptionDuration}
                </span>
              )}
              {transcriptionMeta?.language && (
                <span className="ml-2 text-xs font-normal px-2 py-0.5 rounded-full" style={{ background: 'var(--paper-sunken)', color: '#374151' }}>
                  🌐 {transcriptionMeta.language}
                </span>
              )}
              {confidenceLabel && (
                <span className="ml-2 text-xs font-normal px-2 py-0.5 rounded-full" style={{ background: '#ecfdf5', color: '#166534' }}>
                  🎯 {confidenceLabel}
                </span>
              )}
              {unknownSpeakerCount > 0 && (
                <span className="ml-2 text-xs font-normal px-2 py-0.5 rounded-full" style={{ background: '#fef2f2', color: '#991b1b' }}>
                  ❓ Автор не определён: {unknownSpeakerCount}
                </span>
              )}
              {meaningfulOverlapCount > 0 && (
                <span className="ml-2 text-xs font-normal px-2 py-0.5 rounded-full" style={{ background: '#fff7ed', color: '#9a3412' }}>
                  ⚠ Заметных наложений: {meaningfulOverlapCount}
                </span>
              )}
            </h2>

            {diarizationNotice && (
              <div
                className="mb-4 rounded-lg p-3 text-sm"
                style={{ background: '#fff7ed', color: '#9a3412', border: '1px solid #fdba74' }}
              >
                {diarizationNotice}
              </div>
            )}

            {transcriptArchive && (
              <div
                className="mb-4 rounded-lg p-3 text-sm"
                style={{ background: '#ecfdf5', color: '#166534', border: '1px solid #86efac' }}
              >
                ✓ Сохранено в Obsidian: <span className="font-medium">{transcriptArchive.relativePath}</span>
                {transcriptArchive.duplicate ? ' · такая транскрипция уже была в архиве' : ''}
              </div>
            )}
            {transcriptArchiveError && (
              <div className="mb-4 rounded-lg p-3 text-sm bg-amber-50 text-amber-800 border border-amber-200">
                ⚠ Не удалось сохранить в Obsidian: {transcriptArchiveError}
              </div>
            )}

            {segments.length > 0 ? (
              <div className="space-y-3">
                {segments.map((seg, i) => {
                  const isUnknownSpeaker = seg.speaker === UNKNOWN_SPEAKER;
                  const speakerIndex = Math.max(0, uniqueSpeakers.indexOf(seg.speaker));
                  const speakerStyle = isUnknownSpeaker
                    ? { block: 'border-gray-200 bg-gray-50', label: 'text-gray-500', text: 'text-gray-700' }
                    : SPEAKER_STYLES[speakerIndex % SPEAKER_STYLES.length];
                  const timeLabel = getSegmentTimeLabel(seg);
                  const confidenceValue = Number(seg.confidence);
                  return (
                    <div
                      key={i}
                      className={`rounded-lg p-3 border ${speakerStyle.block} ${seg.has_overlap ? 'ring-1 ring-red-300' : ''}`}
                    >
                      <div className="flex items-center justify-between gap-3 mb-1">
                        <div className={`text-xs font-semibold ${speakerStyle.label}`}>
                          {seg.speaker || 'Речь'}
                          {isUnknownSpeaker && seg.speaker_original && (
                            <span className="ml-2 font-normal text-gray-400">
                              (было: {seg.speaker_original}, голоса перекрываются)
                            </span>
                          )}
                          {Number.isFinite(confidenceValue) && (
                            <span className="ml-2 font-normal text-gray-400">
                              {Math.round(confidenceValue * 100)}%
                            </span>
                          )}
                          {seg.has_overlap && (
                            <span className="ml-2 px-1.5 py-0.5 rounded bg-red-100 text-red-700 font-medium">
                              ⚠ заметное наложение
                              {Number.isFinite(Number(seg.overlap_seconds))
                                ? ` ~${Number(seg.overlap_seconds).toFixed(1)} с`
                                : ''}
                            </span>
                          )}
                        </div>
                        {timeLabel && (
                          <span className="text-xs font-mono text-gray-500 whitespace-nowrap">{timeLabel}</span>
                        )}
                      </div>
                      <p className={`text-sm leading-relaxed ${speakerStyle.text}`}>
                        {seg.text}
                      </p>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="bg-gray-50 rounded-lg p-4 border border-gray-200">
                <p className="text-gray-800 leading-relaxed whitespace-pre-wrap">{transcript}</p>
              </div>
            )}

            <div className="mt-4 flex flex-wrap gap-2">
              <button
                onClick={() => {
                  const text = segments.length > 0
                    ? formatSegmentsForExport(segments)
                    : transcript;
                  handleCopy(text);
                }}
                className="text-white font-semibold py-2 px-4 rounded-lg transition text-sm"
                style={{ background: 'var(--accent)' }}
              >
                {copied ? '✅ Скопировано!' : '📋 Копировать'}
              </button>
              <button
                onClick={() => {
                  const text = segments.length > 0
                    ? formatSegmentsForExport(segments)
                    : transcript;
                  handleSave(`=== ТРАНСКРИПЦИЯ ===\n\n${text}${aiResults.full ? `\n\n=== AI АНАЛИЗ ===\n\n${aiResults.full}` : ''}`, getFilename('всё'));
                }}
                className="text-white font-semibold py-2 px-4 rounded-lg transition text-sm"
                style={{ background: '#1a5c3a' }}
              >
                💾 Сохранить
              </button>
              <button
                onClick={() => { setTranscript(''); setSegments([]); setOverlaps([]); setDiarizationNotice(''); setAudioFile(null); setAiResults({ correct: null, tasks: null, keypoints: null, full: null }); setAgentContext(null); setTranscriptArchive(null); setTranscriptArchiveError(''); setTaskProposals([]); setProposalDrafts({}); setTranscriptTopic(''); setAnalysisSummary(''); setKeyKnowledge([]); setExtractionMetrics(null); setLastElapsed(null); const inp = document.getElementById('audioInput'); if (inp) inp.value = ''; }}
                className="bg-white border border-gray-300 hover:bg-gray-50 text-gray-700 font-semibold py-2 px-4 rounded-lg transition text-sm"
              >
                Очистить
              </button>
            </div>
          </div>
        )}

        {/* AI Анализ */}
        {AI_ANALYSIS_ENABLED && aiEnabled && transcript && (
          <div className="paper-card p-5">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-xl paper-title" style={{ color: 'var(--ink)' }}>AI-анализ</h2>
              <span className="text-xs px-2 py-1 rounded-full font-medium" style={{ background: 'var(--accent-soft)', color: '#0c3b26' }}>
                {aiDisplayName}
              </span>
            </div>

            {agentContext && (
              <div className="mb-4 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-xs text-green-900">
                <div className="font-semibold">
                  Контекст: {agentContext.detectedProject?.name || 'проект не определён'}
                </div>
                {agentContext.sources?.length > 0 && (
                  <div className="mt-1 text-green-700">
                    Использовано заметок: {agentContext.sources.length}
                  </div>
                )}
              </div>
            )}

            {(transcriptTopic || analysisSummary) && (
              <div className="mb-4 rounded-lg border border-gray-200 bg-gray-50 px-4 py-3">
                {transcriptTopic && (
                  <div className="font-semibold text-gray-900">Тема: {transcriptTopic}</div>
                )}
                {analysisSummary && (
                  <p className="text-sm text-gray-600 mt-1">{analysisSummary}</p>
                )}
              </div>
            )}

            {extractionMetrics && (
              <div className="mb-4 flex flex-wrap gap-2 text-xs">
                <span className="px-2.5 py-1 rounded-full bg-blue-50 text-blue-700 border border-blue-200">
                  Задач: {extractionMetrics.tasksTotal || 0}
                </span>
                <span className="px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                  Знаний: {extractionMetrics.knowledgeTotal || 0}
                </span>
                <span className="px-2.5 py-1 rounded-full bg-purple-50 text-purple-700 border border-purple-200">
                  Числовых метрик: {extractionMetrics.metricsFound || 0}
                </span>
                <span className="px-2.5 py-1 rounded-full bg-amber-50 text-amber-700 border border-amber-200">
                  На проверку: {(extractionMetrics.needsConfirmation || 0) + (extractionMetrics.asrRisks || 0)}
                </span>
              </div>
            )}

            {/* Подсказка — нет ключа */}
            {aiProvider === 'none' && (
              <div className="mb-4 rounded-xl border border-blue-200 bg-blue-50 p-4">
                <p className="font-semibold text-blue-800 text-sm mb-2">
                  {appConfig?.aiMode === 'pi' ? 'Нужно войти в Pi' : 'AI-агент ещё не настроен'}
                </p>
                {appConfig?.aiMode === 'pi' ? (
                  <p className="text-xs text-blue-700 mb-3">
                    Откройте вход в Pi, выполните <strong>/login → ChatGPT Plus/Pro (Codex)</strong>, затем перезапустите приложение.
                  </p>
                ) : (
                  <p className="text-xs text-blue-700 mb-3">
                    Выберите Pi с собственной авторизацией пользователя или сторонний OpenAI-совместимый API.
                  </p>
                )}
                <button
                  onClick={() => setShowApiSettings(true)}
                  className="text-xs px-3 py-1.5 rounded-lg text-white font-medium"
                  style={{ background: '#1a56db' }}
                >
                  Открыть настройки
                </button>
              </div>
            )}

            {/* Кнопка анализа */}
            <div className="flex flex-wrap gap-2 mb-4">
              <button
                onClick={() => runAutoAnalysis(segments.length > 0 ? formatSegmentsForExport(segments) : transcript)}
                disabled={!!analyzing || aiProvider === 'none'}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium transition disabled:opacity-50"
                style={{ background: '#0c3b26', color: '#fff' }}
              >
                {analyzing?.startsWith('full') ? (
                  <>
                    <svg className="animate-spin h-3 w-3" fill="none" viewBox="0 0 24 24">
                      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"/>
                      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z"/>
                    </svg>
                    Анализ... {analyzeElapsed > 0 && `(${analyzeElapsed}с)`}
                  </>
                ) : '📊 Повторить анализ'}
              </button>
              {AI_ACTIONS.filter(action => ['tasks', 'keypoints'].includes(action.key)).map(action => (
                <button
                  key={action.key}
                  onClick={() => handleAnalyze(action.key)}
                  disabled={!!analyzing || aiProvider === 'none'}
                  title={action.desc}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium transition disabled:opacity-50 border"
                  style={{ background: 'var(--paper-raised)', color: '#0c3b26', borderColor: '#9dc6ae' }}
                >
                  {analyzing === action.key
                    ? `⏳ ${action.label}... ${analyzeElapsed > 0 ? `(${analyzeElapsed}с)` : ''}`
                    : `${action.icon} ${action.label}`}
                </button>
              ))}
            </div>

            {aiError && (
              <div className="bg-red-50 border border-red-200 rounded-lg p-3 mb-4">
                <p className="text-red-800 text-sm">⚠️ {aiError}</p>
              </div>
            )}


            {aiResults.full && (
              <div className="border border-gray-200 rounded-lg overflow-hidden">
                <div className="px-4 py-2 flex justify-between items-center" style={{ background: 'var(--accent-soft)' }}>
                  <span className="font-semibold text-sm" style={{ color: '#0c3b26' }}>📊 Полный отчёт</span>
                  <button onClick={() => handleCopy(aiResults.full)} className="text-xs" style={{ color: '#1a5c3a' }}>
                    📋 Копировать
                  </button>
                </div>
                <div className="bg-gray-50 px-4 py-3">
                  <p className="text-gray-800 text-sm leading-relaxed whitespace-pre-wrap">{aiResults.full}</p>
                </div>
              </div>
            )}

            {AI_ACTIONS.filter(action => ['tasks', 'keypoints'].includes(action.key)).map(action => (
              aiResults[action.key] && (
                <div key={action.key} className="border border-gray-200 rounded-lg overflow-hidden mt-4">
                  <div className="px-4 py-2 flex justify-between items-center" style={{ background: 'var(--accent-soft)' }}>
                    <span className="font-semibold text-sm" style={{ color: '#0c3b26' }}>
                      {action.icon} {action.label}
                    </span>
                    <button onClick={() => handleCopy(aiResults[action.key])} className="text-xs" style={{ color: '#1a5c3a' }}>
                      📋 Копировать
                    </button>
                  </div>
                  <div className="bg-gray-50 px-4 py-3">
                    <p className="text-gray-800 text-sm leading-relaxed whitespace-pre-wrap">{aiResults[action.key]}</p>
                  </div>
                </div>
              )
            ))}

            {keyKnowledge.length > 0 && (
              <div className="mt-5 border border-emerald-200 rounded-xl overflow-hidden">
                <div className="px-4 py-3 bg-emerald-50">
                  <h3 className="font-semibold text-emerald-900">Ключевые знания</h3>
                  <p className="text-xs text-emerald-700 mt-1">
                    Производные выводы: источник и статус показаны для проверки.
                  </p>
                </div>
                <div className="p-4 space-y-3 bg-white">
                  {keyKnowledge.map((item, index) => (
                    <div key={`${item.timecode}-${index}`} className="rounded-lg border border-gray-200 p-3">
                      <div className="flex flex-wrap gap-2 mb-2">
                        <span className="text-xs font-semibold px-2 py-0.5 rounded bg-emerald-100 text-emerald-800">
                          {KNOWLEDGE_KIND_LABELS[item.kind] || item.kind}
                        </span>
                        <span className={`text-xs px-2 py-0.5 rounded ${
                          item.status === 'direct'
                            ? 'bg-blue-50 text-blue-700'
                            : 'bg-amber-50 text-amber-700'
                        }`}>
                          {KNOWLEDGE_STATUS_LABELS[item.status] || item.status}
                        </span>
                      </div>
                      <p className="text-sm font-medium text-gray-900">{item.statement}</p>
                      <p className="text-xs text-gray-500 mt-2">
                        {[item.speaker, item.timecode && `[${item.timecode}]`, item.evidence]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {taskProposals.length > 0 && (
              <div className="mt-5 border border-amber-200 rounded-xl overflow-hidden">
                <div className="px-4 py-3 bg-amber-50">
                  <h3 className="font-semibold text-amber-900">Задачи для Obsidian</h3>
                  <p className="text-xs text-amber-700 mt-1">
                    Ничего не записывается без твоего подтверждения.
                  </p>
                </div>
                <div className="p-4 space-y-4 bg-white">
                  {taskProposals.map(proposal => {
                    const draft = proposalDrafts[proposal.id] || {
                      task: proposal.task,
                      projectId: proposal.projectId || '',
                      due: proposal.due || '',
                    };
                    const isPending = proposal.status === 'pending';
                    return (
                      <div key={proposal.id} className="rounded-lg border border-gray-200 p-3">
                        <input
                          value={draft.task}
                          onChange={(event) => updateProposalDraft(proposal.id, 'task', event.target.value)}
                          disabled={!isPending}
                          className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm disabled:bg-gray-50"
                        />
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-2 mt-2">
                          <select
                            value={draft.projectId}
                            onChange={(event) => updateProposalDraft(proposal.id, 'projectId', event.target.value)}
                            disabled={!isPending}
                            className="border border-gray-300 rounded-lg px-3 py-2 text-sm bg-white disabled:bg-gray-50"
                          >
                            <option value="">Выбрать проект</option>
                            {(obsidianStatus?.projects || []).map(project => (
                              <option key={project.id} value={project.id}>{project.name}</option>
                            ))}
                          </select>
                          <input
                            type="date"
                            value={draft.due}
                            onChange={(event) => updateProposalDraft(proposal.id, 'due', event.target.value)}
                            disabled={!isPending}
                            className="border border-gray-300 rounded-lg px-3 py-2 text-sm disabled:bg-gray-50"
                          />
                        </div>
                        {(proposal.speaker || proposal.timecode || proposal.evidence) && (
                          <p className="text-xs text-gray-500 mt-2">
                            {[proposal.speaker, proposal.timecode && `[${proposal.timecode}]`, proposal.evidence]
                              .filter(Boolean)
                              .join(' · ')}
                          </p>
                        )}
                        {isPending ? (
                          <div className="flex gap-2 mt-3">
                            <button
                              onClick={() => moderateProposal(proposal, 'approve')}
                              disabled={proposalBusy === proposal.id || !draft.projectId || !draft.task?.trim()}
                              className="px-3 py-1.5 rounded-lg text-xs font-semibold text-white disabled:opacity-50"
                              style={{ background: 'var(--accent)' }}
                            >
                              {proposalBusy === proposal.id ? 'Сохраняем...' : '✓ Записать задачу'}
                            </button>
                            <button
                              onClick={() => moderateProposal(proposal, 'reject')}
                              disabled={proposalBusy === proposal.id}
                              className="px-3 py-1.5 rounded-lg text-xs font-semibold border border-gray-300 text-gray-600 disabled:opacity-50"
                            >
                              Отклонить
                            </button>
                          </div>
                        ) : (
                          <div className="mt-3 text-xs font-medium" style={{
                            color: proposal.status === 'approved' ? '#166534' : '#6b7280',
                          }}>
                            {proposal.status === 'approved' && `✓ Записано в ${proposal.taskFileRelative}`}
                            {proposal.status === 'duplicate' && 'Такая задача уже есть — дубль не создан'}
                            {proposal.status === 'rejected' && 'Отклонено'}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}
      </main>

      {/* Модал профиля */}
      {showProfile && (
        <div className="fixed inset-0 z-50 flex items-center justify-center" style={{ background: 'rgba(0,0,0,0.5)' }}>
          <div className="bg-white rounded-xl shadow-2xl p-4 w-full max-w-lg mx-4">
            <div className="flex justify-between items-center mb-3">
              <h3 className="text-lg font-bold text-gray-800">👤 Профиль пользователя</h3>
              <button onClick={() => setShowProfile(false)} className="text-gray-400 hover:text-gray-600 text-2xl leading-none">×</button>
            </div>
            <p className="text-xs text-gray-500 mb-3">Кто вы, чем занимаетесь, ваши принципы. Это подтягивается в каждый AI-анализ.</p>
            <textarea
              value={profileDraft}
              onChange={(e) => setProfileDraft(e.target.value)}
              rows={8}
              className="w-full border border-gray-300 rounded-lg p-3 text-sm resize-none focus:outline-none focus:border-green-600"
              placeholder="Пример: Я Михаил, брокер по недвижимости. Работаю над контрактингом и эксклюзивами. Принципы: чёткое разделение метрики/результата/плана/приёма, системное описание бизнес-процессов..."
            />
            <div className="mt-4 flex justify-end gap-2">
              <button onClick={() => setShowProfile(false)} className="px-4 py-2 text-sm text-gray-600 border border-gray-300 rounded-lg hover:bg-gray-50">Отмена</button>
              <button onClick={saveProfile} className="px-4 py-2 text-sm text-white rounded-lg font-medium" style={{ background: 'var(--accent)' }}>Сохранить</button>
            </div>
          </div>
        </div>
      )}

      {/* Модал моделей: пул отдельно от приложения */}
      {showModels && (
        <div className="fixed inset-0 z-50 flex items-center justify-center" style={{ background: 'rgba(0,0,0,0.5)' }}>
          <div className="paper-modal w-full max-w-2xl mx-4 max-h-[88vh] overflow-y-auto p-5" style={{ background: 'var(--paper-raised)', border: '1px solid var(--line)', borderRadius: 16 }}>
            <div className="flex justify-between items-center mb-2">
              <h3 className="text-lg" style={{ fontFamily: 'var(--serif)', fontWeight: 600, color: 'var(--ink)' }}>Модели распознавания</h3>
              <button onClick={() => setShowModels(false)} className="text-gray-400 hover:text-gray-600 text-2xl leading-none">×</button>
            </div>
            <p className="text-xs text-gray-500 mb-4">
              Модели хранятся отдельно от приложения. Активная загружается в память при запуске; скачанные можно удалять и менять местами.
            </p>
            {modelsError && (
              <p className="text-xs text-red-600 mb-3">{modelsError}</p>
            )}
            <div className="space-y-3">
              {models.length === 0 && (
                <p className="text-sm text-gray-500">Загружаем список…</p>
              )}
              {models.map((model) => {
                const progress = modelsProgress[model.id];
                const busy = modelsBusy === model.id;
                const downloading = progress
                  && progress.percent < 100
                  && !String(progress.stage || '').startsWith('Ошибка');
                return (
                  <div
                    key={model.id}
                    className="rounded-xl border p-4"
                    style={{
                      borderColor: model.active ? 'var(--accent)' : 'var(--line)',
                      background: model.active ? 'var(--accent-soft)' : 'var(--paper-raised)',
                    }}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-sm font-semibold text-gray-900">{model.title}</span>
                          {model.active && (
                            <span className="text-[10px] px-2 py-0.5 rounded-full font-semibold" style={{ background: '#0c3b26', color: '#fff' }}>Активна</span>
                          )}
                          {model.recommended && !model.active && (
                            <span className="text-[10px] px-2 py-0.5 rounded-full font-semibold" style={{ background: '#d1fae5', color: '#065f46' }}>Рекомендуем</span>
                          )}
                          {model.installed && !model.active && (
                            <span className="text-[10px] px-2 py-0.5 rounded-full" style={{ background: 'var(--paper-sunken)', color: '#374151' }}>Скачана</span>
                          )}
                        </div>
                        <p className="text-xs text-gray-600 mt-1">{model.description}</p>
                        <p className="text-xs text-gray-400 mt-1">
                          {model.sizeMb} МБ · {model.language}
                          {model.id.startsWith('v4') || model.id.startsWith('multilingual')
                            ? ' · пунктуация и регистр внутри'
                            : ' · нужна отдельная модель пунктуации'}
                        </p>
                      </div>
                      <div className="flex flex-col gap-1.5 shrink-0">
                        {model.active ? (
                          <span className="text-xs text-emerald-700 font-medium px-2 py-1">Используется</span>
                        ) : (
                          <>
                            {model.installed && (
                              <button
                                onClick={() => runModelAction('activate', model.id)}
                                disabled={busy}
                                className="text-xs px-3 py-1.5 rounded-lg font-semibold disabled:opacity-50"
                                style={{ background: '#0c3b26', color: '#fff' }}
                              >
                                {busy ? 'Переключаем…' : 'Выбрать'}
                              </button>
                            )}
                            {!model.installed && (
                              <button
                                onClick={() => runModelAction('download', model.id)}
                                disabled={busy || downloading}
                                className="text-xs px-3 py-1.5 rounded-lg font-semibold disabled:opacity-50"
                                style={{ background: '#0c3b26', color: '#fff' }}
                              >
                                {busy || downloading ? 'Скачиваем…' : 'Скачать'}
                              </button>
                            )}
                            {model.installed && (
                              <button
                                onClick={() => runModelAction('delete', model.id)}
                                disabled={busy || downloading}
                                className="text-xs px-3 py-1.5 rounded-lg border border-gray-300 text-gray-700 disabled:opacity-50"
                              >
                                Удалить
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    </div>
                    {progress && (downloading || String(progress.stage || '').startsWith('Ошибка')) && (
                      <div className="mt-3">
                        <div className="h-1.5 bg-gray-200 rounded-full overflow-hidden">
                          <div
                            style={{
                              width: `${Math.max(0, Math.min(100, progress.percent || 0))}%`,
                              height: '100%',
                              background: String(progress.stage || '').startsWith('Ошибка') ? '#dc2626' : '#0c3b26',
                              transition: 'width 0.3s',
                            }}
                          />
                        </div>
                        <p className="text-xs text-gray-500 mt-1">
                          {progress.stage}
                          {progress.total > 0 && progress.percent < 100
                            ? ` · ${Math.round((progress.received || 0) / 1048576)} из ${Math.round(progress.total / 1048576)} МБ`
                            : ''}
                        </p>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Модал настроек / диаризация */}
      {showApiSettings && (
        <div className="fixed inset-0 z-50 flex items-center justify-center" style={{ background: 'rgba(0,0,0,0.5)' }}>
          <div className="paper-modal rounded-xl shadow-2xl p-5 w-full max-w-2xl mx-4 max-h-[90vh] overflow-y-auto" style={{ background: 'var(--paper-raised)', border: '1px solid var(--line)' }}>
            <div className="flex justify-between items-center mb-5">
              <h3 className="text-lg" style={{ fontFamily: 'var(--serif)', fontWeight: 600, color: 'var(--ink)' }}>
                {showAiOnboarding ? 'Первоначальная настройка' : 'Настройки'}
              </h3>
              {!showAiOnboarding && (
                <button onClick={() => setShowApiSettings(false)} className="text-gray-400 hover:text-gray-600 text-2xl leading-none">×</button>
              )}
            </div>

            {!showAiOnboarding && (
              <div className="ai-toggle" style={{ marginTop: 0, marginBottom: 16 }}>
                <div className="ai-toggle-left">
                  <Sparkle size={20} weight="duotone" style={{ color: 'var(--accent)' }} />
                  <div>
                    <b>AI-анализ</b>
                    <span>{aiProvider === 'none' ? 'Не настроен' : `${aiDisplayName} · разбор после расшифровки`}</span>
                  </div>
                </div>
                <button type="button" onClick={toggleAiEnabled} className={`switch ${aiEnabled ? 'on' : ''}`} aria-label="AI-анализ" />
              </div>
            )}

            {showAiOnboarding && (
              <div className="mb-3">
                <p className="text-sm text-gray-600 mb-2">
                  AI-анализ необязателен: распознавание работает без него. Если он нужен, выберите агента ниже.
                </p>
                <button
                  type="button"
                  onClick={skipAiOnboarding}
                  className="text-sm px-3 py-1.5 rounded-lg border border-gray-300 text-gray-700 hover:bg-gray-50"
                >
                  Продолжить без AI
                </button>
              </div>
            )}

            {/* Диаризация спикеров */}
            <div className="mb-3">
              <h4 className="font-semibold text-gray-700 mb-3">👥 Разделение по спикерам · Community-1</h4>

              {/* Статус */}
              {diarizeStatus && (
                <div className="mb-4 space-y-1.5 text-sm">
                  <div className="flex items-center gap-2">
                    <span>{diarizeStatus.python ? '✅' : '❌'}</span>
                    <span className="text-gray-600">Python: {diarizeStatus.python ? diarizeStatus.python.split('\\').pop() : 'не найден'}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span>{diarizeStatus.pyannote ? '✅' : '❌'}</span>
                    <span className="text-gray-600">Community-1 (pyannote.audio): {diarizeStatus.pyannote ? 'установлена' : 'не установлена'}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span>{diarizeStatus.hfToken ? '✅' : '❌'}</span>
                    <span className="text-gray-600">HuggingFace токен: {diarizeStatus.hfToken ? 'сохранён' : 'не задан'}</span>
                  </div>
                  {diarizeStatus.ready && (
                    <div className="mt-2 text-xs px-3 py-1.5 rounded-lg font-medium" style={{ background: 'var(--accent-soft)', color: '#0c3b26' }}>
                      🎉 Диаризация Community-1 готова к работе
                    </div>
                  )}
                </div>
              )}
              {!diarizeStatus && (
                <button onClick={checkDiarizeStatus} className="text-sm text-blue-600 underline mb-3">Проверить статус</button>
              )}

              {/* Установка pyannote */}
              {diarizeStatus && !diarizeStatus.pyannote && diarizeStatus.python && (
                <div>
                  <button
                    onClick={installDiarize}
                    disabled={diarizeInstalling}
                    className="w-full py-2 text-sm text-white rounded-lg font-medium disabled:opacity-50"
                    style={{ background: '#1a5c3a' }}
                  >
                    {diarizeInstalling ? '⏳ Устанавливаем...' : '⬇️ Установить Community-1'}
                  </button>
                  {diarizeInstalling && (
                    <div className="mt-2">
                      <div className="w-full bg-gray-200 rounded-full h-1.5 mb-1">
                        <div className="h-1.5 rounded-full transition-all" style={{ width: `${diarizeInstallPct}%`, background: '#0c3b26' }} />
                      </div>
                      <p className="text-xs text-gray-500">{diarizeInstallMsg}</p>
                    </div>
                  )}
                  {!diarizeInstalling && diarizeInstallMsg && (
                    <p className="text-xs text-gray-500 mt-1">{diarizeInstallMsg}</p>
                  )}
                </div>
              )}

              {diarizeStatus && !diarizeStatus.python && (
                <div className="text-xs text-orange-600 bg-orange-50 rounded-lg p-3">
                  Python не найден. Установите <a href="https://python.org" target="_blank" rel="noreferrer" className="underline">Python 3.10+</a>, затем перезапустите приложение.
                </div>
              )}

              {/* HuggingFace токен */}
              {diarizeStatus && !diarizeStatus.hfToken && (
                <div className="mt-3">
                  <p className="text-xs text-gray-500 mb-1">
                    Необязательно: без HF обычная транскрибация работает, но спикеры не разделяются. Для диаризации нужен собственный <a href="https://huggingface.co/settings/tokens" target="_blank" rel="noreferrer" className="underline text-blue-600">Hugging Face read-токен</a>.
                  </p>
                  <input
                    type="password"
                    placeholder="hf_..."
                    value={hfTokenDraft}
                    onChange={e => setHfTokenDraft(e.target.value)}
                    className="w-full border rounded-lg px-3 py-2 text-sm font-mono focus:outline-none focus:ring-2 mb-1"
                    style={{ borderColor: '#d1d5db' }}
                  />
                  <button
                    onClick={saveHfToken}
                    disabled={!hfTokenDraft.startsWith('hf_')}
                    className="px-4 py-1.5 text-sm text-white rounded-lg font-medium disabled:opacity-40"
                    style={{ background: 'var(--accent)' }}
                  >
                    {hfTokenSaved ? '✅ Сохранён!' : 'Сохранить токен'}
                  </button>
                </div>
              )}
            </div>

            {/* Выбор пользовательского AI-агента */}
            <div className="mb-3 border-t pt-5">
              <h4 className="font-semibold text-gray-700 mb-3">🤖 AI-анализ</h4>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-4">
                <button
                  type="button"
                  onClick={() => setAiModeDraft('pi')}
                  className={`text-left rounded-lg border p-3 ${aiModeDraft === 'pi' ? 'border-green-700 bg-green-50' : 'border-gray-200'}`}
                >
                  <div className="font-semibold text-sm">Pi + ChatGPT</div>
                  <div className="text-xs text-gray-500 mt-1">Вход выполняет сам пользователь через /login.</div>
                </button>
                <button
                  type="button"
                  onClick={() => setAiModeDraft('custom-api')}
                  className={`text-left rounded-lg border p-3 ${aiModeDraft === 'custom-api' ? 'border-green-700 bg-green-50' : 'border-gray-200'}`}
                >
                  <div className="font-semibold text-sm">Сторонний API</div>
                  <div className="text-xs text-gray-500 mt-1">Любой OpenAI-совместимый endpoint и ключ пользователя.</div>
                </button>
              </div>

              {piStatus && (
                <div className={`text-xs mb-4 rounded-lg px-3 py-2 ${aiModeDraft === 'pi' ? '' : 'opacity-50'}`} style={{ background: piStatus.available && piStatus.authConfigured ? '#eaf3ee' : '#fff7ed', color: '#374151' }}>
                  <div>{piStatus.available ? '✅' : '❌'} Pi Coding Agent {piStatus.version || ''}</div>
                  <div>{piStatus.authConfigured ? '✅ Авторизация ChatGPT найдена' : '⚠️ Требуется /login → ChatGPT Plus/Pro (Codex)'}</div>
                  <div>Модель: {piStatus.provider || 'openai-codex'}/{piStatus.model || 'gpt-5.6-sol'} · thinking {piStatus.thinking || 'high'}</div>
                </div>
              )}

              {aiModeDraft === 'pi' && (
                <div className="space-y-2 mb-4">
                  <label className="block text-xs font-medium text-gray-600">Модель Pi</label>
                  <select
                    value={piModelDraft}
                    onChange={e => setPiModelDraft(e.target.value)}
                    className="w-full border rounded-lg px-3 py-2 text-sm font-mono bg-white"
                  >
                    {PI_MODELS.map(model => <option key={model} value={model}>{model}</option>)}
                  </select>
                  <label className="block text-xs font-medium text-gray-600">Глубина рассуждения</label>
                  <select
                    value={piThinkingDraft}
                    onChange={e => setPiThinkingDraft(e.target.value)}
                    className="w-full border rounded-lg px-3 py-2 text-sm font-mono bg-white"
                  >
                    {PI_THINKING_LEVELS.map(level => <option key={level} value={level}>{level}</option>)}
                  </select>
                  <p className="text-xs text-gray-500">Настройка применяется к автоматическому AI-анализу после сохранения.</p>
                </div>
              )}

              {aiModeDraft === 'custom-api' && (
                <div className="space-y-2">
                  <input
                    type="url"
                    placeholder="https://api.example.com/v1"
                    value={apiEndpointDraft}
                    onChange={e => setApiEndpointDraft(e.target.value)}
                    className="w-full border rounded-lg px-3 py-2 text-sm font-mono"
                  />
                  <input
                    type="text"
                    placeholder="Название модели"
                    value={apiModelDraft}
                    onChange={e => setApiModelDraft(e.target.value)}
                    className="w-full border rounded-lg px-3 py-2 text-sm font-mono"
                  />
                  <input
                    type="password"
                    placeholder={appConfig?.apiKeyConfigured ? 'Ключ уже сохранён; оставьте пустым, чтобы не менять' : 'API-ключ'}
                    value={apiKeyDraft}
                    onChange={e => setApiKeyDraft(e.target.value)}
                    className="w-full border rounded-lg px-3 py-2 text-sm font-mono"
                  />
                  <p className="text-xs text-gray-500">Ключ шифруется Windows DPAPI для текущего пользователя и не хранится в localStorage.</p>
                </div>
              )}

              {configError && <p className="text-xs text-red-600 mt-3">{configError}</p>}
              <button
                onClick={saveAgentSettings}
                disabled={configSaving || (aiModeDraft === 'custom-api' && !apiKeyDraft && !appConfig?.apiKeyConfigured)}
                className="mt-4 w-full px-4 py-2 text-sm text-white rounded-lg font-medium disabled:opacity-40"
                style={{ background: 'var(--accent)' }}
              >
                {configSaving ? 'Сохраняем...' : aiModeDraft === 'pi' ? 'Сохранить и открыть вход в Pi' : 'Сохранить сторонний API'}
              </button>
            </div>

            {!showAiOnboarding && (
              <div className="mb-2 border-t pt-5">
                <h4 className="font-semibold text-gray-700 mb-2">🔄 Обновления и поддержка</h4>
                <p className="text-xs text-gray-500 mb-3">
                  Версия {appInfo?.version || '—'} · сборка {appInfo?.variant === 'cpu' ? 'CPU' : 'GPU'} · обновления скачиваются сами, установка — по кнопке.
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    onClick={checkUpdates}
                    disabled={checkingUpdates}
                    className="text-xs px-3 py-1.5 rounded-lg bg-white border border-gray-300 text-gray-700 hover:bg-gray-50 disabled:opacity-50"
                  >
                    {checkingUpdates ? 'Проверяем...' : 'Проверить обновления'}
                  </button>
                  <button
                    onClick={makeReport}
                    disabled={diagBusy}
                    className="text-xs px-3 py-1.5 rounded-lg bg-white border border-gray-300 text-gray-700 hover:bg-gray-50 disabled:opacity-50"
                  >
                    {diagBusy ? 'Собираем отчёт...' : 'Отчёт о проблеме'}
                  </button>
                  <button
                    onClick={() => window.electronAPI?.openLogFolder?.()}
                    className="text-xs px-3 py-1.5 rounded-lg bg-white border border-gray-300 text-gray-700 hover:bg-gray-50"
                  >
                    Папка логов
                  </button>
                </div>
                {(() => {
                  const status = updateState?.status;
                  if (updateError) {
                    return <p className="text-xs text-red-600 mt-2">Не удалось проверить: {updateError}</p>;
                  }
                  if (status === 'checking') {
                    return <p className="text-xs text-gray-500 mt-2">Проверяем обновления…</p>;
                  }
                  if (status === 'uptodate') {
                    return <p className="text-xs text-emerald-700 mt-2">Установлена последняя версия.</p>;
                  }
                  if (status === 'available' || status === 'downloading') {
                    return (
                      <p className="text-xs mt-2" style={{ color: '#1d4ed8' }}>
                        Доступна версия {updateState.version}
                        {status === 'downloading' ? ` — скачивается ${updateState.percent}%` : ' — начинаем скачивание'}.
                      </p>
                    );
                  }
                  if (status === 'ready') {
                    return (
                      <div className="mt-2">
                        <div className="flex items-center gap-3">
                          <p className="text-xs text-emerald-700">Версия {updateState.version} скачана.</p>
                          <button
                            onClick={() => window.electronAPI?.installUpdate()}
                            className="text-xs px-3 py-1.5 rounded-lg font-semibold"
                            style={{ background: '#0c3b26', color: '#fff' }}
                          >
                            Обновить и перезапустить
                          </button>
                        </div>
                        <p className="text-xs text-gray-500 mt-1">
                          Установка заменит файлы приложения и перезапустит его — примерно минута. Без вашего нажатия ничего не установится.
                        </p>
                      </div>
                    );
                  }
                  if (status === 'disabled') {
                    return <p className="text-xs text-gray-500 mt-2">Автообновление отключено в этой сборке.</p>;
                  }
                  return <p className="text-xs text-gray-500 mt-2">Проверка при запуске и раз в 4 часа.</p>;
                })()}
                {diagPath && (
                  <p className="text-xs text-emerald-700 mt-2 break-all">
                    Отчёт сохранён: {diagPath}
                  </p>
                )}
                {diagError && <p className="text-xs text-red-600 mt-2">{diagError}</p>}
              </div>
            )}

            {!showAiOnboarding && <div className="flex justify-end">
              <button onClick={() => setShowApiSettings(false)} className="px-4 py-2 text-sm text-white rounded-lg font-medium" style={{ background: 'var(--accent)' }}>
                Закрыть
              </button>
            </div>}
          </div>
        </div>
      )}

      <footer className="mt-12 py-5" style={{ background: 'var(--paper-raised)', borderTop: '1px solid var(--line)' }}>
        <div className="max-w-6xl mx-auto px-4 text-center text-sm">
          <p style={{ color: 'var(--ink-muted)' }}>Developed by <span className="font-medium" style={{ color: 'var(--ink-soft)' }}>Supremeister</span></p>
        </div>
      </footer>
    </div>
  );
}

export default App;
