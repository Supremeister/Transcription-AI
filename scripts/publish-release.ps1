# Публикация релиза Транскрибатора: две сборки (GPU и CPU) + тестер.
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\publish-release.ps1
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\publish-release.ps1 -Draft -Notes "исправлено X"
#
# Требуется: gh CLI с правами repo, собранные сервисы dist\gigaam_service (GPU)
# и dist-cpu\gigaam_service (CPU), собранный тестер tester\Transcriptor-Tester.exe.
#
# Что делает:
#   1. собирает frontend;
#   2. собирает два установщика: GPU (канал latest) и CPU (канал cpu);
#   3. проверяет каждый файл на лимит GitHub — 2048 МБ;
#   4. кладёт копии с постоянными именами и variants.json для тестера;
#   5. создаёт релиз vX.Y.Z со всеми файлами.

[CmdletBinding()]
param(
  [switch]$Draft,
  [string]$Notes = '',
  [int]$MaxMiB = 2048,
  [switch]$SkipFrontend
)

$ErrorActionPreference = 'Continue'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

function Fail([string]$message) {
  Write-Host "ОШИБКА: $message" -ForegroundColor Red
  exit 1
}

function Assert-Service([string]$path, [string]$name) {
  $exe = Join-Path $path 'gigaam_service.exe'
  if (-not (Test-Path $exe)) {
    Fail ("не найден $exe.`nСоберите сервис: $name")
  }
  $sizeMiB = [math]::Round((Get-ChildItem $path -Recurse -File | Measure-Object Length -Sum).Sum / 1MB, 1)
  if ($sizeMiB -lt 200) {
    Fail "папка $path весит $sizeMiB МБ — это заглушка или неполная сборка"
  }
  Write-Host ("Сервис {0}: {1} МБ" -f (Split-Path $path -Leaf), $sizeMiB) -ForegroundColor DarkGray
  return $sizeMiB
}

# --- 1. Проверки ------------------------------------------------------------
if (-not (Get-Command gh -ErrorAction SilentlyContinue)) { Fail 'не установлен gh CLI' }
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { Fail 'не установлен Node.js' }
& gh auth status 2>&1 | Out-Null
if ($LASTEXITCODE -ne 0) { Fail 'gh CLI не авторизован: выполните gh auth login' }
$env:GH_TOKEN = (& gh auth token).Trim()

$tester = Join-Path $root 'tester\Transcriptor-Tester.exe'
if (-not (Test-Path $tester)) {
  Fail "не найден $tester. Соберите: powershell -NoProfile -File scripts\build-tester.ps1"
}

$gpuSize = Assert-Service (Join-Path $root 'dist\gigaam_service') 'python -m PyInstaller gigaam_service.spec'
$cpuSize = Assert-Service (Join-Path $root 'dist-cpu\gigaam_service') 'powershell -File scripts\build-cpu-service.ps1'

$pkg = Get-Content (Join-Path $root 'electron\package.json') -Raw | ConvertFrom-Json
$version = $pkg.version
$tag = "v$version"
Write-Host "Версия: $version" -ForegroundColor Cyan

# --- 2. Frontend ------------------------------------------------------------
if (-not $SkipFrontend) {
  Write-Host 'Собираем frontend...' -ForegroundColor Cyan
  & npm run build --prefix frontend | Out-Host
  if ($LASTEXITCODE -ne 0) { Fail 'сборка frontend завершилась с ошибкой' }
}

# --- 3. Два установщика (параллельно, в отдельных папках) -------------------
$env:CSC_IDENTITY_AUTO_DISCOVERY = 'false'
$builds = @(
  @{ variant = 'gpu'; name = 'Transcriptor-GPU-Setup'; yml = 'latest.yml' },
  @{ variant = 'cpu'; name = 'Transcriptor-CPU-Setup'; yml = 'cpu.yml' }
)

$helper = Join-Path $root 'scripts\build-variant.ps1'
$buildJobs = @()
foreach ($build in $builds) {
  $outDir = Join-Path (Join-Path $root 'dist-exe') ("build-" + $build.variant)
  if (Test-Path $outDir) { Remove-Item $outDir -Recurse -Force }
  Write-Host ("Собираем {0}..." -f $build.variant.ToUpper()) -ForegroundColor Cyan
  $proc = Start-Process powershell -PassThru -WindowStyle Hidden -ArgumentList @(
    '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $helper,
    '-Variant', $build.variant, '-OutDir', $outDir, '-Root', $root
  )
  $buildJobs += [pscustomobject]@{ Build = $build; Proc = $proc; OutDir = $outDir }
}

foreach ($job in $buildJobs) {
  $job.Proc.WaitForExit()
  if ($job.Proc.ExitCode -ne 0) {
    Fail "electron-builder ($($job.Build.variant)) завершился с ошибкой (код $($job.Proc.ExitCode))"
  }
  Get-ChildItem $job.OutDir -File -ErrorAction SilentlyContinue |
    Where-Object { $_.Name -match '^Transcriptor-(GPU|CPU)-Setup\.exe(\.blockmap)?$|^(latest|cpu)\.yml$' } |
    Copy-Item -Destination (Join-Path $root 'dist-exe') -Force
  Remove-Item $job.OutDir -Recurse -Force -ErrorAction SilentlyContinue
}

# --- 4. Файлы и лимит размера ----------------------------------------------
$out = Join-Path $root 'dist-exe'
$assets = @()
$sizes = @{}

foreach ($build in $builds) {
  $setup = Join-Path $out ("{0}.exe" -f $build.name)
  $blockmap = "$setup.blockmap"
  $yml = Join-Path $out $build.yml
  foreach ($file in @($setup, $blockmap, $yml)) {
    if (-not (Test-Path $file)) { Fail "не найден результат сборки: $file" }
  }
  $sizeMiB = [math]::Round((Get-Item $setup).Length / 1MB, 1)
  $sizes[$build.variant] = $sizeMiB
  Write-Host ("{0}: {1} МБ" -f $build.variant.ToUpper(), $sizeMiB) -ForegroundColor Cyan
  if ($sizeMiB -gt $MaxMiB) {
    Fail ("установщик {0} больше лимита GitHub ({1} МБ > {2} МБ).`n" +
      "Для GPU: уменьшить сборку сервиса или вынести файл на внешний хостинг." -f $build.variant, $sizeMiB, $MaxMiB)
  }
  $assets += $setup
  $assets += $blockmap
  $assets += $yml
}

# --- 5. Постоянные имена и манифест для тестера -----------------------------
$unsigned = @()
foreach ($build in $builds) {
  $setup = Join-Path $out ("{0}.exe" -f $build.name)
  $sig = Get-AuthenticodeSignature $setup
  if ($sig.Status -ne 'Valid') { $unsigned += $build.variant }
}
if ($unsigned.Count -gt 0) {
  Write-Host ("ВНИМАНИЕ: без подписи ({0}). Smart App Control на части компьютеров заблокирует запуск, SmartScreen покажет неизвестного издателя." -f ($unsigned -join ', ')) -ForegroundColor Yellow
  Write-Host 'Подпись: задайте CSC_LINK и CSC_KEY_PASSWORD перед сборкой (electron-builder подпишет установщики), тестер — scripts\sign-artifacts.ps1.' -ForegroundColor Yellow
}

$stable = @{}
foreach ($build in $builds) {
  # Имя установщика постоянное (без версии), поэтому отдельные копии не нужны.
  $stable[$build.variant] = Join-Path $out ("{0}.exe" -f $build.name)
}

$baseUrl = 'https://github.com/Supremeister/Transcription-AI-releases/releases/latest/download'
$manifest = [ordered]@{
  version = $version
  variants = [ordered]@{}
}
foreach ($build in $builds) {
  $file = $stable[$build.variant]
  $hash = (Get-FileHash $file -Algorithm SHA256).Hash.ToLower()
  $manifest.variants[$build.variant] = [ordered]@{
    title = if ($build.variant -eq 'gpu') { 'Версия с GPU (NVIDIA)' } else { 'Версия для процессора' }
    url = "$baseUrl/$(Split-Path $file -Leaf)"
    size = (Get-Item $file).Length
    sha256 = $hash
  }
}
$manifestPath = Join-Path $out 'variants.json'
$json = $manifest | ConvertTo-Json -Depth 5
[System.IO.File]::WriteAllText($manifestPath, $json, (New-Object System.Text.UTF8Encoding($false)))
$assets += $manifestPath

# --- 6. Релиз ---------------------------------------------------------------
if ($Notes -eq '') { $Notes = "Версия $version" }
$notesFile = Join-Path $env:TEMP "transcriptor-release-$version.md"
$notesText = @"
Версия $version.

**Как скачать:** запустите [тестер]($baseUrl/Transcriptor-Tester.exe) — он проверит видеокарту и предложит подходящую сборку.

| Сборка | Для кого | Размер |
|--------|----------|--------|
| GPU | есть NVIDIA GeForce, быстрее в 5–10 раз | $($sizes['gpu']) МБ |
| CPU | любая машина, без видеокарты | $($sizes['cpu']) МБ |

$Notes
"@
[System.IO.File]::WriteAllText($notesFile, $notesText, (New-Object System.Text.UTF8Encoding($false)))

$tagArgs = @('release', 'create', $tag, '--title', "Транскрибатор $version", '--notes-file', $notesFile)
$commit = (& git rev-parse HEAD).Trim()
$tagArgs += @('--repo', 'Supremeister/Transcription-AI-releases')
if ($Draft) { $tagArgs += '--draft' }

# Сначала мелкие файлы: обрыв на гигабайтах не должен ломать создание релиза.
$smallAssets = @()
foreach ($build in $builds) {
  $smallAssets += (Join-Path $out ("{0}.exe.blockmap" -f $build.name))
  $smallAssets += (Join-Path $out $build.yml)
}
$smallAssets += $manifestPath
$smallAssets += $tester

Write-Host "Создаём релиз $tag..." -ForegroundColor Cyan
& gh @tagArgs @smallAssets | Out-Host
if ($LASTEXITCODE -ne 0) { Fail 'gh release create завершился с ошибкой' }

function Upload-Asset([string]$file, [int]$attempts = 5) {
  for ($i = 1; $i -le $attempts; $i++) {
    & gh release upload $tag $file --clobber -R Supremeister/Transcription-AI-releases | Out-Host
    if ($LASTEXITCODE -eq 0) { return }
    Write-Host ("Загрузка не удалась ({0}), попытка {1} из {2}" -f (Split-Path $file -Leaf), $i, $attempts) -ForegroundColor Yellow
    Start-Sleep -Seconds (15 * $i)
  }
  Fail "не удалось загрузить $(Split-Path $file -Leaf)"
}

foreach ($file in $assets) {
  if ($smallAssets -contains $file) { continue }
  Write-Host ("Загружаем {0}..." -f (Split-Path $file -Leaf)) -ForegroundColor Cyan
  Upload-Asset $file
}

Write-Host ''
Write-Host 'Готово.' -ForegroundColor Green
Write-Host "Страница: https://github.com/Supremeister/Transcription-AI-releases/releases/tag/$tag"
Write-Host "Тестер:   $baseUrl/Transcriptor-Tester.exe"
Write-Host "GPU:      $baseUrl/Transcriptor-GPU-Setup.exe ($($sizes['gpu']) МБ)"
Write-Host "CPU:      $baseUrl/Transcriptor-CPU-Setup.exe ($($sizes['cpu']) МБ)"
