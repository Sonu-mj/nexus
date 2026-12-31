@echo off
rem NEXUS Companion one-click updater (Rs 0). Double-click me.
rem Installs into the fixed folder %USERPROFILE%\nexus-companion so the
rem extension ID and pairing survive every update. No admin needed.
setlocal
set "PS1=%~dp0update-nexus-companion.ps1"
if exist "%PS1%" goto run
rem Downloaded alone: fetch the updater script from the canonical app.
set "PS1=%TEMP%\update-nexus-companion.ps1"
echo Downloading updater script...
powershell -NoProfile -ExecutionPolicy Bypass -Command "[Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12; Invoke-WebRequest -Uri 'https://nexus-api.crazzyjadu.workers.dev/chrome-extension/update-nexus-companion.ps1' -OutFile '%PS1%' -UseBasicParsing"
if errorlevel 1 (
  echo UPDATE FAILED: could not download the updater script. Nothing was changed.
  pause
  exit /b 1
)
:run
powershell -NoProfile -ExecutionPolicy Bypass -File "%PS1%"
if errorlevel 1 (
  echo.
  echo Updater reported a failure above. Nothing was changed.
  pause
  exit /b 1
)
echo.
pause
endlocal
