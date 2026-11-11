#!/usr/bin/env bash
# One-command planted-bug routing eval.
# Requires DEEPSEEK_API_KEY in the environment (never printed).
# Isolated DSH_HOME + 127.0.0.1:3087; does not touch 3083.
# Cost includes dispatcher and worker session tokens (session_view, inspect fallback).
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
exec "$ROOT/scripts/run-eval.sh" "$@"
