@echo off
setlocal EnableDelayedExpansion
title Citation Checker

cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js is not installed.
  echo Please install Node.js 22.13 or newer from https://nodejs.org/
  echo.
  pause
  exit /b 1
)

node -e "const [maj,min]=process.versions.node.split('.').map(Number); if(maj<22||(maj===22&&min<13)){process.exit(1);}"
if errorlevel 1 (
  echo [ERROR] Node.js 22.13 or newer is required.
  echo Detected version:
  node --version
  echo Please update from https://nodejs.org/
  echo.
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo First-time setup: installing dependencies...
  call npm install --omit=dev
  if errorlevel 1 (
    echo [ERROR] Failed to install dependencies.
    echo.
    pause
    exit /b 1
  )
)

set "PORT_NUM=3000"
if defined PORT set "PORT_NUM=%PORT%"

echo.
echo Starting Citation Checker at http://localhost:%PORT_NUM%
echo Press Ctrl+C in this window to stop the server.
echo.

start "" /b cmd /c "timeout /t 2 /nobreak >nul & start http://localhost:%PORT_NUM%"

call npm start
if errorlevel 1 (
  echo.
  echo [ERROR] Citation Checker exited with an error.
  pause
)
