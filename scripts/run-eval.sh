#!/usr/bin/env bash
# Real-model routing eval for dsh-ensemble (DSH 0.2.2-rc.5).
# Isolated DSH_HOME + port 3087 on 127.0.0.1. Never touches 3083.
# Uses DEEPSEEK_API_KEY from the environment only; never prints or writes the value.
set -euo pipefail

SKETCH_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
export SKETCH_DIR
# Defaults: sibling dirs of this repo. Override with DSH_SANDBOX / EVAL_ROOT / EVAL_WORK / EVAL_VENV.
SANDBOX="${DSH_SANDBOX:-$SKETCH_DIR/../dsh-sandbox}"
if [[ -d "$SANDBOX" ]]; then SANDBOX="$(cd "$SANDBOX" && pwd)"; fi
EVAL_ROOT="${EVAL_ROOT:-$SKETCH_DIR/../dsh-eval}"
if [[ -d "$EVAL_ROOT" ]]; then EVAL_ROOT="$(cd "$EVAL_ROOT" && pwd)"; fi
export DSH_HOME="${DSH_HOME_EVAL:-$SANDBOX/dsh-home-eval}"
HOST="${DSH_HOST:-127.0.0.1}"
PORT="${DSH_PORT:-3087}"
PROFILE="${DSH_PROFILE:-dispatch-eval}"
EVAL_WORK="${EVAL_WORK:-$EVAL_ROOT/work}"
VENV="${EVAL_VENV:-$EVAL_ROOT/venv}"
# shellcheck source=scripts/_kill-safety.sh
source "$SKETCH_DIR/scripts/_kill-safety.sh"

if [[ "$(basename "$DSH_HOME")" == "dsh-home" || "$PORT" == "3083" || "$PORT" == "3085" ]]; then
  echo "run-eval: refusing to use DSH_HOME=$DSH_HOME PORT=$PORT (reserved live home / port)" >&2
  exit 2
fi
if [[ "$HOST" != "127.0.0.1" && "$HOST" != "::1" ]]; then
  echo "run-eval: loopback only" >&2
  exit 1
fi
if [[ -z "${DEEPSEEK_API_KEY:-}" && "${EVAL_MOCK:-0}" != "1" ]]; then
  echo "run-eval: DEEPSEEK_API_KEY is not set" >&2
  exit 1
fi

export PATH="$VENV/bin:$SANDBOX/node_modules/.bin:$PATH"
DSH="$SANDBOX/node_modules/.bin/dsh"
LOG_DIR="$DSH_HOME/logs"
PID_FILE="$DSH_HOME/dispatch-eval.pid"
LOG_FILE="$LOG_DIR/dispatch-eval.web.log"
BASE="http://$HOST:$PORT"
export EVAL_BASE="$BASE"
export EVAL_WORK
export DSH_HOME

mkdir -p "$DSH_HOME" "$LOG_DIR" "$EVAL_WORK"

STARTED_PID=""
cleanup() {
  local pid="${STARTED_PID:-}"
  if [[ -z "$pid" && -f "$PID_FILE" ]]; then pid=$(cat "$PID_FILE"); fi
  if [[ -n "$pid" ]] && ! pid_is_reserved "$pid"; then
    if kill -0 "$pid" 2>/dev/null; then
      local cmd
      cmd=$(ps -p "$pid" -o args= || true)
      if [[ "$cmd" == *"--port $PORT"* || "$cmd" == *"dispatch-eval"* ]]; then
        echo "run-eval: stopping dsh pid=$pid (port $PORT)"
        kill "$pid" 2>/dev/null || true
        sleep 0.4
        kill -9 "$pid" 2>/dev/null || true
      else
        echo "run-eval: refusing to kill pid=$pid (cmdline mismatch)" >&2
      fi
    fi
  fi
}
trap cleanup EXIT

if [[ ! -x "$DSH" ]]; then
  echo "run-eval: missing $DSH" >&2
  exit 1
fi

mkdir -p "$SKETCH_DIR/node_modules/@deepseek-ai"
for pkg in dsh-llm dsh-tools schemastery dsh-agent dsh-session dsh-util-values; do
  if [[ -d "$SANDBOX/node_modules/@deepseek-ai/$pkg" ]]; then
    ln -sfn "$SANDBOX/node_modules/@deepseek-ai/$pkg" "$SKETCH_DIR/node_modules/@deepseek-ai/$pkg"
  fi
done
if [[ -d "$SANDBOX/node_modules/yaml" ]]; then
  ln -sfn "$SANDBOX/node_modules/yaml" "$SKETCH_DIR/node_modules/yaml"
fi

if [[ ! -x "$VENV/bin/pytest" ]]; then
  python3 -m venv "$VENV"
  "$VENV/bin/pip" install -q pytest
fi

if [[ ! -f "$DSH_HOME/profiles/$PROFILE/package.json" ]]; then
  echo "run-eval: creating profile $PROFILE from web template"
  "$DSH" --profile "$PROFILE" --from-default-profile web --dump-config >"$LOG_DIR/$PROFILE.dump-config.yml" || true
fi

echo "run-eval: plugin add $SKETCH_DIR"
"$DSH" plugin --profile "$PROFILE" add "$SKETCH_DIR"

if [[ -f "$PID_FILE" ]]; then
  OLD=$(cat "$PID_FILE")
  if ! pid_is_reserved "$OLD" && kill -0 "$OLD" 2>/dev/null; then
    cmd=$(ps -p "$OLD" -o args= || true)
    if [[ "$cmd" == *"--port $PORT"* ]]; then
      echo "run-eval: replacing previous dsh pid=$OLD"
      kill "$OLD" 2>/dev/null || true
      sleep 0.5
      kill -9 "$OLD" 2>/dev/null || true
    fi
  fi
fi

# Fresh eval board every run: no teams/tasks left from an earlier run.
"$SKETCH_DIR/scripts/reset-eval-board.sh" "$DSH_HOME"

OVERLAY="$LOG_DIR/dispatch-eval.overlay.yml"
MOCK_PID=""
if [[ "${EVAL_MOCK:-0}" == "1" ]]; then
  # Smoke mode: scripted loopback mock model (no paid calls) to verify the harness/pairing/token path.
  MOCK_PORT="${MOCK_PORT:-3086}"
  export DISPATCH_MOCK_API_KEY="${DISPATCH_MOCK_API_KEY:-mock-dispatch-key}"
  MOCK_HOST=127.0.0.1 MOCK_PORT="$MOCK_PORT" MOCK_LOG="$LOG_DIR/mock-openai.log" nohup node "$SKETCH_DIR/scripts/mock-openai.mjs" >>"$LOG_DIR/mock-openai.log" 2>&1 &
  MOCK_PID=$!
  trap 'kill ${MOCK_PID:-0} 2>/dev/null || true; cleanup' EXIT
  for i in $(seq 1 40); do curl -sf "http://127.0.0.1:$MOCK_PORT/health" >/dev/null 2>&1 && break; sleep 0.25; done
  export EVAL_PROVIDER=dispatch-mock EVAL_MODEL=dispatch-front-cheap EVAL_MEMBER_PROVIDER=dispatch-mock EVAL_MEMBER_MODEL=dispatch-worker-strong
  cat >"$OVERLAY" <<YAML
- id: dsh-ensemble
  config:
    # smoke run: turn holding off (plugin default is now true) so the mock harness is not blocked on approvals
    holdRiskTools: false
    holdTimeoutMs: 30000
    testRoutes: true
- id: llm-pi-ai
  config:
    providers:
      dispatch-mock:
        apiKeyEnv: DISPATCH_MOCK_API_KEY
        api: openai-completions
        baseURL: http://127.0.0.1:${MOCK_PORT}/v1
        displayName: Dispatch Mock
        models:
          - id: dispatch-front-cheap
            name: Dispatch Front (mock cheap)
          - id: dispatch-worker-strong
            name: Dispatch Worker (mock strong)
- id: agent-default-model
  config:
    provider: dispatch-mock
    model: dispatch-front-cheap
YAML
else
cat >"$OVERLAY" <<YAML
- id: dsh-ensemble
  config:
    # No blanket bash hold: member modes (readonly/write/auto) are the policy.
    # Only commands containing 'dsh-risk-eval' are held for a human approval (the approval-human-push item).
    holdRiskTools: true
    riskTools: [bash]
    riskPatterns: ['dsh-risk-eval']
    holdTimeoutMs: 300000
    testRoutes: true   # the harness drives sessions through /api/test/*; off by default everywhere else
- id: llm-deepseek
  config:
    apiKeyEnv: DEEPSEEK_API_KEY
    thinking: disabled
    reasoningEffort: off
- id: agent-default-model
  config:
    provider: deepseek-official
    model: deepseek-flash
YAML
fi

echo "run-eval: starting $PROFILE on $HOST:$PORT"
: >"$LOG_FILE"
nohup "$DSH" --profile "$PROFILE" --patch "$OVERLAY" --no-open --host "$HOST" --port "$PORT" \
  >"$LOG_FILE" 2>&1 &
STARTED_PID=$!
echo "$STARTED_PID" >"$PID_FILE"

ok=0
for i in $(seq 1 100); do
  if curl -sf "$BASE/dispatch-board/api/health" >/dev/null 2>&1; then ok=1; break; fi
  sleep 0.25
done
if [[ "$ok" != 1 ]]; then
  echo "run-eval: dsh failed to start; log tail:" >&2
  tail -n 80 "$LOG_FILE" >&2 || true
  exit 1
fi
echo "run-eval: dsh up pid=$STARTED_PID  $(curl -sS "$BASE/dispatch-board/api/health")"

# One-time user pairing code (printed to DSH stdout) -> handed to the harness only, which trades it for a memory-only token.
EVAL_PAIR_CODE=""
for i in $(seq 1 40); do
  EVAL_PAIR_CODE=$(grep -o 'pair=[A-Za-z0-9_-]*' "$LOG_FILE" | head -1 | cut -d= -f2 || true)
  [[ -n "$EVAL_PAIR_CODE" ]] && break
  sleep 0.25
done
export EVAL_PAIR_CODE
export EVAL_REQUIRE_PAIR=1

set +e
"$VENV/bin/python" "$SKETCH_DIR/eval/run_eval.py"
STATUS=$?
set -e

echo "run-eval: scanning logs/results for leaked key prefixes"
# Pattern only; never print matches in full. Exit 1 if a leak is found.
"$VENV/bin/python" - <<'PY'
import os, re, sys
from pathlib import Path
# Use only the prefix pattern, not the env value itself, so the scanner
# cannot accidentally echo the secret if it appears.
pat = re.compile(r"(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{8,}")
key = os.environ.get("DEEPSEEK_API_KEY") or ""
roots = [
    Path(os.environ["DSH_HOME"]),
    Path(os.environ["SKETCH_DIR"]) / "eval",
]
# skip binary / huge
skip_parts = {"node_modules", ".git", "sessions", "storages"}
leaks = []
for root in roots:
    if not root.exists():
        continue
    for path in root.rglob("*"):
        if not path.is_file():
            continue
        if any(p in skip_parts for p in path.parts):
            continue
        if path.stat().st_size > 5_000_000:
            continue
        try:
            text = path.read_text(encoding="utf-8", errors="ignore")
        except Exception:
            continue
        if pat.search(text) or (key and key in text):
            leaks.append(str(path))
if leaks:
    print("LEAK_FOUND", len(leaks))
    for p in leaks:
        print("LEAK_PATH", p)
    sys.exit(1)
print("scan_clean")
PY
SCAN=$?

if [[ "$SCAN" != 0 ]]; then exit 1; fi
exit $STATUS
