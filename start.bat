@echo off
setlocal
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

node scripts\launch.mjs
if errorlevel 1 (
  echo.
  pause
  exit /b 1
)
