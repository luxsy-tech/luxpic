# LuxPic signiert bauen und update-feed/ vorbereiten.
#
# Aufruf:  powershell -File scripts/build-release.ps1 [Version] [Basis-URL]
#   z.B.:  powershell -File scripts/build-release.ps1 0.2.0 "https://mein-server/luxpic"
#
# Ohne Parameter wird nur gebaut (danach kann das Manifest-Script laufen).
param(
  [string]$Version = "",
  [string]$BaseUrl = ""
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot

# Privater Signaturschlüssel für den Build (Pfad oder Inhalt)
$env:TAURI_SIGNING_PRIVATE_KEY = Join-Path $root "src-tauri\keys\luxpic-private.key"
Write-Host "Signaturschlüssel: $env:TAURI_SIGNING_PRIVATE_KEY"

Push-Location $root
try {
  npm run tauri build
  if ($LASTEXITCODE -ne 0) { throw "Build fehlgeschlagen" }

  if ($Version -and $BaseUrl) {
    node (Join-Path $root "scripts\make-update-manifest.mjs") $Version $BaseUrl
    if ($LASTEXITCODE -ne 0) { throw "Manifest-Erzeugung fehlgeschlagen" }
  } else {
    Write-Host ""
    Write-Host "Build fertig. Für ein Update-Feed:"
    Write-Host "  node scripts/make-update-manifest.mjs <version> <basis-url> [hinweise]"
  }
} finally {
  Pop-Location
}
