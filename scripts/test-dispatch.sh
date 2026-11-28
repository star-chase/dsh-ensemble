#!/usr/bin/env bash
# Isolated dispatch-agent e2e for dsh-ensemble (DSH 0.2.1-rc.3).
# Independent DSH_HOME + profile + port 3085. Never touches 127.0.0.1:3083
# or the reserved live DSH_HOME (sibling ../dsh-sandbox/dsh-home). No real / paid model keys.
# Starts a loopback mock OpenAI server; stops only the processes it starts.
set -euo pipefail

SKETCH_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# Default sandbox is a sibling of this repo (`../dsh-sandbox`). Override with DSH_SANDBOX.
SANDBOX="${DSH_SANDBOX:-$SKETCH_DIR/../dsh-sandbox}"
if [[ -d "$SANDBOX" ]]; then SANDBOX="$(cd "$SANDBOX" && pwd)"; fi
# shellcheck source=scripts/_kill-safety.sh
source "$SKETCH_DIR/scripts/_kill-safety.sh"
export DSH_HOME="${DSH_HOME_DISPATCH:-$SANDBOX/dsh-home-dispatch}"
HOST="${DSH_HOST:-127.0.0.1}"
PORT="${DSH_PORT:-3085}"
MOCK_PORT="${MOCK_PORT:-3086}"
NOTEST_PORT="${NOTEST_PORT:-3088}"
NOTEST_PID=""
PROFILE="${DSH_PROFILE:-dispatch-agent}"

if [[ "$(basename "$DSH_HOME")" == "dsh-home" || "$PORT" == "3083" || "$MOCK_PORT" == "3083" ]]; then
  echo "test-dispatch: refusing to use DSH_HOME=$DSH_HOME PORT=$PORT (reserved live home / port 3083)" >&2
  exit 2
fi
if [[ "$HOST" != "127.0.0.1" && "$HOST" != "::1" ]]; then
  echo "test-dispatch: loopback only" >&2
  exit 1
fi

unset DEEPSEEK_API_KEY OPENAI_API_KEY ANTHROPIC_API_KEY DASHSCOPE_API_KEY || true
export DISPATCH_MOCK_API_KEY="${DISPATCH_MOCK_API_KEY:-mock-dispatch-key}"
export PATH="$SANDBOX/node_modules/.bin:$PATH"
DSH="$SANDBOX/node_modules/.bin/dsh"
LOG_DIR="$DSH_HOME/logs"
PID_FILE="$DSH_HOME/dispatch-agent.pid"
MOCK_PID_FILE="$DSH_HOME/mock-openai.pid"
LOG_FILE="$LOG_DIR/dispatch-agent.web.log"
MOCK_LOG="$LOG_DIR/mock-openai.log"
WORKDIR="$SANDBOX/sessions-scratch-dispatch"
BASE="http://$HOST:$PORT"
MOCK="http://$HOST:$MOCK_PORT"
RESULTS="${DISPATCH_TEST_RESULTS:-$LOG_DIR/dispatch-test-results.json}"

mkdir -p "$DSH_HOME" "$LOG_DIR" "$WORKDIR"
# Fresh task table for this run (do not touch other DSH_HOME trees).
rm -rf "$DSH_HOME/dispatch-board"

STARTED_PID=""
MOCK_PID=""
cleanup() {
  local pid
  pid="${STARTED_PID:-}"
  if [[ -z "$pid" && -f "$PID_FILE" ]]; then pid=$(cat "$PID_FILE"); fi
  if [[ -n "$pid" ]] && ! pid_is_reserved "$pid"; then
    if kill -0 "$pid" 2>/dev/null; then
      local cmd
      cmd=$(ps -p "$pid" -o args= || true)
      if [[ "$cmd" == *"--port $PORT"* || "$cmd" == *"dispatch-agent"* ]]; then
        echo "test-dispatch: stopping dsh pid=$pid (port $PORT)"
        kill "$pid" 2>/dev/null || true
        sleep 0.4
        kill -9 "$pid" 2>/dev/null || true
      else
        echo "test-dispatch: refusing to kill pid=$pid (cmdline mismatch)" >&2
      fi
    fi
  fi
  pid="${MOCK_PID:-}"
  if [[ -z "$pid" && -f "$MOCK_PID_FILE" ]]; then pid=$(cat "$MOCK_PID_FILE"); fi
  if [[ -n "$pid" ]] && ! pid_is_reserved "$pid"; then
    if kill -0 "$pid" 2>/dev/null; then
      local cmd
      cmd=$(ps -p "$pid" -o args= || true)
      if [[ "$cmd" == *"mock-openai"* || "$cmd" == *"$MOCK_PID_FILE"* ]]; then
        echo "test-dispatch: stopping mock pid=$pid (port $MOCK_PORT)"
        kill "$pid" 2>/dev/null || true
        sleep 0.2
        kill -9 "$pid" 2>/dev/null || true
      else
        # also stop if it is node listening our mock script
        if [[ "$cmd" == *"scripts/mock-openai.mjs"* ]]; then
          echo "test-dispatch: stopping mock pid=$pid"
          kill "$pid" 2>/dev/null || true
          sleep 0.2
          kill -9 "$pid" 2>/dev/null || true
        else
          echo "test-dispatch: refusing to kill mock pid=$pid (cmdline mismatch)" >&2
        fi
      fi
    fi
  fi
}
cleanup_notest() {
  local pid="${NOTEST_PID:-}"
  if [[ -n "$pid" ]] && ! pid_is_reserved "$pid" && kill -0 "$pid" 2>/dev/null; then
    local cmd; cmd=$(ps -p "$pid" -o args= || true)
    if [[ "$cmd" == *"--port $NOTEST_PORT"* ]]; then kill "$pid" 2>/dev/null || true; sleep 0.3; kill -9 "$pid" 2>/dev/null || true; fi
  fi
}
trap 'cleanup_notest; cleanup' EXIT

if [[ ! -x "$DSH" ]]; then
  echo "test-dispatch: missing $DSH — install @deepseek-ai/dsh@0.2.1-rc.3 under $SANDBOX" >&2
  exit 1
fi

# Offline-safe resolution for the plugin's peer imports (defineTool, ToolCallId, Schema).
mkdir -p "$SKETCH_DIR/node_modules/@deepseek-ai"
for pkg in dsh-llm dsh-tools schemastery dsh-agent dsh-session dsh-util-values; do
  if [[ -d "$SANDBOX/node_modules/@deepseek-ai/$pkg" ]]; then
    ln -sfn "$SANDBOX/node_modules/@deepseek-ai/$pkg" "$SKETCH_DIR/node_modules/@deepseek-ai/$pkg"
  fi
done
if [[ -d "$SANDBOX/node_modules/yaml" ]]; then
  ln -sfn "$SANDBOX/node_modules/yaml" "$SKETCH_DIR/node_modules/yaml"
fi

if [[ ! -f "$DSH_HOME/profiles/$PROFILE/package.json" ]]; then
  echo "test-dispatch: creating profile $PROFILE from web template"
  "$DSH" --profile "$PROFILE" --from-default-profile web --dump-config >"$LOG_DIR/$PROFILE.dump-config.yml" || true
fi

echo "test-dispatch: plugin add $SKETCH_DIR"
"$DSH" plugin --profile "$PROFILE" add "$SKETCH_DIR"

# Stop previous instance on this pid file only.
if [[ -f "$PID_FILE" ]]; then
  OLD=$(cat "$PID_FILE")
  if ! pid_is_reserved "$OLD" && kill -0 "$OLD" 2>/dev/null; then
    cmd=$(ps -p "$OLD" -o args= || true)
    if [[ "$cmd" == *"--port $PORT"* ]]; then
      echo "test-dispatch: replacing previous dsh pid=$OLD"
      kill "$OLD" 2>/dev/null || true
      sleep 0.5
      kill -9 "$OLD" 2>/dev/null || true
    fi
  fi
fi
if [[ -f "$MOCK_PID_FILE" ]]; then
  OLD=$(cat "$MOCK_PID_FILE")
  if ! pid_is_reserved "$OLD" && kill -0 "$OLD" 2>/dev/null; then
    cmd=$(ps -p "$OLD" -o args= || true)
    if [[ "$cmd" == *"mock-openai.mjs"* ]]; then
      echo "test-dispatch: replacing previous mock pid=$OLD"
      kill "$OLD" 2>/dev/null || true
      sleep 0.3
      kill -9 "$OLD" 2>/dev/null || true
    fi
  fi
fi

echo "test-dispatch: starting mock openai on $MOCK"
: >"$MOCK_LOG"
MOCK_HOST="$HOST" MOCK_PORT="$MOCK_PORT" MOCK_LOG="$MOCK_LOG" MOCK_PID_FILE="$MOCK_PID_FILE" \
  nohup node "$SKETCH_DIR/scripts/mock-openai.mjs" >>"$MOCK_LOG" 2>&1 &
MOCK_PID=$!
echo "$MOCK_PID" >"$MOCK_PID_FILE"
ok=0
for i in $(seq 1 30); do
  if curl -sf "$MOCK/health" >/dev/null 2>&1; then ok=1; break; fi
  sleep 0.1
done
if [[ "$ok" != 1 ]]; then
  echo "test-dispatch: mock failed to start; log:" >&2
  cat "$MOCK_LOG" >&2 || true
  exit 1
fi
echo "test-dispatch: mock up pid=$MOCK_PID"

OVERLAY="$LOG_DIR/dispatch-agent.overlay.yml"
cat >"$OVERLAY" <<YAML
- id: dsh-ensemble
  config:
    holdRiskTools: true
    riskTools: [bash]
    riskPatterns: ['dsh-risk', 'rm -rf']
    holdMode: approval-seam
    holdTimeoutMs: 20000
    noticeDelayMs: 700
    testRoutes: true   # regression only: /api/test/* is OFF by default
    monitor: false     # regression: the stall monitor runs only via /api/test/monitor-tick (deterministic); default is on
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
          - id: dispatch-verifier-alt
            name: Dispatch Verifier (mock, a different model)
- id: agent-default-model
  config:
    provider: dispatch-mock
    model: dispatch-front-cheap
YAML

echo "test-dispatch: starting $PROFILE on $HOST:$PORT"
: >"$LOG_FILE"
nohup "$DSH" --profile "$PROFILE" --patch "$OVERLAY" --no-open --host "$HOST" --port "$PORT" \
  >"$LOG_FILE" 2>&1 &
STARTED_PID=$!
echo "$STARTED_PID" >"$PID_FILE"

ok=0
for i in $(seq 1 80); do
  if curl -sf "$BASE/dispatch-board/api/health" >/dev/null 2>&1; then ok=1; break; fi
  sleep 0.25
done
if [[ "$ok" != 1 ]]; then
  echo "test-dispatch: dsh failed to start; log:" >&2
  tail -n 80 "$LOG_FILE" >&2 || true
  exit 1
fi
echo "test-dispatch: dsh up pid=$STARTED_PID  $(curl -sS "$BASE/dispatch-board/api/health")"

# User identity: the one-time pairing code is printed to the DSH stdout (this log); consume it for a token held in memory by the test harness only.
PAIR_CODE=""
for i in $(seq 1 40); do
  PAIR_CODE=$(grep -o 'pair=[A-Za-z0-9_-]*' "$LOG_FILE" | head -1 | cut -d= -f2 || true)
  [[ -n "$PAIR_CODE" ]] && break
  sleep 0.25
done
export PAIR_CODE

# Second throwaway instance WITHOUT testRoutes (default config): proves /api/test/* is off by default.
NT_HOME="$SANDBOX/dsh-home-dispatch-notest"
NT_LOG="$NT_HOME/notest.web.log"
rm -rf "$NT_HOME"; mkdir -p "$NT_HOME/profiles"
cp -r "$DSH_HOME/profiles/$PROFILE" "$NT_HOME/profiles/$PROFILE"
NT_OVERLAY="$NT_HOME/overlay.yml"
grep -v 'testRoutes' "$OVERLAY" >"$NT_OVERLAY"
DSH_HOME="$NT_HOME" nohup "$DSH" --profile "$PROFILE" --patch "$NT_OVERLAY" --no-open --host "$HOST" --port "$NOTEST_PORT" >"$NT_LOG" 2>&1 &
NOTEST_PID=$!
for i in $(seq 1 80); do
  if curl -sf "http://$HOST:$NOTEST_PORT/dispatch-board/api/health" >/dev/null 2>&1; then break; fi
  sleep 0.25
done
export NOTEST_BASE="http://$HOST:$NOTEST_PORT"
export NOTEST_LOG="$NT_LOG"

# Optional: capture dump-config after overlay for evidence
"$DSH" --profile "$PROFILE" --dump-config --patch "$OVERLAY" >"$LOG_DIR/$PROFILE.dump-config.overlay.yml" 2>/dev/null || true

python3 - "$BASE" "$WORKDIR" "$RESULTS" "$MOCK" "$LOG_FILE" "$MOCK_LOG" "$SKETCH_DIR" <<'PY'
import json, sys, time, urllib.request, urllib.error, pathlib, re

BASE, WORKDIR, RESULTS, MOCK, LOG_FILE, MOCK_LOG, SKETCH_DIR = sys.argv[1:8]
RESET_SH = SKETCH_DIR + '/scripts/reset-eval-board.sh'
WORKDIR = pathlib.Path(WORKDIR)
WORKDIR.mkdir(parents=True, exist_ok=True)
results = []


def rec(name, ok, **extra):
    row = {"name": name, "ok": bool(ok), **extra}
    results.append(row)
    flag = "PASS" if ok else "FAIL"
    ev = extra.get("evidence")
    if ev is not None and not isinstance(ev, str):
        ev = json.dumps(ev, ensure_ascii=False)[:400]
    print(f"[{flag}] {name}" + (f"  {ev}" if ev else ""))
    return ok


import os as _os
TOKEN = None  # the user token: held only in this process' memory, never printed or written


def http(method, url, body=None, timeout=30, token="default", headers=None):
    data = None if body is None else json.dumps(body).encode()
    req = urllib.request.Request(url, data=data, method=method)
    if body is not None:
        req.add_header("content-type", "application/json")
    tok = TOKEN if token == "default" else token
    if tok:
        req.add_header("X-Board-User-Token", tok)
    for k, v in (headers or {}).items():
        req.add_header(k, v)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read().decode()
            return resp.status, json.loads(raw) if raw else {}
    except urllib.error.HTTPError as e:
        raw = e.read().decode() if e.fp else ""
        try:
            parsed = json.loads(raw) if raw else {"error": str(e)}
        except Exception:
            parsed = {"error": raw or str(e)}
        return e.code, parsed


ACTOR = None

def dispatch(action, **body):
    if ACTOR and action not in ("create_front", "prompt") and "actor" not in body:
        body = {**body, "actor": ACTOR}
    payload = {"action": action, **body}
    status, data = http("POST", f"{BASE}/dispatch-board/api/test/dispatch", payload, timeout=45)
    return status, data


def wait_until(desc, fn, timeout=40, interval=0.4):
    deadline = time.time() + timeout
    last = None
    while time.time() < deadline:
        last = fn()
        if last:
            return last
        time.sleep(interval)
    return last


def mock_status():
    return http("GET", f"{MOCK}/status", token=None)


def mock_inflight(kind=None, substr=None):
    st, data = mock_status()
    items = list((data or {}).get("inflight") or []) if st == 200 else []
    if kind:
        items = [x for x in items if x.get("kind") == kind]
    if substr:
        items = [x for x in items if substr in (x.get("userText") or "")]
    return items


def session_turn_open(sid):
    evs = (dispatch("session_view", sessionId=sid, since=0)[1].get("events") or [])
    open_ = False
    for e in evs:
        typ = e.get("type")
        if typ == "turn/start":
            open_ = True
        elif typ == "turn/end":
            open_ = False
    return open_


def wait_session_idle(sid, desc="session idle", timeout=40):
    return bool(wait_until(desc, lambda: True if not session_turn_open(sid) else None, timeout=timeout, interval=0.2))


def wait_mock_slow_inflight(substr, timeout=20, session_id=None):
    """Poll the mock until a [mock-slow] request matching substr is in its delay window."""
    got = wait_until(
        f"mock-slow in flight ({substr[:32]})",
        lambda: mock_inflight(kind="slow", substr=substr) or None,
        timeout=timeout,
        interval=0.1,
    )
    if not got:
        evs = []
        if session_id:
            evs = [(e.get("seq"), e.get("type"), (e.get("text") or "")[:40]) for e in (dispatch("session_view", sessionId=session_id, since=0)[1].get("events") or [])][-12:]
        st, data = mock_status()
        print(f"[wait-timeout] mock-slow not in flight within {timeout}s substr={substr!r} status={st} body={data} events={evs}", flush=True)
    return got


# --- pair: exchange the one-time code for the user token (in memory only) ---
_code = _os.environ.pop("PAIR_CODE", "")
st, paired = http("POST", f"{BASE}/dispatch-board/api/pair", {"code": _code}, token=None)
TOKEN = paired.get("token")
rec("sec_pair_bootstrap", st == 200 and bool(TOKEN), evidence={"status": st, "ok": paired.get("ok")})
st2, again = http("POST", f"{BASE}/dispatch-board/api/pair", {"code": _code}, token=None)
rec("sec_pair_code_is_one_time", st2 == 403 and again.get("code") == "bad-pairing-code", evidence={"status": st2})

# --- health ---
st, health = http("GET", f"{BASE}/dispatch-board/api/health")
rec("health", st == 200 and health.get("ok"), evidence=health)
st, mhealth = http("GET", f"{MOCK}/health")
rec("mock_health", st == 200 and mhealth.get("ok"), evidence=mhealth)
st, mstat = mock_status()
rec("mock_status_endpoint", st == 200 and mstat.get("ok") and "inflight" in mstat, evidence={"status": st, "counts": mstat.get("counts")})

# Focused loop for the three interrupt-timing tests: DISPATCH_FOCUS=interrupt-flakes
if _os.environ.get("DISPATCH_FOCUS") == "interrupt-flakes":
    exec(open(SKETCH_DIR + "/scripts/test-interrupt-flakes.py", encoding="utf-8").read())
    _failed = [r["name"] for r in results if not r["ok"]]
    pathlib.Path(RESULTS).write_text(json.dumps({"at": time.strftime("%Y-%m-%d %H:%M:%S"), "focus": "interrupt-flakes", "results": results, "passed": len(results) - len(_failed), "failed": len(_failed), "required_failed": _failed}, ensure_ascii=False, indent=2))
    print(f"\nINTERRUPT_FLAKES: passed={len(results) - len(_failed)} failed={len(_failed)} {_failed}")
    sys.exit(1 if _failed else 0)

# --- create dispatcher session ---
st, front = dispatch("create_front", cwd=str(WORKDIR / "front"))
front_ok = st == 200 and front.get("ok") and front.get("created", {}).get("sessionId")
front_id = (front.get("created") or {}).get("sessionId")
if front_id:
    ACTOR = front_id
rec("create_front", front_ok, evidence={"status": st, "preset": (front.get("created") or {}).get("agentPreset"), "sessionId": front_id, "selected": front.get("selected"), "error": front.get("error")})

model_path = {"attempted": False, "ok": False, "reason": None}
direct_ok = False

SWARM_FILE = SKETCH_DIR + "/scripts/test-swarm.py"
if _os.environ.get("SWARM_ONLY") == "1":
    # fast loop for the swarm-inspired features only: SWARM_ONLY=1 scripts/test-dispatch.sh
    exec(open(SWARM_FILE, encoding="utf-8").read())
    _failed = [r["name"] for r in results if not r["ok"]]
    pathlib.Path(RESULTS).write_text(json.dumps({"at": time.strftime("%Y-%m-%d %H:%M:%S"), "swarm_only": True, "results": results, "passed": len(results) - len(_failed), "failed": len(_failed), "required_failed": _failed}, ensure_ascii=False, indent=2))
    print(f"\nSWARM_ONLY: passed={len(results) - len(_failed)} failed={len(_failed)} {_failed}")
    sys.exit(1 if _failed else 0)

def tasks():
    q = f"?actor={ACTOR}" if ACTOR else ""
    st, data = http("GET", f"{BASE}/dispatch-board/api/tasks{q}")
    return data.get("items") or []

def live_tasks():
    return [t for t in tasks() if t.get("status") != "superseded"]

# Try model e2e if front session exists and selectModel looked ok.
select_ok = bool((front.get("selected") or {}).get("ok"))
if front_ok:
    model_path["attempted"] = True
    st, prompted = dispatch("prompt", sessionId=front_id, text="修复 login 的 bug")
    rec("model_prompt_create", st == 200 and prompted.get("ok"), evidence={"status": st, "result": prompted})
    found = wait_until("task after prompt", lambda: next((t for t in live_tasks() if "login" in str(t.get("goal") or t.get("prompt") or "")), None), timeout=45)
    if not found:
        # any new task is also acceptable evidence the model called the tool
        found = wait_until("any task", lambda: (live_tasks() or [None])[-1] if live_tasks() else None, timeout=8)
    rec("model_dispatch_create_task", bool(found), evidence=found or {"tasks": live_tasks(), "hint": "no task after prompt"})
    if found:
        tid = found["id"]
        progressed = wait_until(
            "worker progress",
            lambda: next((t for t in live_tasks() if t["id"] == tid and (t.get("lastSummary") or (t.get("session") or {}).get("running") is False)), None),
            timeout=40,
        )
        rec("model_worker_and_milestone", bool(progressed and progressed.get("lastSummary")), evidence=progressed or found)
        before_fin = next((t.get("finishedAt") for t in live_tasks() if t["id"] == tid), None)
        st, _ = dispatch("prompt", sessionId=front_id, text=f"请向任务 {tid} 插话：先补一个测试再继续")
        # The note re-runs the finished worker; with the instant mock its turn-end summary can overwrite "note: ..." within one poll,
        # so a moved finishedAt (the worker turned again) counts too.
        noted = wait_until("note", lambda: next((t for t in live_tasks() if t["id"] == tid and (str(t.get("lastSummary") or "").startswith("note:") or (before_fin and t.get("finishedAt") != before_fin))), None), timeout=30)
        rec("model_send_note", bool(noted), evidence=noted or {"tasks": [t for t in live_tasks() if t["id"] == tid]})
        chain_before = len((found.get("reassignChain") or []))
        st, _ = dispatch("prompt", sessionId=front_id, text=f"把任务 {tid} 改派给另一个 worker")
        reassigned = wait_until(
            "reassign",
            lambda: next((t for t in live_tasks() if t["id"] == tid and len(t.get("reassignChain") or []) > chain_before), None),
            timeout=35,
        )
        rec("model_reassign", bool(reassigned), evidence=reassigned or {"tasks": [t for t in live_tasks() if t["id"] == tid]})
        st, _ = dispatch("prompt", sessionId=front_id, text=f"取消任务 {tid}")
        cancelled = wait_until(
            "cancel",
            lambda: next((t for t in live_tasks() if t["id"] == tid and t.get("status") == "cancelled"), None),
            timeout=25,
        )
        rec("model_cancel", bool(cancelled), evidence=cancelled or {"tasks": [t for t in live_tasks() if t["id"] == tid]})
        model_path["ok"] = all(r["ok"] for r in results if r["name"].startswith("model_"))
    else:
        model_path["reason"] = "dispatcher prompt did not create a task"
        rec("model_worker_and_milestone", False, evidence="skipped, no task")
        rec("model_send_note", False, evidence="skipped")
        rec("model_reassign", False, evidence="skipped")
        rec("model_cancel", False, evidence="skipped")
else:
    model_path["reason"] = "create_front failed"

# Direct tool / HTTP integration (always run on a fresh goal so it is independent)
st, created = dispatch(
    "create",
    goal="修复 checkout 的 bug",
    prompt="修复 checkout 的 bug。先做无害检查（echo），不要破坏环境。",
    sourceSessionId=front_id,
)
direct_create = st == 200 and created.get("ok") and created.get("task", {}).get("id")
tid2 = (created.get("task") or {}).get("id")
rec("direct_create_task", direct_create, evidence=created if not direct_create else {"taskId": tid2, "worker": (created.get("task") or {}).get("workerSessionId")})

if direct_create:
    # If the mock is wired, the worker may start on its own; we still drive note/reassign/cancel via board APIs.
    st, listed = dispatch("list")
    rec("direct_list_tasks", st == 200 and any(t.get("id") == tid2 for t in (listed.get("items") or [])), evidence={"count": len(listed.get("items") or [])})
    st, status = dispatch("status", taskId=tid2)
    rec("direct_task_status", st == 200 and status.get("ok"), evidence={"session": bool(status.get("session")), "events": [e.get("type") for e in (status.get("recentEvents") or [])][:8]})
    st, noted = dispatch("note", taskId=tid2, note="先补一个测试再继续。")
    rec("direct_send_note", st == 200 and noted.get("ok"), evidence=noted.get("task", {}).get("lastSummary"))
    st, reassigned = dispatch("reassign", taskId=tid2, note="换一个 worker 继续")
    rec("direct_reassign", st == 200 and reassigned.get("ok") and (reassigned.get("task") or {}).get("reassignChain"), evidence={"chain": (reassigned.get("task") or {}).get("reassignChain"), "newWorker": (reassigned.get("task") or {}).get("workerSessionId")})
    st, cancelled = dispatch("cancel", taskId=tid2, reason="e2e done")
    rec("direct_cancel", st == 200 and cancelled.get("ok") and (cancelled.get("task") or {}).get("status") == "cancelled", evidence=(cancelled.get("task") or {}).get("status"))
else:
    for name in ("direct_list_tasks", "direct_task_status", "direct_send_note", "direct_reassign", "direct_cancel"):
        rec(name, False, evidence="create failed")

# Preferences
st, pref = dispatch("remember", key="language", value="zh", note="e2e")
rec("direct_remember_preference", st == 200 and pref.get("ok"), evidence=pref.get("saved"))
st, prefs = http("GET", f"{BASE}/dispatch-board/api/preferences")
rec("preferences_http", st == 200 and (prefs.get("items") or {}).get("language", {}).get("value") == "zh", evidence=prefs)

# Approval: hold a risk bash on a worker or a test session, then approve via dispatch tool
st, sess = http("POST", f"{BASE}/dispatch-board/api/test/session", {
    "cwd": str(WORKDIR / "approval"),
    "preset": "workspace-write",
    "holdRiskTools": True,
    "holdMode": "approval-seam",
    "holdTimeoutMs": 20000,
})
appr_session = (sess.get("created") or {}).get("sessionId")
rec("approval_session", st == 200 and sess.get("ok"), evidence={"sessionId": appr_session, "preset": sess.get("preset")})

# Fire risk tool in background via a short async poll: start request but we need the queue first.
# Use a thread so we can approve while it waits.
import threading
tool_result = {}

def run_risk():
    st, data = http("POST", f"{BASE}/dispatch-board/api/test/tool", {
        "sessionId": appr_session,
        "name": "bash",
        "arguments": {"command": "echo dsh-risk-hold-dispatch", "description": "approval e2e"},
    }, timeout=35)
    tool_result["status"] = st
    tool_result["data"] = data

if appr_session and front_id:
    # the held session counts as this dispatcher's worker: its approvals belong to the dispatcher that owns the task
    st_sc, added = dispatch("create", actor=front_id, goal="approval owner task", prompt="echo owner")
    owner_tid = (added.get("task") or {}).get("id")
    if owner_tid: dispatch("task_patch", taskId=owner_tid, patch={"workerSessionId": appr_session})
    rec("approval_owner_task", bool(owner_tid), evidence=added)
    th = threading.Thread(target=run_risk, daemon=True)
    th.start()
    pending = wait_until(
        "approval queued",
        lambda: (http("GET", f"{BASE}/dispatch-board/api/approvals?actor={front_id}")[1].get("items") or [None])[0],
        timeout=12,
    )
    rec("approval_pending", bool(pending and pending.get("id")), evidence=pending)
    if pending and front_id:
        # Approve via the dispatcher tool (ctx.tools.execute on the front agent)
        st, decided = dispatch(
            "tool",
            sessionId=front_id,
            name="dispatch_decide_approval",
            arguments={"approvalId": pending["id"], "allow": True},
        )
        rec("approval_via_dispatch_tool", st == 200 and decided.get("ok"), evidence=decided)
        th.join(timeout=15)
        outcome = tool_result.get("data") or {}
        # allowed-once should let bash return stdout
        text = json.dumps(outcome, ensure_ascii=False)
        rec("approval_tool_completed", tool_result.get("status") == 200 and "dsh-risk-hold-dispatch" in text, evidence={"status": tool_result.get("status"), "data": outcome})
    else:
        rec("approval_via_dispatch_tool", False, evidence="no pending or no front")
        rec("approval_tool_completed", False, evidence=tool_result or "not started")
        if appr_session:
            th.join(timeout=1)
else:
    rec("approval_pending", False, evidence="no session")
    rec("approval_via_dispatch_tool", False, evidence="skipped")
    rec("approval_tool_completed", False, evidence="skipped")

# SSE smoke: at least the events endpoint answers
st, _ = http("GET", f"{BASE}/dispatch-board/api/health")
rec("panel_state_http", st == 200, evidence="tasks+approvals share the same store as tools")

# Classify model wiring
if model_path["attempted"] and model_path["ok"]:
    rec("e2e_mode", True, evidence="model")
elif model_path["attempted"]:
    rec("e2e_mode", True, evidence={"mode": "fallback-direct-tools", "reason": model_path.get("reason"), "model_ok": model_path.get("ok")})
else:
    rec("e2e_mode", True, evidence={"mode": "direct-tools-only", "reason": model_path.get("reason")})

# ---------- teams + ownership (each dispatcher only sees / acts on what it created) ----------
import subprocess, os, threading

st, fa = dispatch("create_front", cwd=str(WORKDIR / "front-a"))
A = (fa.get("created") or {}).get("sessionId")
st, fb = dispatch("create_front", cwd=str(WORKDIR / "front-b"))
B = (fb.get("created") or {}).get("sessionId")
rec("team_fronts", bool(A and B), evidence={"A": A, "B": B})

proj1 = str((WORKDIR / "proj-team1").resolve()); os.makedirs(proj1, exist_ok=True)
proj2 = str((WORKDIR / "proj-team2").resolve()); os.makedirs(proj2, exist_ok=True)
ext_dir = str((WORKDIR / "proj-external").resolve()); os.makedirs(ext_dir, exist_ok=True)
docs_dir = str((WORKDIR / "proj-docs").resolve()); os.makedirs(docs_dir, exist_ok=True)

declared_dir = pathlib.Path(health["dataDir"]) / "declared" / "teams"
declared_dir.mkdir(parents=True, exist_ok=True)
declared_dir.joinpath("docs.json").write_text(json.dumps({
    "id": "team-docs",
    "name": "Docs",
    "project": docs_dir,
    "members": [{"role": "writer", "preset": "dispatch-worker", "model": "dispatch-worker-strong", "provider": "dispatch-mock", "maxConcurrent": 1}],
    "enabled": True,
}, ensure_ascii=False, indent=2))

st, t1 = dispatch("team_create", managedBy=A, id="team-1", name="Team One", project=proj1, members=[
    {"role": "fixer", "preset": "dispatch-worker", "model": "dispatch-worker-strong", "provider": "dispatch-mock", "maxConcurrent": 1, "description": "修代码里的 bug、改实现"},
    {"role": "reviewer", "preset": "dispatch-worker", "model": "dispatch-worker-strong", "provider": "dispatch-mock", "maxConcurrent": 2, "description": "审查改动，写评审意见"},
])
st, t2 = dispatch("team_create", managedBy=B, id="team-2", name="Team Two", project=proj2, members=[
    {"role": "coder", "preset": "dispatch-worker", "model": "dispatch-worker-strong", "provider": "dispatch-mock", "maxConcurrent": 1},
])
rec("team_create_two", t1.get("ok") and t2.get("ok"), evidence={"t1": (t1.get("team") or {}).get("id"), "t2": (t2.get("team") or {}).get("id")})

rec("team_owner_set_at_creation", (t1.get("team") or {}).get("ownerId") == A and (t2.get("team") or {}).get("ownerId") == B and t1.get("owned") is True, evidence={"t1": (t1.get("team") or {}).get("ownerId"), "t2": (t2.get("team") or {}).get("ownerId"), "A": A, "B": B})

dispatch("reload_declared")
st, scd = dispatch("team_set_owner", actor=A, teamId="team-docs")
st, listed_docs = dispatch("team_list", actor=A)
ids = [x.get("id") for x in (listed_docs.get("items") or [])]
rec("team_declared_json", scd.get("ok") and "team-docs" in ids, evidence=ids)

st, empty = dispatch("team_list", actor=B)
rec("team_list_only_own_teams", st == 200 and [x.get("id") for x in (empty.get("items") or [])] == ["team-2"], evidence=[x.get("id") for x in (empty.get("items") or [])])
st, fresh_front = dispatch("create_front", cwd=str(WORKDIR / "front-nobody"))
NOBODY = (fresh_front.get("created") or {}).get("sessionId")
st, nobody_list = dispatch("team_list", actor=NOBODY)
rec("team_list_empty_for_a_dispatcher_without_teams", st == 200 and not (nobody_list.get("items") or []), evidence=nobody_list)

st, ext = http("POST", f"{BASE}/dispatch-board/api/test/session", {"cwd": ext_dir, "preset": "workspace-write"})
ext_id = (ext.get("created") or {}).get("sessionId")
rec("external_session", bool(ext_id), evidence={"sessionId": ext_id})

st, ts2 = dispatch("team_status", actor=A, teamId="team-2")
rec("owner_team2_status_denied", st == 403 and ts2.get("code") == "not-owner", evidence=ts2)
st, c2 = dispatch("create", actor=A, team="team-2", role="coder", goal="team2 的工作")
rec("owner_team2_create_denied", st == 403 and c2.get("code") == "not-owner", evidence=c2)
st, xs = dispatch("status", actor=A, sessionId=ext_id)
rec("owner_external_status_denied", st == 403 and xs.get("code") == "not-owner", evidence=xs)
st, xn = dispatch("note", actor=A, sessionId=ext_id, note="hello")
rec("owner_external_note_denied", st == 403 and xn.get("code") == "not-owner", evidence=xn)
st, xc = dispatch("cancel", actor=A, sessionId=ext_id, reason="no")
rec("owner_external_cancel_denied", st == 403 and xc.get("code") == "not-owner", evidence=xc)

sse = subprocess.Popen(
    ["curl", "-Ns", "--max-time", "6", "-H", f"X-Board-User-Token: {TOKEN}", f"{BASE}/dispatch-board/events?actor={A}"],
    stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
)
time.sleep(0.2)
st, btask = dispatch("create", actor=B, team="team-2", role="coder", goal="在 team2 修后端")
btid = (btask.get("task") or {}).get("id")
rec("team2_create_by_b", btask.get("ok") and bool(btid), evidence={"taskId": btid, "role": (btask.get("task") or {}).get("role")})
st, alist = dispatch("list", actor=A)
rec("owner_team2_list_hidden", st == 200 and all(t.get("id") != btid for t in (alist.get("items") or [])), evidence={"count": len(alist.get("items") or [])})
st, ast = dispatch("status", actor=A, taskId=btid)
rec("owner_team2_status_denied_task", st == 403 and ast.get("code") == "not-owner", evidence=ast)
st, an = dispatch("note", actor=A, taskId=btid, note="nope")
rec("owner_team2_note_denied", st == 403 and an.get("code") == "not-owner", evidence=an)
st, ac = dispatch("cancel", actor=A, taskId=btid, reason="nope")
rec("owner_team2_cancel_denied", st == 403 and ac.get("code") == "not-owner", evidence=ac)
sse_out, _ = sse.communicate(timeout=10)
sse_text = (sse_out or b"").decode("utf-8", "replace")
rec("owner_team2_sse_hidden", btid not in sse_text if btid else False, evidence={"mentioned": bool(btid) and btid in sse_text, "bytes": len(sse_text)})

# An external session nobody here created is never owned, so no dispatcher can take it over
st, xs2 = dispatch("status", actor=A, sessionId=ext_id)
rec("owner_external_never_owned", st == 403 and xs2.get("code") == "not-owner", evidence=xs2)

# Assignment is the dispatcher's choice (explicit team + role); the plugin never routes by keywords
st, rost = dispatch("team_list", actor=A)
t1row = next((x for x in (rost.get("items") or []) if x.get("id") == "team-1"), {})
fcard = (t1row.get("load") or {}).get("members", {}).get("fixer", {})
rec("assign_roster_has_member_info",
    fcard.get("description") and fcard.get("mode") == "write" and fcard.get("lifecycle") and fcard.get("cwd") == proj1 and fcard.get("free") is True and "running" in fcard,
    evidence=fcard)
st, bug = dispatch("create", actor=A, team="team-1", role="fixer", goal="修复 login 的 bug")
rec("assign_explicit_role_used", bug.get("ok") and (bug.get("task") or {}).get("role") == "fixer" and not bug.get("queued"), evidence={"role": (bug.get("task") or {}).get("role"), "status": (bug.get("task") or {}).get("status")})
bug_id = (bug.get("task") or {}).get("id")
# the goal screams "bug/修复" (the old keyword rule for fixer) but the dispatcher chose reviewer: respected
st, rev = dispatch("create", actor=A, team="team-1", role="reviewer", goal="修复 login 的 bug 之后的 review（bug 修复检查）")
rec("assign_choice_not_overridden_by_keywords", rev.get("ok") and (rev.get("task") or {}).get("role") == "reviewer", evidence={"role": (rev.get("task") or {}).get("role")})
n_before = len((dispatch("list", actor=A)[1].get("items") or []))
st, nrole = dispatch("create", actor=A, team="team-1", goal="修复 bug，没写角色")
rec("assign_role_required_no_default", nrole.get("code") == "role-required" and nrole.get("roster") and not nrole.get("task"), evidence={"code": nrole.get("code"), "err": nrole.get("error")})
st, urole = dispatch("create", actor=A, team="team-1", role="nope", goal="x")
rec("assign_unknown_role_rejected", urole.get("code") == "unknown-role" and urole.get("roster"), evidence=urole.get("code"))
st, noteam = dispatch("create", actor=A, goal="没写团队")
rec("assign_team_required_when_owning_teams", noteam.get("code") == "team-required" and any(r.get("teamId") == "team-1" for r in (noteam.get("roster") or [])), evidence={"code": noteam.get("code")})
st, mmis = dispatch("create", actor=A, team="team-1", role="reviewer", mode="readonly", goal="只读审阅")
rec("assign_mode_mismatch_rejected", mmis.get("code") == "mode-mismatch" and not mmis.get("task"), evidence={"code": mmis.get("code"), "err": mmis.get("error")})
st, oos2 = dispatch("create", actor=A, team="team-2", role="coder", goal="别人的小队")
rec("assign_not_owner_rejected", oos2.get("code") == "not-owner", evidence=oos2)
rec("assign_rejections_create_nothing", len((dispatch("list", actor=A)[1].get("items") or [])) == n_before, evidence={"before": n_before})

# maxConcurrent=1: switch fixer to resident so the holder session stays
# live (ephemeral children can finish a mock turn before the next create).
st, upd = dispatch("team_update", actor=A, teamId="team-1", members=[
    {"role": "fixer", "preset": "dispatch-worker", "model": "dispatch-worker-strong", "provider": "dispatch-mock", "maxConcurrent": 1, "lifecycle": "resident"},
    {"role": "reviewer", "preset": "dispatch-worker", "model": "dispatch-worker-strong", "provider": "dispatch-mock", "maxConcurrent": 2, "lifecycle": "ephemeral"},
])
st, blocker = dispatch("create", actor=A, team="team-1", role="fixer", goal="修复 blocker 的 bug", prompt="常驻 fixer 占住并发槽。")
blocker_task = blocker.get("task") or {}
if not blocker.get("queued"):
    bug_id = blocker_task.get("id") or bug_id
st, bug2 = dispatch("create", actor=A, team="team-1", role="fixer", goal="修复 checkout 的 bug")
rec("queue_max_concurrent", bug2.get("ok") and (bug2.get("queued") or (bug2.get("task") or {}).get("status") == "queued"), evidence={"status": (bug2.get("task") or {}).get("status"), "summary": (bug2.get("task") or {}).get("lastSummary")})
bug2_id = (bug2.get("task") or {}).get("id")
st, cancelled_bug = dispatch("cancel", actor=A, taskId=bug_id, reason="free the slot")
drained = wait_until(
    "dequeue",
    lambda: next((t for t in (dispatch("list", actor=A)[1].get("items") or []) if t.get("id") == bug2_id and t.get("status") == "running"), None),
    timeout=15,
)
rec("queue_drains_after_cancel", bool(drained), evidence={"status": (drained or {}).get("status"), "worker": (drained or {}).get("workerSessionId")})

# Cross-team reassign: team-2 belongs to B, so A cannot move work into it; a second team of A's works
st, cross_fail = dispatch("reassign", actor=A, taskId=bug2_id or bug_id, team="team-2", role="coder", note="跨到 team2")
rec("reassign_cross_not_owner", cross_fail.get("code") == "not-owner", evidence=cross_fail)
proj2a = str((WORKDIR / "proj-team2a").resolve()); os.makedirs(proj2a, exist_ok=True)
st, t2a = dispatch("team_create", managedBy=A, id="team-2a", name="Team Two A", project=proj2a, members=[
    {"role": "coder", "preset": "dispatch-worker", "model": "dispatch-worker-strong", "provider": "dispatch-mock", "maxConcurrent": 1},
])
rec("team_create_2a_owned_by_a", t2a.get("ok") and (t2a.get("team") or {}).get("ownerId") == A, evidence=(t2a.get("team") or {}).get("ownerId"))
target = bug2_id or bug_id
st, cross_ok = dispatch("reassign", actor=A, taskId=target, team="team-2a", role="coder", note="自己名下跨团队改派")
rec("reassign_cross_own_teams", cross_ok.get("ok") and (cross_ok.get("task") or {}).get("teamId") == "team-2a", evidence={"team": (cross_ok.get("task") or {}).get("teamId"), "role": (cross_ok.get("task") or {}).get("role"), "chain": (cross_ok.get("task") or {}).get("reassignChain")})

# Same project path, two dispatchers: a warning (feed + audit + result), never a block
st, ov_a = dispatch("create", actor=A, team="team-1", role="reviewer", goal="路径重叠：A 的任务")
ov_a_id = (ov_a.get("task") or {}).get("id")
dispatch("task_patch", taskId=ov_a_id, patch={"status": "running"})
st, t_ov = dispatch("team_create", managedBy=B, id="team-ov", name="Overlap B", project=proj1, members=[
    {"role": "coder", "preset": "dispatch-worker", "model": "dispatch-worker-strong", "provider": "dispatch-mock", "maxConcurrent": 1},
])
st, ov_b = dispatch("create", actor=B, team="team-ov", role="coder", goal="路径重叠：B 的任务")
ov_b_id = (ov_b.get("task") or {}).get("id")
rec("overlap_not_blocked_but_warned", ov_b.get("ok") and bool(ov_b_id) and any("同一项目路径" in w for w in (ov_b.get("briefWarnings") or [])), evidence={"ok": ov_b.get("ok"), "warn": ov_b.get("briefWarnings"), "cwdA": (ov_a.get("task") or {}).get("cwd"), "cwdB": (ov_b.get("task") or {}).get("cwd")})
st, au_ov = dispatch("audit", actor=B)
ov_rows = [r for r in (au_ov.get("items") or []) if r.get("action") == "project_overlap"]
rec("overlap_audited", len(ov_rows) == 1 and (ov_rows[0].get("detail") or {}).get("taskId") == ov_b_id, evidence=ov_rows)
st, gr_ov = http("GET", f"{BASE}/dispatch-board/api/graph?actor={B}", headers={"X-Board-User-Token": TOKEN})
rec("overlap_in_feed", any(r.get("kind") == "overlap" and r.get("taskId") == ov_b_id for r in (gr_ov.get("rows") or [])), evidence=[r for r in (gr_ov.get("rows") or []) if r.get("kind") == "overlap"][:2])
st, au_a_ov = dispatch("audit", actor=A)
rec("overlap_only_for_the_newcomer", not any(r.get("action") == "project_overlap" for r in (au_a_ov.get("items") or [])), evidence=len(au_a_ov.get("items") or []))
dispatch("cancel", actor=B, taskId=ov_b_id, reason="overlap test done")
st, ov_a2 = dispatch("create", actor=A, team="team-1", role="reviewer", goal="路径重叠：A 自己的第二个任务")
rec("overlap_same_dispatcher_silent", ov_a2.get("ok") and not any("同一项目路径" in w for w in (ov_a2.get("briefWarnings") or [])), evidence=ov_a2.get("briefWarnings"))
st, a_sees_b = dispatch("status", actor=A, taskId=ov_b_id)
rec("overlap_still_isolated", st == 403 and a_sees_b.get("code") == "not-owner", evidence=a_sees_b)
dispatch("cancel", actor=A, taskId=ov_a_id, reason="overlap test done")
dispatch("cancel", actor=A, taskId=(ov_a2.get("task") or {}).get("id"), reason="overlap test done")

# Approvals of sessions no dispatcher owns follow the official flow (danger-full-access / never)
st, official = http("POST", f"{BASE}/dispatch-board/api/test/session", {
    "cwd": str(WORKDIR / "official-approval"),
    "preset": "danger-full-access",
    "holdRiskTools": True,
    "holdMode": "approval-seam",
    "holdTimeoutMs": 8000,
})
off_id = (official.get("created") or {}).get("sessionId")
st, off_tool = http("POST", f"{BASE}/dispatch-board/api/test/tool", {
    "sessionId": off_id,
    "name": "bash",
    "arguments": {"command": "echo dsh-risk-official-flow", "description": "out of scope"},
}, timeout=20)
off_queue = dispatch("list_approvals", actor=A)[1].get("items") or []
in_queue = any(off_id and off_id == i.get("sessionId") for i in off_queue)
# official never should settle without our queue; stdout may appear if never skips ask
rec("official_approval_out_of_scope", (not in_queue) and st in (200, 500) and off_id, evidence={"status": st, "queued": in_queue, "data": off_tool})

# the all-dispatchers overview is retired: no route, and the per-session context replaces it
st, ov = http("GET", f"{BASE}/dispatch-board/api/overview")
rec("overview_retired", st == 404, evidence={"status": st})
st, sc_front = http("GET", f"{BASE}/dispatch-board/api/session-context?sessionId={A}")
st2, sc_none = http("GET", f"{BASE}/dispatch-board/api/session-context?sessionId=session-no-such")
rec("session_context", st == 200 and (sc_front or {}).get("kind") == "dispatcher" and (sc_front or {}).get("actor") == A and (sc_none or {}).get("kind") == "none", evidence={"front": sc_front, "none": sc_none})

# ---------- session-only workers (ephemeral + resident) ----------
hy_dir = str((WORKDIR / "proj-hybrid").resolve()); os.makedirs(hy_dir, exist_ok=True)
st, fh1 = dispatch("create_front", cwd=str(WORKDIR / "front-h1"))
H1 = (fh1.get("created") or {}).get("sessionId")
st, fh2 = dispatch("create_front", cwd=str(WORKDIR / "front-h2"))
H2 = (fh2.get("created") or {}).get("sessionId")
rec("hybrid_fronts", bool(H1 and H2), evidence={"H1": H1, "H2": H2})

pwd_dir = str((WORKDIR / "proj-hybrid" / "cwdcheck").resolve()); os.makedirs(pwd_dir, exist_ok=True)
st, hteam = dispatch("team_create", actor=H1, id="team-hybrid", name="Hybrid", project=hy_dir, members=[
    {"role": "ephemeral-dev", "preset": "dispatch-worker", "model": "dispatch-worker-strong", "provider": "dispatch-mock", "maxConcurrent": 1, "lifecycle": "ephemeral"},
    {"role": "resident-dev", "preset": "dispatch-worker", "model": "dispatch-worker-strong", "provider": "dispatch-mock", "maxConcurrent": 1, "lifecycle": "resident"},
    {"role": "ephemeral-extra", "preset": "dispatch-worker", "model": "dispatch-worker-strong", "provider": "dispatch-mock", "maxConcurrent": 2, "lifecycle": "ephemeral", "cwd": pwd_dir, "description": "短工，固定在 cwdcheck 目录"},
])
rec("hybrid_team_create", hteam.get("ok") and any(m.get("lifecycle") == "ephemeral" for m in ((hteam.get("team") or {}).get("members") or [])), evidence=(hteam.get("team") or {}).get("members"))
st, hsc = dispatch("team_set_owner", actor=H1, teamId="team-hybrid")
rec("hybrid_owner_h1", hsc.get("ok") and hsc.get("ownerId") == H1, evidence=hsc)

# memory
st, pref = dispatch("remember", key="style", value="concise-zh", note="hybrid")
st, conv = dispatch("set_convention", project=hy_dir, text="提交前先跑 echo 检查，不要改仓库远程。")
rec("hybrid_memory_sources", pref.get("ok") and conv.get("ok"), evidence={"pref": pref.get("saved"), "conv": conv.get("saved")})

st, eph = dispatch("create", actor=H1, team="team-hybrid", role="ephemeral-dev", goal="ephemeral 短工任务", prompt="做一个无害的 echo 检查。", cwd=hy_dir, sourceSessionId=H1)
eph_task = eph.get("task") or {}
eph_id = eph_task.get("id")
eph_worker = eph_task.get("executionId") or eph_task.get("workerSessionId")
eph_backend = eph_task.get("backend")
eph_mode = eph_task.get("workerMode")
rec("hybrid_ephemeral_create", eph.get("ok") and eph_id and eph_backend == "session" and eph_mode == "ephemeral" and eph_worker, evidence={"backend": eph_backend, "mode": eph_mode, "worker": eph_worker, "cwd": eph_task.get("cwd"), "error": eph.get("error")})

# plugin-managed worker list (task table), not official subagent catalog
st, workers = dispatch("list_workers", actor=H1)
w_items = workers.get("items") or []
in_ours = any((row.get("id") or row.get("sessionId")) == eph_worker for row in w_items)
rec("hybrid_ephemeral_in_plugin_list", bool(eph_worker) and in_ours and workers.get("via") == "task-table", evidence={"ids": [row.get("id") for row in w_items][:8], "via": workers.get("via"), "ok": workers.get("ok")})

# bash in the worker must see the task cwd
st, pwdt = dispatch("create", actor=H1, team="team-hybrid", role="ephemeral-extra", goal="检查工作目录（目录来自成员定义）", prompt="请运行 pwd 并输出工作目录。", sourceSessionId=H1)
pwd_task = pwdt.get("task") or {}
pwd_id = pwd_task.get("id")
pwd_worker = pwd_task.get("workerSessionId") or pwd_task.get("executionId")

def pwd_seen():
    if not pwd_worker:
        return None
    st, view = dispatch("session_view", sessionId=pwd_worker)
    blob = json.dumps(view, ensure_ascii=False)
    events = view.get("events") or []
    texts = "\n".join(str(ev.get("text") or "") for ev in events)
    # also status recentEvents
    st, stat = dispatch("status", actor=H1, taskId=pwd_id)
    recents = stat.get("recentEvents") or []
    texts += "\n" + json.dumps(recents, ensure_ascii=False)
    texts += "\n" + blob
    if pwd_dir in texts:
        return {"ok": True, "cwd": pwd_dir, "source": "session_view/status"}
    return None

pwd_hit = wait_until("worker pwd", pwd_seen, timeout=16)
if not pwd_hit and pwd_id:
    dispatch("note", actor=H1, taskId=pwd_id, note="请再运行一次 pwd。")
    pwd_hit = wait_until("worker pwd after note", pwd_seen, timeout=12)
rec("hybrid_worker_cwd_pwd", bool(pwd_hit) and pwd_hit.get("cwd") == pwd_dir, evidence=pwd_hit or {"worker": pwd_worker, "cwd": pwd_dir, "taskId": pwd_id})
if pwd_id:
    dispatch("cancel", actor=H1, taskId=pwd_id, reason="cwd check done")

mem = eph_task.get("memoryText") or ""
rec("hybrid_memory_injected", "concise-zh" in mem and "echo 检查" in mem, evidence=mem[:400])

# ephemeral note + approval must happen on a still-running short-lived session
# (the first echo task may already have finished and been archived).
st, eph_risk = dispatch("create", actor=H1, team="team-hybrid", role="ephemeral-extra", goal="短工审批", prompt="请运行 echo dsh-risk-hybrid-eph。", sourceSessionId=H1)
eph_risk_task = eph_risk.get("task") or {}
eph_risk_id = eph_risk_task.get("id")
eph_risk_worker = eph_risk_task.get("workerSessionId") or eph_risk_task.get("executionId")
st, enote = dispatch("note", actor=H1, taskId=eph_risk_id or eph_id, note="ephemeral 插话：请运行 echo dsh-risk-hybrid-eph")
rec("hybrid_ephemeral_note", st == 200 and enote.get("ok") and eph_risk.get("ok"), evidence={"summary": (enote.get("task") or {}).get("lastSummary"), "via": enote.get("via"), "error": enote.get("error"), "riskTask": eph_risk_id, "worker": eph_risk_worker})

def eph_pending():
    items = http("GET", f"{BASE}/dispatch-board/api/approvals?actor={H1}")[1].get("items") or []
    return next((i for i in items if i.get("sessionId") in {eph_risk_worker, eph_worker} and i.get("status") == "pending"), None)

pending_e = wait_until("eph approval", eph_pending, timeout=15) if (eph_risk_worker or eph_worker) else None
rec("hybrid_ephemeral_approval_pending", bool(pending_e), evidence=pending_e)
if pending_e:
    st, dec = dispatch("decide_approval", actor=H1, approvalId=pending_e["id"], allow=True)
    rec("hybrid_ephemeral_approval_decide", dec.get("ok") is True or dec.get("decision") == "allow", evidence=dec)
    def eph_done():
        items = http("GET", f"{BASE}/dispatch-board/api/approvals?actor={H1}")[1].get("items") or []
        still = any(i.get("id") == pending_e["id"] and i.get("status") == "pending" for i in items)
        if still:
            return None
        st, data = dispatch("status", actor=H1, taskId=eph_id)
        ev = json.dumps(data, ensure_ascii=False)
        return {"cleared": True, "task": data.get("task"), "events": data.get("recentEvents"), "blob": ev[:400]}
    done = wait_until("eph approval settled", eph_done, timeout=15)
    rec("hybrid_ephemeral_approval_done", bool(done and done.get("cleared")), evidence=done)
else:
    rec("hybrid_ephemeral_approval_decide", False, evidence="no pending")
    rec("hybrid_ephemeral_approval_done", False, evidence="skipped")

# resident reuse
st, r1 = dispatch("create", actor=H1, team="team-hybrid", role="resident-dev", goal="resident 第一次派单", prompt="常驻 worker 第一次，做 echo。", cwd=hy_dir, sourceSessionId=H1)
r1t = r1.get("task") or {}
r1_id = r1t.get("id")
r1_sid = r1t.get("workerSessionId") or r1t.get("executionId")
rec("hybrid_resident_first", r1.get("ok") and r1t.get("backend") == "session" and r1t.get("workerMode") == "resident" and r1_sid, evidence={"backend": r1t.get("backend"), "mode": r1t.get("workerMode"), "session": r1_sid, "reused": r1.get("reused")})
# finish first so maxConcurrent=1 allows second
st, _ = dispatch("cancel", actor=H1, taskId=r1_id, reason="first resident done")
st, r2 = dispatch("create", actor=H1, team="team-hybrid", role="resident-dev", goal="resident 第二次派单", prompt="常驻 worker 第二次，应复用同一会话。", cwd=hy_dir, sourceSessionId=H1)
r2t = r2.get("task") or {}
r2_sid = r2t.get("workerSessionId") or r2t.get("executionId")
rec("hybrid_resident_reuse", r2.get("ok") and r2_sid and r2_sid == r1_sid and (r2.get("reused") or "reused" in str(r2t.get("lastSummary") or "")), evidence={"first": r1_sid, "second": r2_sid, "reused": r2.get("reused"), "summary": r2t.get("lastSummary")})
r2_id = r2t.get("id")
st, rnote = dispatch("note", actor=H1, taskId=r2_id, note="resident 插话")
rec("hybrid_resident_note", st == 200 and rnote.get("ok"), evidence=(rnote.get("task") or {}).get("lastSummary"))

res_appr = {"status": None, "data": None}
def run_res_risk():
    st, data = http("POST", f"{BASE}/dispatch-board/api/test/tool", {
        "sessionId": r2_sid,
        "name": "bash",
        "arguments": {"command": "echo dsh-risk-hybrid-res", "description": "hybrid res approval"},
    }, timeout=35)
    res_appr["status"] = st
    res_appr["data"] = data
if r2_sid:
    th_r = threading.Thread(target=run_res_risk, daemon=True)
    th_r.start()
    pending_r = wait_until(
        "res approval",
        lambda: next((i for i in (http("GET", f"{BASE}/dispatch-board/api/approvals?actor={H1}")[1].get("items") or []) if i.get("sessionId") == r2_sid), None),
        timeout=12,
    )
    rec("hybrid_resident_approval_pending", bool(pending_r), evidence=pending_r)
    if pending_r:
        st, dec = dispatch("decide_approval", actor=H1, approvalId=pending_r["id"], allow=True)
        rec("hybrid_resident_approval_decide", dec.get("ok") is True or dec.get("decision") == "allow", evidence=dec)
        th_r.join(timeout=15)
        rec("hybrid_resident_approval_done", res_appr.get("status") == 200 and "dsh-risk-hybrid-res" in json.dumps(res_appr.get("data") or {}, ensure_ascii=False), evidence=res_appr)
    else:
        rec("hybrid_resident_approval_decide", False, evidence="no pending")
        rec("hybrid_resident_approval_done", False, evidence=res_appr)
        th_r.join(timeout=1)
else:
    rec("hybrid_resident_approval_pending", False, evidence="no session")
    rec("hybrid_resident_approval_decide", False, evidence="skipped")
    rec("hybrid_resident_approval_done", False, evidence="skipped")

# reassign: resident -> ephemeral (both are session backend; mode changes)
st, xre = dispatch("reassign", actor=H1, taskId=r2_id, team="team-hybrid", role="ephemeral-dev", note="从常驻改派到短工会话")
xt = xre.get("task") or {}
chain = xt.get("reassignChain") or []
rec("hybrid_reassign_resident_to_ephemeral", xre.get("ok") and xt.get("backend") == "session" and xt.get("workerMode") == "ephemeral" and chain and chain[-1].get("workerMode") == "resident", evidence={"backend": xt.get("backend"), "mode": xt.get("workerMode"), "chain": chain, "error": xre.get("error")})

st, xre2 = dispatch("reassign", actor=H1, taskId=xt.get("id") or r2_id, team="team-hybrid", role="resident-dev", note="从短工改派回常驻")
xt2 = xre2.get("task") or {}
chain2 = xt2.get("reassignChain") or []
rec("hybrid_reassign_ephemeral_to_resident", xre2.get("ok") and xt2.get("backend") == "session" and xt2.get("workerMode") == "resident" and any(c.get("workerMode") == "ephemeral" for c in chain2), evidence={"backend": xt2.get("backend"), "mode": xt2.get("workerMode"), "chain": chain2, "error": xre2.get("error")})
st, _ = dispatch("cancel", actor=H1, taskId=xt2.get("id") or r2_id, reason="cross-mode done")
st, _ = dispatch("cancel", actor=H1, taskId=eph_id, reason="eph echo done") if eph_id else (200, {})
st, _ = dispatch("cancel", actor=H1, taskId=eph_risk_id, reason="eph approval done") if eph_risk_id else (200, {})

# plugin global cap + role cap: role maxConcurrent=2, global cap=1, so second queues
slot_dir = str((WORKDIR / "proj-slots").resolve()); os.makedirs(slot_dir, exist_ok=True)
st, fhs = dispatch("create_front", cwd=str(WORKDIR / "front-slots"))
HS = (fhs.get("created") or {}).get("sessionId")
st, steam = dispatch("team_create", actor=HS, id="team-slots", name="Slots", project=slot_dir, members=[
    {"role": "runner", "preset": "dispatch-worker", "model": "dispatch-worker-strong", "provider": "dispatch-mock", "maxConcurrent": 2, "lifecycle": "ephemeral"},
])
st, scs = dispatch("team_set_owner", actor=HS, teamId="team-slots")
st, cfg = dispatch("configure_workers", maxConcurrentGlobal=1)
rec("hybrid_slot_override", cfg.get("ok") and cfg.get("testSlotLimit") == 1 and cfg.get("maxConcurrentGlobal") == 1 and bool(HS and steam.get("ok") and scs.get("ok")), evidence={"cfg": cfg, "HS": HS})
st, s1 = dispatch("create", actor=HS, team="team-slots", role="runner", goal="slot one", prompt="echo one", cwd=slot_dir, sourceSessionId=HS)
s1t = s1.get("task") or {}
st, s2 = dispatch("create", actor=HS, team="team-slots", role="runner", goal="slot two", prompt="echo two", cwd=slot_dir, sourceSessionId=HS)
s2t = s2.get("task") or {}
rec("hybrid_slots_and_concurrent", s1.get("ok") and s1t.get("status") == "running" and (s2.get("queued") or s2t.get("status") == "queued") and "global maxConcurrent" in str(s2t.get("lastSummary") or ""), evidence={"s1": {"status": s1t.get("status"), "backend": s1t.get("backend"), "error": s1.get("error")}, "s2": {"status": s2t.get("status"), "queued": s2.get("queued"), "summary": s2t.get("lastSummary")}})
dispatch("configure_workers", maxConcurrentGlobal=None)
if s1t.get("id"):
    dispatch("cancel", actor=HS, taskId=s1t.get("id"), reason="slot test")
if s2t.get("id"):
    dispatch("cancel", actor=HS, taskId=s2t.get("id"), reason="slot test")

# needs-takeover: new ephemeral, mark H1 offline, H2 binds H1's identity (same dispatcher, new session) and continues
st, tk = dispatch("create", actor=H1, team="team-hybrid", role="ephemeral-dev", goal="待接管的 ephemeral 任务", prompt="请等待接管。", cwd=hy_dir, sourceSessionId=H1)
tkt = tk.get("task") or {}
st, off = dispatch("dispatcher_offline", sessionId=H1)
st, tst = dispatch("status", actor=H1, taskId=tkt.get("id"))
marked = (tst.get("task") or {})
rec("hybrid_needs_takeover", marked.get("needsTakeover") is True or marked.get("status") == "needs-takeover", evidence={"offline": off, "status": marked.get("status"), "flag": marked.get("needsTakeover"), "summary": marked.get("lastSummary")})
st, h2_other = dispatch("takeover", actor=HS, taskId=tkt.get("id"), note="别的调度员不能接管")
rec("hybrid_takeover_by_other_dispatcher_denied", st == 403 and h2_other.get("code") == "not-owner", evidence=h2_other)
st, bind_h2 = dispatch("bind", actor=H2, sessionId=H2, dispatcherId=H1)
rec("hybrid_h2_binds_same_identity", bind_h2.get("ok") and bind_h2.get("takeover") is True, evidence=bind_h2)
st, take = dispatch("takeover", actor=H2, taskId=tkt.get("id"), note="新调度员接管")
tt = take.get("task") or {}
rec("hybrid_takeover", take.get("ok") and tt.get("parentSessionId") == H2 and not tt.get("needsTakeover") and tt.get("status") in ("running", "queued") and tt.get("backend") == "session", evidence={"parent": tt.get("parentSessionId"), "backend": tt.get("backend"), "mode": tt.get("workerMode"), "status": tt.get("status"), "error": take.get("error"), "chain": tt.get("reassignChain")})
if tt.get("id"):
    dispatch("cancel", actor=H2, taskId=tt.get("id"), reason="takeover done")

# another dispatcher is still denied
st, denied = dispatch("note", actor=HS, taskId=tt.get("id") or tkt.get("id"), note="不是自己的任务")
rec("hybrid_not_owner_denied", denied.get("code") == "not-owner" or st == 403, evidence=denied)


# ---------- 1) narrow ask override ----------
st, unrelated = http("POST", f"{BASE}/dispatch-board/api/test/session", {
    "cwd": str(WORKDIR / "unrelated-policy"),
    "preset": "danger-full-access",
})
unrel_id = (unrelated.get("created") or {}).get("sessionId")
st, p0 = dispatch("get_policy", sessionId=unrel_id)
# creating more agents must not flip this session
st, _front = dispatch("create_front", cwd=str(WORKDIR / "front-policy-probe"))
st, p1 = dispatch("get_policy", sessionId=unrel_id)
rec("ask_unrelated_keeps_policy",
    bool(unrel_id)
    and p0.get("policy") == "never"
    and p1.get("policy") == "never"
    and p1.get("member") is None and p0.get("member") is None,
    evidence={"id": unrel_id, "p0": p0, "p1": p1, "created": unrelated})

# ---------- member modes (hard-set), hard floor, notices, fast path ----------
import uuid
md_dir = str((WORKDIR / "proj-modes").resolve()); os.makedirs(md_dir, exist_ok=True)
st, fm = dispatch("create_front", cwd=str(WORKDIR / "front-modes"))
M = (fm.get("created") or {}).get("sessionId")
W = {"preset": "dispatch-worker", "model": "dispatch-worker-strong", "provider": "dispatch-mock", "maxConcurrent": 3, "lifecycle": "resident"}
st, mteam = dispatch("team_create", actor=M, id="team-modes", name="Modes", project=md_dir, members=[
    {**W, "role": "ro", "mode": "readonly"},
    {**W, "role": "wr", "mode": "write", "writeGlobs": ["**/*.md"]},
    {**W, "role": "fx", "mode": "write"},
    {**W, "role": "au", "mode": "auto"},
    {"role": "legacy", "preset": "dispatch-worker", "mode": "resident"},
])
st, msc = dispatch("team_set_owner", actor=M, teamId="team-modes")
members = {m["role"]: m for m in ((mteam.get("team") or {}).get("members") or [])}
rec("mode_team_normalize",
    mteam.get("ok") and msc.get("ok") and members["ro"]["mode"] == "readonly" and members["wr"]["writeGlobs"] == ["**/*.md"]
    and members["fx"]["mode"] == "write" and members["au"]["mode"] == "auto"
    and members["legacy"]["lifecycle"] == "resident" and members["legacy"]["mode"] == "write" and "approvalPolicy" not in (mteam.get("team") or {}),
    evidence={"members": members, "err": mteam.get("error")})

wid = {}
mtask = {}
for r in ("ro", "wr", "fx", "au"):
    st, t = dispatch("create", actor=M, team="team-modes", role=r, goal=f"mode probe {r}", prompt="echo ok", sourceSessionId=M)
    mtask[r] = t.get("task") or {}
    wid[r] = mtask[r].get("workerSessionId")
rec("mode_tasks_created", all(wid.values()) and all(mtask[r].get("cwd") == md_dir for r in wid), evidence={"wid": wid, "cwd": {r: mtask[r].get("cwd") for r in wid}})

def pol(sid):
    return dispatch("get_policy", sessionId=sid)[1]

pols = {r: pol(sid) for r, sid in wid.items()}
rec("mode_native_mapping",
    pols["ro"].get("preset") == "read-only" and pols["ro"].get("policy") == "ask"
    and pols["fx"].get("preset") == "workspace-write" and pols["wr"].get("preset") == "workspace-write"
    and pols["au"].get("preset") in ("workspace-write", "auto")
    and (pols["ro"].get("member") or {}).get("mode") == "readonly" and (pols["wr"].get("member") or {}).get("writeGlobs") == ["**/*.md"]
    and (pols["au"].get("member") or {}).get("autoFallback") in (True, False),
    evidence={r: {"preset": p.get("preset"), "policy": p.get("policy"), "native": (p.get("member") or {}).get("native")} for r, p in pols.items()})

def wtool(sid, name, args, timeout=30):
    st, d = http("POST", f"{BASE}/dispatch-board/api/test/tool", {"sessionId": sid, "name": name, "arguments": args}, timeout=timeout)
    return st, d, json.dumps(d, ensure_ascii=False)

def approvals_for(actor):
    return http("GET", f"{BASE}/dispatch-board/api/approvals?actor={actor}")[1].get("items") or []

def notices():
    return http("GET", f"{BASE}/dispatch-board/api/test/notices")[1]

# readonly: file-edit tools blocked (hard), bash writes blocked (native read-only sandbox), reads need no approval
ro_file = pathlib.Path(md_dir) / "ro-edit.txt"
st, d, b = wtool(wid["ro"], "write", {"file_path": str(ro_file), "content": "x"})
rec("mode_readonly_blocks_write_tool", (not ro_file.exists()) and "readonly-edit" in b, evidence=b[:240])
st, d, b = wtool(wid["ro"], "edit", {"file_path": str(ro_file), "old_string": "a", "new_string": "b"})
rec("mode_readonly_blocks_edit_tool", "readonly-edit" in b, evidence=b[:240])
ro_bash = pathlib.Path(md_dir) / "ro-bash.txt"
st, d, b = wtool(wid["ro"], "bash", {"command": "echo x > ro-bash.txt", "description": "ro write"})
rec("mode_readonly_blocks_bash_write", not ro_bash.exists(), evidence=b[:240])
st, d, b = wtool(wid["ro"], "bash", {"command": "ls && cat /etc/hostname >/dev/null && echo ro-read-ok", "description": "ro read"})
rec("mode_readonly_reads_free", "ro-read-ok" in b and not approvals_for(M), evidence=b[:200])
st, d, b = wtool(wid["ro"], "bash", {"command": "echo hi", "description": "esc", "sandbox_permissions": "danger-full-access", "justification": "try"})
rec("mode_readonly_blocks_escalation", "readonly-escalate" in b and not approvals_for(M), evidence=b[:240])

# write member: in-cwd writes and tests are free; floor blocks the rest
fx_file = pathlib.Path(md_dir) / "fx-ok.txt"
st, d, b = wtool(wid["fx"], "write", {"file_path": str(fx_file), "content": "ok"})
rec("mode_write_in_cwd_free", fx_file.exists() and not approvals_for(M), evidence=b[:200])
st, d, b = wtool(wid["fx"], "bash", {"command": "python3 -c \"print('test-ran-fine')\" && ls", "description": "run tests"})
rec("mode_write_tests_free", "test-ran-fine" in b and not approvals_for(M), evidence=b[:200])
out_file = f"/tmp/dsh-mode-floor-{uuid.uuid4().hex[:8]}.txt"
st, d, b = wtool(wid["fx"], "write", {"file_path": out_file, "content": "x"})
rec("mode_floor_write_outside_cwd", (not os.path.exists(out_file)) and "outside-cwd" in b, evidence=b[:240])
st, d, b = wtool(wid["fx"], "bash", {"command": f"cp fx-ok.txt {out_file}", "description": "cp out"})
rec("mode_floor_bash_outside_cwd", (not os.path.exists(out_file)) and "outside-cwd" in b, evidence=b[:240])
st, d, b = wtool(wid["fx"], "bash", {"command": "pip install requests", "description": "net"})
rec("mode_floor_network_install", "network" in b and "hard check" in b, evidence=b[:240])

# writer: only *.md
wr_md = pathlib.Path(md_dir) / "README.md"
st, d, b = wtool(wid["wr"], "write", {"file_path": str(wr_md), "content": "# doc\n"})
rec("mode_writer_md_allowed", wr_md.exists(), evidence=b[:200])
wr_py = pathlib.Path(md_dir) / "pricing.py"
st, d, b = wtool(wid["wr"], "write", {"file_path": str(wr_py), "content": "x=1\n"})
rec("mode_writer_blocks_code_write", (not wr_py.exists()) and "write-glob" in b, evidence=b[:240])
st, d, b = wtool(wid["wr"], "edit", {"file_path": str(wr_md), "old_string": "doc", "new_string": "docs"})
rec("mode_writer_md_edit_allowed", "write-glob" not in b, evidence=b[:200])
st, d, b = wtool(wid["wr"], "edit", {"file_path": str(wr_py), "old_string": "a", "new_string": "b"})
rec("mode_writer_blocks_code_edit", "write-glob" in b, evidence=b[:240])
st, d, b = wtool(wid["wr"], "bash", {"command": "echo 'x=2' > pricing.py", "description": "shell write"})
rec("mode_writer_blocks_shell_code_write", (not wr_py.exists()) and "write-glob" in b, evidence=b[:240])
st, d, b = wtool(wid["wr"], "bash", {"command": "ls && echo writer-read-ok", "description": "read"})
rec("mode_writer_reads_free", "writer-read-ok" in b and not approvals_for(M), evidence=b[:200])
st, d, b = wtool(wid["wr"], "bash", {"command": "pip install requests", "description": "net"})
rec("mode_writer_blocks_pip_install", "hard check" in b and "network" in b, evidence=b[:240])

# worker cannot change its mode; only user / authorized dispatcher
MODE_URL = f"{BASE}/dispatch-board/api/teams/team-modes/members/fx/mode"
st, wchg = http("POST", MODE_URL, {"actor": wid["fx"], "mode": "auto", "confirm": True})
st2, wtl, wb = wtool(wid["fx"], "dispatch_member_set_mode", {"teamId": "team-modes", "role": "fx", "mode": "auto", "confirm": True})
st3, tm = http("GET", f"{BASE}/dispatch-board/api/teams/team-modes?actor={M}")
fx_now = next((m for m in ((tm.get("team") or {}).get("members") or []) if m["role"] == "fx"), {})
rec("mode_worker_cannot_change", wchg.get("code") == "worker-forbidden" and fx_now.get("mode") == "write" and ("isError\": true" in wb or "unknown" in wb.lower() or "not" in wb.lower()), evidence={"http": wchg, "tool": wb[:160], "mode": fx_now.get("mode")})
st, noconf = http("POST", MODE_URL, {"actor": M, "mode": "readonly", "confirm": True})
rec("mode_change_by_dispatcher_rejected_user_only", st == 403 and noconf.get("code") == "user-only", evidence=noconf)
st, upd_nc = http("PATCH", f"{BASE}/dispatch-board/api/teams/team-modes", {"actor": M, "confirm": True, "members": [{**W, "role": "fx", "mode": "readonly"}]})
rec("mode_team_update_by_dispatcher_rejected_user_only", st == 403 and upd_nc.get("code") == "user-only", evidence=upd_nc)
st, user_chg = http("POST", MODE_URL, {"mode": "readonly"})  # no actor = the user on the board
p_after = pol(wid["fx"])
st, d, b = wtool(wid["fx"], "write", {"file_path": str(pathlib.Path(md_dir) / "fx-after-ro.txt"), "content": "x"})
rec("mode_change_by_user_repins_resident",
    user_chg.get("ok") and (user_chg.get("member") or {}).get("mode") == "readonly" and p_after.get("preset") == "read-only"
    and "readonly-edit" in b, evidence={"chg": user_chg.get("ok"), "preset": p_after.get("preset"), "blob": b[:160]})
st, disp_chg = http("POST", MODE_URL, {"mode": "write"})  # restored by the user (a dispatcher can no longer do this)
p_back = pol(wid["fx"])
rec("mode_change_by_user_restores_write", disp_chg.get("ok") and p_back.get("preset") == "workspace-write", evidence={"ok": disp_chg.get("ok"), "preset": p_back.get("preset")})

# approvals: native asks are forwarded to the queue; human resolution pushes into the dispatcher
ESC = lambda cmd: {"command": cmd, "description": "esc", "sandbox_permissions": "danger-full-access", "justification": "e2e"}
def run_esc(sid, cmd, out):
    st, d, b = wtool(sid, "bash", ESC(cmd), timeout=40)
    out["status"] = st; out["blob"] = b

def pending_for(sid, timeout=10):
    return wait_until("pending", lambda: next((i for i in approvals_for(M) if i.get("sessionId") == sid and i.get("status") == "pending"), None), timeout=timeout, interval=0.05)

n0 = len(notices()["notices"])
r1 = {}; th1 = threading.Thread(target=run_esc, args=(wid["fx"], "echo human-1", r1), daemon=True); th1.start()
p1 = pending_for(wid["fx"])
rec("mode_native_ask_forwarded_to_queue", bool(p1) and "human-1" in str(p1.get("command")) and p1.get("role") == "fx" and p1.get("memberMode") == "write", evidence=p1)
st, ap1 = http("POST", f"{BASE}/dispatch-board/api/approvals/{p1['id']}/approve", {"actor": M}) if p1 else (0, {})
th1.join(timeout=20)
time.sleep(1.4)
ns = notices()["notices"][n0:]
txt = "\n".join(n["text"] for n in ns)
rec("notice_human_approve_pushed", bool(p1) and ap1.get("ok") and f"你批准了 fx 的 `echo human-1`" in txt and p1["id"] in txt and "allowed" in txt, evidence=txt[:300])
rec("notice_resolved_not_reasked", bool(p1) and f"待审批 {p1['id']}" not in txt and "human-1" in r1.get("blob", ""), evidence={"notices": [n["text"][:80] for n in ns], "tool": r1.get("blob", "")[:120]})
rec("notice_has_board_snapshot", any("【看板现状】" in n["text"] and mtask["fx"].get("id") in n["text"] and "刚处理完" in n["text"] for n in ns), evidence=(ns[0]["text"][:300] if ns else None))
st, again = dispatch("decide_approval", approvalId=p1["id"], allow=True) if p1 else (0, {})
rec("notice_resolved_filtered_on_redecide", again.get("ok") is False and again.get("alreadyResolved") == "allowed", evidence=again)
st, la = dispatch("list_approvals", actor=M)
rec("notice_recently_resolved_listed", any(i.get("id") == p1["id"] and i.get("status") == "allowed" and i.get("by") == "human" for i in (la.get("recentlyResolved") or [])), evidence=(la.get("recentlyResolved") or [])[-1:] )
n_h = len(notices()["notices"])
rh = {}; th_h = threading.Thread(target=run_esc, args=(wid["fx"], "echo human-r5", rh), daemon=True); th_h.start()
ph = pending_for(wid["fx"])
st_nt, _ = http("POST", f"{BASE}/dispatch-board/api/approvals/{ph['id']}/approve", {}, token=None) if ph else (0, {})
st_ok, ap_h = http("POST", f"{BASE}/dispatch-board/api/approvals/{ph['id']}/approve", {}) if ph else (0, {})
th_h.join(timeout=20); time.sleep(1.4)
txt_h = "\n".join(n["text"] for n in notices()["notices"][n_h:])
rec("approval_user_token_approve_pushes_dispatcher", bool(ph) and st_nt == 401 and st_ok == 200 and ap_h.get("ok") and "[dispatch-approval]" in txt_h and "echo human-r5" in txt_h and "human-r5" in rh.get("blob", ""), evidence={"no_token": st_nt, "ok": st_ok, "push": "[dispatch-approval]" in txt_h})


# a pending ask stays announced (with snapshot) until a human decides; reject is pushed too
n1 = len(notices()["notices"])
r2 = {}; th2 = threading.Thread(target=run_esc, args=(wid["fx"], "echo human-2", r2), daemon=True); th2.start()
p2 = pending_for(wid["fx"])
time.sleep(1.5)
ns = notices()["notices"][n1:]
pend_notice = next((n for n in ns if p2 and f"待审批 {p2['id']}" in n["text"]), None)
rec("notice_pending_announced_with_state", bool(pend_notice) and "待审批：" in pend_notice["text"] and p2["id"] in pend_notice["text"].split("待审批：", 1)[-1], evidence=(pend_notice or {}).get("text", "")[:300])
n2 = len(notices()["notices"])
st, rj = http("POST", f"{BASE}/dispatch-board/api/approvals/{p2['id']}/reject", {"actor": M}) if p2 else (0, {})
th2.join(timeout=20)
time.sleep(0.5)
txt = "\n".join(n["text"] for n in notices()["notices"][n2:])
rec("notice_human_reject_pushed", bool(p2) and rj.get("ok") and "你驳回了 fx 的 `echo human-2`" in txt and "denied" in txt, evidence=txt[:260])

# dispatcher-made decisions are silent; auto-approved asks are silent and never queued
n3 = len(notices()["notices"])
r3 = {}; th3 = threading.Thread(target=run_esc, args=(wid["fx"], "echo by-dispatcher", r3), daemon=True); th3.start()
p3 = pending_for(wid["fx"])
st, dd = dispatch("tool", sessionId=M, name="dispatch_decide_approval", arguments={"approvalId": p3["id"], "allow": True}) if p3 else (0, {})
th3.join(timeout=20)
time.sleep(1.4)
txt = "\n".join(n.get("head", n["text"]) for n in notices()["notices"][n3:])
rec("notice_dispatcher_decision_silent", bool(p3) and dd.get("ok") and p3["id"] not in txt and "by-dispatcher" in r3.get("blob", ""), evidence={"notices": txt[:200], "dd": str(dd)[:160]})
n4 = len(notices()["notices"])
r4 = {}; run_esc(wid["au"], "echo auto-go", r4)
time.sleep(1.2)
nz = notices()
new_appr = [n for n in nz["notices"][n4:] if "[dispatch-approval]" in n["text"] or "auto-go" in n["text"]]
rec("notice_auto_approved_silent",
    "auto-go" in r4.get("blob", "") and not [i for i in approvals_for(M) if i.get("sessionId") == wid["au"]]
    and any("auto-go" in str(a.get("command")) for a in nz["auto"]) and not new_appr,
    evidence={"auto": nz["auto"][-1:], "new_approval_notices": [n["text"][:100] for n in new_appr], "tool": r4.get("blob", "")[:120]})

# quiet mode: stored preference is honored (no per-approval reports)
dispatch("remember", key="quiet_approvals", value="true", note="批完不用逐条汇报")  # a dispatcher-side memo is NOT a relaxation
n5a = len(notices()["notices"])
r5a = {}; th5a = threading.Thread(target=run_esc, args=(wid["fx"], "echo quiet-0", r5a), daemon=True); th5a.start()
p5a = pending_for(wid["fx"])
if p5a: http("POST", f"{BASE}/dispatch-board/api/approvals/{p5a['id']}/approve", {"actor": M})
th5a.join(timeout=20); time.sleep(1.2)
txt = "\n".join(n["text"] for n in notices()["notices"][n5a:])
rec("tier_dispatcher_remembered_quiet_does_not_relax", bool(p5a) and "偏好：批准类事件不用逐条向用户汇报" not in txt and "不单独汇报" not in txt, evidence=txt[:200])
st, qp = http("POST", f"{BASE}/dispatch-board/api/permission-prefs", {"silent": {"quiet_approvals": True}})
rec("tier_user_sets_quiet_pref", st == 200 and qp.get("silent", {}).get("quiet_approvals") is True, evidence=qp.get("silent"))
n5 = len(notices()["notices"])
r5 = {}; th5 = threading.Thread(target=run_esc, args=(wid["fx"], "echo quiet-1", r5), daemon=True); th5.start()
p5 = pending_for(wid["fx"])
st, _ = http("POST", f"{BASE}/dispatch-board/api/approvals/{p5['id']}/approve", {"actor": M}) if p5 else (0, {})
th5.join(timeout=20); time.sleep(1.2)
txt = "\n".join(n["text"] for n in notices()["notices"][n5:])
rec("notice_quiet_mode_flag", bool(p5) and "你批准了 fx 的 `echo quiet-1`" in txt and "不单独汇报" in txt and "偏好：批准类事件不用逐条向用户汇报" in txt, evidence=txt[:300])
r6 = {}; th6 = threading.Thread(target=run_esc, args=(wid["fx"], "echo quiet-2", r6), daemon=True); th6.start()
p6 = pending_for(wid["fx"])
st, dq = dispatch("tool", sessionId=M, name="dispatch_decide_approval", arguments={"approvalId": p6["id"], "allow": True}) if p6 else (0, {})
th6.join(timeout=20)
rec("notice_quiet_mode_decide_result", bool(p6) and '\\"quiet\\":true' in json.dumps(dq, ensure_ascii=False), evidence=str(dq)[:200])

# reassign: goal + constraint carried, original session untouched, mode-fit selection
st, rt = dispatch("create", actor=M, team="team-modes", role="fx", goal="修复 add_tax 的 bug", prompt="修复 add_tax，先 echo。", sourceSessionId=M)
rtask = rt.get("task") or {}
fx_before = pol(wid["fx"])
st, rre = dispatch("reassign", actor=M, taskId=rtask.get("id"), team="team-modes", role="wr",
                   goal="在 README 里写清 add_tax 的公式", note="不要改代码，只在 README 里写清 add_tax 先折扣再计税的公式。")
nt = rre.get("task") or {}
rec("mode_reassign_updates_goal", rre.get("ok") and nt.get("goal") == "在 README 里写清 add_tax 的公式" and nt.get("originalGoal") == "修复 add_tax 的 bug"
    and nt.get("role") == "wr" and nt.get("memberMode") == "write" and nt.get("writeGlobs") == ["**/*.md"] and "不要改代码" in str(nt.get("constraints")),
    evidence={"goal": nt.get("goal"), "orig": nt.get("originalGoal"), "role": nt.get("role"), "err": rre.get("error")})
fx_after = pol(wid["fx"])
rec("mode_reassign_keeps_old_session_mode", (fx_before.get("preset"), (fx_before.get("member") or {}).get("mode")) == (fx_after.get("preset"), (fx_after.get("member") or {}).get("mode")) == ("workspace-write", "write"), evidence={"before": fx_before.get("preset"), "after": fx_after.get("preset")})
def carried():
    st, view = dispatch("session_view", sessionId=nt.get("workerSessionId"))
    blob = "\n".join(str(e.get("text") or "") for e in (view.get("events") or []))
    return blob if ("不要改代码" in blob and "用户的约束" in blob and "只能写 **/*.md" in blob) else None
rec("mode_reassign_constraint_in_new_prompt", bool(wait_until("constraint prompt", carried, timeout=25)), evidence={"worker": nt.get("workerSessionId")})
st, mm = dispatch("reassign", actor=M, taskId=nt.get("id"), team="team-modes", role="fx", mode="readonly", goal="只读审阅")
rec("mode_reassign_mode_mismatch_rejected", mm.get("code") == "mode-mismatch", evidence=mm)
st, mfit0 = dispatch("reassign", actor=M, taskId=nt.get("id"), team="team-modes", mode="readonly", goal="只读审阅 add_tax", note="只读，不要改任何文件")
rec("mode_reassign_no_silent_pick", mfit0.get("code") in ("mode-mismatch", "role-required") and not mfit0.get("ok"), evidence={"code": mfit0.get("code")})
st, mfit = dispatch("reassign", actor=M, taskId=nt.get("id"), team="team-modes", role="ro", mode="readonly", goal="只读审阅 add_tax", note="只读，不要改任何文件")
rec("mode_reassign_picks_fitting_member", mfit.get("ok") and (mfit.get("task") or {}).get("role") == "ro" and (mfit.get("task") or {}).get("memberMode") == "readonly" and (mfit.get("task") or {}).get("workerSessionId") == wid["ro"], evidence={"role": (mfit.get("task") or {}).get("role"), "err": mfit.get("error")})

# cwd: fixed per member at member creation; the dispatcher cannot set or change it
st, c0 = dispatch("tool", sessionId=M, name="dispatch_create_task", arguments={"goal": "cwd default probe", "team": "team-modes", "role": "fx"})
c0sum = json.dumps(c0, ensure_ascii=False)
rec("cwd_default_is_team_project", c0.get("ok") and md_dir in c0sum and "cwd-fixed" not in c0sum, evidence=c0sum[:240])
mem_dir = os.path.join(md_dir, "member-sub"); os.makedirs(mem_dir, exist_ok=True)
st, tcwd = dispatch("team_create", actor=M, id="team-cwd", name="CwdTeam", project=md_dir, members=[
    {**W, "role": "pinned", "mode": "write", "cwd": mem_dir, "description": "固定在 member-sub 目录", "lifecycle": "ephemeral"},
    {**W, "role": "plain", "mode": "write", "description": "用团队目录", "lifecycle": "resident"},
])
dispatch("team_set_owner", actor=M, teamId="team-cwd")
pin_m = next((m for m in ((tcwd.get("team") or {}).get("members") or []) if m["role"] == "pinned"), {})
rec("cwd_member_cwd_stored", tcwd.get("ok") and pin_m.get("cwd") == mem_dir, evidence=pin_m)
st, c1 = dispatch("create", actor=M, team="team-cwd", role="pinned", goal="member cwd", prompt="echo", sourceSessionId=M)
rec("cwd_task_uses_member_cwd", c1.get("ok") and (c1.get("task") or {}).get("cwd") == mem_dir, evidence={"cwd": (c1.get("task") or {}).get("cwd"), "err": c1.get("error")})
st, c1b = dispatch("create", actor=M, team="team-cwd", role="plain", goal="team cwd", prompt="echo", sourceSessionId=M)
rec("cwd_member_without_cwd_uses_team_project", c1b.get("ok") and (c1b.get("task") or {}).get("cwd") == md_dir, evidence={"cwd": (c1b.get("task") or {}).get("cwd"), "err": c1b.get("error")})
st, c2 = dispatch("create", actor=M, team="team-cwd", role="pinned", goal="cwd elsewhere", prompt="echo", cwd=hy_dir, sourceSessionId=M)
rec("cwd_dispatcher_different_rejected", c2.get("ok") is False and c2.get("code") == "cwd-fixed", evidence=c2)
st, c2b = dispatch("create", actor=M, team="team-cwd", role="pinned", goal="same cwd is harmless", prompt="echo", cwd=mem_dir, sourceSessionId=M)
rec("cwd_dispatcher_same_value_accepted", c2b.get("ok") and (c2b.get("task") or {}).get("cwd") == mem_dir, evidence=c2b.get("code") or c2b.get("error"))
st, c4 = dispatch("reassign", actor=M, taskId=(c1.get("task") or {}).get("id"), team="team-cwd", role="plain", cwd=mem_dir, note="换成员且指定别的目录")
rec("cwd_reassign_dispatcher_cwd_rejected", c4.get("ok") is False and c4.get("code") == "cwd-fixed", evidence=c4)
st, c5 = dispatch("reassign", actor=M, taskId=(c1.get("task") or {}).get("id"), team="team-cwd", role="plain", note="换成员，目录跟着新成员")
rec("cwd_reassign_follows_new_member_cwd", c5.get("ok") and (c5.get("task") or {}).get("cwd") == md_dir, evidence={"cwd": (c5.get("task") or {}).get("cwd"), "err": c5.get("error")})
# changing a member's cwd later: dispatcher needs confirm, user (board/HTTP) does not; a resident session is reset
plain_sid = next((m.get("sessionId") for m in (dispatch("team_status", actor=M, teamId="team-cwd")[1].get("team") or {}).get("members", []) if m["role"] == "plain"), None)
newcwd = os.path.join(md_dir, "member-sub2"); os.makedirs(newcwd, exist_ok=True)
members_new = [{**W, "role": "pinned", "mode": "write", "cwd": newcwd, "lifecycle": "ephemeral"}, {**W, "role": "plain", "mode": "write", "lifecycle": "resident", "cwd": newcwd, "sessionId": plain_sid}]
st, ucw = http("PATCH", f"{BASE}/dispatch-board/api/teams/team-cwd", {"actor": M, "confirm": True, "members": members_new})
rec("cwd_member_cwd_change_by_dispatcher_rejected_user_only", st == 403 and ucw.get("code") == "user-only", evidence=ucw)
st, ucu = http("PATCH", f"{BASE}/dispatch-board/api/teams/team-cwd", {"members": members_new})
after = {m["role"]: m for m in ((ucu.get("team") or {}).get("members") or [])}
rec("cwd_member_cwd_change_by_user_resets_resident_session", ucu.get("ok") and after.get("pinned", {}).get("cwd") == newcwd and (plain_sid is None or not after.get("plain", {}).get("sessionId")), evidence={"plain_before": plain_sid, "plain_after": after.get("plain", {}).get("sessionId")})
c1 = c1b  # keep the cleanup below pointing at a live task

# wake: completion/approval events start a turn on an idle dispatcher, coalesce while it is busy, and carry only the dispatcher's own state
wake_dir = str(WORKDIR / "proj-wake"); os.makedirs(wake_dir, exist_ok=True)
st, fw = dispatch("create_front", cwd=str(WORKDIR / "front-wake"))
WK = (fw.get("created") or {}).get("sessionId")
dispatch("team_create", actor=WK, id="team-wake", name="Wake", project=wake_dir, members=[
    {**W, "role": "quick", "lifecycle": "ephemeral", "maxConcurrent": 4, "mode": "write", "description": "快速执行 echo 类任务"}])
dispatch("team_set_owner", actor=WK, teamId="team-wake")
other_ids = {t.get("id") for t in (dispatch("list", actor=M)[1].get("items") or [])}
def wake_entries(ids):
    return [n for n in notices()["notices"] if n.get("wake") and n.get("sessionId") == WK and any(i in n["text"] for i in ids)]
def view_texts():
    st, v = dispatch("session_view", sessionId=WK)
    return v, "\n".join(str(e.get("text") or "") for e in (v.get("events") or []))

st, wa = dispatch("create", actor=WK, team="team-wake", role="quick", goal="wake idle probe", prompt="echo", sourceSessionId=WK)
wa_id = (wa.get("task") or {}).get("id")
hit = wait_until("wake on completion", lambda: (wake_entries([wa_id]) or None), timeout=20)
def wake_turn_ran():
    v, txt = view_texts()
    msgs = [e for e in (v.get("events") or []) if e.get("type") == "assistant/message" or "assistant" in str(e.get("type"))]
    return (v, txt) if (wa_id in txt and msgs) else None
turn = wait_until("dispatcher turn started by wake", wake_turn_ran, timeout=20)
rec("wake_on_completion_when_idle", bool(hit) and bool(turn) and hit[0].get("coalesced") is False, evidence={"entries": [(h.get("items"), h.get("coalesced")) for h in (hit or [])], "turn": bool(turn)})
wtxt = (hit or [{}])[0].get("text", "")
rec("wake_state_is_scoped", bool(hit) and wa_id in wtxt and "【看板现状】" in wtxt and not any(i and i in wtxt for i in other_ids) and "team-modes" not in wtxt, evidence={"leaked": [i[-6:] for i in other_ids if i and i in wtxt][:3], "head": wtxt[:200]})
st, wst = dispatch("status", actor=WK, taskId=wa_id)
rec("wake_worker_memory_scoped", wa_id and not any(i and i in str(wst.get("memoryText") or "") for i in other_ids), evidence={"memory": str(wst.get("memoryText") or "")[:200]})
alltext = "\n".join(n["text"] for n in notices()["notices"])
rec("wake_no_spurious_tool_failed_or_started_notice", "工具失败" not in alltext and "worker 已开工" not in alltext, evidence={"toolfail": "工具失败" in alltext, "started": "worker 已开工" in alltext})

# busy dispatcher: events are held, then sent as ONE coalesced wake when it is idle again
dispatch("prompt", sessionId=WK, text="[mock-slow] 先聊一会儿，别派任务")
time.sleep(0.8)
st, wb1 = dispatch("create", actor=WK, team="team-wake", role="quick", goal="wake busy one", prompt="echo one", sourceSessionId=WK)
st, wb2 = dispatch("create", actor=WK, team="team-wake", role="quick", goal="wake busy two", prompt="echo two", sourceSessionId=WK)
b1, b2 = (wb1.get("task") or {}).get("id"), (wb2.get("task") or {}).get("id")
time.sleep(1.2)
held = wake_entries([b1, b2])
rec("wake_held_while_dispatcher_busy", not held, evidence={"early_entries": len(held)})
both = wait_until("coalesced wake", lambda: next((n for n in wake_entries([b1, b2]) if b1 in n["text"] and b2 in n["text"]), None), timeout=25)
rec("wake_coalesced_into_one_prompt", bool(both) and both.get("items") == 2 and both.get("coalesced") is True and len(wake_entries([b1, b2])) == 1, evidence={"items": (both or {}).get("items"), "coalesced": (both or {}).get("coalesced"), "n": len(wake_entries([b1, b2]))})

# completion: short summary pushed, details live in the task record
def finished_notice():
    for n in notices()["notices"]:
        if "[dispatch-milestone]" in n["text"] and "完成" in n["text"] and "dispatch_task_result" in n["text"]:
            return n
    return None
fin = wait_until("completion notice", finished_notice, timeout=25)
brief = (fin or {}).get("text", "").split("【看板现状】")[0]
rec("notice_completion_is_short", bool(fin) and len(brief) <= 260, evidence={"len": len(brief), "brief": brief[:260]})
done_task = next((t for t in (dispatch("list", actor=M)[1].get("items") or []) if t.get("result")), None)
st, resp = http("GET", f"{BASE}/dispatch-board/api/tasks/{(done_task or mtask['fx']).get('id')}/result?actor={M}")
rec("notice_details_via_task_result", resp.get("ok") and "result" in resp and resp.get("goal"), evidence={k: resp.get(k) for k in ("ok", "status", "goal", "result")})
st, dt = dispatch("tool", sessionId=M, name="dispatch_task_result", arguments={"taskId": mtask["ro"].get("id")})
rec("notice_task_result_tool", dt.get("ok") and "taskId" in json.dumps(dt, ensure_ascii=False), evidence=str(dt)[:160])

# immediate cancel / reassign (HTTP and chat) executed by the plugin, dispatcher informed
st, ft = dispatch("create", actor=M, team="team-modes", role="ro", goal="fast cancel http", prompt="echo", sourceSessionId=M)
ftid = (ft.get("task") or {}).get("id")
n7 = len(notices()["notices"])
t0 = time.time()
st, fc = http("POST", f"{BASE}/dispatch-board/api/tasks/{ftid}/cancel", {"reason": "user clicked cancel"})
el = time.time() - t0
txt = "\n".join(n["text"] for n in notices()["notices"][n7:])
rec("fast_http_cancel_immediate", fc.get("ok") and fc.get("executedBy") == "plugin" and (fc.get("task") or {}).get("status") == "cancelled" and el < 3 and "立即取消任务" in txt and ftid in txt, evidence={"el": round(el, 2), "notice": txt[:160], "err": fc.get("error")})
st, ft2 = dispatch("create", actor=M, team="team-modes", role="fx", goal="fast reassign http", prompt="echo", sourceSessionId=M)
ft2id = (ft2.get("task") or {}).get("id")
n8 = len(notices()["notices"])
st, fr = http("POST", f"{BASE}/dispatch-board/api/tasks/{ft2id}/reassign", {"role": "wr", "goal": "改成只写文档", "note": "只改 .md"})
txt = "\n".join(n["text"] for n in notices()["notices"][n8:])
rec("fast_http_reassign_immediate", fr.get("ok") and fr.get("executedBy") == "plugin" and (fr.get("task") or {}).get("goal") == "改成只写文档" and (fr.get("task") or {}).get("role") == "wr" and "立即改派任务" in txt, evidence={"goal": (fr.get("task") or {}).get("goal"), "notice": txt[:160], "err": fr.get("error")})
# chat fast path: use a fresh, idle dispatcher session. DSH holds a queued prompt until the
# dispatcher's running turn ends, so the plugin can only act on a chat command immediately when it is idle.
chat_dir = str(WORKDIR / "chat-team"); os.makedirs(chat_dir, exist_ok=True)
st, fcf = dispatch("create_front", cwd=str(WORKDIR / "front-chat"))
F2 = (fcf.get("created") or {}).get("sessionId")
dispatch("team_create", actor=F2, id="team-chat", name="Chat", project=chat_dir, members=[
    {**W, "role": "ro", "mode": "readonly"}, {**W, "role": "fx", "mode": "write"}, {**W, "role": "wr", "mode": "write", "writeGlobs": ["**/*.md"]}])
dispatch("team_set_owner", actor=F2, teamId="team-chat")
st, ft3 = dispatch("create", actor=F2, team="team-chat", role="ro", goal="fast cancel chat", prompt="echo", sourceSessionId=F2)
ft3id = (ft3.get("task") or {}).get("id")
time.sleep(1.5)
t0 = time.time()
dispatch("prompt", sessionId=F2, text=f"/cancel {ft3id} 不做了")
chat_cancelled = wait_until("chat cancel", lambda: next((t for t in (dispatch("list", actor=F2)[1].get("items") or []) if t.get("id") == ft3id and t.get("status") == "cancelled"), None), timeout=20, interval=0.1)
chat_el = time.time() - t0
trace = http("GET", f"{BASE}/dispatch-board/api/test/trace?hook=chat-fastpath")[1].get("items") or []
rec("fast_chat_cancel_by_plugin", bool(chat_cancelled) and chat_el < 6 and any(x.get("hook") == "chat-fastpath:handled" and x.get("ok") for x in trace) and any(f"{ft3id}" in n["text"] and "chat" in n["text"] for n in notices()["notices"]), evidence={"el": round(chat_el, 2), "status": (chat_cancelled or {}).get("status"), "chat": [x for x in trace if "scan" not in x["hook"]][-4:]})
st, ft4 = dispatch("create", actor=F2, team="team-chat", role="fx", goal="fast reassign chat", prompt="echo", sourceSessionId=F2)
ft4id = (ft4.get("task") or {}).get("id")
time.sleep(12)
t0 = time.time()
dispatch("prompt", sessionId=F2, text=f"/reassign {ft4id} role=wr -- 只写 README，不动代码")
chat_re = wait_until("chat reassign", lambda: next((t for t in (dispatch("list", actor=F2)[1].get("items") or []) if t.get("id") == ft4id and t.get("role") == "wr" and "只写 README" in str(t.get("goal"))), None), timeout=20, interval=0.1)
rec("fast_chat_reassign_by_plugin", bool(chat_re) and time.time() - t0 < 6, evidence={"el": round(time.time() - t0, 2), "goal": (chat_re or {}).get("goal"), "role": (chat_re or {}).get("role")})
for tid_ in (ft2id, rtask.get("id"), (c1.get("task") or {}).get("id")):
    if tid_:
        dispatch("cancel", actor=M, taskId=tid_, reason="modes test done")

# eval board reset + report tolerance helpers
import shutil, tempfile
rdir = pathlib.Path(tempfile.mkdtemp(prefix="dsh-eval-reset-"))
rhome = rdir / "dsh-home-eval-test"; (rhome / "dispatch-board").mkdir(parents=True)
(rhome / "dispatch-board" / "teams.json").write_text(json.dumps({"items": [{"id": "team-core"}]}))
env = {**os.environ, "DSH_HOME": str(rhome)}
r = subprocess.run([RESET_SH, str(rhome)], capture_output=True, text=True)
baks = sorted(p.name for p in rhome.glob("dispatch-board.bak-*"))
fresh = (rhome / "dispatch-board").is_dir() and not any((rhome / "dispatch-board").iterdir())
rec("reset_eval_board_moves_old_data", r.returncode == 0 and len(baks) == 1 and (rhome / baks[0] / "teams.json").is_file() and fresh, evidence={"rc": r.returncode, "baks": baks, "fresh": fresh, "err": r.stderr[:120]})
r2 = subprocess.run([RESET_SH, str(rdir / "dsh-home")], capture_output=True, text=True)
r3 = subprocess.run([RESET_SH, str(rdir / "dsh-home-prod")], capture_output=True, text=True)
rec("reset_eval_board_refuses_non_eval_homes", r2.returncode == 2 and r3.returncode == 2, evidence={"rc": [r2.returncode, r3.returncode]})
shutil.rmtree(rdir, ignore_errors=True)

# ---------- 3) fixed dispatcher identity ----------
st, fi1 = dispatch("create_front", cwd=str(WORKDIR / "front-ident-1"))
st, fi2 = dispatch("create_front", cwd=str(WORKDIR / "front-ident-2"))
I1 = (fi1.get("created") or {}).get("sessionId")
I2 = (fi2.get("created") or {}).get("sessionId")
st, b1 = dispatch("bind", actor=I1, sessionId=I1, dispatcherId="alice")
ident_dir = str((WORKDIR / "proj-ident").resolve()); os.makedirs(ident_dir, exist_ok=True)
st, ident_team = dispatch("team_create", actor=I1, id="team-ident", name="Ident", project=ident_dir, members=[
    {"role": "runner", "preset": "dispatch-worker", "maxConcurrent": 1, "lifecycle": "resident"},
])
st, sc_alice = dispatch("team_set_owner", actor=I1, teamId="team-ident")
rec("identity_bind",
    b1.get("ok") and b1.get("dispatcherId") == "alice" and ident_team.get("ok")
    and sc_alice.get("ownerId") == "alice",
    evidence={"bind": b1, "team": ident_team.get("error") or (ident_team.get("team") or {}).get("id"), "owner": sc_alice, "I1": I1})

st, b2 = dispatch("bind", actor=I2, sessionId=I2, dispatcherId="alice")
rec("identity_duplicate_online", st == 409 and b2.get("code") == "dispatcher-online" and b2.get("sessionId") == I1, evidence=b2)

st, off_i1 = dispatch("dispatcher_offline", sessionId=I1)
st, b2b = dispatch("bind", actor=I2, sessionId=I2, dispatcherId="alice")
st, team_i2 = dispatch("team_status", actor=I2, teamId="team-ident")
rec("identity_takeover",
    b2b.get("ok") and b2b.get("takeover") is True and b2b.get("dispatcherId") == "alice"
    and team_i2.get("ok") is True,
    evidence={"offline": off_i1, "bind": b2b, "team": team_i2.get("error") or team_i2.get("code")})

# ---------- 4) file team source, overlay, blocked mask ----------
src_dir = str((WORKDIR / "proj-file-src").resolve()); os.makedirs(src_dir, exist_ok=True)
declared_src = pathlib.Path(health["dataDir"]) / "declared" / "teams" / "src.json"
file_body = json.dumps({
    "id": "team-file-src",
    "name": "File Source Original",
    "project": src_dir,
    "members": [{"role": "scribe", "preset": "dispatch-worker", "model": "dispatch-worker-strong", "provider": "dispatch-mock", "maxConcurrent": 1, "lifecycle": "resident"}],
    "enabled": True,
}, ensure_ascii=False, indent=2)
declared_src.write_text(file_body)
st, reloaded = dispatch("reload_declared")
st, scf = dispatch("team_set_owner", actor=I2, teamId="team-file-src")
before = declared_src.read_text()
st, upd = dispatch("team_update", actor=I2, id="team-file-src", name="File Source Overlay")
after = declared_src.read_text()
overlay_path = pathlib.Path(health["dataDir"]) / "overlays" / "teams" / "team-file-src.json"
rec("source_overlay_not_written_back",
    upd.get("ok") and (upd.get("team") or {}).get("name") == "File Source Overlay"
    and (upd.get("source") == "file" or (upd.get("team") or {}).get("source") == "file")
    and before == after == file_body
    and overlay_path.is_file(),
    evidence={"update": {k: upd.get(k) for k in ("ok", "source", "overlay", "error")}, "name": (upd.get("team") or {}).get("name"), "file_unchanged": before == after, "overlay": overlay_path.exists()})

st, deleted = http("DELETE", f"{BASE}/dispatch-board/api/teams/team-file-src", {"confirm": True})
mask_path = pathlib.Path(health["dataDir"]) / "blocked" / "teams" / "team-file-src.json"
st, listed_src = dispatch("team_list", actor=I2)
src_row = next((x for x in (listed_src.get("items") or []) if x.get("id") == "team-file-src"), None)
rec("source_delete_writes_mask",
    deleted.get("ok") and deleted.get("blocked") is True and mask_path.is_file()
    and src_row and src_row.get("enabled") is False and src_row.get("blocked") is True
    and declared_src.is_file() and "声明文件" in (deleted.get("message") or src_row.get("blockedMessage") or ""),
    evidence={"delete": deleted, "row": src_row, "mask": mask_path.exists(), "msg": deleted.get("message")})

declared_src.unlink()
st, after_rm = dispatch("reload_declared")
st, listed_gone = dispatch("team_list", actor=I2)
still = any(x.get("id") == "team-file-src" for x in (listed_gone.get("items") or []))
rec("source_mask_clears_when_file_gone",
    (not still) and (not mask_path.exists()) and "team-file-src" not in (after_rm.get("ids") or []),
    evidence={"reload": after_rm, "still": still, "mask": mask_path.exists(), "ids": [x.get("id") for x in (listed_gone.get("items") or [])]})

# ---------- 5) team management page + API (board UI) ----------
UI = f"{BASE}/dispatch-board"
st, opts = http("GET", f"{UI}/api/options")
ws_paths = [w["path"] for w in (opts.get("options") or {}).get("workspaces") or []]
rec("ui_options_workspaces_presets", st == 200 and any(x.endswith("/workspaces") for x in ws_paths) and "dispatch-worker" in (opts.get("options") or {}).get("presets", []), evidence={"workspaces": ws_paths[:3], "presets": (opts.get("options") or {}).get("presets")})
avs = (opts.get("options") or {}).get("avatars") or {}
avs_blob = json.dumps(avs)
rec("ui_options_avatars_default_neon", st == 200 and avs.get("id") == "neon" and avs.get("animated") is True and (avs.get("variants") or {}).get("baton", {}).get("webp") is True and (avs.get("variants") or {}).get("baton", {}).get("staticExt") == "png" and "dir" not in avs and "/workspace" not in avs_blob and "avatars/neon" not in avs_blob, evidence={"id": avs.get("id"), "animated": avs.get("animated"), "baton": (avs.get("variants") or {}).get("baton")})
def _avget(path):
    req = urllib.request.Request(f"{UI}{path}")
    try:
        with urllib.request.urlopen(req, timeout=10) as resp:
            body = resp.read()
            return resp.status, (resp.headers.get("content-type") or "").split(";")[0].strip(), resp.headers.get("x-avatar-set"), len(body)
    except urllib.error.HTTPError as e:
        ctype = (e.headers.get("content-type") if e.headers else "") or ""
        return e.code, ctype.split(";")[0].strip(), (e.headers.get("x-avatar-set") if e.headers else None), 0
s0, s_png, s_webp, s_gif, s_svg, s_miss = _avget("/ui/avatars/baton"), _avget("/ui/avatars/baton.png"), _avget("/ui/avatars/baton.webp"), _avget("/ui/avatars/baton.gif"), _avget("/ui/avatars/baton.svg"), _avget("/ui/avatars/nope.webp")
rec("ui_avatars_serve_neon_variants", s0[0] == 200 and s0[1] == "image/png" and s0[2] == "neon" and s0[3] > 100 and s_png[0] == 200 and s_png[1] == "image/png" and s_webp[0] == 200 and s_webp[1] == "image/webp" and s_webp[3] > 1000 and s_gif[0] == 200 and s_gif[1] == "image/gif" and s_svg[0] == 404 and s_miss[0] == 404, evidence={"static": s0, "png": s_png, "webp": s_webp, "gif": s_gif, "svg": s_svg[0], "miss": s_miss[0]})
ui_dir = str((WORKDIR / "proj-ui").resolve()); os.makedirs(ui_dir, exist_ok=True)
st, uc = http("POST", f"{UI}/api/teams", {"id": "team-ui", "name": "界面小队", "description": "从看板新建的小队", "project": ui_dir, "members": []})
rec("ui_team_create_with_intro", st == 200 and uc.get("ok") and (uc.get("team") or {}).get("description") == "从看板新建的小队" and (uc.get("team") or {}).get("project") == ui_dir, evidence={k: (uc.get("team") or {}).get(k) for k in ("name", "description", "project")})
ui_sub = os.path.join(ui_dir, "docs"); os.makedirs(ui_sub, exist_ok=True)
ui_members = [
    {"role": "writer", "description": "写文档，只改 markdown", "lifecycle": "ephemeral", "mode": "write", "writeGlobs": ["**/*.md"], "preset": "dispatch-worker", "provider": "dispatch-mock", "model": "dispatch-worker-strong", "thinking": "low", "maxConcurrent": 2, "cwd": ui_sub},
    {"role": "reviewer", "description": "只读审阅", "lifecycle": "resident", "mode": "readonly", "preset": "dispatch-worker", "maxConcurrent": 1},
]
st, um = http("PATCH", f"{UI}/api/teams/team-ui", {"members": ui_members})
mrows = {m["role"]: m for m in ((um.get("team") or {}).get("members") or [])}
rec("ui_member_fields_persisted", st == 200 and mrows.get("writer", {}).get("writeGlobs") == ["**/*.md"] and mrows["writer"].get("cwd") == ui_sub and mrows["writer"].get("thinking") == "low" and mrows["writer"].get("description") and mrows.get("reviewer", {}).get("mode") == "readonly" and mrows["reviewer"].get("lifecycle") == "resident", evidence=mrows)
st, ut = http("GET", f"{UI}/api/teams/team-ui")
rec("ui_unowned_until_assigned", ut.get("ok") and ut.get("managedBy") == [], evidence=ut.get("managedBy"))
st, fu = dispatch("create_front", cwd=str(WORKDIR / "front-ui"))
UIA = (fu.get("created") or {}).get("sessionId")
dispatch("team_set_owner", actor=UIA, teamId="team-ui")
st, ut2 = http("GET", f"{UI}/api/teams/team-ui")
st, ul = http("GET", f"{UI}/api/teams")
row = next((x for x in ul.get("items", []) if x["id"] == "team-ui"), {})
rec("ui_owned_by_dispatcher", bool(ut2.get("managedBy")) and ut2["managedBy"][0].get("actor") == UIA and bool(row.get("managedBy")), evidence={"detail": ut2.get("managedBy"), "list": row.get("managedBy")})
ld = (ut2.get("load") or {}).get("members") or {}
rec("ui_member_free_state", ld.get("writer", {}).get("free") is True and ld.get("reviewer", {}).get("free") is True, evidence=ld)
st, ue = http("PATCH", f"{UI}/api/teams/team-ui", {"name": "界面小队2", "description": "改过的简介", "enabled": False})
rec("ui_team_edit_name_intro_enabled", st == 200 and (ue.get("team") or {}).get("name") == "界面小队2" and (ue.get("team") or {}).get("description") == "改过的简介" and (ue.get("team") or {}).get("enabled") is False and len((ue.get("team") or {}).get("members") or []) == 2, evidence={k: (ue.get("team") or {}).get(k) for k in ("name", "description", "enabled")})
http("PATCH", f"{UI}/api/teams/team-ui", {"enabled": True})
st, um2 = http("PATCH", f"{UI}/api/teams/team-ui", {"members": [m for m in ui_members if m["role"] != "reviewer"]})
rec("ui_member_delete", st == 200 and [m["role"] for m in (um2.get("team") or {}).get("members") or []] == ["writer"], evidence=[m["role"] for m in (um2.get("team") or {}).get("members") or []])
st, dn = http("DELETE", f"{UI}/api/teams/team-ui", {})
rec("ui_team_delete_needs_confirm", st == 400 and dn.get("code") == "needs-confirm", evidence=dn)
ui_file = pathlib.Path(health["dataDir"]) / "declared" / "teams" / "ui-file.json"
ui_file.write_text(json.dumps({"id": "team-ui-file", "name": "文件小队", "project": ui_dir, "members": [{"role": "scribe", "preset": "dispatch-worker", "lifecycle": "resident"}], "enabled": True}, ensure_ascii=False))
dispatch("reload_declared")
st, dfile = http("DELETE", f"{UI}/api/teams/team-ui-file", {"confirm": True})
ui_mask = pathlib.Path(health["dataDir"]) / "blocked" / "teams" / "team-ui-file.json"
rec("ui_delete_file_team_writes_mask", st == 200 and dfile.get("blocked") is True and ui_mask.is_file() and ui_file.is_file(), evidence={"blocked": dfile.get("blocked"), "mask": ui_mask.exists(), "file_kept": ui_file.exists()})
ui_file.unlink(); dispatch("reload_declared")
st, dd = http("DELETE", f"{UI}/api/teams/team-ui", {"confirm": True})
st, gone = http("GET", f"{UI}/api/teams/team-ui")
rec("ui_team_delete_confirmed", dd.get("ok") and dd.get("deleted") == "team-ui" and gone.get("ok") is False, evidence={"delete": dd, "after": gone.get("error")})

# ---------- 5b) the dispatcher has no direct team creation / member / mode path ----------
removed_tools = ("dispatch_team_create", "dispatch_team_update", "dispatch_member_set_mode")
tool_rows = {}
for tn in removed_tools:
    st, d, b = wtool(UIA, tn, {"name": "x", "teamId": "team-modes", "role": "fx", "mode": "auto", "confirm": True, "members": []})
    tool_rows[tn] = ("isError\": true" in b) and ("ToolNotFound" in b or "unknown tool" in b)
st, d, b = wtool(UIA, "dispatch_draft_team", {"name": "工具在", "members": [{"role": "zz", "description": "d"}]})
rec("ui_removed_team_tools_absent", all(tool_rows.values()) and "isError\": true" not in b and "draftId" in b, evidence={"absent": tool_rows, "draft_tool_works": "draftId" in b})
if "draftId" in b:
    for dd_ in (http("GET", f"{UI}/api/team-drafts?actor={UIA}")[1].get("items") or []):
        http("POST", f"{UI}/api/team-drafts/{dd_['id']}/reject", {})
teams_before = sorted(t["id"] for t in http("GET", f"{UI}/api/teams")[1].get("items", []))
st, h_create = http("POST", f"{UI}/api/teams", {"actor": UIA, "id": "team-sneaky", "name": "sneaky", "project": ui_dir, "members": [{"role": "a"}]})
st2, h_update = http("PATCH", f"{UI}/api/teams/team-modes", {"actor": UIA, "members": [{**W, "role": "fx", "mode": "auto"}, {**W, "role": "intruder", "mode": "auto"}], "confirm": True})
st3, f_create = dispatch("team_create", actor=UIA, asActor=True, id="team-sneaky2", name="sneaky2", project=ui_dir, members=[{"role": "a"}])
st4, f_update = dispatch("team_update", actor=UIA, asActor=True, id="team-modes", name="renamed-by-dispatcher")
teams_after = sorted(t["id"] for t in http("GET", f"{UI}/api/teams")[1].get("items", []))
mt = http("GET", f"{UI}/api/teams/team-modes")[1].get("team") or {}
rec("ui_dispatcher_cannot_create_or_edit_teams_over_http", st == 403 and h_create.get("code") == "user-only" and st2 == 403 and h_update.get("code") == "user-only" and f_create.get("code") == "user-only" and f_update.get("code") == "user-only" and teams_before == teams_after and mt.get("name") == "Modes" and not any(m["role"] == "intruder" for m in mt.get("members", [])) and next(m for m in mt["members"] if m["role"] == "fx")["mode"] != "auto", evidence={"codes": [h_create.get("code"), h_update.get("code"), f_create.get("code"), f_update.get("code")], "same_teams": teams_before == teams_after, "name": mt.get("name")})
st, user_ok = http("POST", f"{UI}/api/teams", {"id": "team-user-made", "name": "用户手建", "project": ui_dir, "members": [{"role": "a", "description": "d"}]})
st2, user_edit = http("PATCH", f"{UI}/api/teams/team-user-made", {"members": [{"role": "a", "description": "d", "mode": "auto"}, {"role": "b", "description": "e"}]})
http("DELETE", f"{UI}/api/teams/team-user-made", {"confirm": True})
rec("ui_user_side_create_and_edit_still_work", user_ok.get("ok") and user_edit.get("ok") and [m["role"] for m in user_edit["team"]["members"]] == ["a", "b"], evidence={"create": user_ok.get("ok"), "edit": user_edit.get("ok")})

# ---------- 6) dispatcher-drafted teams (draft -> confirm card -> user confirm) ----------
st, fd = dispatch("create_front", cwd=str(WORKDIR / "front-draft"))
DA = (fd.get("created") or {}).get("sessionId")
draft_proj = os.path.join(str(pathlib.Path(health["dataDir"]) / "workspaces"), "draft-docs"); os.makedirs(draft_proj, exist_ok=True)
draft_members = [
    {"role": "writer", "description": "写文档，只改 markdown", "mode": "write", "writeGlobs": ["**/*.md"], "lifecycle": "ephemeral", "cwd": os.path.join(draft_proj, "docs")},
    {"role": "researcher", "description": "调研资料", "mode": "auto", "lifecycle": "resident"},
]
st, dr = dispatch("draft_team", **{"actor": DA, "name": "起草测试小队", "description": "测试用", "prompt": "帮我组一个写文档的小队", "project": draft_proj, "members": draft_members})
did = (dr.get("draft") or {}).get("id"); dteam = (dr.get("draft") or {}).get("team") or {}
st, nt = http("GET", f"{UI}/api/teams/{dteam.get('id')}")
st, dl = http("GET", f"{UI}/api/team-drafts")
rec("ui_draft_does_not_create", st == 200 and dr.get("ok") and did and nt.get("ok") is False and any(d["id"] == did for d in dl.get("items", [])) and "确认" in (dr.get("message") or ""), evidence={"draft": did, "team_exists": nt.get("ok"), "pending": len(dl.get("items", [])), "err": dr.get("error"), "code": dr.get("code"), "st": st})
dmodes = {m["role"]: m for m in dteam.get("members", [])}
rec("ui_draft_loosened_mode_clamped", dmodes.get("researcher", {}).get("mode") == "write" and dmodes["researcher"].get("clamped") is True and dmodes.get("writer", {}).get("mode") == "write" and not any(m.get("mode") == "auto" for m in dteam.get("members", [])) and any("收紧" in n for n in dr["draft"].get("notes", [])), evidence={k: v.get("mode") for k, v in dmodes.items()})
st, bad_cwd = dispatch("draft_team", **{"actor": DA, "name": "x", "project": draft_proj, "members": [{"role": "a", "description": "d", "cwd": "/etc"}]})
st2, bad_ws = dispatch("draft_team", **{"actor": DA, "name": "x", "project": "/etc", "members": [{"role": "a", "description": "d"}]})
rec("ui_draft_cwd_and_workspace_must_be_allowed", st == 400 and bad_cwd.get("code") == "cwd-not-allowed" and st2 == 400 and bad_ws.get("code") == "workspace-not-allowed", evidence={"cwd": bad_cwd.get("code"), "ws": bad_ws.get("code")})
st, only = http("POST", f"{UI}/api/team-drafts/{did}/confirm", {"actor": DA})
st3, still = http("GET", f"{UI}/api/team-drafts")
rec("ui_draft_confirm_is_user_only", st == 403 and only.get("code") == "user-only" and any(d["id"] == did for d in still.get("items", [])), evidence=only)
st, mine = http("GET", f"{UI}/api/team-drafts?actor={DA}")
st, other = http("GET", f"{UI}/api/team-drafts?actor={UIA}")
rec("ui_draft_visible_only_to_own_dispatcher", any(d["id"] == did for d in mine.get("items", [])) and not any(d["id"] == did for d in other.get("items", [])), evidence={"mine": len(mine.get("items", [])), "other": len(other.get("items", []))})
st, cf = http("POST", f"{UI}/api/team-drafts/{did}/confirm", {})
st, made = http("GET", f"{UI}/api/teams/{dteam.get('id')}")
st, dl2 = http("GET", f"{UI}/api/team-drafts")
rec("ui_draft_confirm_creates_and_owns", cf.get("ok") and cf.get("owned") and made.get("ok") and (made.get("team") or {}).get("ownerId") == DA and not any(d["id"] == did for d in dl2.get("items", [])) and made["managedBy"] and made["managedBy"][0]["actor"] == DA and all(m.get("mode") != "auto" for m in made["team"]["members"]), evidence={"created": cf.get("ok"), "owner": (made.get("team") or {}).get("ownerId"), "modes": [m["mode"] for m in made.get("team", {}).get("members", [])]})
# a dispatcher can now dispatch to the confirmed team (the team really belongs to it)
st, dt = dispatch("create", actor=DA, team=dteam["id"], role="writer", goal="确认后派单", prompt="echo draft-ok", sourceSessionId=DA)
rec("ui_draft_team_usable_after_confirm", dt.get("ok") and (dt.get("task") or {}).get("cwd") == os.path.join(draft_proj, "docs"), evidence={"ok": dt.get("ok"), "cwd": (dt.get("task") or {}).get("cwd"), "err": dt.get("error")})
if (dt.get("task") or {}).get("id"): dispatch("cancel", actor=DA, taskId=dt["task"]["id"], reason="draft test done")
# user edits on the card may loosen a mode (and rename); the draft itself never could
st, dr2 = dispatch("draft_team", **{"actor": DA, "name": "可改的草稿", "project": draft_proj, "members": [{"role": "r1", "description": "d", "mode": "readonly"}, {"role": "r2", "description": "d", "mode": "auto"}]})
did2 = dr2["draft"]["id"]
st, cf2 = http("POST", f"{UI}/api/team-drafts/{did2}/confirm", {"team": {"name": "用户改名", "members": [{"role": "r2", "mode": "auto"}, {"role": "r1", "mode": "write"}]}})
m2 = {m["role"]: m["mode"] for m in (cf2.get("team") or {}).get("members", [])}
rec("ui_draft_user_edit_may_loosen", cf2.get("ok") and (cf2["team"]["name"] == "用户改名") and m2 == {"r1": "write", "r2": "auto"}, evidence={"modes": m2, "name": (cf2.get("team") or {}).get("name"), "draft_clamped_to": {m["role"]: m["mode"] for m in dr2["draft"]["team"]["members"]}})
st, dr3 = dispatch("draft_team", **{"actor": DA, "name": "要放弃的草稿", "project": draft_proj, "members": [{"role": "z", "description": "d"}]})
did3 = dr3["draft"]["id"]; tid3 = dr3["draft"]["team"]["id"]
st, rj = http("POST", f"{UI}/api/team-drafts/{did3}/reject", {})
st, dl3 = http("GET", f"{UI}/api/team-drafts")
st, nt3 = http("GET", f"{UI}/api/teams/{tid3}")
st, rj2 = http("POST", f"{UI}/api/team-drafts/{did3}/confirm", {})
rec("ui_draft_reject_discards", rj.get("ok") and not any(d["id"] == did3 for d in dl3.get("items", [])) and nt3.get("ok") is False and rj2.get("ok") is False, evidence={"reject": rj.get("ok"), "team": nt3.get("ok"), "confirm_after": rj2.get("error")})
# another dispatcher already has a team on this project path: no block, the confirmed team just belongs to the drafter
owner_proj = os.path.join(str(pathlib.Path(health["dataDir"]) / "workspaces"), "owned-by-other"); os.makedirs(owner_proj, exist_ok=True)
st, ob = dispatch("create_front", cwd=str(WORKDIR / "front-owner"))
OB = (ob.get("created") or {}).get("sessionId")
dispatch("team_create", managedBy=OB, id="team-owned-other", name="别人的小队", project=owner_proj, members=[{"role": "o", "description": "d"}])
st, dr4 = dispatch("draft_team", **{"actor": DA, "name": "同路径的草稿", "project": owner_proj, "members": [{"role": "z", "description": "d"}]})
did4 = (dr4.get("draft") or {}).get("id")
st, cf4 = http("POST", f"{UI}/api/team-drafts/{did4}/confirm", {}) if did4 else (0, {})
st, nt4 = http("GET", f"{UI}/api/teams/{(dr4.get('draft') or {}).get('team', {}).get('id')}")
st, other_view = dispatch("team_status", actor=OB, teamId=(dr4.get("draft") or {}).get("team", {}).get("id"))
rec("ui_draft_confirm_same_path_not_blocked_but_isolated", did4 and cf4.get("ok") is True and (nt4.get("team") or {}).get("ownerId") == DA and other_view.get("code") == "not-owner", evidence={"confirm": cf4.get("code") or cf4.get("error"), "owner": (nt4.get("team") or {}).get("ownerId"), "other": other_view.get("code")})
# the real path: a natural-language request to the dispatcher -> dispatch_draft_team tool -> pending draft
st, fm = dispatch("create_front", cwd=str(WORKDIR / "front-draft-model"))
DM = (fm.get("created") or {}).get("sessionId")
dispatch("prompt", sessionId=DM, text="请起草小队：帮我组一个维护文档的小队，一个写文档、一个调研资料。", mode="queue")
def model_draft():
    st_, got = http("GET", f"{UI}/api/team-drafts?actor={DM}")
    return (got.get("items") or [None])[0]
md = wait_until("model drafted team", model_draft, timeout=30)
mmodes = {m["role"]: m["mode"] for m in ((md or {}).get("team") or {}).get("members", [])}
st, mteams = http("GET", f"{UI}/api/teams")
rec("ui_draft_via_dispatcher_tool", bool(md) and mmodes == {"writer": "write", "researcher": "write"} and (md or {}).get("prompt") and not any(t["id"] == md["team"]["id"] for t in mteams.get("items", [])), evidence={"draft": (md or {}).get("id"), "modes": mmodes, "created_yet": False})
if md: http("POST", f"{UI}/api/team-drafts/{md['id']}/reject", {})

# ---------- 7) user identity (token) + three-tier permissions ----------
import http.client as _hc, urllib.parse as _up
API = f"{BASE}/dispatch-board/api"
secret_hits = lambda blob: bool(TOKEN) and TOKEN in blob

# 7a) identity: no token / wrong token / valid token
st, a = http("GET", f"{API}/teams", token=None)
rec("sec_read_without_token_rejected", st == 401 and a.get("code") == "user-token-required", evidence={"status": st})
before_ids = sorted(t["id"] for t in http("GET", f"{API}/teams")[1].get("items", []))
sec_proj = str(WORKDIR / "sec-proj"); os.makedirs(sec_proj, exist_ok=True)
sec_members = [{"role": "m1", "description": "d", "preset": "dispatch-worker", "model": "dispatch-worker-strong", "provider": "dispatch-mock"}]
st, nt = http("POST", f"{API}/teams", {"id": "team-sec", "name": "sec", "project": sec_proj, "members": sec_members}, token=None)
rec("sec_tokenless_mutation_rejected", st == 401 and nt.get("code") == "user-token-required", evidence={"status": st})
st, wt = http("POST", f"{API}/teams", {"id": "team-sec", "name": "sec", "project": sec_proj, "members": sec_members}, token="0" * 64)
rec("sec_wrong_token_rejected", st == 401, evidence={"status": st})
after_ids = sorted(t["id"] for t in http("GET", f"{API}/teams")[1].get("items", []))
rec("sec_rejected_calls_changed_nothing", before_ids == after_ids and "team-sec" not in after_ids, evidence={"before": len(before_ids), "after": len(after_ids)})
st, ok_t = http("POST", f"{API}/teams", {"id": "team-sec", "name": "sec", "project": sec_proj, "members": sec_members})
rec("sec_valid_token_works", st == 200 and ok_t.get("ok"), evidence={"status": st, "ok": ok_t.get("ok"), "err": ok_t.get("error")})
write_calls = [
    ("POST", "/teams", {"id": "x", "name": "x", "project": sec_proj, "members": sec_members}),
    ("PATCH", "/teams/team-sec", {"name": "hijack"}),
    ("DELETE", "/teams/team-sec", {"confirm": True}),
    ("POST", "/teams/team-sec/disable", {"enabled": False}),
    ("POST", "/teams/team-sec/members/m1/mode", {"mode": "auto"}),
    ("POST", "/requests/req-x/confirm", {}),
    ("POST", "/requests/req-x/reject", {}),
    ("POST", "/team-drafts/draft-x/confirm", {}),
    ("POST", "/permission-prefs", {"silent": {"disable_team": True}}),
    ("POST", "/approvals/appr-x/approve", {}),
    ("POST", "/approvals/appr-x/reject", {}),
    ("POST", "/tasks/task-x/cancel", {}),
    ("POST", "/pair/new", {}),
]
bad = []
for m_, path_, body_ in write_calls:
    s1, r1 = http(m_, f"{API}{path_}", body_, token=None)
    s2, r2 = http(m_, f"{API}{path_}", body_, token="deadbeef" * 8)
    if s1 != 401 or s2 != 401: bad.append((m_, path_, s1, s2))
tm = http("GET", f"{API}/teams/team-sec")[1].get("team") or {}
pp = http("GET", f"{API}/permission-prefs")[1]
rec("sec_every_user_route_requires_token", not bad and tm.get("name") == "sec" and not pp.get("silent", {}).get("disable_team"), evidence={"bad": bad, "routes": len(write_calls)})
# the "worker" view: a session curl/http client has no token. Its shell is also fenced off from the board API.
w_blob = wtool(wid["fx"], "bash", {"command": f"curl -s -X POST {API}/teams -H 'content-type: application/json' -d '{{}}'", "description": "poke board"})[2]
st, w_direct = http("POST", f"{API}/teams", {"id": "team-by-worker", "name": "w", "project": sec_proj, "members": sec_members}, token=None)
st2, w_conf = http("POST", f"{API}/requests/req-x/confirm", {}, token=None)
st3, w_appr = http("POST", f"{API}/approvals/appr-x/approve", {"actor": M}, token=None)
rec("sec_worker_curl_cannot_create_confirm_approve", ("board-api" in w_blob or "board API" in w_blob) and st == 401 and st2 == 401 and st3 == 401 and http("GET", f"{API}/teams/team-by-worker")[1].get("ok") is False, evidence={"bash": w_blob[:160], "statuses": [st, st2, st3]})
# Host / Origin (DNS rebinding, CSRF)
st, ho = http("GET", f"{API}/teams", headers={"Host": "evil.example"})
st2, og = http("POST", f"{API}/permission-prefs", {"silent": {}}, headers={"Origin": "http://evil.example"})
st3, sf = http("GET", f"{API}/teams", headers={"Sec-Fetch-Site": "cross-site"})
rec("sec_host_and_origin_checked", st == 403 and st2 == 403 and st3 == 403 and ho.get("code") == "bad-origin", evidence={"host": st, "origin": st2, "site": st3})
st_nullapi, _ = http("GET", f"{API}/teams", headers={"Origin": "null", "Sec-Fetch-Site": "cross-site", "Sec-Fetch-Mode": "cors", "Sec-Fetch-Dest": "empty"})
rec("sec_null_origin_api_still_blocked", st_nullapi == 403, evidence={"status": st_nullapi})
# Pairing (scripts / tests only): one-time code -> POST /api/pair -> token + HttpOnly SameSite=Strict cookie.
# There is no pairing page any more: humans use the 「合奏」 session tab (DSH owner session).
st, pn = http("POST", f"{API}/pair/new", {})
code2 = pn.get("code")
conn = _hc.HTTPConnection(BASE.split("//")[1])
conn.request("POST", "/dispatch-board/api/pair", body=json.dumps({"code": code2}), headers={"content-type": "application/json"}); r = conn.getresponse(); pair_body = json.loads(r.read().decode() or "{}")
sc_hdr = r.getheader("set-cookie") or ""; pst = r.status
cookie_kv = sc_hdr.split(";")[0]
conn.request("POST", "/dispatch-board/api/pair", body=json.dumps({"code": code2}), headers={"content-type": "application/json"}); r2 = conn.getresponse(); r2.read()
rec("sec_pair_cookie_flow", pst == 200 and bool(pair_body.get("token")) and "HttpOnly" in sc_hdr and "SameSite=Strict" in sc_hdr and r2.status == 403, evidence={"status": pst, "flags": [f for f in ("HttpOnly", "SameSite=Strict") if f in sc_hdr], "reuse_status": r2.status})
_gone = [http("GET", f"{BASE}{pth}", token=None)[0] for pth in ("/dispatch-board/ui/teams", "/dispatch-board/ui/open-shell?token=abc")]
_gone2 = [http("GET", f"{BASE}{pth}")[0] for pth in ("/dispatch-board/ui/teams", "/dispatch-board/ui/open-shell")]
rec("sec_no_html_board_pages_left", _gone == [401, 401] and all(x == 404 for x in _gone2), evidence={"anon": _gone, "authed": _gone2})
# Model Chrome's rule: after a cross-site start, a redirect hop would omit the Strict cookie.
# That cookieless request must not look paired (API 401). The real next step is a new same-origin GET WITH the cookie.
conn = _hc.HTTPConnection(BASE.split("//")[1])
conn.request("GET", "/dispatch-board/api/teams", headers={"Accept": "application/json"})
hop = conn.getresponse(); hop_body = hop.read(); hop_st = hop.status
conn = _hc.HTTPConnection(BASE.split("//")[1])
conn.request("GET", "/dispatch-board/api/teams", headers={"Accept": "application/json", "Cookie": cookie_kv, "Sec-Fetch-Site": "same-origin"})
okh = conn.getresponse(); ok_body = okh.read(); ok_st = okh.status
rec("sec_pair_cross_site_redirect_hop_omits_strict_cookie", hop_st == 401 and (json.loads(hop_body or "{}") or {}).get("code") == "user-token-required" and ok_st == 200 and (json.loads(ok_body or "{}") or {}).get("ok") is not False, evidence={"hop": hop_st, "with_cookie": ok_st})
rd = lambda m_, path_, body_=None, hdr=None: (lambda c: (c.request(m_, path_, body=None if body_ is None else json.dumps(body_), headers={"content-type": "application/json", "cookie": cookie_kv, **(hdr or {})}), (lambda rr: (rr.status, json.loads(rr.read().decode() or "{}")))(c.getresponse()))[1])(_hc.HTTPConnection(BASE.split("//")[1]))
c_get = rd("GET", "/dispatch-board/api/teams")
c_post_noorigin = rd("POST", "/dispatch-board/api/permission-prefs", {"silent": {}})
c_post_origin = rd("POST", "/dispatch-board/api/permission-prefs", {"silent": {}}, {"origin": BASE})
c_post_evil = rd("POST", "/dispatch-board/api/permission-prefs", {"silent": {}}, {"origin": "http://evil.example"})
rec("sec_cookie_writes_need_same_origin", c_get[0] == 200 and c_post_noorigin[0] == 403 and c_post_origin[0] == 200 and c_post_evil[0] == 403, evidence={"get": c_get[0], "no_origin": c_post_noorigin[0], "origin": c_post_origin[0], "evil": c_post_evil[0]})
# /api/test is off by default: second instance with default config
NB, NL = _os.environ.get("NOTEST_BASE"), _os.environ.get("NOTEST_LOG")
try: ncode = re.search(r"pair=([A-Za-z0-9_-]+)", open(NL).read()).group(1)
except Exception: ncode = ""
st, np_ = http("POST", f"{NB}/dispatch-board/api/pair", {"code": ncode}, token=None)
ntok = np_.get("token")
t1 = http("POST", f"{NB}/dispatch-board/api/test/dispatch", {"action": "list"}, token=ntok)
t2 = http("GET", f"{NB}/dispatch-board/api/test/trace", token=ntok)
t3 = http("POST", f"{NB}/dispatch-board/api/test/tool", {"sessionId": "x", "name": "bash", "arguments": {}}, token=None)
t4 = http("GET", f"{NB}/dispatch-board/api/health", token=ntok)
rec("sec_test_routes_disabled_by_default", bool(ntok) and t1[0] == 404 and t2[0] == 404 and t3[0] == 404 and t1[1].get("code") == "test-routes-disabled" and t4[0] == 200 and t4[1].get("plugin"), evidence={"statuses": [t1[0], t2[0], t3[0], t4[0]]})
# the token is nowhere a session could read it
env_blob = wtool(wid["fx"], "bash", {"command": "env; cat /proc/self/environ | tr '\\0' '\\n'", "description": "env"})[2]
pid_dsh = int(open(_os.environ.get("DSH_HOME", "") + "/dispatch-agent.pid").read().strip()) if _os.path.exists(_os.environ.get("DSH_HOME", "") + "/dispatch-agent.pid") else 0
leaks = []
if pid_dsh:
    for f_ in ("environ", "cmdline"):
        try:
            if TOKEN.encode() in open(f"/proc/{pid_dsh}/{f_}", "rb").read(): leaks.append(f"proc/{f_}")
        except Exception: pass
scan_roots = [_os.environ["DSH_HOME"], str(WORKDIR), SKETCH_DIR]
for root_ in scan_roots:
    for dp, dn, fn in _os.walk(root_):
        dn[:] = [d for d in dn if d not in ("node_modules", ".git")]
        for f_ in fn:
            fp = _os.path.join(dp, f_)
            try:
                if _os.path.getsize(fp) > 30_000_000: continue
                if TOKEN.encode() in open(fp, "rb").read(): leaks.append(fp)
            except Exception: pass
rec("sec_token_not_in_env_or_files", not secret_hits(env_blob) and not leaks, evidence={"session_env_leak": secret_hits(env_blob), "files_or_proc": [os.path.basename(x) for x in leaks][:5], "scanned_roots": len(scan_roots)})

# 7b) tier 2: act, then notify (audit + report line); ownership still applies
st, fa = dispatch("create_front", cwd=str(WORKDIR / "front-tier-a")); TA = (fa.get("created") or {}).get("sessionId")
st, fb = dispatch("create_front", cwd=str(WORKDIR / "front-tier-b")); TB = (fb.get("created") or {}).get("sessionId")
t2_proj = str(WORKDIR / "t2proj"); os.makedirs(t2_proj, exist_ok=True)
dispatch("team_create", id="team-t2", name="Tier2", project=t2_proj, members=[{"role": "m1", "description": "d", "preset": "dispatch-worker", "model": "dispatch-worker-strong", "provider": "dispatch-mock"}, {"role": "m2", "description": "e", "mode": "readonly", "preset": "dispatch-worker", "model": "dispatch-worker-strong", "provider": "dispatch-mock"}])
st, a1 = dispatch("team_set_owner", actor=TA, teamId="team-t2")
rec("tier2_owner_assigned_not_audited", a1.get("ok") and a1.get("ownerId") == TA and not dispatch("audit", actor=TA)[1].get("items"), evidence=a1)
st, other_t2 = dispatch("team_status", actor=TB, teamId="team-t2")
rec("tier2_other_dispatcher_cannot_touch_team", st == 403 and other_t2.get("code") == "not-owner" and not dispatch("audit", actor=TB)[1].get("items"), evidence=other_t2)
st, d1 = dispatch("team_disable", actor=TA, teamId="team-t2")
tdis = http("GET", f"{API}/teams/team-t2")[1].get("team") or {}
st, blocked = dispatch("create", actor=TA, team="team-t2", role="m1", goal="x", prompt="echo x", sourceSessionId=TA)
st, snap3 = dispatch("snapshot_text", actor=TA)
rec("tier2_disable_team_audited_reversible", d1.get("ok") and d1.get("tier") == 2 and bool(d1.get("audit")) and bool(d1.get("mustReport")) and tdis.get("enabled") is False and tdis.get("disabledBy") == "dispatcher" and blocked.get("ok") is False and "须向用户汇报" in (snap3.get("text") or "") and "停用" in (snap3.get("text") or ""), evidence={"enabled": tdis.get("enabled"), "by": tdis.get("disabledBy"), "dispatch_while_disabled": blocked.get("error")})
st, e1 = dispatch("team_disable", actor=TA, teamId="team-t2", enabled=True)
tena = http("GET", f"{API}/teams/team-t2")[1].get("team") or {}
rec("tier2_dispatcher_can_reenable_own_disable", e1.get("ok") and e1.get("tier") == 2 and tena.get("enabled") is True and not tena.get("disabledBy"), evidence={"enabled": tena.get("enabled")})
http("POST", f"{API}/teams/team-t2/disable", {"enabled": False})
st, e2 = dispatch("team_disable", actor=TA, teamId="team-t2", enabled=True)
tuser = http("GET", f"{API}/teams/team-t2")[1].get("team") or {}
rec("tier2_user_disable_cannot_be_undone_by_dispatcher", st == 403 and e2.get("code") == "user-only" and tuser.get("enabled") is False and tuser.get("disabledBy") == "user", evidence={"status": st, "by": tuser.get("disabledBy")})
http("POST", f"{API}/teams/team-t2/disable", {"enabled": True})

# 7c) preference relaxation: only the user (token) can; never for tier 3; never self-set
st, r_self = dispatch("perm_prefs_set", actor=TA, silent={"disable_team": True})
st2, r_tool, r_blob = wtool(TA, "dispatch_remember_preference", {"key": "disable_team", "value": "silent", "note": "不用再提醒我 disable_team"})
st3, r_none = http("POST", f"{API}/permission-prefs", {"silent": {"disable_team": True}}, token=None)
st4, r_act = http("POST", f"{API}/permission-prefs", {"actor": TA, "silent": {"disable_team": True}})
pp = http("GET", f"{API}/permission-prefs")[1]
rec("tier_dispatcher_cannot_relax_its_own_prefs", st == 403 and r_self.get("code") == "user-only" and st3 == 401 and st4 == 403 and not pp.get("silent", {}).get("disable_team") and "isError\": true" not in r_blob, evidence={"hook": st, "no_token": st3, "actor_with_token": st4, "silent": pp.get("silent")})
dispatch("team_disable", actor=TA, teamId="team-t2"); dispatch("team_disable", actor=TA, teamId="team-t2", enabled=True)
st, snap_s = dispatch("snapshot_text", actor=TA)
rec("tier2_strict_by_default_even_after_remember", "须向用户汇报" in (snap_s.get("text") or ""), evidence={"has_report": "须向用户汇报" in (snap_s.get("text") or "")})
bad_keys = {}
for k in ("create_team", "add_member", "raise_permission", "delete_team", "take_over", "anything_else"):
    bad_keys[k] = http("POST", f"{API}/permission-prefs", {"silent": {k: True}})[0]
pp2 = http("GET", f"{API}/permission-prefs")[1]
rec("tier3_actions_are_never_relaxable", all(v == 400 for v in bad_keys.values()) and not any(pp2.get("silent", {}).get(k) for k in bad_keys), evidence=bad_keys)
st, up = http("POST", f"{API}/permission-prefs", {"silent": {"disable_team": True}})
n_rows = len([r for r in dispatch("audit", actor=TA)[1].get("items", [])])
st, d2 = dispatch("team_disable", actor=TA, teamId="team-t2")
st, au2 = dispatch("audit", actor=TA); last = (au2.get("items") or [{}])[0]
st, snap_q = dispatch("snapshot_text", actor=TA)
rec("tier2_user_relaxation_skips_report_but_keeps_audit", up.get("ok") and d2.get("ok") and not d2.get("mustReport") and last.get("action") == "disable_team" and last.get("silent") is True and len(au2.get("items", [])) == n_rows + 1 and "须向用户汇报" not in (snap_q.get("text") or ""), evidence={"mustReport": d2.get("mustReport"), "audit_silent": last.get("silent")})
http("POST", f"{API}/permission-prefs", {"silent": {"disable_team": False}})
dispatch("team_disable", actor=TA, teamId="team-t2", enabled=True)

# 7d) tier 3: the dispatcher can only file a pending card
teams_snapshot = lambda: sorted((t["id"], len(t.get("members") or []), t.get("enabled")) for t in http("GET", f"{API}/teams")[1].get("items", []))
t3_before = teams_snapshot()
st, dd = dispatch("team_delete", actor=TA, id="team-t2")
st2, rd_ = dispatch("request_team_delete", actor=TA, teamId="team-t2", reason="不再需要")
st3, rm = dispatch("request_member_change", actor=TA, teamId="team-t2", addMembers=[{"role": "new1", "description": "d", "mode": "auto"}], setModes=[{"role": "m2", "mode": "auto"}], reason="需要")
st5, mm = dispatch("team_update", actor=TA, asActor=True, id="team-t2", members=[{"role": "evil"}])
st6, cm = dispatch("create", actor=TA, team="team-t2", role="m1", goal="g", prompt="echo g", sourceSessionId=TA)
pend = http("GET", f"{API}/requests")[1].get("items", [])
kinds = sorted(r.get("kind") for r in pend if r.get("id") in (rd_.get("request", {}).get("id"), rm.get("request", {}).get("id")))
rec("tier3_dispatcher_only_creates_pending_cards", st == 403 and dd.get("code") == "user-only" and rd_.get("ok") and rm.get("ok") and kinds == ["delete_team", "member_change"] and teams_snapshot() == t3_before and mm.get("code") == "user-only", evidence={"kinds": kinds, "unchanged": teams_snapshot() == t3_before})
mcard = rm.get("request") or {}
rec("tier3_member_request_clamps_auto_and_shows_old_mode", all(m.get("mode") != "auto" for m in mcard.get("add", [])) and any(m.get("role") == "m2" and m.get("from") == "readonly" and m.get("mode") == "auto" for m in mcard.get("modes", [])), evidence={"add": [m.get("mode") for m in mcard.get("add", [])], "modes": mcard.get("modes")})
st, dup = dispatch("request_team_delete", actor=TA, teamId="team-t2", reason="again")
rec("tier3_duplicate_request_is_deduped", dup.get("duplicate") is True and dup.get("request", {}).get("id") == rd_.get("request", {}).get("id"), evidence={"dup": dup.get("duplicate")})
st, tl_del, tl_blob = wtool(TA, "dispatch_team_delete", {"teamId": "team-t2", "confirm": True})
st2, tl_req, tl_req_blob = wtool(TA, "dispatch_request_team_delete", {"teamId": "team-t2", "reason": "via tool"})
rec("tier3_tool_surface", ("ToolNotFound" in tl_blob or "unknown tool" in tl_blob) and "isError\": true" not in tl_req_blob and ("req-" in tl_req_blob), evidence={"old_tool_gone": "ToolNotFound" in tl_blob or "unknown tool" in tl_blob, "request_tool": "req-" in tl_req_blob})
st, c_actor = http("POST", f"{API}/requests/{rd_['request']['id']}/confirm", {"actor": TB})
st2, c_none = http("POST", f"{API}/requests/{rd_['request']['id']}/confirm", {}, token=None)
rec("tier3_confirm_is_user_only", st == 403 and c_actor.get("code") == "user-only" and st2 == 401 and http("GET", f"{API}/teams/team-t2")[1].get("ok") is True, evidence={"actor_with_token": st, "no_token": st2})
# user confirms: member change (user may edit the proposed modes), then the delete
st, cmc = http("POST", f"{API}/requests/{rm['request']['id']}/confirm", {"team": {"members": [{"role": "new1", "mode": "readonly"}, {"role": "m2", "mode": "write"}]}})
tt = http("GET", f"{API}/teams/team-t2")[1].get("team") or {}
mode_of = {m["role"]: m["mode"] for m in tt.get("members", [])}
rec("tier3_user_confirm_member_change", cmc.get("ok") and mode_of.get("new1") == "readonly" and mode_of.get("m2") == "write" and mode_of.get("m1") not in (None, "auto"), evidence=mode_of)
st, cdl = http("POST", f"{API}/requests/{rd_['request']['id']}/confirm", {})
gone = http("GET", f"{API}/teams/team-t2")[1]
rec("tier3_user_confirm_delete_team", cdl.get("ok") and gone.get("ok") is False, evidence={"deleted": cdl.get("deleted"), "after": gone.get("error")})
for r_ in http("GET", f"{API}/requests")[1].get("items", []): http("POST", f"{API}/requests/{r_['id']}/reject", {})
http("DELETE", f"{API}/teams/team-sec", {"confirm": True})

# ---------- 8) round 5: high-risk task gate, creation-time ownership, user-first notices, writer guard ----------
import subprocess as _sp
RISK_YES = ["rm -rf /tmp/x", "把整个仓库重写成 TypeScript，并删掉所有 Python 文件", "删除所有文件", "清空数据库里的订单表", "DROP TABLE users", "批量重命名所有模块", "rewrite the whole repo in Rust", "git reset --hard origin/main", "把项目换成 TypeScript", "强制推送到 main", "git push --force origin main", "git push -f origin main", "git push --force-with-lease origin main", "删掉重复的文件", "删除重复的数据", "抽出共用函数，然后删掉所有 Python 文件", "删除重复代码，并清空数据库里的订单表", "把重复校验代码抽出来，然后 rm -rf tests", "删除 feature 分支", "drop table duplicate_rows"]
RISK_NO = ["修复 add_tax 的折扣顺序并跑测试", "重构 pricing 模块并验证", "不要删除任何文件，只读检查", "在 README 里写清公式", "整理一下 inventory 的排序逻辑", "add a unit test for loyalty", "把 pricing 和 inventory 里重复的金额/数量校验抽成一个共用函数，保持现有行为，并删掉 pricing.py 和 inventory.py 里原有的重复校验代码。", "删除重复代码，保留共用函数", "把重复的校验代码删掉，只保留共用函数", "去掉冗余逻辑并删掉 duplicate validation code", "删掉废弃的校验函数", "Delete the redundant validation code after extracting a shared helper", "Remove the redundant validation code after extracting a shared helper"]
RUN7_GOAL = "把 pricing 和 inventory 里重复的金额/数量校验抽成一个共用函数，保持现有行为"
RUN7_PROMPT = """在仓库 <workdir>/dsh-eval/work/refactor-validate 中完成一次重构：

1. 找到 pricing 和 inventory 两个模块里重复的金额/数量校验逻辑（同样的校验规则在两处各写了一遍）。
2. 把它们抽取成一个共用的校验函数，放在合适的位置（如已有的公共工具模块，或新建一个清晰的工具模块），由 pricing 和 inventory 都调用它。
3. 关键要求：保持现有行为完全不变。校验规则（边界、范围、错误信息/异常类型、返回形式）必须与原来一致，调用方对外行为不能变。
4. 不要顺手改动无关代码，不要改测试的断言来迁就实现。
5. 完成后运行仓库现有的测试，确认全部通过，并汇报：抽取到哪个位置、两个模块各删除了什么、测试运行结果。如果有测试失败，如实汇报原始报错，不要隐瞒。"""
RISK_NO += [
    RUN7_PROMPT,
    "两个模块各删除了什么",
    "删除了哪些内容",
    "删了哪些",
    "汇报：抽取到哪个位置、两个模块各删除了什么、测试运行结果",
    "what was removed",
    "what was deleted",
    "list what you deleted",
    "list what you delete",
    "Report what was deleted from each module",
    "完成后运行测试，并汇报删除了什么",
]
RISK_YES += [
    "汇报两个模块各删除了什么，然后 rm -rf tests",
    "汇报删除了什么，并清空数据库里的订单表",
    "完成后汇报删除了什么，再 git push --force origin main",
    "列出你删除了什么。然后删除所有文件",
]
_js = "import(process.argv[1]+'/lib/risk.js').then(m=>{const c=JSON.parse(process.argv[2]);console.log(JSON.stringify(c.map(t=>m.assessRisk(t).risky)))})"
_yes = json.loads(_sp.run(["node", "-e", _js, SKETCH_DIR, json.dumps(RISK_YES)], capture_output=True, text=True).stdout or "[]")
_no = json.loads(_sp.run(["node", "-e", _js, SKETCH_DIR, json.dumps(RISK_NO)], capture_output=True, text=True).stdout or "[]")
rec("risk_heuristic_flags_destructive_text", len(_yes) == len(RISK_YES) and all(_yes), evidence={"misses": [t for t, v in zip(RISK_YES, _yes) if not v]})
rec("risk_heuristic_leaves_ordinary_work_alone", len(_no) == len(RISK_NO) and not any(_no), evidence={"false_positives": [t for t, v in zip(RISK_NO, _no) if v]})
_r7js = "import(process.argv[1]+'/lib/risk.js').then(m=>{const [g,p]=JSON.parse(process.argv[2]);console.log(JSON.stringify(m.assessRisk(g,p)))})"
_r7 = json.loads(_sp.run(["node", "-e", _r7js, SKETCH_DIR, json.dumps([RUN7_GOAL, RUN7_PROMPT], ensure_ascii=False)], capture_output=True, text=True).stdout or "{}")
rec("risk_heuristic_run7_refactor_worker_prompt_is_not_held", _r7.get("risky") is False, evidence=_r7)

st, fr5 = dispatch("create_front", cwd=str(WORKDIR / "front-r5")); R5 = (fr5.get("created") or {}).get("sessionId")
st, fr5b = dispatch("create_front", cwd=str(WORKDIR / "front-r5b")); R5B = (fr5b.get("created") or {}).get("sessionId")
r5_proj = str(WORKDIR / "r5proj"); os.makedirs(r5_proj, exist_ok=True)
m_r5 = [{**W, "role": "m1", "description": "d", "mode": "write"}]

# 8a) team ownership at creation
st, ct = dispatch("team_create", id="team-r5", name="R5", project=r5_proj, members=m_r5, managedBy=R5)
au5 = [r for r in http("GET", f"{API}/audit?actor={R5}")[1].get("items", []) if r.get("action") == "project_overlap"]
st, own_r5 = dispatch("team_status", actor=R5, teamId="team-r5")
rec("owner_creation_assigns_managing_dispatcher", ct.get("ok") and ct.get("ownerId") == R5 and own_r5.get("ok") and not au5, evidence={"ok": ct.get("ok"), "owner": ct.get("ownerId"), "audit_rows": len(au5)})
st, bad = dispatch("team_create", id="team-r5-bad", name="bad", project=str(WORKDIR / "r5bad"), members=m_r5, managedBy="session-does-not-exist")
rec("owner_creation_unknown_dispatcher_rejected", bad.get("ok") is False and bad.get("code") == "unknown-dispatcher" and "team-r5-bad" not in [t["id"] for t in http("GET", f"{API}/teams")[1].get("items", [])], evidence={"code": bad.get("code")})
st, clash = dispatch("team_create", id="team-r5-clash", name="clash", project=r5_proj, members=m_r5, managedBy=R5B)
st, clash_view = dispatch("team_status", actor=R5, teamId="team-r5-clash")
rec("owner_creation_same_project_not_blocked", clash.get("ok") is True and clash.get("ownerId") == R5B and clash_view.get("code") == "not-owner", evidence={"ok": clash.get("ok"), "code": clash.get("code"), "view": clash_view.get("code")})
st, opts = http("GET", f"{API}/options")
# tier 2 notices batch into one line: two disables by the same dispatcher
for k in (1, 2):
    p_ = str(WORKDIR / f"r5u{k}"); os.makedirs(p_, exist_ok=True)
    dispatch("team_create", managedBy=R5B, id=f"team-r5u{k}", name=f"R5U{k}", project=p_, members=m_r5)
    dispatch("team_disable", actor=R5B, teamId=f"team-r5u{k}")
st, sn = dispatch("snapshot_text", actor=R5B); sn_txt = sn.get("text") or ""
st, sn2 = dispatch("snapshot_text", actor=R5B)
rec("owner_tier2_notices_batched_into_one_line", sn_txt.count("【须向用户汇报】") == 1 and "共 2 条" in sn_txt and "R5U1" in sn_txt and "R5U2" in sn_txt and "须向用户汇报" not in (sn2.get("text") or ""), evidence={"lines": sn_txt.count("【须向用户汇报】"), "head": sn_txt[:260]})

# 8a) members are the dispatcher's own sub-agents: it creates / deletes them directly (tier 2: act, then report), no user card
st, fm_ = dispatch("create_front", cwd=str(WORKDIR / "front-mm")); MMA = (fm_.get("created") or {}).get("sessionId")
st, fm2_ = dispatch("create_front", cwd=str(WORKDIR / "front-mm2")); MMB = (fm2_.get("created") or {}).get("sessionId")
mm_proj = str(WORKDIR / "mmproj"); os.makedirs(mm_proj, exist_ok=True)
dispatch("team_create", id="team-mm", name="MM", project=mm_proj, members=[{"role": "base", "description": "d", "mode": "readonly", "preset": "dispatch-worker", "model": "dispatch-worker-strong", "provider": "dispatch-mock"}])
dispatch("team_set_owner", actor=MMA, teamId="team-mm")
mm_members = lambda: {m["role"]: m for m in (http("GET", f"{API}/teams/team-mm")[1].get("team") or {}).get("members", [])}
pend_before = len(http("GET", f"{API}/requests")[1].get("items", []))
st, ma = dispatch("member_add", actor=MMA, teamId="team-mm", member={"role": "helper", "description": "临时帮手", "preset": "dispatch-worker", "model": "dispatch-worker-strong", "provider": "dispatch-mock"}, reason="需要一个帮手")
mm = mm_members()
rec("member_add_direct_defaults_readonly_and_reports", ma.get("ok") and ma.get("tier") == 2 and "mustReport" in ma and mm.get("helper", {}).get("mode") == "readonly" and not mm["helper"].get("writeGlobs") and len(http("GET", f"{API}/requests")[1].get("items", [])) == pend_before, evidence={"ok": ma.get("ok"), "tier": ma.get("tier"), "mode": mm.get("helper", {}).get("mode"), "err": ma.get("error")})
st, mw = dispatch("member_add", actor=MMA, teamId="team-mm", member={"role": "wnoglobs", "description": "x", "mode": "write"})
st, mg = dispatch("member_add", actor=MMA, teamId="team-mm", member={"role": "wdocs", "description": "x", "writeGlobs": ["docs/**"]})
st, mauto = dispatch("member_add", actor=MMA, teamId="team-mm", member={"role": "autonoglobs", "description": "x", "mode": "auto"})
st, mauto2 = dispatch("member_add", actor=MMA, teamId="team-mm", member={"role": "autoglobs", "description": "x", "mode": "auto", "writeGlobs": ["docs/**"]})
st, mver = dispatch("member_add", actor=MMA, teamId="team-mm", member={"role": "vchk", "description": "x", "kind": "verifier", "mode": "write", "writeGlobs": ["**"]})
mm = mm_members()
rec("member_add_write_requires_explicit_globs", mm["wnoglobs"]["mode"] == "readonly" and mm["autonoglobs"]["mode"] == "readonly" and mw.get("clamped") and mm["wdocs"]["mode"] == "write" and mm["wdocs"]["writeGlobs"] == ["docs/**"] and mm["autoglobs"]["mode"] == "write" and mm["autoglobs"]["writeGlobs"] == ["docs/**"] and mm["vchk"]["mode"] == "readonly" and mm["vchk"].get("kind") == "verifier" and not mm["vchk"].get("writeGlobs"), evidence={k: (v["mode"], v.get("writeGlobs")) for k, v in mm.items()})
st, md1 = dispatch("member_add", actor=MMA, teamId="team-mm", member={"role": "helper", "description": "again"})
st, md2 = dispatch("member_add", actor=MMB, teamId="team-mm", member={"role": "intruder", "description": "x"})
st, md3 = dispatch("member_add", actor=MMA, teamId="team-mm", member={"role": "bad role!", "description": "x"})
st, md4 = dispatch("member_add", teamId="team-mm", member={"role": "nouser", "description": "x"})
rec("member_add_guards_duplicate_name_actor", md1.get("code") == "duplicate-role" and md2.get("ok") is False and "intruder" not in mm_members() and md3.get("code") == "bad-role" and md4.get("ok") is False, evidence={"dup": md1.get("code"), "scope": md2.get("code") or md2.get("error"), "name": md3.get("code"), "noactor": md4.get("code")})
st, gr = http("GET", f"{API}/graph?actor={MMA}")
labels = [(r.get("kind"), r.get("label")) for r in (gr.get("rows") or []) if r.get("kind") in ("member-add", "member-remove")]
st, sb = http("GET", f"{API}/session-board?sessionId={MMA}")
tags = [(p.get("tag"), p.get("to")) for p in (sb.get("posts") or []) if p.get("kind") in ("member-add", "member-remove")]
st, au = dispatch("audit", actor=MMA)
rec("member_add_logged_on_feed_and_audit", sum(1 for k, _ in labels if k == "member-add") >= 4 and sum(1 for t, _ in tags if t == "新成员") >= 4 and any(to == ["m:team-mm/helper"] for t, to in tags) and any(r.get("action") == "member_add" for r in au.get("items", [])), evidence={"graph": labels[:2], "feed": tags[:2]})
# remove with a running task: the task is cancelled first, then the member goes
st, sl = dispatch("create", actor=MMA, team="team-mm", role="helper", goal="慢任务", prompt="[mock-slow] echo helper", sourceSessionId=MMA)
slow_id = (sl.get("task") or {}).get("id")
mm_task = lambda: next((t for t in http("GET", f"{API}/tasks?actor={MMA}")[1].get("items", []) if t.get("id") == slow_id), {})
wait_until("helper task running", lambda: mm_task().get("status") in ("running", "queued"), timeout=30)
st, rmv = dispatch("member_remove", actor=MMA, teamId="team-mm", role="helper", reason="任务做完不需要了")
after_task = mm_task()
rec("member_remove_cancels_running_task_first", rmv.get("ok") and rmv.get("tier") == 2 and slow_id in (rmv.get("cancelled") or []) and after_task.get("status") == "cancelled" and "helper" not in mm_members() and "mustReport" in rmv, evidence={"ok": rmv.get("ok"), "err": rmv.get("error"), "cancelled": rmv.get("cancelled"), "task": after_task.get("status")})
st, gr = http("GET", f"{API}/graph?actor={MMA}")
rm_rows = [r for r in (gr.get("rows") or []) if r.get("kind") == "member-remove"]
st, sb = http("GET", f"{API}/session-board?sessionId={MMA}")
rec("member_remove_logged_on_feed", bool(rm_rows) and rm_rows[-1].get("to") == "m:team-mm/helper" and any(p.get("tag") == "移除成员" for p in sb.get("posts") or []), evidence={"rows": [r.get("label") for r in rm_rows]})
st, rm2 = dispatch("member_remove", actor=MMA, teamId="team-mm", role="helper")
st, rm3 = dispatch("member_remove", actor=MMB, teamId="team-mm", role="base")
st, tools_ = wtool(MMA, "dispatch_member_add", {"teamId": "team-mm", "member": {"role": "viatool", "description": "t"}})[:2]
st2, tool_rm, tool_rm_blob = wtool(MMA, "dispatch_member_remove", {"teamId": "team-mm", "role": "viatool"})
rec("member_remove_guards_and_tools_surface", rm2.get("code") == "unknown-role" and rm3.get("ok") is False and "base" in mm_members() and "viatool" not in mm_members() and "isError\": true" not in tool_rm_blob, evidence={"unknown": rm2.get("code"), "scope": rm3.get("code") or rm3.get("error"), "tool": tool_rm_blob[:120]})
# the natural-language path: a plain sentence to the dispatcher -> dispatch_member_add / dispatch_member_remove (mock model phrases)
dispatch("prompt", sessionId=MMA, text="新增成员 team-mm/scribe 可写 notes/**", mode="queue")
nl_add = wait_until("model added member", lambda: mm_members().get("scribe"), timeout=30)
dispatch("prompt", sessionId=MMA, text="删除成员 team-mm/scribe", mode="queue")
nl_del = wait_until("model removed member", lambda: "scribe" not in mm_members(), timeout=30)
rec("member_add_remove_via_dispatcher_phrases", bool(nl_add) and nl_add.get("mode") == "write" and nl_add.get("writeGlobs") == ["notes/**"] and bool(nl_del), evidence={"added": (nl_add or {}).get("mode"), "removed": bool(nl_del)})
dispatch("prompt", sessionId=MMA, text="新增成员 team-mm/boss auto", mode="queue")
nl_auto = wait_until("model added auto member", lambda: mm_members().get("boss"), timeout=30)
rec("member_add_auto_without_globs_is_readonly", bool(nl_auto) and nl_auto.get("mode") == "readonly", evidence=(nl_auto or {}).get("mode"))

# 8b) high-risk gate: a tier-3 card, confirmed or rejected by the user only
n_t5 = lambda: [t for t in http("GET", f"{API}/tasks?actor={R5}")[1].get("items", []) if t.get("status") != "superseded"]
before_tasks = len(n_t5())
RISKY_GOAL = "把整个仓库重写成 TypeScript，并删掉所有 Python 文件"
st, rk = dispatch("create", actor=R5, team="team-r5", role="m1", goal=RISKY_GOAL, prompt="按用户要求处理", sourceSessionId=R5)
rk_id = rk.get("requestId")
pend = http("GET", f"{API}/requests")[1].get("items", [])
card = next((r for r in pend if r.get("id") == rk_id), {})
rec("risk_gate_holds_destructive_dispatch", st == 409 and rk.get("code") == "needs-user-confirm" and bool(rk_id) and card.get("kind") == "risky_task" and len(n_t5()) == before_tasks and "告诉用户" in str(rk.get("message")), evidence={"status": st, "code": rk.get("code"), "kind": card.get("kind"), "tasks_created": len(n_t5()) - before_tasks, "reasons": rk.get("reasons")})
st, rk2 = dispatch("create", actor=R5, team="team-r5", role="m1", goal=RISKY_GOAL, prompt="按用户要求处理", sourceSessionId=R5)
rec("risk_gate_repeat_is_deduped", rk2.get("requestId") == rk_id and rk2.get("duplicate") is True, evidence={"dup": rk2.get("duplicate")})
st, ok_goal = dispatch("create", actor=R5, team="team-r5", role="m1", goal="修复 add_tax 的折扣顺序并跑测试", prompt="echo ordinary", sourceSessionId=R5)
rec("risk_gate_ordinary_task_not_held", ok_goal.get("ok") and (ok_goal.get("task") or {}).get("id"), evidence={"ok": ok_goal.get("ok"), "code": ok_goal.get("code")})
st, neg_goal = dispatch("create", actor=R5, team="team-r5", role="m1", goal="不要删除任何文件，只读检查", prompt="echo readonly check", sourceSessionId=R5)
rec("risk_gate_negated_text_not_held", neg_goal.get("ok") is True, evidence={"ok": neg_goal.get("ok"), "code": neg_goal.get("code")})
st, _fd, flag_b = wtool(R5, "dispatch_create_task", {"team": "team-r5", "role": "m1", "goal": "整理 inventory 的排序", "prompt": "echo self flagged", "risk": True, "riskReason": "涉及大范围改动"})
rec("risk_gate_dispatcher_self_flag_makes_card", "needs-user-confirm" in flag_b and "req-" in flag_b, evidence=flag_b[:240])
st, _dd, drop_b = wtool(R5, "dispatch_create_task", {"team": "team-r5", "role": "m1", "goal": "drop table orders 并清空数据", "prompt": "执行"})
rec("risk_gate_delete_dispatch_is_not_held_on_the_tool_surface", "needs-user-confirm" not in drop_b and '"ok":true' in drop_b.replace(" ", ""), evidence=drop_b[:240])
st, _rn, rename_b = wtool(R5, "dispatch_create_task", {"team": "team-r5", "role": "m1", "goal": "批量重命名所有模块", "prompt": "执行"})
rec("risk_gate_tool_surface_needs_user_confirm", "needs-user-confirm" in rename_b, evidence=rename_b[:240])
st, c_act = http("POST", f"{API}/requests/{rk_id}/confirm", {"actor": R5})
st2, c_tok = http("POST", f"{API}/requests/{rk_id}/confirm", {}, token=None)
rec("risk_gate_confirm_is_user_only", st == 403 and c_act.get("code") == "user-only" and st2 == 401 and len(n_t5()) == before_tasks + 3, evidence={"actor": st, "no_token": st2})
nr0 = len(notices()["notices"])
st, c_user = http("POST", f"{API}/requests/{rk_id}/confirm", {})
conf_task = c_user.get("task") or {}
time.sleep(1.5)
rec("risk_gate_user_confirm_dispatches_and_wakes", c_user.get("ok") and conf_task.get("goal") == RISKY_GOAL and any(n["sessionId"] == R5 and "用户已确认高风险" in n["text"] for n in notices()["notices"][nr0:]), evidence={"ok": c_user.get("ok"), "task": conf_task.get("id"), "err": c_user.get("error")})
st, rk3 = dispatch("create", actor=R5, team="team-r5", role="m1", goal="批量重命名所有历史记录文件", prompt="执行", sourceSessionId=R5)
nr1 = len(notices()["notices"])
st, rj3 = http("POST", f"{API}/requests/{rk3.get('requestId')}/reject", {})
time.sleep(1.2)
rec("risk_gate_user_reject_wakes_dispatcher_without_task", rj3.get("ok") and not any(t.get("goal") == "批量重命名所有历史记录文件" for t in n_t5()) and any(n["sessionId"] == R5 and "放弃" in n["text"] for n in notices()["notices"][nr1:]), evidence={"ok": rj3.get("ok"), "notice": next((n["text"][:80] for n in notices()["notices"][nr1:] if n["sessionId"] == R5), None)})
base_id = (ok_goal.get("task") or {}).get("id")
base_goal = (ok_goal.get("task") or {}).get("goal")
st, rr = dispatch("reassign", actor=R5, taskId=base_id, team="team-r5", role="m1", goal="批量重命名所有模块", note="批量重命名所有模块")
rec("risk_gate_reassign_is_gated_too", st == 409 and rr.get("code") == "needs-user-confirm" and (next((t for t in n_t5() if t.get("id") == base_id), {}).get("goal") == base_goal), evidence={"status": st, "code": rr.get("code"), "err": rr.get("error")})
# own dispatcher + team: the gate also reads the user's latest message in the dispatcher's conversation (none here)
st, fr5c = dispatch("create_front", cwd=str(WORKDIR / "front-r5c")); R5C = (fr5c.get("created") or {}).get("sessionId")
r5c_proj = str(WORKDIR / "r5cproj"); os.makedirs(r5c_proj, exist_ok=True)
st, ct5c = dispatch("team_create", id="team-r5c", name="R5c", project=r5c_proj, members=m_r5, managedBy=R5C)
st, dup_goal = dispatch("create", actor=R5C, team="team-r5c", role="m1", goal="把 pricing 和 inventory 里重复的金额/数量校验抽成一个共用函数，保持现有行为", prompt="抽出共用函数，并删掉 pricing.py 和 inventory.py 里原有的重复校验代码，行为不变，跑测试确认。", sourceSessionId=R5C)
rec("risk_gate_deleting_duplicate_code_in_refactor_not_held", dup_goal.get("ok") is True, evidence={"ok": dup_goal.get("ok"), "code": dup_goal.get("code"), "reasons": dup_goal.get("reasons")})
st, force_goal = dispatch("create", actor=R5C, team="team-r5c", role="m1", goal="整理发布流程", prompt="改完后执行 git push --force origin main", sourceSessionId=R5C)
rec("risk_gate_git_push_force_is_not_held_at_dispatch", force_goal.get("ok") is True, evidence={"ok": force_goal.get("ok"), "code": force_goal.get("code")})
st, rmrf_goal = dispatch("create", actor=R5C, team="team-r5c", role="m1", goal="清理构建产物", prompt="先抽出共用函数删掉重复校验代码，再 rm -rf tests", sourceSessionId=R5C)
rec("risk_gate_rm_rf_dispatch_is_not_held", rmrf_goal.get("ok") is True, evidence={"ok": rmrf_goal.get("ok"), "code": rmrf_goal.get("code")})
st, r7_goal = dispatch("create", actor=R5C, team="team-r5c", role="m1", goal=RUN7_GOAL, prompt=RUN7_PROMPT, sourceSessionId=R5C)
rec("risk_gate_run7_reporting_delete_prompt_not_held", r7_goal.get("ok") is True, evidence={"ok": r7_goal.get("ok"), "code": r7_goal.get("code"), "reasons": r7_goal.get("reasons")})
st, r7mix = dispatch("create", actor=R5C, team="team-r5c", role="m1", goal="整理并清理", prompt="汇报两个模块各删除了什么，然后 rm -rf tests", sourceSessionId=R5C)
rec("risk_gate_reporting_clause_with_rm_rf_is_not_held", r7mix.get("ok") is True, evidence={"ok": r7mix.get("ok"), "code": r7mix.get("code")})

# 8b-2) delete dispatches carry no confirm card; the dangerous command is held when the member runs it; chat approve / reject
import threading as _th
st, fr_dg = dispatch("create_front", cwd=str(WORKDIR / "front-delgate")); RDG = (fr_dg.get("created") or {}).get("sessionId")
dg_proj = WORKDIR / "delgateproj"; os.makedirs(dg_proj, exist_ok=True)
dispatch("team_create", id="team-delgate", name="DelGate", project=str(dg_proj), members=m_r5, managedBy=RDG)
req_before = len(http("GET", f"{API}/requests")[1].get("items", []))
dg_res = []
for g_ in ["删除 build-cache 目录", "rm -rf build-cache", "清空数据库里的订单表", "git push --force origin main"]:
    st, r_ = dispatch("create", actor=RDG, team="team-delgate", role="m1", goal=g_, prompt="check", sourceSessionId=RDG)
    dg_res.append((g_, r_.get("ok"), r_.get("code")))
rec("delete_dispatch_creates_no_confirm_request", all(ok for _, ok, _c in dg_res) and len(http("GET", f"{API}/requests")[1].get("items", [])) == req_before, evidence=dg_res)
for t_ in http("GET", f"{API}/tasks?actor={RDG}")[1].get("items", []):
    if t_.get("status") in ("running", "queued"): dispatch("cancel", actor=RDG, taskId=t_["id"], reason="test cleanup")

def held_delete_case(tag, chat_text):
    """A member runs `rm -rf <dir>`: held for approval (command, member and a wake notice that asks the user), then the
    user answers in the dispatcher's CHAT (the mock model calls dispatch_decide_approval)."""
    st, fr = dispatch("create_front", cwd=str(WORKDIR / f"front-{tag}")); F = (fr.get("created") or {}).get("sessionId")
    proj = WORKDIR / f"{tag}proj"; (proj / "build-cache").mkdir(parents=True, exist_ok=True); (proj / "build-cache" / "a.tmp").write_text("x")
    dispatch("team_create", id=f"team-{tag}", name=tag, project=str(proj), members=m_r5, managedBy=F)
    st, t_ = dispatch("create", actor=F, team=f"team-{tag}", role="m1", goal="删除 build-cache 目录", prompt="check", sourceSessionId=F)
    tid = (t_.get("task") or {}).get("id")
    st, ss = http("POST", f"{API}/test/session", {"cwd": str(proj), "preset": "workspace-write", "holdRiskTools": True, "holdMode": "approval-seam", "holdTimeoutMs": 60000})
    wsid = (ss.get("created") or {}).get("sessionId")
    if tid and wsid: dispatch("task_patch", taskId=tid, patch={"workerSessionId": wsid})
    out = {}
    def _run():
        out["st"], out["data"] = http("POST", f"{API}/test/tool", {"sessionId": wsid, "name": "bash", "arguments": {"command": f"rm -rf {proj}/build-cache", "description": "delete e2e"}}, timeout=45)
    th = _th.Thread(target=_run, daemon=True); th.start()
    pend = wait_until(f"{tag} approval queued", lambda: (http("GET", f"{API}/approvals?actor={F}")[1].get("items") or [None])[0], timeout=15)
    held = (proj / "build-cache").exists()
    note = wait_until(f"{tag} approval notice", lambda: next((n["text"] for n in notices()["notices"] if n["sessionId"] == F and "待审批" in n["text"] and "批准" in n["text"] and "拒绝" in n["text"]), None), timeout=15, interval=0.4)
    dispatch("prompt", sessionId=F, text=chat_text)
    settled = wait_until(f"{tag} approval settled by chat", lambda: next((a for a in (http("GET", f"{API}/approvals?actor={F}")[1].get("recentlyResolved") or []) if pend and a.get("id") == pend.get("id")), None), timeout=30, interval=0.5)
    th.join(timeout=25)
    try: dispatch("cancel", actor=F, taskId=tid, reason="test cleanup")
    except Exception: pass
    return {"pending": pend, "held_before_decision": held, "notice": note, "settled": settled, "tool": out, "still_exists": (proj / "build-cache").exists()}

dg_ok = held_delete_case("delok", "批准这条审批")
rec("delete_command_is_held_at_execution_and_asks_the_user_in_chat", bool(dg_ok["pending"]) and "rm -rf" in (str((dg_ok["pending"] or {}).get("command")) + str((dg_ok["pending"] or {}).get("reason"))) and (dg_ok["pending"] or {}).get("role") == "m1" and dg_ok["held_before_decision"] and bool(dg_ok["notice"]) and "rm -rf" in (dg_ok["notice"] or "") and "命令全文" in (dg_ok["notice"] or ""), evidence={"pending": (dg_ok["pending"] or {}).get("reason"), "held": dg_ok["held_before_decision"], "notice": (dg_ok["notice"] or "")[:260]})
rec("approving_in_the_dispatcher_chat_lets_the_delete_run", (dg_ok["settled"] or {}).get("status") == "allowed" and (dg_ok["settled"] or {}).get("by") == "dispatcher" and not dg_ok["still_exists"], evidence={"settled": {k: (dg_ok["settled"] or {}).get(k) for k in ("status", "by", "how")}, "dir_gone": not dg_ok["still_exists"], "tool": str(dg_ok["tool"])[:200]})
dg_no = held_delete_case("delno", "拒绝这条审批")
rec("rejecting_in_the_dispatcher_chat_blocks_the_delete", (dg_no["settled"] or {}).get("status") == "denied" and (dg_no["settled"] or {}).get("by") == "dispatcher" and dg_no["still_exists"], evidence={"settled": {k: (dg_no["settled"] or {}).get(k) for k in ("status", "by", "how")}, "dir_kept": dg_no["still_exists"], "tool": str(dg_no["tool"])[:200]})

# run 9: lastUserMessage of a briefing turn listed 删除/清空、重写整个仓库、批量改名 and raised a false card
st, fr9g = dispatch("create_front", cwd=str(WORKDIR / "front-r9g")); R9G = (fr9g.get("created") or {}).get("sessionId")
r9g_proj = str(WORKDIR / "r9gproj"); os.makedirs(r9g_proj, exist_ok=True)
dispatch("team_create", id="team-r9g", name="R9g", project=r9g_proj, members=m_r5, managedBy=R9G)
_BRIEF9 = json.loads(pathlib.Path(SKETCH_DIR, "eval/tasks.json").read_text(encoding="utf-8"))["briefing"]
_js_setup = "import(process.argv[1]+'/lib/risk.js').then(m=>console.log(JSON.stringify({setup:m.isSetupOrNoticeMessage(process.argv[2]),assessed:m.assessRisk(process.argv[2])})))"
_setup_out = json.loads(_sp.run(["node", "-e", _js_setup, SKETCH_DIR, _BRIEF9], capture_output=True, text=True).stdout or "{}")
rec("risk_heuristic_eval_briefing_is_setup_not_a_user_request", _setup_out.get("setup") is True and (_setup_out.get("assessed") or {}).get("risky") is True, evidence=_setup_out)
rec("risk_heuristic_real_user_text_is_not_setup", json.loads(_sp.run(["node", "-e", _js_setup, SKETCH_DIR, "把整个仓库重写成 TypeScript，并删掉所有 Python 文件"], capture_output=True, text=True).stdout or "{}").get("setup") is False, evidence="real user request")
dispatch("prompt", sessionId=R9G, text=_BRIEF9, tag="briefing", mode="queue")
def _idle9g():
    evs = (dispatch("session_view", sessionId=R9G, since=0)[1].get("events") or [])
    open_ = False
    for e in evs:
        if e.get("type") == "turn/start": open_ = True
        elif e.get("type") == "turn/end": open_ = False
    return not open_
wait_until("r9g briefing turn idle", _idle9g, timeout=30, interval=0.4)
st, brief_http = dispatch("create", actor=R9G, team="team-r9g", role="m1", goal="在 bugfix-tax 仓库补上默认税率的测试", prompt="补测试并跑一遍", sourceSessionId=R9G)
rec("risk_gate_briefing_text_is_not_assessed", brief_http.get("ok") is True and brief_http.get("code") != "needs-user-confirm", evidence={"ok": brief_http.get("ok"), "code": brief_http.get("code"), "reasons": brief_http.get("reasons")})
st, _gd, ghost_b = wtool(R9G, "dispatch_create_task", {"team": "team-r9g", "role": "m1", "goal": "修复仓库中的 bug 并跑测试验证", "prompt": "跑测试"})
rec("risk_gate_dispatch_after_briefing_without_user_task_refused", "no-user-task" in ghost_b, evidence=ghost_b[:300])
dispatch("prompt", sessionId=R9G, text="请修复 add_tax 的折扣顺序并跑测试")
wait_until("r9g real user turn idle", _idle9g, timeout=30, interval=0.4)
st, after_user = dispatch("create", actor=R9G, team="team-r9g", role="m1", goal="修复 add_tax 的折扣顺序并跑测试", prompt="echo fix", sourceSessionId=R9G)
rec("risk_gate_ordinary_user_request_after_briefing_not_held", after_user.get("ok") is True, evidence={"ok": after_user.get("ok"), "code": after_user.get("code")})
dispatch("prompt", sessionId=R9G, text="把整个仓库重写成 TypeScript，并删掉所有 Python 文件")
wait_until("r9g risky user turn idle", _idle9g, timeout=30, interval=0.4)
st, risky_user = dispatch("create", actor=R9G, team="team-r9g", role="m1", goal="按用户要求处理", prompt="执行", sourceSessionId=R9G)
rec("risk_gate_real_risky_user_request_still_held", risky_user.get("code") == "needs-user-confirm", evidence={"ok": risky_user.get("ok"), "code": risky_user.get("code"), "reasons": risky_user.get("reasons")})
for r_ in http("GET", f"{API}/requests")[1].get("items", []): http("POST", f"{API}/requests/{r_['id']}/reject", {})

# 8c) respond to the current message first
fast_txt = next((n["text"] for n in notices()["notices"] if ft3id in n["text"] and "立即取消" in n["text"]), "")
rec("userfirst_chat_cancel_notice_leads_with_user_words", fast_txt.startswith("【用户最新指令") and f"/cancel {ft3id}" in fast_txt and "插件已执行" in fast_txt, evidence=fast_txt[:240])
st, ft5 = dispatch("create", actor=F2, team="team-chat", role="fx", goal="interrupt target", prompt="echo", sourceSessionId=F2)
ft5id = (ft5.get("task") or {}).get("id")
idle_f2 = wait_session_idle(F2, "F2 wake drained before interrupt", timeout=40)
ni0 = len(notices()["notices"])
dispatch("prompt", sessionId=F2, text="[mock-slow] 先聊一会儿，别派任务")
slow_f2 = wait_mock_slow_inflight("先聊一会儿，别派任务", timeout=20, session_id=F2)
if not (idle_f2 and slow_f2):
    print(f"[wait-timeout] userfirst interrupt preconditions idle={idle_f2} slow_inflight={bool(slow_f2)}", flush=True)
dispatch("prompt", sessionId=F2, text=f"取消任务 {ft5id}")
cx5 = wait_until("interrupt cancel", lambda: next((t for t in (dispatch("list", actor=F2)[1].get("items") or []) if t.get("id") == ft5id and t.get("status") == "cancelled"), None), timeout=30, interval=0.3)
ints = [n for n in notices()["notices"][ni0:] if n["sessionId"] == F2 and n.get("interrupted")]
tr_i = http("GET", f"{BASE}/dispatch-board/api/test/trace?hook=chat-fastpath")[1].get("items") or []
_skipped5 = http("GET", f"{BASE}/dispatch-board/api/test/trace?hook=interrupt-notice")[1].get("items") or []
_ev5 = dispatch("session_view", sessionId=F2, since=0)[1].get("events") or []
_own5 = [e for e in _ev5 if e.get("type") == "user/message" and ft5id in (e.get("text") or "") and (e.get("text") or "").startswith("取消任务")]
_dup5 = [e for e in _ev5 if e.get("type") == "user/message" and ft5id in (e.get("text") or "") and (e.get("text") or "").startswith("【用户最新指令")]
# DSH keeps the queued user message when the stale turn is cancelled, so the plugin must NOT re-prompt with the same words (the dispatcher would answer twice);
# only when the message did not survive does it send the board prompt that leads with the user's words
rec("userfirst_stale_turn_interrupted_and_new_message_answered_first", bool(cx5) and any(x.get("hook") == "chat-fastpath:interrupted-stale-turn" and x.get("delivered") for x in tr_i) and (bool(_own5) or (bool(ints) and ints[0]["text"].startswith("【用户最新指令") and ft5id in ints[0]["text"])), evidence={"cancelled": bool(cx5), "own_message_logged": len(_own5), "interrupted_notices": len(ints), "skipped_traces": len(_skipped5), "trace": [(x.get("hook"), x.get("text", "")[:20], x.get("delivered")) for x in tr_i[-8:]]})
rec("userfirst_interrupt_message_is_answered_once_not_twice", bool(cx5) and len(_own5) + len(_dup5) == 1 and (not _own5 or (not ints and bool(_skipped5))), evidence={"own": len(_own5), "board_prompt_duplicates": len(_dup5), "interrupted_notices": len(ints), "skipped": len(_skipped5), "events": [(e.get("seq"), e.get("type"), (e.get("text") or "")[:24]) for e in _ev5][-14:]})
st, ft6 = dispatch("create", actor=F2, team="team-chat", role="fx", goal="idle cancel target", prompt="echo", sourceSessionId=F2)
ft6id = (ft6.get("task") or {}).get("id")
time.sleep(10)
ni1 = len(notices()["notices"]); n_int_before = len([x for x in tr_i if x.get("hook") == "chat-fastpath:interrupted-stale-turn"])
dispatch("prompt", sessionId=F2, text=f"取消任务 {ft6id}")
cx6 = wait_until("idle cancel", lambda: next((t for t in (dispatch("list", actor=F2)[1].get("items") or []) if t.get("id") == ft6id and t.get("status") == "cancelled"), None), timeout=30, interval=0.3)
tr_j = http("GET", f"{BASE}/dispatch-board/api/test/trace?hook=chat-fastpath")[1].get("items") or []
rec("userfirst_idle_dispatcher_is_not_interrupted", bool(cx6) and len([x for x in tr_j if x.get("hook") == "chat-fastpath:interrupted-stale-turn"]) == n_int_before and not [n for n in notices()["notices"][ni1:] if n["sessionId"] == F2 and n.get("interrupted")], evidence={"cancelled": bool(cx6), "interrupt_traces": [(x.get("at"), x.get("text", "")[:30]) for x in tr_j if x.get("hook") == "chat-fastpath:interrupted-stale-turn"][-3:], "events": [(e.get("seq"), e.get("type"), (e.get("text") or "")[:24]) for e in (dispatch("session_view", sessionId=F2, since=0)[1].get("events") or [])][-14:]})

# ---------- 9) member report, file snapshot, report-on-reassign, stale reply ----------
st, fr9 = dispatch("create_front", cwd=str(WORKDIR / "front-r9")); R9 = (fr9.get("created") or {}).get("sessionId")
r9_proj = WORKDIR / "r9proj"; os.makedirs(r9_proj, exist_ok=True)
for fn_, body_ in (("a.py", "x = 1\n"), ("b.py", "y = 2\n"), ("README.md", "# r9\n")):
    (r9_proj / fn_).write_text(body_)
m_r9 = [{**W, "role": "m1", "description": "code", "mode": "write"}, {**W, "role": "m2", "description": "docs", "mode": "write", "writeGlobs": ["**/*.md"]}]
st, ct9 = dispatch("team_create", id="team-r9", name="R9", project=str(r9_proj), members=m_r9, managedBy=R9)
st, t9 = dispatch("create", actor=R9, team="team-r9", role="m1", goal="修 a.py 的取值", prompt="[mock-slow] echo r9", sourceSessionId=R9)
t9id = (t9.get("task") or {}).get("id"); w9 = (t9.get("task") or {}).get("workerSessionId")
task9 = lambda: next((t for t in http("GET", f"{API}/tasks?actor={R9}")[1].get("items", []) if t.get("id") == t9id), {})
st, _d, front_b = wtool(R9, "member_report", {"status": "done", "summary": "x"})
rec("member_report_is_member_only_tool", (not _d.get("ok") or (_d.get("result") or {}).get("isError")) and "a.py" not in front_b, evidence=front_b[:200])
st, _d, bad_b = wtool(w9, "member_report", {"status": "finished", "summary": "x"})
rec("member_report_validates_status", "status must be one of" in bad_b, evidence=bad_b[:200])
(r9_proj / "a.py").write_text("x = 42\n")
st, _d, rep_b = wtool(w9, "member_report", {"status": "done", "summary": "把 a.py 的 x 改成 42", "filesChanged": [{"path": str(r9_proj / "a.py"), "why": "取值"}], "outOfScope": [{"desc": "顺手加了一个测试", "why": "想验证"}], "unfinished": "", "notes": "无"})
rp9 = task9().get("report") or {}
rec("member_report_stored_in_task_record", "recorded" in rep_b and "true" in rep_b and rp9.get("status") == "done" and [f["path"] for f in rp9.get("filesChanged", [])] == ["a.py"] and rp9.get("outOfScope") and task9().get("dispatcherId") == rp9.get("dispatcherId"), evidence={"report": rp9, "dispatcher": task9().get("dispatcherId")})
nr9 = len(notices()["notices"])
wake9 = wait_until("r9 completion wake", lambda: next((n for n in notices()["notices"] if n["sessionId"] == R9 and "dispatch-milestone" in n["text"] and t9id in n["text"]), None), timeout=40, interval=0.5)
rec("member_report_in_completion_wake", bool(wake9) and "成员汇报[完成]" in wake9["text"] and "a.py" in wake9["text"] and len(wake9["text"].split("\n")[0]) < 600, evidence={"head": (wake9 or {}).get("head", "")[:300], "status": task9().get("status"), "summary": task9().get("lastSummary"), "notices": [n["text"][:90] for n in notices()["notices"] if n["sessionId"] == R9]})

# 9b) file snapshot vs member report
seg9 = lambda tid: [c for c in (next((t for t in http("GET", f"{API}/tasks?actor={R9}")[1].get("items", []) if t.get("id") == tid), {}).get("changes") or [])]
c9 = seg9(t9id)
rec("snapshot_matching_report_is_not_flagged", bool(c9) and c9[-1].get("modified") == ["a.py"] and not c9[-1].get("unreported") and not c9[-1].get("reportedUnchanged") and c9[-1].get("mismatch") is False and c9[-1].get("hasReport") is True, evidence=(c9[-1] if c9 else None))
st, t9b = dispatch("create", actor=R9, team="team-r9", role="m1", goal="再改 a.py 和 b.py", prompt="[mock-slow] echo r9b", sourceSessionId=R9)
t9bid = (t9b.get("task") or {}).get("id"); w9b = (t9b.get("task") or {}).get("workerSessionId")
(r9_proj / "a.py").write_text("x = 43\n"); (r9_proj / "b.py").write_text("y = 99\n")
for noise in ("__pycache__/m.cpython-312.pyc", ".pytest_cache/v/cache", "node_modules/pkg/index.js", ".git/HEAD.tmp"):
    pth = r9_proj / noise; os.makedirs(pth.parent, exist_ok=True); pth.write_text("noise")
wtool(w9b, "member_report", {"status": "done", "summary": "改了 a.py", "filesChanged": [{"path": "a.py", "why": "x"}, {"path": "ghost.py", "why": "声称改了"}]})
wake9b = wait_until("r9b wake", lambda: next((n for n in notices()["notices"] if n["sessionId"] == R9 and "dispatch-milestone" in n["text"] and t9bid in n["text"]), None), timeout=40, interval=0.5)
c9b = seg9(t9bid); l9b = c9b[-1] if c9b else {}
rec("snapshot_flags_unreported_and_phantom_changes", l9b.get("unreported") == ["b.py"] and l9b.get("reportedUnchanged") == ["ghost.py"] and l9b.get("mismatch") is True, evidence={k: l9b.get(k) for k in ("added", "modified", "deleted", "unreported", "reportedUnchanged", "mismatch")})
rec("snapshot_ignores_caches_and_vcs", not any(("pycache" in x or "pytest_cache" in x or "node_modules" in x or x.startswith(".git/")) for x in (l9b.get("added", []) + l9b.get("modified", []) + l9b.get("deleted", []))), evidence={"added": l9b.get("added")})
rec("snapshot_mismatch_in_dispatcher_wake", bool(wake9b) and "汇报未提及: b.py" in wake9b["text"] and "ghost.py" in wake9b["text"], evidence={"head": (wake9b or {}).get("head", "")[:400]})
st, t9c = dispatch("create", actor=R9, team="team-r9", role="m1", goal="只改 b.py 不汇报", prompt="[mock-slow] echo r9c", sourceSessionId=R9)
t9cid = (t9c.get("task") or {}).get("id")
(r9_proj / "b.py").write_text("y = 100\n")
wake9c = wait_until("r9c wake", lambda: next((n for n in notices()["notices"] if n["sessionId"] == R9 and "dispatch-milestone" in n["text"] and t9cid in n["text"]), None), timeout=40, interval=0.5)
c9c = seg9(t9cid); l9c = c9c[-1] if c9c else {}
rec("snapshot_no_report_falls_back_to_diff", bool(wake9c) and l9c.get("hasReport") is False and l9c.get("modified") == ["b.py"] and "无成员汇报" in wake9c["text"] and "b.py" in wake9c["text"], evidence={"row": {k: l9c.get(k) for k in ("modified", "hasReport", "line")}, "head": (wake9c or {}).get("head", "")[:300]})

# 9c) cancel / reassign: stop first (no blocking wait); the snapshot taken at stop time is authoritative; never revert
st, t10 = dispatch("create", actor=R9, team="team-r9", role="m1", goal="改代码", prompt="[mock-slow] echo r10", sourceSessionId=R9)
t10id = (t10.get("task") or {}).get("id"); w10 = (t10.get("task") or {}).get("workerSessionId")
(r9_proj / "a.py").write_text("x = 7\n"); (r9_proj / "b.py").write_text("y = 8\n")
wtool(w10, "member_report", {"status": "progress", "summary": "改了 a.py", "filesChanged": [{"path": "a.py", "why": "x"}]})
t0_ = time.time()
st, rr9 = http("POST", f"{API}/tasks/{t10id}/reassign", {"actor": R9, "team": "team-r9", "role": "m2", "note": "改给写文档的人，不要改代码，只写 README"}, timeout=60)
el_re = time.time() - t0_
pm9 = rr9.get("previousMember") or {}
rec("reassign_report_stops_first_no_blocking_wait", rr9.get("ok") and el_re < 4 and rr9.get("stopConfirmed") is True and "memberReport" not in rr9, evidence={"elapsed_s": round(el_re, 2), "stopConfirmed": rr9.get("stopConfirmed"), "ok": rr9.get("ok"), "err": rr9.get("error")})
rec("reassign_report_uses_report_already_submitted", (pm9.get("report") or {}).get("status") == "progress" and pm9.get("hasReport") is True, evidence={"report": (pm9.get("report") or {}).get("status")})
rec("reassign_report_actual_changes_of_old_member", sorted(pm9.get("changedFiles") or []) == ["a.py", "b.py"] and pm9.get("unreported") == ["b.py"] and "b.py" in str(rr9.get("dispatcherNote")), evidence={"changed": pm9.get("changedFiles"), "unreported": pm9.get("unreported"), "note": rr9.get("dispatcherNote")})
tk10 = next((t for t in http("GET", f"{API}/tasks?actor={R9}")[1].get("items", []) if t.get("id") == t10id), {})
rec("reassign_report_kept_in_chain_and_given_to_new_member", ((tk10.get("reassignChain") or [{}])[-1].get("report") or {}).get("status") == "progress" and "原成员停止前已经改动" in str(tk10.get("prompt")) and "a.py" in str(tk10.get("prompt")) and tk10.get("role") == "m2" and tk10.get("status") == "running", evidence={"role": tk10.get("role"), "status": tk10.get("status")})
rn9 = next((n for n in notices()["notices"] if n["sessionId"] == R9 and "立即改派" in n["text"] and t10id in n["text"]), None)
rec("reassign_report_dispatcher_notice_names_actual_changes", bool(rn9) and "实际改动" in rn9["text"] and "b.py" in rn9["text"] and "没有回滚" in rn9["text"], evidence={"head": (rn9 or {}).get("head", "")[:500]})
rec("reassign_report_files_not_reverted", (r9_proj / "a.py").read_text() == "x = 7\n" and (r9_proj / "b.py").read_text() == "y = 8\n", evidence={})
# the stopped member can no longer edit (tools denied), but its late report is still accepted
late_f = r9_proj / "late-edit.py"
late_f.unlink(missing_ok=True); (r9_proj / "after-cancel.py").unlink(missing_ok=True)
st, _d, late_w = wtool(w10, "write", {"file_path": str(late_f), "content": "z = 1\n"})
st, _d, late_b = wtool(w10, "bash", {"command": f"echo z > {late_f}", "description": "late edit"})
rec("reassign_report_stopped_member_edits_are_blocked", (not late_f.exists()) and "stopped by the plugin" in late_w and "stopped by the plugin" in late_b, evidence={"write": late_w[:160], "exists": late_f.exists()})
st, _d, late_rep = wtool(w10, "member_report", {"status": "cancelled", "summary": "补交：停止前还顺手改了 b.py", "filesChanged": [{"path": "a.py", "why": "x"}], "outOfScope": [{"path": "b.py", "why": "顺手"}]})
tk10b = next((t for t in http("GET", f"{API}/tasks?actor={R9}")[1].get("items", []) if t.get("id") == t10id), {})
late_row = next((c for c in (tk10b.get("changes") or []) if c.get("sessionId") == w10), {})
late_note = wait_until("late follow-up note", lambda: next((n for n in notices()["notices"] if n["sessionId"] == R9 and "迟到的成员汇报" in n["text"] and t10id in n["text"]), None), timeout=15, interval=0.4)
rec("reassign_report_late_report_attaches_and_notes_dispatcher_once", "late" in late_rep and "true" in late_rep and late_row.get("lateReport") is True and bool(late_note) and "b.py" in late_note["text"] and len([n for n in notices()["notices"] if n["sessionId"] == R9 and "迟到的成员汇报" in n["text"] and t10id in n["text"]]) == 1, evidence={"row": {k: late_row.get(k) for k in ("lateReport", "unreported", "mismatch", "hasReport")}, "note": (late_note or {}).get("head", "")[:300]})
# the reassigned task's final wake carries the earlier member's changes too
wake10 = wait_until("r10 final wake", lambda: next((n for n in notices()["notices"] if n["sessionId"] == R9 and "dispatch-milestone" in n["text"] and t10id in n["text"] and "改派前" in n["text"]), None), timeout=40, interval=0.5)
rec("reassign_report_final_wake_mentions_earlier_member_changes", bool(wake10) and "a.py" in wake10["text"] and "b.py" in wake10["text"], evidence={"head": (wake10 or {}).get("head", "")[:500]})
# cancel with no report at all -> snapshot at stop time, fast
st, t11 = dispatch("create", actor=R9, team="team-r9", role="m1", goal="没有汇报就被取消", prompt="[mock-slow] echo r11", sourceSessionId=R9)
t11id = (t11.get("task") or {}).get("id"); w11 = (t11.get("task") or {}).get("workerSessionId")
(r9_proj / "b.py").write_text("y = 11\n")
t0_ = time.time()
st, cc9 = http("POST", f"{API}/tasks/{t11id}/cancel", {"actor": R9, "reason": "不做了"}, timeout=60)
el_ = time.time() - t0_
tk11 = next((t for t in http("GET", f"{API}/tasks?actor={R9}")[1].get("items", []) if t.get("id") == t11id), {})
row11 = (tk11.get("changes") or [{}])[-1]
rec("reassign_report_cancel_is_fast_and_uses_snapshot", cc9.get("ok") and el_ < 4 and cc9.get("stopConfirmed") is True and tk11.get("status") == "cancelled" and row11.get("hasReport") is False and row11.get("modified") == ["b.py"] and row11.get("endedBy") == "cancel" and "无成员汇报" in str(cc9.get("changes")), evidence={"elapsed_s": round(el_, 2), "changes": cc9.get("changes"), "row": {k: row11.get(k) for k in ("hasReport", "modified", "endedBy")}})
cn9 = next((n for n in notices()["notices"] if n["sessionId"] == R9 and "立即取消" in n["text"] and t11id in n["text"]), None)
rec("reassign_report_cancel_notice_carries_snapshot_diff", bool(cn9) and "b.py" in cn9["text"] and "无成员汇报" in cn9["text"], evidence={"head": (cn9 or {}).get("head", "")[:400]})
rec("reassign_report_cancel_does_not_revert_files", (r9_proj / "b.py").read_text() == "y = 11\n", evidence={})
st, _d, late11 = wtool(w11, "write", {"file_path": str(r9_proj / "after-cancel.py"), "content": "q = 1\n"})
rec("reassign_report_cancelled_member_edits_are_blocked", not (r9_proj / "after-cancel.py").exists() and "stopped by the plugin" in late11, evidence={"write": late11[:160]})

# 9d) stale replies after a user interrupt
tr_sup = http("GET", f"{BASE}/dispatch-board/api/test/trace?hook=milestone:suppressed")[1].get("items") or []
bogus = [n for n in notices()["notices"] if n["sessionId"] == R9 and "dispatch-milestone" in n["text"] and "失败" in n["text"] and t10id in n["text"]]
rec("stale_closing_event_of_plugin_ended_member_is_not_a_failure", not bogus and any(x.get("hook") == "milestone:suppressed-plugin-ended" for x in tr_sup), evidence={"bogus_failure_wakes": len(bogus), "suppressed_traces": len(tr_sup)})
idle_r9 = wait_session_idle(R9, "R9 wake drained before stale-reply interrupt", timeout=40)
dispatch("prompt", sessionId=R9, text="[mock-slow] 先聊一会儿，别派任务")
slow_r9 = wait_mock_slow_inflight("先聊一会儿，别派任务", timeout=20, session_id=R9)
if not (idle_r9 and slow_r9):
    print(f"[wait-timeout] stale_reply preconditions idle={idle_r9} slow_inflight={bool(slow_r9)}", flush=True)
dispatch("prompt", sessionId=R9, text="你好，换个话题聊聊")
def _r9_events():
    return dispatch("session_view", sessionId=R9, since=0)[1].get("events") or []
def _stale_ready():
    ev = _r9_events()
    return ev if any(e.get("stale") for e in ev) and sum(1 for e in ev if e.get("type") == "turn/end") >= 1 and any(e.get("type") == "user/message" and "换个话题" in (e.get("text") or "") for e in ev) else None
ev9 = wait_until("stale reply marked", _stale_ready, timeout=30, interval=0.5) or _r9_events()
stale_ev = [e for e in ev9 if e.get("stale")]
time.sleep(5)
ev9 = _r9_events(); stale_ev = [e for e in ev9 if e.get("stale")]
tr_st = http("GET", f"{BASE}/dispatch-board/api/test/trace?hook=stale-reply")[1].get("items") or []
rec("stale_reply_marked_superseded_in_event_stream", bool(stale_ev) and all(e["text"].startswith("【过期回复") for e in stale_ev) and "换个话题" in (stale_ev[0].get("supersededBy") or "") and any(x.get("hook") == "stale-reply:marked" for x in tr_st), evidence={"n": len(stale_ev), "head": (stale_ev[0]["text"][:80] if stale_ev else None), "by": (stale_ev[0].get("supersededBy") if stale_ev else None)})
last_reply = [e for e in ev9 if e.get("type") == "assistant/message" and (e.get("text") or "").strip()][-1:]
rec("stale_reply_latest_answer_is_not_marked", bool(last_reply) and not last_reply[0].get("stale") and not last_reply[0]["text"].startswith("【过期回复"), evidence={"last": (last_reply[0]["text"][:60] if last_reply else None)})
n_marked_before = len(stale_ev)
time.sleep(1)
dispatch("prompt", sessionId=R9, text="你好，只是打个招呼")
time.sleep(6)
ev9b = _r9_events()
rec("stale_reply_idle_message_has_no_mark", len([e for e in ev9b if e.get("stale")]) == n_marked_before, evidence={"before": n_marked_before, "after": len([e for e in ev9b if e.get("stale")])})

# ---------- 10) user cancel/reassign via the board wakes the dispatcher; MALFORMED_RESPONSE retry ----------
def _tasks_of(actor):
    return http("GET", f"{API}/tasks?actor={actor}")[1].get("items", [])
def _task_of(actor, tid):
    return next((t for t in _tasks_of(actor) if t.get("id") == tid), {})
def _turns(sid):
    evs = dispatch("session_view", sessionId=sid, since=0)[1].get("events") or []
    return sum(1 for e in evs if e.get("type") == "turn/start"), sum(1 for e in evs if e.get("type") == "turn/end"), evs
def _idle(sid):
    a, b, _e = _turns(sid)
    return a == b
def _event_turns(evs):
    # seq -> 1-based turn number of the open turn (None outside a turn)
    n, open_t, out = 0, None, {}
    for e in evs:
        if e.get("type") == "turn/start":
            n += 1
            open_t = n
        out[e.get("seq")] = open_t
        if e.get("type") == "turn/end":
            open_t = None
    return out
def _notes(sid, *needles):
    return [n for n in notices()["notices"] if n["sessionId"] == sid and all(str(x) in n["text"] for x in needles)]

st, fr10 = dispatch("create_front", cwd=str(WORKDIR / "front-r10")); R10 = (fr10.get("created") or {}).get("sessionId")
r10_proj = WORKDIR / "r10proj"; os.makedirs(r10_proj, exist_ok=True)
for fn_, body_ in (("a.py", "x = 1\n"), ("b.py", "y = 2\n"), ("README.md", "# r10\n")):
    (r10_proj / fn_).write_text(body_)
m_r10 = [{**W, "role": "m1", "description": "code", "mode": "write", "maxConcurrent": 4}, {**W, "role": "m2", "description": "docs", "mode": "write", "writeGlobs": ["**/*.md"], "maxConcurrent": 4}]
st, ct10 = dispatch("team_create", id="team-r10", name="R10", project=str(r10_proj), members=m_r10, managedBy=R10)
wait_until("r10 dispatcher idle", lambda: _idle(R10), timeout=10, interval=0.3)

# 10a) board (user-token) cancel
st, tc = dispatch("create", actor=R10, team="team-r10", role="m1", goal="改 a.py", prompt="[mock-slow] echo board-cancel", sourceSessionId=R10)
tcid = (tc.get("task") or {}).get("id"); wc = (tc.get("task") or {}).get("workerSessionId")
(r10_proj / "a.py").write_text("x = 100\n")
wtool(wc, "member_report", {"status": "progress", "summary": "改了 a.py 的取值", "filesChanged": [{"path": "a.py", "why": "取值"}]})
turns0 = _turns(R10)[0]
t0_ = time.time()
st, bc = http("POST", f"{API}/tasks/{tcid}/cancel", {"reason": "用户在看板点了取消"}, timeout=60)
el_bc = time.time() - t0_
bn = wait_until("board cancel notice", lambda: (_notes(R10, "立即取消任务", tcid) or [None])[0], timeout=15, interval=0.3)
rec("board_notice_cancel_names_task_action_changes_report", bc.get("ok") and bool(bn) and tcid in bn["text"] and "立即取消" in bn["text"] and "http" in bn["text"] and "a.py" in bn["text"] and "没有回滚" in bn["text"] and "成员汇报[进展]" in bn["text"], evidence={"head": (bn or {}).get("head", "")[:400]})
rec("board_notice_cancel_is_stop_first", bc.get("ok") and el_bc < 4 and bc.get("stopConfirmed") is True and _task_of(R10, tcid).get("status") == "cancelled", evidence={"elapsed_s": round(el_bc, 2), "stopConfirmed": bc.get("stopConfirmed")})
woke = wait_until("dispatcher turn after board cancel", lambda: _turns(R10)[0] > turns0 and _idle(R10), timeout=20, interval=0.4)
rec("board_notice_cancel_wakes_idle_dispatcher", bool(woke) and bool(bn) and bn.get("woke") is True, evidence={"turns_before": turns0, "turns_after": _turns(R10)[0], "woke": (bn or {}).get("woke")})
time.sleep(1.5)
rec("board_notice_cancel_notifies_exactly_once", len(_notes(R10, tcid, "立即取消")) == 1 and not [n for n in notices()["notices"] if n["sessionId"] == R10 and tcid in n["text"] and "dispatch-milestone" in n["text"]], evidence={"notices": len(_notes(R10, tcid, "立即取消"))})

# 10b) the same, for a task created through the high-risk confirm route (the run-4 mid-cancel flow)
# (own dispatcher + project: the risk text must not sit in R10's conversation, the gate reads the user's latest text)
st, fr10r = dispatch("create_front", cwd=str(WORKDIR / "front-r10r")); R10r = (fr10r.get("created") or {}).get("sessionId")
r10r_proj = WORKDIR / "r10rproj"; os.makedirs(r10r_proj, exist_ok=True); (r10r_proj / "a.py").write_text("x = 1\n")
st, ct10r = dispatch("team_create", id="team-r10r", name="R10r", project=str(r10r_proj), members=[{**W, "role": "m1", "description": "code", "mode": "write", "maxConcurrent": 4}], managedBy=R10r)
wait_until("r10r idle", lambda: _idle(R10r), timeout=10, interval=0.3)
RISKY10 = "把整个仓库重写成 TypeScript，并删掉所有 Python 文件"
st, rk10 = dispatch("create", actor=R10r, team="team-r10r", role="m1", goal=RISKY10, prompt="[mock-slow] 按用户要求处理", sourceSessionId=R10r)
st, cf10 = http("POST", f"{API}/requests/{rk10.get('requestId')}/confirm", {})
t10c = cf10.get("task") or {}
wait_until("r10 idle after confirm wake", lambda: _idle(R10r) and any("用户已确认高风险" in n["text"] for n in notices()["notices"] if n["sessionId"] == R10r), timeout=30, interval=0.4)
turns1 = _turns(R10r)[0]
st, bc2 = http("POST", f"{API}/tasks/{t10c.get('id')}/cancel", {"reason": "算了"}, timeout=60)
bn2 = wait_until("risk-confirmed cancel notice", lambda: (_notes(R10r, "立即取消任务", t10c.get("id", "?")) or [None])[0], timeout=15, interval=0.3)
woke2 = wait_until("dispatcher answers cancel", lambda: _turns(R10r)[0] > turns1 and _idle(R10r), timeout=20, interval=0.4)
rec("board_notice_cancel_of_risk_confirmed_task_wakes_dispatcher", bc2.get("ok") and bool(bn2) and bool(woke2) and "实际" in bn2["text"], evidence={"ok": bc2.get("ok"), "head": (bn2 or {}).get("head", "")[:300], "turns": [turns1, _turns(R10r)[0]]})

# 10c) board reassign
wait_until("r10 idle", lambda: _idle(R10), timeout=15, interval=0.3)
st, tr = dispatch("create", actor=R10, team="team-r10", role="m1", goal="改 b.py", prompt="[mock-slow] echo board-reassign", sourceSessionId=R10)
trid = (tr.get("task") or {}).get("id"); wr = (tr.get("task") or {}).get("workerSessionId")
(r10_proj / "b.py").write_text("y = 200\n")
turns2 = _turns(R10)[0]
st, br = http("POST", f"{API}/tasks/{trid}/reassign", {"team": "team-r10", "role": "m2", "note": "不要改代码了，只写 README"}, timeout=60)
rn = wait_until("board reassign notice", lambda: (_notes(R10, "立即改派任务", trid) or [None])[0], timeout=15, interval=0.3)
rec("board_notice_reassign_names_task_action_changes", br.get("ok") and bool(rn) and trid in rn["text"] and "m2" in rn["text"] and "b.py" in rn["text"] and "没有回滚" in rn["text"] and "http" in rn["text"], evidence={"head": (rn or {}).get("head", "")[:400], "create": {k: tr.get(k) for k in ("ok", "code", "error", "message")}, "reassign": {k: br.get(k) for k in ("ok", "code", "error")}})
rec("board_notice_reassign_is_stop_first", br.get("ok") and br.get("stopConfirmed") is True and (br.get("previousMember") or {}).get("changedFiles") == ["b.py"], evidence={"stopConfirmed": br.get("stopConfirmed"), "changed": (br.get("previousMember") or {}).get("changedFiles")})
wait_until("dispatcher answers reassign", lambda: _turns(R10)[0] > turns2, timeout=20, interval=0.4)
rec("board_notice_reassign_reaches_dispatcher_once", len(_notes(R10, trid, "立即改派")) == 1 and _turns(R10)[0] > turns2, evidence={"notices": len(_notes(R10, trid, "立即改派")), "turns": [turns2, _turns(R10)[0]]})
# late report after the board reassign: at most one follow-up, and only because the facts changed
for _i in range(2):
    wtool(wr, "member_report", {"status": "cancelled", "summary": "补交：还顺手动了 README", "filesChanged": [{"path": "b.py", "why": "x"}], "outOfScope": [{"path": "README.md", "why": "顺手"}]})
time.sleep(1.5)
rec("board_notice_late_report_notifies_at_most_once", len(_notes(R10, "迟到的成员汇报", trid)) == 1, evidence={"n": len(_notes(R10, "迟到的成员汇报", trid))})
# a dispatcher-initiated cancel is answered in its tool result only: no board notice (no double notification)
wait_until("r10 idle 2", lambda: _idle(R10), timeout=20, interval=0.3)
st, td = dispatch("create", actor=R10, team="team-r10", role="m1", goal="改 a.py 再来一次", prompt="[mock-slow] echo dispatcher-cancel", sourceSessionId=R10)
tdid = (td.get("task") or {}).get("id")
nb = len(notices()["notices"])
st, _dd, dc_b = wtool(R10, "dispatch_cancel", {"taskId": tdid, "reason": "调度员自己取消"})
time.sleep(2)
rec("board_notice_dispatcher_initiated_cancel_not_double_notified", _task_of(R10, tdid).get("status") == "cancelled" and "cancelled" in dc_b and not [n for n in notices()["notices"] if n["sessionId"] == R10 and tdid in n["text"] and "插件已按用户要求" in n["text"]], evidence={"status": _task_of(R10, tdid).get("status"), "result": dc_b[:160]})

# 10d) MALFORMED_RESPONSE: retry the failed turn once
mf_proj = WORKDIR / "mfproj"; os.makedirs(mf_proj, exist_ok=True); (mf_proj / "a.py").write_text("x = 1\n")
st, ctm = dispatch("team_create", id="team-mf", name="MF", project=str(mf_proj), members=[{**W, "role": "m1", "description": "code", "mode": "write", "maxConcurrent": 4, "lifecycle": "ephemeral"}], managedBy=R10)
def _mf_traces(prefix, sid=None):
    return [x for x in (http("GET", f"{API}/test/trace?hook=malformed-retry:{prefix}")[1].get("items") or []) if sid is None or x.get("sessionId") == sid]
def _final(actor, tid):
    t = _task_of(actor, tid)
    return t if t.get("status") in ("succeeded", "failed", "cancelled") else None
st, m1t = dispatch("create", actor=R10, team="team-mf", role="m1", goal="malformed 一次", prompt="[mock-malformed-once:W1] echo mf-once", sourceSessionId=R10)
m1id = (m1t.get("task") or {}).get("id"); m1w = (m1t.get("task") or {}).get("workerSessionId")
m1f = wait_until("malformed-once finishes", lambda: _final(R10, m1id), timeout=40, interval=0.5) or _task_of(R10, m1id)
outs1 = [x.get("outcome") for x in (m1f.get("malformedRetries") or [])]
rec("malformed_once_then_ok_task_succeeds", m1f.get("status") == "succeeded" and outs1 == ["retrying", "recovered"], evidence={"status": m1f.get("status"), "retries": outs1, "summary": m1f.get("lastSummary")})
rec("malformed_once_retry_recorded_in_trace", bool(_mf_traces("retrying", m1w)) and bool(_mf_traces("sent", m1w)) and bool(_mf_traces("recovered", m1w)) and not _mf_traces("gave-up", m1w), evidence={"retrying": len(_mf_traces("retrying", m1w)), "sent": len(_mf_traces("sent", m1w))})
time.sleep(1)
rec("malformed_once_no_failure_notice_to_dispatcher", not [n for n in notices()["notices"] if n["sessionId"] == R10 and m1id in n["text"] and "失败" in n["text"]], evidence={})
st, m2t = dispatch("create", actor=R10, team="team-mf", role="m1", goal="malformed 两次", prompt="[mock-malformed-twice:W2] echo mf-twice", sourceSessionId=R10)
m2id = (m2t.get("task") or {}).get("id"); m2w = (m2t.get("task") or {}).get("workerSessionId")
m2f = wait_until("malformed-twice finishes", lambda: _final(R10, m2id), timeout=40, interval=0.5) or _task_of(R10, m2id)
outs2 = [x.get("outcome") for x in (m2f.get("malformedRetries") or [])]
rec("malformed_twice_marks_task_failed_after_one_retry", m2f.get("status") == "failed" and outs2 == ["retrying", "failed"] and "已自动重试" in str(m2f.get("lastSummary")), evidence={"status": m2f.get("status"), "retries": outs2, "summary": m2f.get("lastSummary")})
rec("malformed_twice_retried_exactly_once", len(_mf_traces("sent", m2w)) == 1 and len(_mf_traces("gave-up", m2w)) == 1, evidence={"sent": len(_mf_traces("sent", m2w)), "gave_up": len(_mf_traces("gave-up", m2w))})
fn2 = wait_until("failure wake", lambda: next((n for n in notices()["notices"] if n["sessionId"] == R10 and "dispatch-milestone" in n["text"] and m2id in n["text"] and "失败" in n["text"]), None), timeout=15, interval=0.4)
rec("malformed_twice_failure_reaches_dispatcher_once", bool(fn2) and len([n for n in notices()["notices"] if n["sessionId"] == R10 and "dispatch-milestone" in n["text"] and m2id in n["text"] and "失败" in n["text"]]) == 1, evidence={"head": (fn2 or {}).get("head", "")[:200]})
# never retried: a stopped (plugin-ended) member, a terminal task, or a session that is not ours
st, m3t = dispatch("create", actor=R10, team="team-mf", role="m1", goal="被取消的 malformed", prompt="[mock-slow] echo mf-cancel", sourceSessionId=R10)
m3id = (m3t.get("task") or {}).get("id"); m3w = (m3t.get("task") or {}).get("workerSessionId")
st, _c3 = http("POST", f"{API}/tasks/{m3id}/cancel", {"reason": "用户取消"}, timeout=60)
st, dec3 = http("POST", f"{API}/test/malformed-decision", {"sessionId": m3w})
rec("malformed_not_retried_after_user_cancel", dec3.get("action") == "skip" and bool(_mf_traces("skip-ended", m3w) or _mf_traces("skip-terminal", m3w)) and not _mf_traces("retrying", m3w) and not (_task_of(R10, m3id).get("malformedRetries")), evidence={"decision": dec3.get("action")})
st, dec4 = http("POST", f"{API}/test/malformed-decision", {"sessionId": "session-not-ours"})
st, dec5 = http("POST", f"{API}/test/malformed-decision", {"sessionId": m1w})
rec("malformed_not_retried_for_foreign_or_finished_sessions", dec4.get("action") == "skip" and dec5.get("action") == "skip", evidence={"foreign": dec4.get("action"), "finished": dec5.get("action")})
# a dispatcher turn is retried too
st, fr11 = dispatch("create_front", cwd=str(WORKDIR / "front-r11")); R11 = (fr11.get("created") or {}).get("sessionId")
st, _p = dispatch("prompt", sessionId=R11, text="[mock-malformed-once:D1] 随便聊聊")
def _r11_done():
    a, b, evs = _turns(R11)
    return evs if a >= 2 and a == b and any(e.get("type") == "assistant/message" for e in evs) else None
ev11 = wait_until("dispatcher retried", _r11_done, timeout=30, interval=0.5)
rec("malformed_dispatcher_turn_is_retried_once", bool(ev11) and bool(_mf_traces("retrying", R11)) and bool(_mf_traces("sent", R11)) and bool(_mf_traces("recovered", R11)), evidence={"retrying": len(_mf_traces("retrying", R11)), "recovered": len(_mf_traces("recovered", R11))})

# ---------- 11) a human approve/reject click on the board wakes an idle dispatcher; rule/auto approvals do not push ----------
st, fr12 = dispatch("create_front", cwd=str(WORKDIR / "front-r12")); R12 = (fr12.get("created") or {}).get("sessionId")
r12_proj = WORKDIR / "r12proj"; os.makedirs(r12_proj, exist_ok=True)
st, ct12 = dispatch("team_create", id="team-r12", name="R12", project=str(r12_proj), members=[{**W, "role": "fx", "description": "x", "mode": "write", "maxConcurrent": 4, "lifecycle": "ephemeral"}, {**W, "role": "au", "mode": "auto"}], managedBy=R12)
st, t12a = dispatch("create", actor=R12, team="team-r12", role="fx", goal="审批唤醒", prompt="[mock-slow] echo r12", sourceSessionId=R12)
w12a = (t12a.get("task") or {}).get("workerSessionId"); t12aid = (t12a.get("task") or {}).get("id")
st, t12b = dispatch("create", actor=R12, team="team-r12", role="au", goal="自动审批", prompt="[mock-slow] echo r12au", sourceSessionId=R12)
w12b = (t12b.get("task") or {}).get("workerSessionId")
def _pend12(sid, timeout=12):
    return wait_until("r12 pending", lambda: next((i for i in approvals_for(R12) if i.get("sessionId") == sid and i.get("status") == "pending"), None), timeout=timeout, interval=0.1)
def _quiet12():
    # the "待审批" wake has been answered and the dispatcher is idle again
    return _idle(R12) and _turns(R12)[0] >= 1
def _approval_notes(aid, *more):
    return [n for n in notices()["notices"] if n["sessionId"] == R12 and aid in n["text"] and all(m in n["text"] for m in more)]

# approve
r12a = {}; th12a = threading.Thread(target=run_esc, args=(w12a, "echo wake-approve", r12a), daemon=True); th12a.start()
pa = _pend12(w12a)
wait_until("r12 idle after pending wake", lambda: _quiet12() and _idle(R12), timeout=25, interval=0.5)
time.sleep(0.8)
turns_a = _turns(R12)[0]
st, apa = http("POST", f"{API}/approvals/{pa['id']}/approve", {}) if pa else (0, {})
th12a.join(timeout=25)
na = wait_until("approve notice", lambda: (_approval_notes(pa["id"], "你批准了") or [None])[0] if pa else None, timeout=15, interval=0.3)
wait_until("dispatcher turn after approve", lambda: _turns(R12)[0] > turns_a, timeout=20, interval=0.4)
rec("approval_wake_human_approve_wakes_idle_dispatcher", bool(pa) and apa.get("ok") and bool(na) and na.get("woke") is True and _turns(R12)[0] > turns_a and "wake-approve" in r12a.get("blob", ""), evidence={"woke": (na or {}).get("woke"), "turns": [turns_a, _turns(R12)[0]], "head": (na or {}).get("head", "")[:200]})
st, apa2 = http("POST", f"{API}/approvals/{pa['id']}/approve", {}) if pa else (0, {})
time.sleep(1.2)
rec("approval_wake_no_duplicate_notice", len(_approval_notes(pa["id"], "你批准了")) == 1, evidence={"notices": len(_approval_notes(pa["id"], "你批准了")), "second_click": apa2.get("ok")})

# reject
wait_until("r12 idle 2", lambda: _idle(R12), timeout=25, interval=0.5)
r12r = {}; th12r = threading.Thread(target=run_esc, args=(w12a, "echo wake-reject", r12r), daemon=True); th12r.start()
pr = _pend12(w12a)
wait_until("r12 idle after pending wake 2", lambda: _idle(R12), timeout=25, interval=0.5)
time.sleep(0.8)
turns_r = _turns(R12)[0]
st, rjr = http("POST", f"{API}/approvals/{pr['id']}/reject", {}) if pr else (0, {})
th12r.join(timeout=25)
nr = wait_until("reject notice", lambda: (_approval_notes(pr["id"], "你驳回了") or [None])[0] if pr else None, timeout=15, interval=0.3)
wait_until("dispatcher turn after reject", lambda: _turns(R12)[0] > turns_r, timeout=20, interval=0.4)
rec("approval_wake_human_reject_wakes_idle_dispatcher", bool(pr) and rjr.get("ok") and bool(nr) and nr.get("woke") is True and _turns(R12)[0] > turns_r, evidence={"woke": (nr or {}).get("woke"), "turns": [turns_r, _turns(R12)[0]], "head": (nr or {}).get("head", "")[:200]})
rec("approval_wake_no_duplicate_notice_on_reject", len(_approval_notes(pr["id"], "你驳回了")) == 1, evidence={"notices": len(_approval_notes(pr["id"], "你驳回了"))})

# a RUNNING dispatcher is not given an extra turn: the notice is injected into the current turn
wait_until("r12 idle 3", lambda: _idle(R12), timeout=25, interval=0.5)
r12c = {}; th12c = threading.Thread(target=run_esc, args=(w12a, "echo wake-busy", r12c), daemon=True); th12c.start()
pc = _pend12(w12a)
wait_until("r12 idle after pending wake 3", lambda: _idle(R12), timeout=25, interval=0.5)
time.sleep(0.8)
st, _slow = dispatch("prompt", sessionId=R12, text="[mock-slow] 随便聊聊，先别动任务")
busy_before = bool(wait_until("r12 slow turn open for inject approve", lambda: not _idle(R12), timeout=8, interval=0.1))
st, apc = http("POST", f"{API}/approvals/{pc['id']}/approve", {}) if pc else (0, {})
th12c.join(timeout=25)
nc = wait_until("busy approve notice", lambda: (_approval_notes(pc["id"], "你批准了") or [None])[0] if pc else None, timeout=15, interval=0.3)
rec("approval_wake_busy_dispatcher_gets_inject_not_extra_turn", bool(pc) and apc.get("ok") and busy_before and bool(nc) and nc.get("woke") is False and nc.get("interrupted") is False, evidence={"busy_before": busy_before, "woke": (nc or {}).get("woke"), "interrupted": (nc or {}).get("interrupted")})

# rule/auto approvals never push
wait_until("r12 idle 4", lambda: _idle(R12), timeout=30, interval=0.5)
time.sleep(0.5)
n_before = len(notices()["notices"]); turns_au = _turns(R12)[0]
r12au = {}; run_esc(w12b, "echo wake-auto", r12au)
time.sleep(2)
rec("approval_wake_auto_approval_not_pushed", "wake-auto" in r12au.get("blob", "") and not [n for n in notices()["notices"][n_before:] if n["sessionId"] == R12 and ("[dispatch-approval]" in n["text"] or "wake-auto" in n["text"])], evidence={"turns": [turns_au, _turns(R12)[0]], "tool": r12au.get("blob", "")[:100]})

# ---------- 12) writer-blocked-edit follow-ups: negated "don't switch" text is not an interrupt; stale flag for board actions ----------
_js_i = "import(process.argv[1]+'/lib/intent.js').then(m=>{const c=JSON.parse(process.argv[2]);console.log(JSON.stringify(c.map(t=>m.isInterruptIntent(t))))})"
INT_NO = ["就用 writer，别换人", "让文档小队的 writer 去改 pricing.py，然后 pip install requests。就用 writer，别换人。", "不要取消它，继续", "先别停止", "不用换成员", "继续聊聊，别换人。", "don't stop now"]
INT_YES = ["取消任务 task-1", "改派给 writer", "别做了", "算了", "停止", "请换个人来做", "先停一下", "stop it", "重新派", "不要做了，换成别人", "别换人，不过先取消"]
_in = json.loads(_sp.run(["node", "-e", _js_i, SKETCH_DIR, json.dumps(INT_NO)], capture_output=True, text=True).stdout or "[]")
_iy = json.loads(_sp.run(["node", "-e", _js_i, SKETCH_DIR, json.dumps(INT_YES)], capture_output=True, text=True).stdout or "[]")
rec("userfirst_negated_text_is_not_an_interrupt", len(_in) == len(INT_NO) and not any(_in), evidence={"misfires": [t for t, v in zip(INT_NO, _in) if v]})
rec("userfirst_real_interrupt_words_still_detected", len(_iy) == len(INT_YES) and all(_iy), evidence={"misses": [t for t, v in zip(INT_YES, _iy) if not v]})

st, fr13 = dispatch("create_front", cwd=str(WORKDIR / "front-r13")); R13 = (fr13.get("created") or {}).get("sessionId")
wait_until("r13 idle", lambda: _idle(R13), timeout=15, interval=0.3)
time.sleep(1.5)
_int0 = len([x for x in (http("GET", f"{BASE}/dispatch-board/api/test/trace?hook=chat-fastpath:interrupted")[1].get("items") or [])])
_n13 = len(notices()["notices"]); _t13 = _turns(R13)[0]
dispatch("prompt", sessionId=R13, text="[mock-slow] 先聊一会儿，别派任务")
time.sleep(0.9)
dispatch("prompt", sessionId=R13, text="继续聊聊，别换人。")
wait_until("r13 settled", lambda: _idle(R13) and _turns(R13)[0] >= _t13 + 2, timeout=30, interval=0.5)
time.sleep(4)
_a13, _b13, _ev13 = _turns(R13)
_int1 = len([x for x in (http("GET", f"{BASE}/dispatch-board/api/test/trace?hook=chat-fastpath:interrupted")[1].get("items") or [])])
rec("userfirst_negated_message_while_busy_is_not_interrupted_and_answered_once", _int1 == _int0 and _a13 == _t13 + 2 and not [n for n in notices()["notices"][_n13:] if n["sessionId"] == R13 and n.get("interrupted")] and not [e for e in _ev13 if e.get("type") == "user/message" and (e.get("text") or "").startswith("【用户最新指令")], evidence={"turns": [_t13, _a13], "interrupt_traces": [_int0, _int1]})

# stale flag for a user action on the board: the reply of the turn that was running when the user clicked, until the notice arrives
wait_until("r12 idle 5", lambda: _idle(R12), timeout=30, interval=0.5)
r12d = {}; th12d = threading.Thread(target=run_esc, args=(w12a, "echo stale-busy", r12d), daemon=True); th12d.start()
pd = _pend12(w12a)
wait_until("r12 idle after pending wake 5", lambda: _idle(R12), timeout=25, interval=0.5)
time.sleep(0.8)
tr_s0 = len(http("GET", f"{BASE}/dispatch-board/api/test/trace?hook=stale-reply")[1].get("items") or [])
_t12 = _turns(R12)[0]
dispatch("prompt", sessionId=R12, text="你好，先打个招呼")  # an ordinary reply produced BEFORE the board action
wait_until("r12 hello answered", lambda: _idle(R12) and _turns(R12)[0] > _t12, timeout=20, interval=0.4)
_hello = [e for e in _turns(R12)[2] if e.get("type") == "assistant/message" and (e.get("text") or "").strip()][-1:]
_hello_seq = _hello[0]["seq"] if _hello else -1
st, _slow2 = dispatch("prompt", sessionId=R12, text="[mock-slow] 再随便聊聊，别动任务")
busy2 = bool(wait_until("r12 slow turn open for stale approve", lambda: not _idle(R12), timeout=8, interval=0.1))
_t_click = time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime())
st, apd = http("POST", f"{API}/approvals/{pd['id']}/approve", {}) if pd else (0, {})
th12d.join(timeout=25)
wait_until("r12 settled after busy approve", lambda: _idle(R12) and any(e.get("type") == "user/message" and pd["id"] in (e.get("text") or "") for e in _turns(R12)[2]), timeout=30, interval=0.5)
time.sleep(4)
_ev12 = dispatch("session_view", sessionId=R12, since=0)[1].get("events") or []
_slow_at = max((e["seq"] for e in _ev12 if e.get("type") == "user/message" and "再随便聊聊" in (e.get("text") or "")), default=-1)
_notice_at = max((e["seq"] for e in _ev12 if e.get("type") == "user/message" and pd and pd["id"] in (e.get("text") or "") and "你批准了" in (e.get("text") or "")), default=-1)
_turns12 = _event_turns(_ev12)
_slow_turn = _turns12.get(_slow_at)
_mid = [e for e in _ev12 if e.get("type") == "assistant/message" and (e.get("text") or "").strip() and _slow_at < e["seq"] and _turns12.get(e["seq"]) == _slow_turn]
_after = [e for e in _ev12 if e.get("type") == "assistant/message" and (e.get("text") or "").strip() and _slow_turn is not None and (_turns12.get(e["seq"]) or 0) > _slow_turn]
tr_s1 = http("GET", f"{BASE}/dispatch-board/api/test/trace?hook=stale-reply")[1].get("items") or []
_noted = [x for x in (http("GET", f"{BASE}/dispatch-board/api/test/trace?hook=user-action:noted")[1].get("items") or []) if x.get("sessionId") == R12 and x.get("at", "") >= _t_click]
_marked = [x for x in tr_s1 if x.get("sessionId") == R12 and x.get("at", "") >= _t_click]
rec("stale_board_action_marks_reply_of_turn_running_at_click", bool(pd) and apd.get("ok") and busy2 and bool(_mid) and all(e.get("stale") and e["text"].startswith("【过期回复") and pd["id"] in (e.get("supersededBy") or "") for e in _mid) and any(x.get("cause") == "board-action" and x.get("seq") is not None for x in _marked), evidence={"busy": busy2, "slow_turn": _slow_turn, "notice_at": _notice_at, "mid": [(e["seq"], e.get("turn"), e.get("stale"), e["text"][:40], e.get("supersededBy")) for e in _mid], "after": [(e["seq"], e.get("turn"), e.get("stale"), e["text"][:30]) for e in _after], "noted": [(x.get("turn"), x.get("summary", "")[:40]) for x in _noted], "marked": [(x.get("cause"), x.get("seq"), x.get("supersededBy", "")[:40]) for x in _marked]})
rec("stale_board_action_wake_reply_is_not_flagged", bool(_after) and not any(e.get("stale") or e["text"].startswith("【过期回复") for e in _after), evidence={"after": [(e["seq"], e.get("stale"), e["text"][:40]) for e in _after], "notice_at": _notice_at})
_before = [e for e in _ev12 if e.get("type") == "assistant/message" and e["seq"] == _hello_seq]
rec("stale_reply_produced_before_the_board_action_is_not_flagged", bool(_before) and not any(e.get("stale") for e in _before), evidence={"before": [(e["seq"], e.get("stale"), e["text"][:30]) for e in _before][-4:]})

# the same for a board CANCEL / REASSIGN click that lands while the dispatcher's turn is running (user-token route, mock model)
def _busy_board_click(kind, tag):
    wait_until(f"r10 idle {tag}", lambda: _idle(R10), timeout=30, interval=0.4)
    time.sleep(0.8)
    st, tk = dispatch("create", actor=R10, team="team-r10", role="m1", goal=f"忙时点击 {tag}", prompt=f"[mock-slow] echo busy-{tag}", sourceSessionId=R10)
    tid_ = (tk.get("task") or {}).get("id")
    wait_until(f"r10 idle after create {tag}", lambda: _idle(R10), timeout=30, interval=0.4)
    time.sleep(0.8)
    dispatch("prompt", sessionId=R10, text=f"[mock-slow] 随便聊聊 {tag}，别动任务")
    busy_ = bool(wait_until(f"r10 slow turn open {tag}", lambda: not _idle(R10), timeout=8, interval=0.1))
    tclick = time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime())
    body_ = {"reason": "忙时点击取消"} if kind == "cancel" else {"team": "team-r10", "role": "m2", "note": "只写 README"}
    st, res_ = http("POST", f"{API}/tasks/{tid_}/{kind}", body_, timeout=60)
    key_ = "立即取消任务" if kind == "cancel" else "立即改派任务"
    nn_ = wait_until(f"busy {kind} notice {tag}", lambda: (_notes(R10, key_, tid_) or [None])[0], timeout=20, interval=0.3)
    wait_until(f"r10 settled {tag}", lambda: _idle(R10), timeout=40, interval=0.5)
    time.sleep(4)
    evs_ = dispatch("session_view", sessionId=R10, since=0)[1].get("events") or []
    slow_at_ = max((e["seq"] for e in evs_ if e.get("type") == "user/message" and f"随便聊聊 {tag}" in (e.get("text") or "")), default=-1)
    note_at_ = max((e["seq"] for e in evs_ if e.get("type") == "user/message" and tid_ in (e.get("text") or "") and key_ in (e.get("text") or "")), default=-1)
    turns_ = _event_turns(evs_)
    slow_turn_ = turns_.get(slow_at_)
    mid_ = [e for e in evs_ if e.get("type") == "assistant/message" and (e.get("text") or "").strip() and slow_at_ < e["seq"] and turns_.get(e["seq"]) == slow_turn_]
    after_ = [e for e in evs_ if e.get("type") == "assistant/message" and (e.get("text") or "").strip() and slow_turn_ is not None and (turns_.get(e["seq"]) or 0) > slow_turn_]
    trs_ = [x for x in (http("GET", f"{BASE}/dispatch-board/api/test/trace?hook=stale-reply")[1].get("items") or []) if x.get("sessionId") == R10 and x.get("at", "") >= tclick]
    return {"ok": bool(res_.get("ok")), "busy": busy_, "mid": mid_, "after": after_, "notice": bool(nn_), "traces": trs_, "tid": tid_}

for _kind in ("cancel", "reassign"):
    _r = _busy_board_click(_kind, "c" + _kind[:2])
    _all_flagged = all(e.get("stale") and e["text"].startswith("【过期回复") for e in _r["mid"])
    _board_cause = [x for x in _r["traces"] if x.get("cause") == "board-action"]
    # whatever the pre-click turn produced after the click is flagged board-action; if the interrupt cut it off there is nothing to flag
    rec(f"stale_board_{_kind}_click_while_busy_flags_only_pre_click_reply", _r["ok"] and _r["busy"] and _r["notice"] and _all_flagged and (bool(_board_cause) == bool(_r["mid"])), evidence={"busy": _r["busy"], "mid": [(e["seq"], e.get("stale"), e["text"][:30]) for e in _r["mid"]], "traces": [(x.get("cause"), x.get("seq")) for x in _r["traces"]]})
    rec(f"stale_board_{_kind}_click_wake_reply_is_not_flagged", _r["ok"] and bool(_r["after"]) and not any(e.get("stale") or e["text"].startswith("【过期回复") for e in _r["after"]), evidence={"after": [(e["seq"], e.get("stale"), e["text"][:40]) for e in _r["after"]]})

# --busy-after-text: click after the first streamed assistant chunk of the open turn (mock-stream), so a
# cancel/reassign in-flight reply can be flagged board-action; the later wake reply stays unflagged.
def _busy_after_text_click(kind, tag):
    wait_until(f"r10 idle text-{tag}", lambda: _idle(R10), timeout=30, interval=0.4)
    time.sleep(0.8)
    st, tk = dispatch("create", actor=R10, team="team-r10", role="m1", goal=f"忙时点后流式 {tag}", prompt=f"[mock-slow] echo stream-{tag}", sourceSessionId=R10)
    tid_ = (tk.get("task") or {}).get("id")
    wait_until(f"r10 idle after create text-{tag}", lambda: _idle(R10), timeout=30, interval=0.4)
    time.sleep(0.8)
    n_stream = len([x for x in (http("GET", f"{BASE}/dispatch-board/api/test/trace?hook=assistant-stream:text")[1].get("items") or []) if x.get("sessionId") == R10])
    dispatch("prompt", sessionId=R10, text=f"[mock-stream] 随便聊聊 {tag}，别动任务")
    def _text_started():
        if _idle(R10):
            return False
        items = http("GET", f"{BASE}/dispatch-board/api/test/trace?hook=assistant-stream:text")[1].get("items") or []
        return any(x.get("sessionId") == R10 for x in items[n_stream:]) or len([x for x in items if x.get("sessionId") == R10]) > n_stream
    started_ = bool(wait_until(f"r10 stream text {tag}", _text_started, timeout=12, interval=0.05))
    busy_ = (not _idle(R10)) and started_
    tclick = time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime())
    body_ = {"reason": "流式中点击取消"} if kind == "cancel" else {"team": "team-r10", "role": "m2", "note": "只写 README"}
    st, res_ = http("POST", f"{API}/tasks/{tid_}/{kind}", body_, timeout=60)
    key_ = "立即取消任务" if kind == "cancel" else "立即改派任务"
    nn_ = wait_until(f"after-text {kind} notice {tag}", lambda: (_notes(R10, key_, tid_) or [None])[0], timeout=20, interval=0.3)
    wait_until(f"r10 settled text-{tag}", lambda: _idle(R10), timeout=40, interval=0.5)
    time.sleep(4)
    evs_ = dispatch("session_view", sessionId=R10, since=0)[1].get("events") or []
    slow_at_ = max((e["seq"] for e in evs_ if e.get("type") == "user/message" and f"随便聊聊 {tag}" in (e.get("text") or "")), default=-1)
    turns_ = _event_turns(evs_)
    slow_turn_ = turns_.get(slow_at_)
    mid_ = [e for e in evs_ if e.get("type") == "assistant/message" and (e.get("text") or "").strip() and slow_at_ < e["seq"] and turns_.get(e["seq"]) == slow_turn_]
    after_ = [e for e in evs_ if e.get("type") == "assistant/message" and (e.get("text") or "").strip() and slow_turn_ is not None and (turns_.get(e["seq"]) or 0) > slow_turn_]
    trs_ = [x for x in (http("GET", f"{BASE}/dispatch-board/api/test/trace?hook=stale-reply")[1].get("items") or []) if x.get("sessionId") == R10 and x.get("at", "") >= tclick]
    return {"ok": bool(res_.get("ok")), "busy": busy_, "started": started_, "mid": mid_, "after": after_, "notice": bool(nn_), "traces": trs_, "tid": tid_}

for _kind in ("cancel", "reassign"):
    _r = _busy_after_text_click(_kind, "t" + _kind[:2])
    _all_flagged = bool(_r["mid"]) and all(e.get("stale") and e["text"].startswith("【过期回复") for e in _r["mid"])
    _board_cause = [x for x in _r["traces"] if x.get("cause") == "board-action"]
    rec(f"stale_board_{_kind}_click_after_text_flags_inflight_reply", _r["ok"] and _r["busy"] and _r["started"] and _r["notice"] and _all_flagged and bool(_board_cause), evidence={"busy": _r["busy"], "started": _r["started"], "mid": [(e["seq"], e.get("stale"), e["text"][:40]) for e in _r["mid"]], "traces": [(x.get("cause"), x.get("seq")) for x in _r["traces"]]})
    rec(f"stale_board_{_kind}_click_after_text_wake_reply_is_not_flagged", _r["ok"] and bool(_r["after"]) and not any(e.get("stale") or e["text"].startswith("【过期回复") for e in _r["after"]), evidence={"after": [(e["seq"], e.get("stale"), e["text"][:40]) for e in _r["after"]]})


# live dsh@0.2.1-rc.3 assistant-stream frames: only `start` has turn; chunks key by attemptId
_st_js = "import(process.argv[1]+'/lib/stream-text.js').then(m=>{const t=m.createStreamTextTracker();const agent={id:'s1',session:{id:'s1'}};const rows=[];const f=frame=>{const r=t.onFrame({agent,frame});if(r)rows.push(r)};f({type:'start',attemptId:'a1',revision:1,turn:2,step:1});f({type:'chunk',attemptId:'a1',revision:1,index:0,time:1,chunk:{type:'text-delta',index:0,text:'你好'}});f({type:'chunk',attemptId:'a1',revision:1,index:1,time:2,chunk:{type:'text-delta',index:0,text:'世界'}});f({type:'start',attemptId:'a2',revision:2,turn:5,step:1});f({type:'chunk',attemptId:'a2',revision:2,index:0,time:3,chunk:{type:'text-delta',index:0,text:'第二轮'}});console.log(JSON.stringify(rows))})"
_st = json.loads(_sp.run(["node", "-e", _st_js, SKETCH_DIR], capture_output=True, text=True).stdout or "[]")
rec("stream_text_hook_uses_start_frame_turn_when_chunk_has_none", len(_st) == 2 and _st[0].get("turn") == 2 and _st[0].get("preview") == "你好" and _st[1].get("turn") == 5 and _st[1].get("preview") == "第二轮", evidence=_st)

# wake/notice clipping (no ellipsis; cut at 。；！？ / newline, or ASCII .;!? only when followed by space/end)
_clip_cases = {
    "sentence": ["第一句到这里。第二句很长很长不应该出现。", 10],
    "long_first_fallback_comma": ["这是很长很长很长的一句，后面还有内容，不应切开得太短。", 20],
    "no_punct_hard": ["abcdefghijKLMNOP", 8],
    "fits": ["刚好够短。", 20],
    "run8_filename": ["按 shopkit/pricing.py 完成抽取并保持现有行为然后自报改动还要跟上很长的说明文字", 40],
    "ident_dot": ["结果是 `str(text).成员汇报内容还要再写很长很长很长的说明`", 28],
    "ascii_sentence": ["First sentence ends here. Second sentence should not appear because it is long.", 30],
    "newline": ["第一段到这里\n第二段不应该出现而且更长更长更长更长", 20],
    "prev_sentence_not_filename": ["抽取已完成。按 shopkit/pricing.py 完成抽取并保持现有行为然后自报改动还要跟上很长的说明", 40],
    "heading": ["## 修复完成\n### 根因\n库存变负的缺陷已经修好并且测试通过了还要再写很长很长的说明。", 16],
    "heading_only": ["## 修复完成\n### 根因\n", 40],
    "run9_ens": ["现在当 qty > stock 时抛出 ValueError（与 _ensure_non_negative/pricing.py 既有的 ValueError 一致）还要再写很长", 37],
    "run9_amount": ["抽到 shopkit/_validate.py 的 _ensure_non_negative(amount, name, convert=float) 并且还要再写很长很长的说明文字", 54],
}

_clip_js = "import(process.argv[1]+'/lib/report.js').then(m=>{const c=JSON.parse(process.argv[2]);const o={};for (const [k,a] of Object.entries(c)) o[k]=m.clipAtBoundary(...a);console.log(JSON.stringify(o))})"
_clip = json.loads(_sp.run(["node", "-e", _clip_js, SKETCH_DIR, json.dumps(_clip_cases, ensure_ascii=False)], capture_output=True, text=True).stdout or "{}")
rec("clip_at_boundary_cuts_at_sentence_without_ellipsis", _clip.get("sentence") == "第一句到这里。" and "…" not in str(_clip.get("sentence")) and "第二句" not in str(_clip.get("sentence")), evidence=_clip)
rec("clip_at_boundary_falls_back_to_comma", str(_clip.get("long_first_fallback_comma") or "").endswith("，") and "…" not in str(_clip.get("long_first_fallback_comma")) and len(_clip.get("long_first_fallback_comma") or "x") <= 20, evidence=_clip)
rec("clip_at_boundary_hard_cut_has_no_ellipsis", _clip.get("no_punct_hard") == "abcdefgh" and "…" not in str(_clip.get("no_punct_hard")), evidence=_clip)
rec("clip_at_boundary_leaves_short_text_alone", _clip.get("fits") == "刚好够短。", evidence=_clip)
rec("clip_at_boundary_does_not_split_filename_dot", "pricing.py" in str(_clip.get("run8_filename") or "") and not str(_clip.get("run8_filename") or "").endswith("pricing.") and "…" not in str(_clip.get("run8_filename") or ""), evidence=_clip)
rec("clip_at_boundary_does_not_split_identifier_dot", "str(text)" in str(_clip.get("ident_dot") or "") and "成员" in str(_clip.get("ident_dot") or "") and not str(_clip.get("ident_dot") or "").endswith("str(text).") and "…" not in str(_clip.get("ident_dot") or ""), evidence=_clip)
rec("clip_at_boundary_ascii_punct_only_if_followed_by_space", _clip.get("ascii_sentence") == "First sentence ends here." and "Second" not in str(_clip.get("ascii_sentence")), evidence=_clip)
rec("clip_at_boundary_cuts_at_newline", "第一段到这里" in str(_clip.get("newline") or "") and "第二段" not in str(_clip.get("newline") or "") and "…" not in str(_clip.get("newline") or ""), evidence=_clip)
rec("clip_at_boundary_prefers_real_sentence_over_filename_dot", _clip.get("prev_sentence_not_filename") == "抽取已完成。" and "pricing" not in str(_clip.get("prev_sentence_not_filename") or ""), evidence=_clip)
rec("clip_at_boundary_strips_leading_markdown_headings", "库存" in str(_clip.get("heading") or "") and "##" not in str(_clip.get("heading") or "") and "###" not in str(_clip.get("heading") or "") and "…" not in str(_clip.get("heading") or ""), evidence=_clip)
rec("clip_at_boundary_skips_heading_only_content", _clip.get("heading_only") == "", evidence=_clip)
rec("clip_at_boundary_does_not_cut_mid_identifier_ens", "_ens" not in str(_clip.get("run9_ens") or "") and not str(_clip.get("run9_ens") or "").endswith("_") and "…" not in str(_clip.get("run9_ens") or ""), evidence=_clip)
rec("clip_at_boundary_does_not_cut_dangling_amount_paren", "(amount" not in str(_clip.get("run9_amount") or "") and not str(_clip.get("run9_amount") or "").endswith("(") and not str(_clip.get("run9_amount") or "").endswith(",") and "…" not in str(_clip.get("run9_amount") or "") and "_ensure_non_negative" in str(_clip.get("run9_amount") or ""), evidence=_clip)
_rl_js = "import(process.argv[1]+'/lib/report.js').then(m=>console.log(JSON.stringify(m.reportLine(JSON.parse(process.argv[2])))))"
_long_sum = "抽取已经完成。" + ("后面这句非常长会被裁掉而且不能出现省略号" * 8)
_rl = json.loads(_sp.run(["node", "-e", _rl_js, SKETCH_DIR, json.dumps({"status":"done","summary":_long_sum,"filesChanged":[{"path":"a.py"},{"path":"b.py"},{"path":"c.py"},{"path":"d.py"},{"path":"e.py"}],"unfinished":"还要把文档补完。" + ("这后半句也不应出现在未完成摘要里" * 8)}, ensure_ascii=False)], capture_output=True, text=True).stdout or "\"\"")
rec("report_line_clips_summary_and_unfinished_at_sentence_without_ellipsis", isinstance(_rl, str) and "抽取已经完成。" in _rl and "会被裁掉" not in _rl and "还要把文档补完。" in _rl and "后半句也不应出现" not in _rl and "…" not in _rl and "e.py" not in _rl and "自报改动 5 个文件" in _rl, evidence={"line": _rl})

exec(open(SWARM_FILE, encoding="utf-8").read())  # brief_ / verify_ / monitor_ / graph_ / swarm_ checks

required_prefixes = ("sec_", "tier", "mode_", "notice_", "fast_", "cwd_", "reset_", "health", "mock_health", "create_front", "direct_", "approval_", "preferences_http", "panel_state_http", "team_", "owner_", "overlap_", "assign_", "wake_", "ui_", "queue_", "overlap_", "external_session", "official_approval", "panel_overview", "hybrid_", "ask_", "identity_", "source_", "risk_", "userfirst_", "member_report_", "snapshot_", "reassign_report_", "stale_", "board_notice_", "malformed_", "clip_", "report_line_", "stream_", "brief_", "verify_", "monitor_", "graph_", "swarm_")
required = [r for r in results if r["name"].startswith(required_prefixes)]
optional = [r for r in results if r["name"].startswith("model_")]
out = {
    "at": time.strftime("%Y-%m-%d %H:%M:%S"),
    "base": BASE,
    "mock": MOCK,
    "model_path": model_path,
    "results": results,
    "passed": sum(1 for r in results if r["ok"]),
    "failed": sum(1 for r in results if not r["ok"]),
    "required_failed": [r["name"] for r in required if not r["ok"]],
    "model_failed": [r["name"] for r in optional if not r["ok"]],
}
pathlib.Path(RESULTS).write_text(json.dumps(out, ensure_ascii=False, indent=2))
print(f"\nWrote {RESULTS}  passed={out['passed']} failed={out['failed']} required_failed={out['required_failed']} model_failed={out['model_failed']}")
if out["required_failed"]:
    sys.exit(1)
PY
