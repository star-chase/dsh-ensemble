#!/usr/bin/env bash
# SWE-bench Lite 20-instance controlled comparison: A (dispatcher) vs B (single worker).
# Starts an isolated DSH (0.2.2-rc.5) on 127.0.0.1:${DSH_PORT:-3091}, then runs run_swebench.py.
# Never touches port 3083, never starts superagent. DEEPSEEK_API_KEY is only tested with [ -n ].
#
#   eval/swebench-lite/run.sh pilot          # 2 instances x 2 groups, then cost extrapolation
#   eval/swebench-lite/run.sh full           # all 20 x 2 groups (resumes; finished runs are skipped)
#   EVAL_MOCK=1 eval/swebench-lite/run.sh pilot   # loopback mock model, $0, harness smoke test
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SKETCH_DIR="$(cd "$HERE/../.." && pwd)"
export SKETCH_DIR
MODE="${1:-pilot}"
SANDBOX="${DSH_SANDBOX:-$SKETCH_DIR/../dsh-sandbox-022}"   # holds node_modules/@deepseek-ai/dsh@0.2.2-rc.5
SANDBOX="$(cd "$SANDBOX" && pwd)"
WORK="${SWEB_WORK:-$SKETCH_DIR/../swebench-lite-work}"
mkdir -p "$WORK"; WORK="$(cd "$WORK" && pwd)"
export SWEB_WORK="$WORK"
export DSH_HOME="${SWEB_DSH_HOME:-$WORK/dsh-home-swebench-eval}"
HOST=127.0.0.1
PORT="${DSH_PORT:-3091}"
PROFILE=dispatch-swebench-eval
VENV="${SWEB_VENV:-$SKETCH_DIR/../swebench-venv/.venv}"
DSH="$SANDBOX/node_modules/.bin/dsh"
source "$SKETCH_DIR/scripts/_kill-safety.sh"

if [[ "$PORT" == 3083 || "$PORT" == 3085 || "$(basename "$DSH_HOME")" == dsh-home ]]; then echo "run.sh: reserved port/home" >&2; exit 2; fi
ver=$(node -p "require('$SANDBOX/node_modules/@deepseek-ai/dsh/package.json').version")
[[ "$ver" == 0.2.2-rc.5 ]] || { echo "run.sh: need dsh 0.2.2-rc.5, found $ver" >&2; exit 2; }
if [[ "${EVAL_MOCK:-0}" != 1 && -z "${DEEPSEEK_API_KEY:-}" ]]; then echo "run.sh: DEEPSEEK_API_KEY is not set" >&2; exit 1; fi
if [[ "${EVAL_MOCK:-0}" != 1 && "${SWEB_NOT_BEFORE:-}" != "" ]]; then
  now=$(date +%s); nb=$(date -d "$SWEB_NOT_BEFORE" +%s)
  if (( now < nb )); then echo "run.sh: refusing real-model run before $SWEB_NOT_BEFORE (now $(date '+%F %T %Z'))" >&2; exit 3; fi
fi
docker info >/dev/null 2>&1 || { echo "run.sh: docker daemon not reachable" >&2; exit 2; }

export PATH="$HERE/bin:$PATH"           # swebtest helper for the agents
export SWEB_MAP_DIR="$WORK/imagemap"; mkdir -p "$SWEB_MAP_DIR"
LOG_DIR="$DSH_HOME/logs"; mkdir -p "$LOG_DIR"
PID_FILE="$DSH_HOME/dsh.pid"; LOG_FILE="$LOG_DIR/dsh.web.log"
export EVAL_BASE="http://$HOST:$PORT"

# plugin deps resolve from the sandbox (same as scripts/run-eval.sh)
mkdir -p "$SKETCH_DIR/node_modules/@deepseek-ai"
for pkg in dsh-llm dsh-tools schemastery dsh-agent dsh-session dsh-util-values; do
  [[ -d "$SANDBOX/node_modules/@deepseek-ai/$pkg" && ! -e "$SKETCH_DIR/node_modules/@deepseek-ai/$pkg" ]] && ln -sfn "$SANDBOX/node_modules/@deepseek-ai/$pkg" "$SKETCH_DIR/node_modules/@deepseek-ai/$pkg"
done

STARTED_PID=""; MOCK_PID=""; STUB_PID=""
cleanup() {
  [[ -n "$MOCK_PID" ]] && kill "$MOCK_PID" 2>/dev/null || true
  [[ -n "$STUB_PID" ]] && kill "$STUB_PID" 2>/dev/null || true
  local pid="$STARTED_PID"
  if [[ -n "$pid" ]] && ! pid_is_reserved "$pid" && kill -0 "$pid" 2>/dev/null; then
    cmd=$(ps -p "$pid" -o args= || true)
    if [[ "$cmd" == *"--port $PORT"* ]]; then kill "$pid" 2>/dev/null || true; sleep 0.5; kill -9 "$pid" 2>/dev/null || true; fi
  fi
}
trap cleanup EXIT

if [[ ! -f "$DSH_HOME/profiles/$PROFILE/package.json" ]]; then
  "$DSH" --profile "$PROFILE" --from-default-profile web --dump-config >"$LOG_DIR/$PROFILE.dump-config.yml" || true
fi
"$DSH" plugin --profile "$PROFILE" add "$SKETCH_DIR" >/dev/null
"$SKETCH_DIR/scripts/reset-eval-board.sh" "$DSH_HOME" >/dev/null   # fresh board per launch (old one moved aside)

OVERLAY="$LOG_DIR/overlay.yml"
# placeholder owner for group B tasks (fixed reply, zero tokens, no tools) -- see owner_stub.py
OWNER_STUB_PORT="${OWNER_STUB_PORT:-3093}"
export OWNER_STUB_PORT SWEB_STUB_API_KEY=owner-stub-key SWEB_OWNER_PROVIDER=sweb-owner-stub SWEB_OWNER_MODEL=owner-stub
"$VENV/bin/python" "$HERE/owner_stub.py" >>"$LOG_DIR/owner-stub.log" 2>&1 &
STUB_PID=$!
for i in $(seq 1 40); do curl -sf "http://127.0.0.1:$OWNER_STUB_PORT/" >/dev/null 2>&1 && break; sleep 0.25; done
STUB_YAML="      sweb-owner-stub:
        apiKeyEnv: SWEB_STUB_API_KEY
        api: openai-completions
        baseURL: http://127.0.0.1:${OWNER_STUB_PORT}/v1
        displayName: Owner stub
        models:
          - { id: owner-stub, name: owner stub }"
if [[ "${EVAL_MOCK:-0}" == 1 ]]; then
  MOCK_PORT="${MOCK_PORT:-3092}"
  export DISPATCH_MOCK_API_KEY=mock-dispatch-key
  MOCK_HOST=127.0.0.1 MOCK_PORT="$MOCK_PORT" MOCK_LOG="$LOG_DIR/mock.log" nohup node "$SKETCH_DIR/scripts/mock-openai.mjs" >>"$LOG_DIR/mock.log" 2>&1 &
  MOCK_PID=$!
  for i in $(seq 1 40); do curl -sf "http://127.0.0.1:$MOCK_PORT/health" >/dev/null 2>&1 && break; sleep 0.25; done
  export SWEB_PROVIDER=dispatch-mock SWEB_MODEL=dispatch-front-cheap SWEB_WORKER_MODEL=dispatch-worker-strong
  cat >"$OVERLAY" <<YAML
- id: dsh-ensemble
  config: { holdRiskTools: false, testRoutes: true, worktreeIsolation: false }
- id: llm-pi-ai
  config:
    providers:
      dispatch-mock:
        apiKeyEnv: DISPATCH_MOCK_API_KEY
        api: openai-completions
        baseURL: http://127.0.0.1:${MOCK_PORT}/v1
        displayName: Dispatch Mock
        models:
          - { id: dispatch-front-cheap, name: mock front }
          - { id: dispatch-worker-strong, name: mock worker }
$STUB_YAML
- id: agent-default-model
  config: { provider: dispatch-mock, model: dispatch-front-cheap }
YAML
else
  export SWEB_PROVIDER=deepseek-official SWEB_MODEL=deepseek-flash SWEB_WORKER_MODEL=deepseek-flash
  cat >"$OVERLAY" <<YAML
- id: dsh-ensemble
  config: { holdRiskTools: false, testRoutes: true, worktreeIsolation: false }
- id: llm-deepseek
  config: { apiKeyEnv: DEEPSEEK_API_KEY, thinking: disabled, reasoningEffort: off }
- id: llm-pi-ai
  config:
    providers:
$STUB_YAML
- id: agent-default-model
  config: { provider: deepseek-official, model: deepseek-flash }
YAML
fi

: >"$LOG_FILE"
nohup "$DSH" --profile "$PROFILE" --patch "$OVERLAY" --no-open --host "$HOST" --port "$PORT" >"$LOG_FILE" 2>&1 &
STARTED_PID=$!; echo "$STARTED_PID" >"$PID_FILE"
for i in $(seq 1 120); do curl -sf "$EVAL_BASE/dispatch-board/api/health" >/dev/null 2>&1 && break; sleep 0.25; done
curl -sf "$EVAL_BASE/dispatch-board/api/health" >/dev/null || { echo "run.sh: dsh failed to start (see $LOG_FILE)" >&2; exit 1; }
EVAL_PAIR_CODE=""
for i in $(seq 1 40); do EVAL_PAIR_CODE=$(grep -o 'pair=[A-Za-z0-9_-]*' "$LOG_FILE" | head -1 | cut -d= -f2 || true); [[ -n "$EVAL_PAIR_CODE" ]] && break; sleep 0.25; done
export EVAL_PAIR_CODE   # handed to the runner only (never printed); traded for a memory-only token

set +e
"$VENV/bin/python" "$HERE/run_swebench.py" "$MODE" "${@:2}"
STATUS=$?
set -e
"$VENV/bin/python" "$HERE/leak_scan.py" "$DSH_HOME" "$HERE" "$WORK/runs" || exit 1
exit $STATUS
