#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"

PID_FILE="data/server.pid"
if [ -f "${PID_FILE}" ]; then
  PID="$(cat "${PID_FILE}")"
  if [ -n "${PID}" ] && kill -0 "${PID}" >/dev/null 2>&1; then
    kill -TERM "${PID}" >/dev/null 2>&1 || true
    rm -f "${PID_FILE}"
    echo "Citation Checker stopped (PID ${PID})."
    exit 0
  fi
  rm -f "${PID_FILE}"
fi

echo "Citation Checker is not running."
