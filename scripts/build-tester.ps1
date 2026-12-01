# Сборка тестера (маленькое окно «какая версия мне подойдёт»).
#
#   powershell -NoProfile -File scripts\build-tester.ps1
#
# Нужен только встроенный компилятор .NET Framework (есть на Windows 10/11).
# Результат: tester\Transcriptor-Tester.exe (~80 КБ)

[CmdletBinding()]
param(
  [string]$Csc = 'C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe'
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$source = Join-Path $root 'tester\TranscriptorTester.cs'
$output = Join-Path $root 'tester\Transcriptor-Tester.exe'
$icon = Join-Path $root 'electron\resources\icon.ico'

if (-not (Test-Path $Csc)) { throw "Не найден компилятор: $Csc" }
if (-not (Test-Path $source)) { throw "Не найден исходник: $source" }

$args = @(
  '/nologo', '/target:winexe', '/codepage:65001', "/out:$output",
  '/r:System.dll', '/r:System.Windows.Forms.dll', '/r:System.Drawing.dll',
  '/r:System.Management.dll', '/r:System.Web.Extensions.dll'
)
if (Test-Path $icon) { $args += "/win32icon:$icon" }
$args += $source

& $Csc @args
if ($LASTEXITCODE -ne 0) { throw "Компиляция завершилась с кодом $LASTEXITCODE" }

$sizeKb = [math]::Round((Get-Item $output).Length / 1KB, 0)
Write-Host "Готово: $output ($sizeKb КБ)" -ForegroundColor Green
