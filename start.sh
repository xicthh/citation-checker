#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1; then
  echo "[ERROR] Node.js is not installed."
  echo "Please install Node.js 22.13 or newer from https://nodejs.org/"
  exit 1
fi

if ! node -e "const [maj,min]=process.versions.node.split('.').map(Number); if(maj<22||(maj===22&&min<13)){process.exit(1);}"; then
  echo "[ERROR] Node.js 22.13 or newer is required."
  echo "Detected version: $(node --version)"
  echo "Please update from https://nodejs.org/"
  exit 1
fi

if [ ! -d "node_modules" ]; then
  echo "First-time setup: installing dependencies..."
  npm install --omit=dev
fi

PORT_NUM="${PORT:-3000}"
URL="http://localhost:${PORT_NUM}"
mkdir -p data

open_browser() {
  if command -v open >/dev/null 2>&1; then
    open "${URL}" >/dev/null 2>&1 || true
  elif command -v xdg-open >/dev/null 2>&1; then
    xdg-open "${URL}" >/dev/null 2>&1 || true
  fi
}

# If already running, just open the browser
if curl -sf "${URL}/api/health" >/dev/null 2>&1; then
  open_browser
  exit 0
fi

# Start server in the background so the terminal can close
nohup npm start > data/server.log 2>&1 &
SERVER_PID=$!
echo "${SERVER_PID}" > data/server.pid

# Wait until /api/health responds before opening the browser
for _ in $(seq 1 50); do
  if curl -sf "${URL}/api/health" >/dev/null 2>&1; then
    echo "Citation Checker running at ${URL} (PID ${SERVER_PID})."
    echo "Run ./stop.sh to stop the server."
    open_browser
    exit 0
  fi
  if ! kill -0 "${SERVER_PID}" >/dev/null 2>&1; then
    echo "[ERROR] Citation Checker failed to start. Check data/server.log."
    exit 1
  fi
  sleep 0.3
done

echo "Server is still starting — open ${URL} in a moment (logs: data/server.log)."
open_browser
