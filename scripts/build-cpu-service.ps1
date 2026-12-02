# Сборка CPU-версии сервиса распознавания.
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\build-cpu-service.ps1
#
# Отличия от GPU-сборки: PyTorch ставится из индекса CPU, поэтому в комплект
# не попадают CUDA/cuDNN (~3,3 ГБ). Качество распознавания то же (те же веса),
# скорость ниже — распознавание идёт на процессоре.
#
# Результат: dist-cpu\gigaam_service\gigaam_service.exe
# Лог: C:\Temp\cpu-build\build.log

[CmdletBinding()]
param(
  [string]$Python = "$env:LOCALAPPDATA\Programs\Python\Python312\python.exe",
  [string]$Work = 'C:\Temp\cpu-build',
  [switch]$SkipInstall
)

$ErrorActionPreference = 'Continue'
$env:PYTHONIOENCODING = 'utf-8'
$root = Split-Path -Parent $PSScriptRoot
$log = Join-Path $Work 'build.log'

New-Item -ItemType Directory -Force $Work | Out-Null
if (-not $SkipInstall) {
  Set-Content -Path $log -Value "Сборка CPU-сервиса: $(Get-Date -Format o)"
}

function Run([string]$exe, [string[]]$arguments, [string]$title) {
  Add-Content -Path $log -Value "`n=== $title ===" -Encoding UTF8
  & $exe @arguments *>> $log
  $code = $LASTEXITCODE
  if ($code -ne 0) {
    Add-Content -Path $log -Value "ПРОВАЛ: $title (код $code)" -Encoding UTF8
    Write-Host "ПРОВАЛ: $title, см. $log" -ForegroundColor Red
    exit 1
  }
}

if (-not (Test-Path $Python)) {
  Write-Host "Не найден Python 3.12: $Python" -ForegroundColor Red
  exit 1
}

$venv = Join-Path $Work 'venv'
$vpy = Join-Path $venv 'Scripts\python.exe'

if (-not $SkipInstall) {
  if (-not (Test-Path $vpy)) {
    Run $Python @('-m', 'venv', $venv) 'создание venv'
  }

  Run $vpy @('-m', 'pip', 'install', '--upgrade', 'pip', 'wheel', 'setuptools') 'pip, wheel, setuptools'
  Run $vpy @('-m', 'pip', 'install', 'torch==2.6.0', 'torchaudio==2.6.0',
    '--index-url', 'https://download.pytorch.org/whl/cpu') 'PyTorch CPU'
  Run $vpy @('-m', 'pip', 'install',
    'https://github.com/salute-developers/GigaAM/archive/e9bbf2e773eedd217c6f0d3b89b9728c41332b7d.zip',
    'flask') 'GigaAM'
  Run $vpy @('-m', 'pip', 'install',
    'asteroid-filterbanks>=0.4.0', 'einops>=0.8.1', 'huggingface-hub>=0.28.1', 'lightning>=2.4',
    'matplotlib>=3.10.0', 'numba>=0.62', 'opentelemetry-api>=1.34.0',
    'opentelemetry-exporter-otlp>=1.34.0', 'opentelemetry-sdk>=1.34.0',
    'pyannote-core>=6.0.1', 'pyannote-database>=6.1.1', 'pyannote-metrics>=4.0.0',
    'pyannote-pipeline>=4.0.0', 'pyannoteai-sdk>=0.3.0', 'pytorch-metric-learning>=2.8.1',
    'rich>=13.9.4', 'safetensors>=0.5.2', 'torch-audiomentations>=0.12.0',
    'torchcodec==0.7.0', 'torchmetrics>=1.6.1', 'transformers==4.57.6') 'зависимости распознавания'
  Run $vpy @('-m', 'pip', 'install', '--no-deps', 'pyannote.audio==4.0.4', 'av') 'pyannote.audio и av'

  # Зависимости выше могли обновить torch/torchcodec — возвращаем проверенные версии,
  # чтобы CPU- и GPU-сборки отличались только устройством вычислений.
  Run $vpy @('-m', 'pip', 'install', '--force-reinstall', 'torch==2.6.0', 'torchaudio==2.6.0',
    '--index-url', 'https://download.pytorch.org/whl/cpu') 'фиксация PyTorch CPU 2.6.0'
  Run $vpy @('-m', 'pip', 'install', '--force-reinstall', '--no-deps', 'torchcodec==0.7.0') 'фиксация torchcodec 0.7.0'
}

# Проверка импортов через файл: PowerShell 5.1 теряет кавычки в аргументе -c.
$check = Join-Path $Work 'check_imports.py'
@'
import av
import flask
import gigaam
import torch
import torchaudio
import transformers
import pyannote.audio

print("torch", torch.__version__, "cuda", torch.cuda.is_available())
print("torchaudio", torchaudio.__version__)
print("transformers", transformers.__version__)
print("ok")
'@ | Set-Content -Path $check -Encoding UTF8

Run $vpy @($check) 'проверка импортов'

if (-not $SkipInstall) {
  Run $vpy @('-m', 'pip', 'install', 'pyinstaller') 'PyInstaller'
}

Push-Location $root
try {
  Run $vpy @('-m', 'PyInstaller', 'gigaam_service.spec', '--noconfirm', '--clean',
    '--distpath', 'dist-cpu', '--workpath', 'build-cpu') 'PyInstaller'
} finally {
  Pop-Location
}

$built = Join-Path $root 'dist-cpu\gigaam_service'
if (-not (Test-Path $built)) {
  Write-Host 'Сборка не найдена: dist-cpu\gigaam_service' -ForegroundColor Red
  exit 1
}

$sizeMiB = [math]::Round((Get-ChildItem $built -Recurse -File | Measure-Object Length -Sum).Sum / 1MB, 1)
Write-Host "Готово: $built ($sizeMiB МБ)" -ForegroundColor Green
Add-Content -Path $log -Value "`nГотово: $built ($sizeMiB МБ)" -Encoding UTF8
