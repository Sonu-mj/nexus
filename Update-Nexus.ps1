<#
.SYNOPSIS
  Verified local updater for the NEXUS Companion Chrome extension (Rs 0).
.DESCRIPTION
  Optional, user-run only. Never downloads or executes an unverified
  script. Fetches the signed release manifest + zip from the authorized
  GitHub Pages channel, verifies ECDSA signature against the locally
  pinned public key below, verifies SHA-256, rejects unexpected files
  and unsafe archive paths, shows changes + permission differences,
  pauses/reconciles browser jobs (optional admin token prompt), stages
  verified files, preserves the previous version, updates the existing
  extension directory in place (same identity/profile/pairing), then
  asks for an explicit Chrome reload and verifies heartbeat after it.
  Rollback restores code files only; credentials in chrome.storage.local
  are never touched and revoked credentials are never restored.
  Chrome cannot silently update an unpacked extension: this script does
  not claim otherwise. The reload click is always yours.
.EXAMPLE
  .\Update-Nexus.ps1 -ExtensionDir "$env:USERPROFILE\Downloads\nexus-extension-ready"
  .\Update-Nexus.ps1 -ExtensionDir <dir> -Rollback
#>
param(
  [Parameter(Mandatory = $true)][string]$ExtensionDir,
  [switch]$Rollback,
  [switch]$Yes
)
$ErrorActionPreference = "Stop"
$ManifestUrl = "https://sonu-mj.github.io/nexus/extension-version.json"
$ApiBase = "https://nexus-api.crazzyjadu.workers.dev"
$ExpectedFiles = @("manifest.json","background.js","popup.html","popup.js","README.md")
# Locally pinned release public key (ECDSA P-256). A release signed by
# any other key is rejected, even from the right origin.
$PinnedPublicKeyPem = @"
-----BEGIN PUBLIC KEY-----
MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEDjj/3MgRH3eIBSZ6Jvyyp9vNUhEQ
g3tev/glEUi9KpFmd+CTKl3fmqUsr7T6PIQIFsHib3DQJB1FRJ02BzlCfQ==
-----END PUBLIC KEY-----
"@
$ExtensionDir = (Resolve-Path $ExtensionDir).Path
$Parent = Split-Path $ExtensionDir -Parent
$JournalPath = Join-Path $Parent ".nexus-update-journal.json"
$BackupDir = Join-Path $Parent ".nexus-extension-backup"
$StageDir = Join-Path $Parent ".nexus-extension-stage"

function Read-Journal { if (Test-Path $JournalPath) { Get-Content $JournalPath -Raw | ConvertFrom-Json } else { $null } }
function Write-Journal($j) { $j | ConvertTo-Json -Depth 5 | Set-Content $JournalPath -Encoding utf8 }
function Confirm-Step($msg) {
  if ($Yes) { return $true }
  $a = Read-Host "$msg [y/N]"; return ($a -eq "y" -or $a -eq "Y")
}
function Get-InstalledVersion {
  $m = Join-Path $ExtensionDir "manifest.json"
  if (Test-Path $m) { (Get-Content $m -Raw | ConvertFrom-Json).version } else { "none" }
}

# --- Interrupted update recovery (journal from a previous run) ---
$journal = Read-Journal
if ($journal -and $journal.stage -in @("copying","staged") -and -not $Rollback) {
  Write-Host "Interrupted update detected (stage: $($journal.stage), from v$($journal.fromVersion) to v$($journal.toVersion))."
  Write-Host "Previous version is preserved at $BackupDir. Pairing was not touched."
  if (Confirm-Step "Roll back to the preserved previous version now?") { $Rollback = $true }
  else { Write-Host "Continuing will re-verify and complete the update from a fresh download." }
}

if ($Rollback) {
  if (-not (Test-Path (Join-Path $BackupDir "manifest.json"))) { throw "No preserved previous version to roll back to." }
  $backupVersion = (Get-Content (Join-Path $BackupDir "manifest.json") -Raw | ConvertFrom-Json).version
  Write-Host "Rolling back code files to v$backupVersion (credentials in chrome.storage.local untouched; revoked credentials stay revoked)."
  if (-not (Confirm-Step "Restore v$backupVersion into $ExtensionDir ?")) { return }
  foreach ($f in $ExpectedFiles) {
    $src = Join-Path $BackupDir $f
    if (Test-Path $src) { Copy-Item $src (Join-Path $ExtensionDir $f) -Force }
  }
  Write-Journal @{ stage = "rolled-back"; toVersion = $backupVersion; at = (Get-Date).ToUniversalTime().ToString("o") }
  Write-Host "Done. Open chrome://extensions and click reload on NEXUS Companion, then check the popup version + heartbeat."
  return
}

# --- 1. Fetch signed release metadata from the authorized channel ---
Write-Host "Installed: v$(Get-InstalledVersion) at $ExtensionDir"
$manifest = Invoke-RestMethod -Uri "$ManifestUrl?t=$([DateTimeOffset]::UtcNow.ToUnixTimeSeconds())"
if ($manifest.version -notmatch '^\d+\.\d+\.\d+$') { throw "Bad release version." }
$dl = [Uri]$manifest.downloadUrl
if ($dl.Scheme -ne "https" -or $dl.Host -ne "sonu-mj.github.io") { throw "Untrusted release origin: $($manifest.downloadUrl)" }
if ($manifest.sha256 -notmatch '^[0-9a-f]{64}$' -or -not $manifest.signature) { throw "Release is unsigned: refusing." }

# --- 2. Verify signature against pinned public key ---
$canonical = @("nexus-extension-release", $manifest.version, $manifest.sha256,
  (($manifest.files | Sort-Object) -join ","),
  (($manifest.permissions | Sort-Object) -join ","),
  (($manifest.optionalPermissions | Sort-Object) -join ","),
  $manifest.downloadUrl) -join "`n"
$ecdsa = [System.Security.Cryptography.ECDsa]::Create()
$ecdsa.ImportFromPem($PinnedPublicKeyPem)
$sigBytes = [Convert]::FromBase64String($manifest.signature)
$dataBytes = [Text.Encoding]::UTF8.GetBytes($canonical)
$ok = $ecdsa.VerifyData($dataBytes, $sigBytes,
  [System.Security.Cryptography.HashAlgorithmName]::SHA256,
  [System.Security.Cryptography.DSASignatureFormat]::IeeeP1363FixedFieldConcatenation)
if (-not $ok) { throw "Signature invalid: untrusted release rejected." }
Write-Host "Signature verified against pinned public key. Latest: v$($manifest.version)"
if ($manifest.notes) { Write-Host "Changes: $($manifest.notes)" }

# --- 3. Download zip, verify SHA-256 + archive contents ---
$zipPath = Join-Path $env:TEMP "nexus-companion-$($manifest.version).zip"
Invoke-WebRequest -Uri $manifest.downloadUrl -OutFile $zipPath
$hash = (Get-FileHash $zipPath -Algorithm SHA256).Hash.ToLower()
if ($hash -ne $manifest.sha256) { throw "SHA-256 mismatch: tampered or corrupted release rejected." }
Write-Host "SHA-256 verified."
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [System.IO.Compression.ZipFile]::OpenRead($zipPath)
try {
  $entries = @($zip.Entries | ForEach-Object { $_.FullName.Replace("\","/") })
  foreach ($e in $entries) {
    if ($e.StartsWith("/") -or $e -match '^[a-zA-Z]:' -or ($e.Split("/") -contains "..")) {
      throw "Unsafe archive path rejected: $e" }
    if ($ExpectedFiles -notcontains $e) { throw "Unexpected file in release rejected: $e" }
  }
  foreach ($f in $ExpectedFiles) { if ($entries -notcontains $f) { throw "Release missing file: $f" } }
} finally { $zip.Dispose() }

# --- 4. Stage, show permission differences before installing ---
if (Test-Path $StageDir) { Remove-Item $StageDir -Recurse -Force }
Expand-Archive $zipPath -DestinationPath $StageDir -Force
$installed = Get-Content (Join-Path $ExtensionDir "manifest.json") -Raw | ConvertFrom-Json
$next = Get-Content (Join-Path $StageDir "manifest.json") -Raw | ConvertFrom-Json
if ($next.version -ne $manifest.version) { throw "Staged version does not match signed manifest." }
$allPerms = { param($m) @($m.permissions) + @($m.optional_permissions) + @($m.host_permissions) + @($m.optional_host_permissions) }
$added = @(& $allPerms $next | Where-Object { (& $allPerms $installed) -notcontains $_ })
$removed = @(& $allPerms $installed | Where-Object { (& $allPerms $next) -notcontains $_ })
Write-Host "Permission changes: added=[$($added -join ', ')] removed=[$($removed -join ', ')]"
Write-Host "Optional permissions are requested only from your explicit popup click, never silently."
if (-not (Confirm-Step "Install v$($manifest.version) into the existing extension directory?")) { return }

# --- 5. Pause + reconcile active browser jobs (no duplicates) ---
$adminToken = $null
if (Confirm-Step "Pause NEXUS browser jobs via API first? (asks for admin token, never stored)") {
  $secure = Read-Host "Admin token" -AsSecureString
  $adminToken = [Runtime.InteropServices.Marshal]::PtrToStringAuto(
    [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure))
  $headers = @{ Authorization = "Bearer $adminToken" }
  $pause = Invoke-RestMethod -Method Post -Uri "$ApiBase/api/devices/maintenance" `
    -Headers $headers -ContentType "application/json" -Body '{"paused":true}'
  Write-Host "Jobs paused. Active claimed: $($pause.activeJobs.Count), queued: $($pause.queuedJobs)."
  Write-Host "Claimed consequential jobs reconcile as uncertain and are never duplicated."
} else {
  Write-Host "Skipping API pause: make sure no browser job is running (dashboard Pause Jobs button also works)."
  if (-not (Confirm-Step "Continue with update?")) { return }
}

# --- 6. Preserve previous version, update in place, journal each step ---
$fromVersion = Get-InstalledVersion
Write-Journal @{ stage = "staged"; fromVersion = $fromVersion; toVersion = $manifest.version;
  backupVersion = $fromVersion; at = (Get-Date).ToUniversalTime().ToString("o") }
if (Test-Path $BackupDir) { Remove-Item $BackupDir -Recurse -Force }
New-Item -ItemType Directory $BackupDir | Out-Null
foreach ($f in $ExpectedFiles) {
  $src = Join-Path $ExtensionDir $f
  if (Test-Path $src) { Copy-Item $src (Join-Path $BackupDir $f) -Force }
}
Write-Journal @{ stage = "copying"; fromVersion = $fromVersion; toVersion = $manifest.version;
  backupVersion = $fromVersion; at = (Get-Date).ToUniversalTime().ToString("o") }
foreach ($f in $ExpectedFiles) {
  Copy-Item (Join-Path $StageDir $f) (Join-Path $ExtensionDir $f) -Force
}
Write-Journal @{ stage = "awaiting-reload"; fromVersion = $fromVersion; toVersion = $manifest.version;
  backupVersion = $fromVersion; at = (Get-Date).ToUniversalTime().ToString("o") }
Write-Host "Files updated in place (same directory, same extension identity, pairing untouched)."

# --- 7. Explicit Chrome reload + verification ---
Write-Host "Now: open chrome://extensions and click the reload icon on NEXUS Companion."
if (-not (Confirm-Step "Reloaded? Verify pairing + heartbeat now?")) {
  Write-Host "Journal kept at awaiting-reload. Re-run this script to verify, or -Rollback to restore v$fromVersion."
  return
}
if ($adminToken) {
  $headers = @{ Authorization = "Bearer $adminToken" }
  Invoke-RestMethod -Method Post -Uri "$ApiBase/api/devices/maintenance" `
    -Headers $headers -ContentType "application/json" -Body '{"paused":false}' | Out-Null
  Start-Sleep -Seconds 35
  $devices = Invoke-RestMethod -Uri "$ApiBase/api/devices" -Headers $headers
  $dev = $devices.devices | Where-Object { $_.extensionVersion -eq $manifest.version -and $_.online } | Select-Object -First 1
  if ($dev) {
    Write-Host "Verified: device $($dev.id) online on v$($manifest.version), protocol v$($dev.protocolVersion), pairing survived."
    Write-Journal @{ stage = "verified"; fromVersion = $fromVersion; toVersion = $manifest.version;
      backupVersion = $fromVersion; at = (Get-Date).ToUniversalTime().ToString("o") }
  } else {
    Write-Host "Not verified yet: open the extension popup, tap Save pairing + heartbeat, check dashboard Devices."
    Write-Host "Rollback stays available: .\Update-Nexus.ps1 -ExtensionDir `"$ExtensionDir`" -Rollback"
  }
  $adminToken = $null
} else {
  Write-Host "Check the popup shows v$($manifest.version) and dashboard Devices shows ONLINE. Resume jobs from the dashboard if you paused them."
}
Write-Host "Update finished. No silent auto-update was claimed or performed; the reload was explicit."
