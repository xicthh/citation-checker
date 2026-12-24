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

exec node scripts/launch.mjs
