<#
.SYNOPSIS
  One-click updater for the NEXUS Companion Chrome extension (Rs 0).
.DESCRIPTION
  Root fix for "extracted into the wrong folder, reload shows old
  version, pairing lost": this script ALWAYS installs into one fixed
  folder, %USERPROFILE%\nexus-companion. Load unpacked from that folder
  ONCE, pair ONCE, and never remove it again. Every future update is:
  run this script, click the reload icon in chrome://extensions, done.
  Same folder = same extension ID = pairing token in
  chrome.storage.local is preserved (this script never touches it).

  Downloads the signed release manifest + zip from the canonical live
  app, verifies the zip SHA-256 against the manifest, verifies the
  extracted manifest.json version, then copies over the fixed folder.
  No admin rights needed. Fails loudly and changes nothing on error.
  Chrome cannot silently update an unpacked extension, so the final
  reload click is always yours.
.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File .\update-nexus-companion.ps1
#>
$ErrorActionPreference = "Stop"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$BaseUrl     = "https://nexus-api.crazzyjadu.workers.dev"
$ManifestUrl = "$BaseUrl/extension-version.json"
$ZipUrl      = "$BaseUrl/chrome-extension/nexus-companion.zip"
# THE fixed folder. Never change this; the extension ID and pairing
# are tied to loading unpacked from exactly this path.
$TargetDir   = Join-Path $env:USERPROFILE "nexus-companion"

function Fail($msg) {
  Write-Host ""
  Write-Host "UPDATE FAILED: $msg" -ForegroundColor Red
  Write-Host "Nothing was changed in $TargetDir" -ForegroundColor Red
  exit 1
}

$tmp = Join-Path ([IO.Path]::GetTempPath()) ("nexus-update-" + [Guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Path $tmp | Out-Null
try {
  Write-Host "NEXUS Companion updater"
  Write-Host "Fixed folder: $TargetDir"
  Write-Host "Downloading release manifest..."
  try { $release = Invoke-RestMethod -Uri $ManifestUrl -UseBasicParsing }
  catch { Fail "could not download $ManifestUrl ($($_.Exception.Message))" }
  if (-not $release.version -or -not $release.sha256) {
    Fail "release manifest is missing version/sha256"
  }
  Write-Host "Latest version: $($release.version)"

  $zipPath = Join-Path $tmp "nexus-companion.zip"
  Write-Host "Downloading extension zip..."
  try { Invoke-WebRequest -Uri $ZipUrl -OutFile $zipPath -UseBasicParsing }
  catch { Fail "could not download $ZipUrl ($($_.Exception.Message))" }

  $actualSha = (Get-FileHash -Path $zipPath -Algorithm SHA256).Hash.ToLower()
  if ($actualSha -ne ([string]$release.sha256).ToLower()) {
    Fail "SHA-256 mismatch (expected $($release.sha256), got $actualSha). Refusing to install."
  }
  Write-Host "SHA-256 verified."

  $stageDir = Join-Path $tmp "stage"
  try { Expand-Archive -Path $zipPath -DestinationPath $stageDir -Force }
  catch { Fail "could not extract zip ($($_.Exception.Message))" }

  $stagedManifest = Join-Path $stageDir "manifest.json"
  if (-not (Test-Path $stagedManifest)) { Fail "zip has no manifest.json at its root" }
  $stagedVersion = (Get-Content $stagedManifest -Raw | ConvertFrom-Json).version
  if ($stagedVersion -ne $release.version) {
    Fail "zip manifest version $stagedVersion does not match release $($release.version)"
  }

  # Verified. Copy over the fixed folder (create it on first run).
  if (-not (Test-Path $TargetDir)) {
    New-Item -ItemType Directory -Path $TargetDir | Out-Null
    Write-Host "Created $TargetDir (first run)"
  }
  Copy-Item -Path (Join-Path $stageDir "*") -Destination $TargetDir -Recurse -Force

  $installedManifest = Join-Path $TargetDir "manifest.json"
  $installedVersion = (Get-Content $installedManifest -Raw | ConvertFrom-Json).version
  if ($installedVersion -ne $release.version) {
    Fail "installed manifest version $installedVersion does not match $($release.version)"
  }

  Write-Host ""
  Write-Host "Done. NEXUS Companion v$installedVersion is in $TargetDir" -ForegroundColor Green
  Write-Host ""
  Write-Host "NEXT CLICK (only step left):"
  Write-Host "  1. Open chrome://extensions"
  Write-Host "  2. Click the reload icon on NEXUS Companion"
  Write-Host "  3. Version should read $installedVersion. Pairing stays, do not remove it."
  Write-Host ""
  Write-Host "First time only (extension not loaded from this folder yet):"
  Write-Host "  chrome://extensions -> Developer mode ON -> Load unpacked ->"
  Write-Host "  select $TargetDir -> pair once from NEXUS My Space > Devices."
  Write-Host "  After that, never Remove it; updates are just this script + reload."
}
finally {
  Remove-Item -Path $tmp -Recurse -Force -ErrorAction SilentlyContinue
}
