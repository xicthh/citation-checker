@echo off
setlocal EnableDelayedExpansion
title Citation Checker

cd /d "%~dp0"

set "SILENT=0"
if /I "%~1"=="--silent" set "SILENT=1"

where node >nul 2>nul
if errorlevel 1 (
  if "%SILENT%"=="1" (
    powershell -NoProfile -Command "Add-Type -AssemblyName PresentationFramework; [System.Windows.MessageBox]::Show('Node.js 22.13+ is required. Please install it from https://nodejs.org/', 'Citation Checker')"
  ) else (
    echo [ERROR] Node.js is not installed.
    echo Please install Node.js 22.13 or newer from https://nodejs.org/
    pause
  )
  exit /b 1
)

node -e "const [maj,min]=process.versions.node.split('.').map(Number); if(maj<22||(maj===22&&min<13)){process.exit(1);}"
if errorlevel 1 (
  if "%SILENT%"=="1" (
    powershell -NoProfile -Command "Add-Type -AssemblyName PresentationFramework; [System.Windows.MessageBox]::Show('Node.js 22.13 or newer is required. Please update from https://nodejs.org/', 'Citation Checker')"
  ) else (
    echo [ERROR] Node.js 22.13 or newer is required.
    node --version
    echo Please update from https://nodejs.org/
    pause
  )
  exit /b 1
)

if not exist "node_modules" (
  echo First-time setup: installing dependencies...
  call npm install --omit=dev
  if errorlevel 1 (
    if "%SILENT%"=="1" (
      powershell -NoProfile -Command "Add-Type -AssemblyName PresentationFramework; [System.Windows.MessageBox]::Show('Failed to install dependencies. Run start.bat to see details.', 'Citation Checker')"
    ) else (
      echo [ERROR] Failed to install dependencies.
      pause
    )
    exit /b 1
  )
)

set "PORT_NUM=3000"
if defined PORT set "PORT_NUM=%PORT%"

if not exist "data" mkdir "data"

:: If already running, just open the browser
powershell -NoProfile -Command "try { Invoke-WebRequest -Uri 'http://localhost:%PORT_NUM%/api/health' -UseBasicParsing -TimeoutSec 1 | Out-Null; exit 0 } catch { exit 1 }"
if not errorlevel 1 (
  start "" "http://localhost:%PORT_NUM%"
  exit /b 0
)

:: Poll /api/health in the background and open the browser only once the server is ready
start "" /b powershell -NoProfile -WindowStyle Hidden -Command "for ($i=0; $i -lt 60; $i++) { try { $r = Invoke-WebRequest -Uri 'http://localhost:%PORT_NUM%/api/health' -UseBasicParsing -TimeoutSec 1; if ($r.StatusCode -eq 200) { Start-Process 'http://localhost:%PORT_NUM%'; exit 0 } } catch {}; Start-Sleep -Milliseconds 300 }"

if "%SILENT%"=="0" (
  echo.
  echo Starting Citation Checker at http://localhost:%PORT_NUM%
  echo Tip: double-click start.vbs instead to run without this window.
  echo Press Ctrl+C (or run stop.bat) to stop the server.
  echo.
  call npm start
  if errorlevel 1 (
    echo.
    echo [ERROR] Citation Checker exited with an error.
    pause
  )
) else (
  call npm start > "data\server.log" 2>&1
)
