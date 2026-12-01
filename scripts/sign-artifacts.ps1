# Подпись артефактов (установщики и тестер).
#
#   powershell -NoProfile -File scripts\sign-artifacts.ps1 -Pfx C:\keys\transcriptor.pfx
#   powershell -NoProfile -File scripts\sign-artifacts.ps1 -Thumbprint <отпечаток>   # сертификат из хранилища
#
# Зачем: Windows Smart App Control и SmartScreen блокируют или предупреждают
# о неподписанных exe. Подпись даёт издателя и снимает предупреждение SmartScreen;
# для Smart App Control подпись необходима, но окончательное решение остаётся
# за облачной репутацией Microsoft.
#
# Пароль PFX передаётся переменной окружения SIGN_PFX_PASSWORD, чтобы не светить
# его в истории команд.

[CmdletBinding()]
param(
  [string]$Pfx = '',
  [string]$Thumbprint = '',
  [string]$TimestampUrl = 'http://timestamp.digicert.com',
  [string]$Root = ''
)

$ErrorActionPreference = 'Stop'
$root = if ($Root) { $Root } else { Split-Path -Parent $PSScriptRoot }
Set-Location $root

if (-not $Pfx -and -not $Thumbprint) {
  Write-Host 'Укажите -Pfx <файл.pfx> или -Thumbprint <отпечаток сертификата>.' -ForegroundColor Red
  exit 1
}

# signtool входит в Windows SDK; ищем в стандартных местах.
$signtool = Get-ChildItem 'C:\Program Files (x86)\Windows Kits\10\bin' -Recurse -Filter 'signtool.exe' -ErrorAction SilentlyContinue |
  Where-Object { $_.FullName -match 'x64' } |
  Sort-Object FullName -Descending |
  Select-Object -First 1 -ExpandProperty FullName

if (-not $signtool) {
  Write-Host 'Не найден signtool.exe. Установите Windows SDK (Windows App Certification Kit / Signing Tools).' -ForegroundColor Red
  exit 1
}
Write-Host "signtool: $signtool" -ForegroundColor DarkGray

$files = @()
$files += Get-ChildItem (Join-Path $root 'dist-exe') -Filter '*.exe' -ErrorAction SilentlyContinue
$tester = Join-Path $root 'tester\Transcriptor-Tester.exe'
if (Test-Path $tester) { $files += Get-Item $tester }
if (-not $files) { Write-Host 'Нечего подписывать: нет exe в dist-exe.' -ForegroundColor Red; exit 1 }

foreach ($file in $files) {
  $signArgs = @('sign', '/fd', 'sha256', '/td', 'sha256', '/tr', $TimestampUrl)
  if ($Pfx) {
    $password = $env:SIGN_PFX_PASSWORD
    if (-not $password) { Write-Host 'Задайте SIGN_PFX_PASSWORD для PFX.' -ForegroundColor Red; exit 1 }
    $signArgs += @('/f', (Resolve-Path $Pfx).Path, '/p', $password)
  } else {
    $signArgs += @('/sha1', $Thumbprint)
  }
  $signArgs += $file.FullName

  Write-Host ("Подписываем {0}..." -f $file.Name) -ForegroundColor Cyan
  & $signtool @signArgs
  if ($LASTEXITCODE -ne 0) { Write-Host "Ошибка подписи: $($file.Name)" -ForegroundColor Red; exit 1 }

  & $signtool verify /pa /q $file.FullName
  if ($LASTEXITCODE -ne 0) { Write-Host "Подпись не прошла проверку: $($file.Name)" -ForegroundColor Red; exit 1 }
}

Write-Host 'Готово: подписи проверены.' -ForegroundColor Green
