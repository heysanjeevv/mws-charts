#!/usr/bin/env bash
# MWS Charts (with Market Lab at /lab): http://127.0.0.1:8860  (foreground; Ctrl+C stops everything)
# First run creates .venv and installs requirements.txt; later runs reinstall only when requirements.txt changes.
# Settings: optional .env file next to this script (see .env.example).
set -e
cd "$(dirname "$0")"

if [ ! -x .venv/bin/python ]; then
  PY=""
  for c in python3.13 python3.12 python3.11 python3; do
    if command -v "$c" >/dev/null 2>&1 && "$c" -c 'import sys; sys.exit(0 if sys.version_info >= (3, 11) else 1)'; then PY="$c"; break; fi
  done
  if [ -z "$PY" ]; then echo "MWS Charts needs Python 3.11 or newer (https://www.python.org/downloads/)"; exit 1; fi
  echo "Creating .venv with $PY ..."
  "$PY" -m venv .venv
fi
if [ ! -f .venv/.requirements.ok ] || [ requirements.txt -nt .venv/.requirements.ok ]; then
  echo "Installing Python packages (requirements.txt) ..."
  .venv/bin/python -m pip install -q --upgrade pip
  .venv/bin/python -m pip install -q -r requirements.txt
  touch .venv/.requirements.ok
fi

if [ -f .env ]; then set -a; . ./.env; set +a; fi

echo "MWS Charts: http://${MWS_HOST:-127.0.0.1}:${MWS_PORT:-8860}"
exec .venv/bin/python -m uvicorn server.main:app --host "${MWS_HOST:-127.0.0.1}" --port "${MWS_PORT:-8860}" \
  --log-level warning --timeout-graceful-shutdown 3
