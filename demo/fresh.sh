#!/usr/bin/env bash
# Fresh demo instance: stop, wipe sessions/board, start, seed.
set -euo pipefail
cd "$(dirname "$0")"
./up.sh down >/dev/null 2>&1 || true
DEMO_FRESH=1 ./up.sh > /tmp/demo-up.log 2>&1
python3 seed.py
