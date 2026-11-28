#!/usr/bin/env bash
# Isolated DSH web instance WITH the plugin's client bundle (lib/client.js) + the scripted demo mock model.
# Used to test the sidebar console. Mock only, loopback only, own DSH_HOME, never port 3083.
#   SB_ROOT   state root (default ../swarm-work/sidebar)      SB_PORT / SB_MOCK_PORT (default 3175 / 3176)
#   SB_CLIENT 1 (default) keep dsh.client in the package copy; 0 = strip it (old demo behaviour)
#   usage: sidebar-up.sh [down]
set -euo pipefail
SKETCH_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SANDBOX="${DSH_SANDBOX:-$SKETCH_DIR/../dsh-sandbox}"
ROOT="${SB_ROOT:-$SKETCH_DIR/../swarm-work/sidebar}"; mkdir -p "$ROOT"; ROOT="$(cd "$ROOT" && pwd)"
export DSH_HOME="$ROOT/home"
HOST=127.0.0.1
PORT="${SB_PORT:-3175}"; MOCK_PORT="${SB_MOCK_PORT:-3176}"
PROFILE=sidebar
source "$SKETCH_DIR/scripts/_kill-safety.sh"
for p in "$PORT" "$MOCK_PORT"; do
  case "$p" in 3083|3075|3076|3085|3086|3088|3095|3096) echo "sidebar-up: refusing reserved port $p" >&2; exit 2;; esac
done
unset DEEPSEEK_API_KEY OPENAI_API_KEY ANTHROPIC_API_KEY DASHSCOPE_API_KEY || true
export DISPATCH_MOCK_API_KEY=mock-sidebar-key
DSH="$SANDBOX/node_modules/.bin/dsh"
LOG_DIR="$DSH_HOME/logs"; mkdir -p "$LOG_DIR"

stop_pidfile() { local f=$1 pat=$2; [[ -f $f ]] || return 0; local p; p=$(cat "$f"); if ! pid_is_reserved "$p" && kill -0 "$p" 2>/dev/null && [[ "$(ps -p "$p" -o args=)" == *"$pat"* ]]; then kill "$p"; sleep 0.4; kill -9 "$p" 2>/dev/null || true; fi; rm -f "$f"; }
stop_pidfile "$DSH_HOME/dsh.pid" "--port $PORT"; stop_pidfile "$DSH_HOME/mock.pid" "mock-demo"
if [[ "${1:-}" == "down" ]]; then echo "sidebar-up: down"; exit 0; fi
rm -rf "$DSH_HOME/dispatch-board" "$DSH_HOME/sessions" "$DSH_HOME/.demo-board-token"

if [[ ! -f "$DSH_HOME/profiles/$PROFILE/package.json" ]]; then
  "$DSH" --profile "$PROFILE" --from-default-profile web --dump-config >"$LOG_DIR/dump.yml" || true
fi
# Package copy so `dsh plugin add` never touches the repo's node_modules.
PKG="$DSH_HOME/ensemble-pkg"
rm -rf "$PKG"; mkdir -p "$PKG"
(cd "$SKETCH_DIR" && cp -a lib avatars locale icon.svg cordis.patch.yml README.md LICENSE package.json "$PKG"/ && { [[ -d src ]] && cp -a src "$PKG"/ || true; })
mkdir -p "$PKG/node_modules/@deepseek-ai"
for pkg in dsh-llm dsh-tools schemastery dsh-agent dsh-session dsh-util-values; do
  [[ -d "$SANDBOX/node_modules/@deepseek-ai/$pkg" ]] && ln -sfn "$SANDBOX/node_modules/@deepseek-ai/$pkg" "$PKG/node_modules/@deepseek-ai/$pkg"
done
[[ -d "$SANDBOX/node_modules/yaml" ]] && ln -sfn "$SANDBOX/node_modules/yaml" "$PKG/node_modules/yaml"
if [[ "${SB_CLIENT:-1}" == 0 ]]; then
  node -e 'const f=process.argv[1];const j=JSON.parse(require("fs").readFileSync(f));delete j.dsh.client;require("fs").writeFileSync(f,JSON.stringify(j,null,2))' "$PKG/package.json"
fi
"$DSH" plugin --profile "$PROFILE" remove dsh-ensemble >/dev/null 2>&1 || true
"$DSH" plugin --profile "$PROFILE" add "$PKG" >"$LOG_DIR/plugin-add.log" 2>&1

: >"$LOG_DIR/mock.log"
MOCK_HOST=$HOST MOCK_PORT=$MOCK_PORT MOCK_LOG="$LOG_DIR/mock.log" setsid bash -c 'echo $$ >"$1"; exec node "$2"' _ "$DSH_HOME/mock.pid" "$SKETCH_DIR/demo/mock-demo.mjs" >>"$LOG_DIR/mock.out" 2>&1 </dev/null &

OVERLAY="$LOG_DIR/sidebar.overlay.yml"
REPO_HOME="${DEMO_HOME:-$ROOT/dm}"; mkdir -p "$REPO_HOME"
cat >"$OVERLAY" <<YAML
- id: dsh-ensemble
  config:
    holdRiskTools: false
    riskTools: [bash]
    riskPatterns: ['dsh-risk']
    holdMode: approval-seam
    holdTimeoutMs: 600000
    noticeDelayMs: 400
    testRoutes: true
    monitor: false
    workspaces: ['$REPO_HOME/demo-repo']
- id: llm-pi-ai
  config:
    providers:
      demo-mock:
        apiKeyEnv: DISPATCH_MOCK_API_KEY
        api: openai-completions
        baseURL: http://127.0.0.1:${MOCK_PORT}/v1
        displayName: Demo Mock
        models:
          - id: mock-dispatcher
            name: mock-dispatcher
          - id: mock-worker
            name: mock-worker
          - id: mock-verifier
            name: mock-verifier
- id: agent-default-model
  config:
    provider: demo-mock
    model: mock-dispatcher
YAML
: >"$LOG_DIR/dsh.log"
(cd "$REPO_HOME" && HOME="$REPO_HOME" setsid bash -c 'echo $$ >"$1"; shift; exec "$@"' _ "$DSH_HOME/dsh.pid" "$DSH" --profile "$PROFILE" --patch "$OVERLAY" --no-open --host $HOST --port "$PORT" >"$LOG_DIR/dsh.log" 2>&1 </dev/null &)
sleep 0.3
for i in $(seq 1 120); do curl -sf "http://$HOST:$PORT/dispatch-board/api/health" >/dev/null 2>&1 && break; sleep 0.25; done
curl -sf "http://$HOST:$PORT/dispatch-board/api/health" >/dev/null && echo "sidebar-up: http://$HOST:$PORT (DSH_HOME=$DSH_HOME)"
