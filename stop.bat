@echo off
setlocal
cd /d "%~dp0"

node scripts\stop.mjs
timeout /t 2 /nobreak >nul
