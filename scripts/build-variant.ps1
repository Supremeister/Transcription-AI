# Сборка одного варианта установщика (вызывается из publish-release.ps1 параллельно).
#
#   powershell -NoProfile -File scripts\build-variant.ps1 -Variant gpu -OutDir dist-exe\build-gpu

[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][ValidateSet('gpu', 'cpu')][string]$Variant,
  [Parameter(Mandatory = $true)][string]$OutDir,
  [string]$Root = ''
)

$ErrorActionPreference = 'Continue'
$root = if ($Root) { $Root } else { Split-Path -Parent $PSScriptRoot }

$env:BUILD_VARIANT = $Variant
$env:CSC_IDENTITY_AUTO_DISCOVERY = 'false'

Push-Location (Join-Path $root 'electron')
try {
  & npx electron-builder --config electron-builder.config.js --win --x64 --publish never "--config.directories.output=$OutDir"
  exit $LASTEXITCODE
} finally {
  Pop-Location
}
