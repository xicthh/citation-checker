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

echo ""
echo "Starting Citation Checker at ${URL}"
echo "Press Ctrl+C to stop the server."
echo ""

(
  sleep 2
  if command -v open >/dev/null 2>&1; then
    open "${URL}" >/dev/null 2>&1 || true
  elif command -v xdg-open >/dev/null 2>&1; then
    xdg-open "${URL}" >/dev/null 2>&1 || true
  fi
) &

exec npm start
