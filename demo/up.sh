#!/usr/bin/env bash
# Video demo: isolated DSH (127.0.0.1:3095) + scripted demo mock model (127.0.0.1:3096).
# Mock only (no real model keys), loopback only, never port 3083, own DSH_HOME.
#   DEMO_HOME   neutral root shown on screen (default /home/dev); workdir = $DEMO_HOME/demo-repo
#   DSH_SANDBOX where @deepseek-ai/dsh@0.2.1-rc.3 is installed (default ../../dsh-sandbox)
set -euo pipefail
SKETCH_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SANDBOX="${DSH_SANDBOX:-$SKETCH_DIR/../dsh-sandbox}"
DEMO_HOME="${DEMO_HOME:-/home/dev}"
export DSH_HOME="${DEMO_DSH_HOME:-$SKETCH_DIR/../demo-video-state/dsh-home}"
HOST=127.0.0.1
PORT="${DEMO_PORT:-3095}"
MOCK_PORT="${DEMO_MOCK_PORT:-3096}"
PROFILE=demo
source "$SKETCH_DIR/scripts/_kill-safety.sh"
[[ "$PORT" == 3083 || "$MOCK_PORT" == 3083 ]] && { echo "refusing port 3083" >&2; exit 2; }
unset DEEPSEEK_API_KEY OPENAI_API_KEY ANTHROPIC_API_KEY DASHSCOPE_API_KEY || true
export DISPATCH_MOCK_API_KEY=mock-demo-key
DSH="$SANDBOX/node_modules/.bin/dsh"
LOG_DIR="$DSH_HOME/logs"; mkdir -p "$LOG_DIR"
rm -rf "$DSH_HOME/dispatch-board"
[[ "${DEMO_FRESH:-0}" == 1 ]] && rm -rf "$DSH_HOME/sessions"

stop_pidfile() { local f=$1 pat=$2; [[ -f $f ]] || return 0; local p; p=$(cat "$f"); if ! pid_is_reserved "$p" && kill -0 "$p" 2>/dev/null && [[ "$(ps -p "$p" -o args=)" == *"$pat"* ]]; then kill "$p"; sleep 0.4; kill -9 "$p" 2>/dev/null || true; fi; rm -f "$f"; }
if [[ "${1:-}" == "down" ]]; then stop_pidfile "$DSH_HOME/dsh.pid" "--port $PORT"; stop_pidfile "$DSH_HOME/mock.pid" "mock-demo"; echo "demo down"; exit 0; fi
stop_pidfile "$DSH_HOME/dsh.pid" "--port $PORT"; stop_pidfile "$DSH_HOME/mock.pid" "mock-demo"

if [[ ! -f "$DSH_HOME/profiles/$PROFILE/package.json" ]]; then
  "$DSH" --profile "$PROFILE" --from-default-profile web --dump-config >"$LOG_DIR/dump.yml" || true
fi
# DSH 0.2.1-rc.3's web shell cannot boot lib/client.js (the board side panel; see notes), so the demo
# installs a copy of the plugin with the same lib/ but without the dsh.client entry. Board = /dispatch-board/ui/teams.
PKG="$DSH_HOME/ensemble-pkg"
rm -rf "$PKG"; mkdir -p "$PKG"
# Install the plugin exactly as committed at DEMO_PLUGIN_REF (default: the pushed release the footage documents),
# not the working tree, so parallel edits in the repo never leak into a take.
DEMO_PLUGIN_REF="${DEMO_PLUGIN_REF:-22d173f}"
(cd "$SKETCH_DIR" && git archive --format=tar "$DEMO_PLUGIN_REF" lib avatars locale icon.svg cordis.patch.yml README.md LICENSE package.json $(git ls-tree --name-only "$DEMO_PLUGIN_REF" src >/dev/null 2>&1 && git cat-file -e "$DEMO_PLUGIN_REF:src" 2>/dev/null && echo src) | tar -x -C "$PKG")
echo "$DEMO_PLUGIN_REF $(cd "$SKETCH_DIR" && git rev-parse "$DEMO_PLUGIN_REF")" > "$PKG/.demo-plugin-ref"
mkdir -p "$PKG/node_modules/@deepseek-ai"
for pkg in dsh-llm dsh-tools schemastery dsh-agent dsh-session dsh-util-values; do
  [[ -d "$SANDBOX/node_modules/@deepseek-ai/$pkg" ]] && ln -sfn "$SANDBOX/node_modules/@deepseek-ai/$pkg" "$PKG/node_modules/@deepseek-ai/$pkg"
done
[[ -d "$SANDBOX/node_modules/yaml" ]] && ln -sfn "$SANDBOX/node_modules/yaml" "$PKG/node_modules/yaml"
node -e 'const f=process.argv[1];const j=JSON.parse(require("fs").readFileSync(f));delete j.dsh.client;require("fs").writeFileSync(f,JSON.stringify(j,null,2))' "$PKG/package.json"
"$DSH" plugin --profile "$PROFILE" remove dsh-ensemble >/dev/null 2>&1 || true
"$DSH" plugin --profile "$PROFILE" add "$PKG" >"$LOG_DIR/plugin-add.log" 2>&1

: >"$LOG_DIR/mock.log"
MOCK_HOST=$HOST MOCK_PORT=$MOCK_PORT MOCK_LOG="$LOG_DIR/mock.log" setsid bash -c 'echo $$ >"$1"; exec node "$2"' _ "$DSH_HOME/mock.pid" "$SKETCH_DIR/demo/mock-demo.mjs" >>"$LOG_DIR/mock.out" 2>&1 </dev/null &

OVERLAY="$LOG_DIR/demo.overlay.yml"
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
    monitor: true
    monitorIntervalMs: 2000
    monitorStallMs: ${DEMO_STALL_MS:-60000}
    monitorQuietMs: 3600000
    monitorCooldownMs: 600000
    workspaces: ['$DEMO_HOME/demo-repo']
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
(cd "$DEMO_HOME" && HOME="$DEMO_HOME" setsid bash -c 'echo $$ >"$1"; shift; exec "$@"' _ "$DSH_HOME/dsh.pid" "$DSH" --profile "$PROFILE" --patch "$OVERLAY" --no-open --host $HOST --port "$PORT" >"$LOG_DIR/dsh.log" 2>&1 </dev/null &)
sleep 0.3
for i in $(seq 1 80); do curl -sf "http://$HOST:$PORT/dispatch-board/api/health" >/dev/null 2>&1 && break; sleep 0.25; done
curl -sf "http://$HOST:$PORT/dispatch-board/api/health" >/dev/null && echo "demo up: http://$HOST:$PORT (DSH_HOME=$DSH_HOME)"
