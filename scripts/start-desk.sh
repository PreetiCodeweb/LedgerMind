#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

sudo pg_ctlcluster 16 main start >/dev/null 2>&1 || true
redis-cli ping >/dev/null 2>&1 || redis-server --daemonize yes --port 6379
if ! mongosh --quiet --eval 'db.runCommand({ ping: 1 })' >/dev/null 2>&1; then
  mkdir -p /tmp/mongodb-data
  mongod --dbpath /tmp/mongodb-data --bind_ip 127.0.0.1 --port 27017 --fork --logpath /tmp/mongod.log >/dev/null
fi

if [ -x api/.venv/bin/uvicorn ]; then
  api/.venv/bin/python ml/train.py >/dev/null || true
  api/.venv/bin/uvicorn api.main:app --host 127.0.0.1 --port 43128 >/tmp/ledgermind-api.log 2>&1 &
fi

env -u DATABASE_URL npm run dev
