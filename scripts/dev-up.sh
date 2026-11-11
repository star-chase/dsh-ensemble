#!/usr/bin/env bash
# Bring up an isolated DSH web profile (dispatch-dev) with dsh-dispatch-board.
# No real model API keys. Binds 127.0.0.1 only. Does not modify remotes.
set -euo pipefail

SKETCH_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SANDBOX="${DSH_SANDBOX:-/workspace/dsh-sandbox}"
export DSH_HOME="${DSH_HOME:-$SANDBOX/dsh-home}"
HOST="${DSH_HOST:-127.0.0.1}"
PORT="${DSH_PORT:-3083}"
PROFILE="${DSH_PROFILE:-dispatch-dev}"
LOG_DIR="$DSH_HOME/logs"
PID_FILE="$DSH_HOME/dispatch-dev.pid"
LOG_FILE="$LOG_DIR/dispatch-dev.web.log"

# Do not inherit paid-model credentials into this process.
unset DEEPSEEK_API_KEY OPENAI_API_KEY ANTHROPIC_API_KEY DASHSCOPE_API_KEY || true

if ! command -v docker >/dev/null 2>&1; then
  echo "dev-up: docker is not available; using unprivileged DSH_HOME=$DSH_HOME (no real credentials)."
else
  echo "dev-up: docker is present, but this script still uses DSH_HOME isolation (no compose file shipped)."
fi

need_node() {
  local major minor
  major="$(node -p 'process.versions.node.split(".")[0]')"
  minor="$(node -p 'process.versions.node.split(".")[1]')"
  if [[ "$major" -gt 24 ]]; then return 0; fi
  if [[ "$major" -eq 24 ]]; then return 0; fi
  if [[ "$major" -eq 22 && "$minor" -ge 19 ]]; then return 0; fi
  echo "dev-up: need Node 22.19+ or 24+, found $(node -v)" >&2
  exit 1
}
need_node

mkdir -p "$SANDBOX" "$DSH_HOME" "$LOG_DIR" "$SANDBOX/sessions-scratch" "$SANDBOX/.npm-cache"

if [[ ! -x "$SANDBOX/node_modules/.bin/dsh" ]]; then
  echo "dev-up: installing @deepseek-ai/dsh@0.2.1-rc.3 under $SANDBOX"
  if [[ ! -f "$SANDBOX/package.json" ]]; then
    (cd "$SANDBOX" && npm init -y >/dev/null)
  fi
  # Box env may set NPM_CONFIG_PREFIX such that npm's local prefix becomes /.
  env -u NPM_CONFIG_PREFIX npm install --prefix "$SANDBOX" --ignore-scripts --cache "$SANDBOX/.npm-cache" @deepseek-ai/dsh@0.2.1-rc.3
fi

export PATH="$SANDBOX/node_modules/.bin:$PATH"
DSH="$SANDBOX/node_modules/.bin/dsh"
VERSION="$("$DSH" --version || true)"
echo "dev-up: dsh $VERSION  profile=$PROFILE  bind=$HOST:$PORT"

PROFILE_PKG="$DSH_HOME/profiles/$PROFILE/package.json"
if [[ ! -f "$PROFILE_PKG" ]]; then
  echo "dev-up: creating profile $PROFILE from shipped web template"
  "$DSH" --profile "$PROFILE" --from-default-profile web --dump-config >"$LOG_DIR/$PROFILE.dump-config.yml"
fi

# Install / refresh the local plugin into the profile (pnpm add of a path).
echo "dev-up: dsh plugin --profile $PROFILE add $SKETCH_DIR"
"$DSH" plugin --profile "$PROFILE" add "$SKETCH_DIR"

if [[ -f "$PID_FILE" ]] && kill -0 "$(cat "$PID_FILE")" 2>/dev/null; then
  echo "dev-up: already running pid=$(cat "$PID_FILE")  http://$HOST:$PORT/"
  exit 0
fi

# Refuse non-loopback binds.
if [[ "$HOST" != "127.0.0.1" && "$HOST" != "::1" ]]; then
  echo "dev-up: refusing to bind $HOST (loopback only)" >&2
  exit 1
fi

echo "dev-up: starting dsh --profile $PROFILE --no-open --host $HOST --port $PORT"
nohup "$DSH" --profile "$PROFILE" --no-open --host "$HOST" --port "$PORT" \
  >"$LOG_FILE" 2>&1 &
echo $! >"$PID_FILE"
echo "dev-up: started pid=$(cat "$PID_FILE")  log=$LOG_FILE  url=http://$HOST:$PORT/"
echo "dev-up: health once up: curl -sS http://$HOST:$PORT/dispatch-board/api/health"
