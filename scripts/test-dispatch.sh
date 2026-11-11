#!/usr/bin/env bash
# Isolated dispatch-agent e2e for dsh-dispatch-board (DSH 0.2.1-rc.3).
# Independent DSH_HOME + profile + port 3085. Never touches 127.0.0.1:3083
# or /workspace/dsh-sandbox/dsh-home. No real / paid model keys.
# Starts a loopback mock OpenAI server; stops only the processes it starts.
set -euo pipefail

SKETCH_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SANDBOX="${DSH_SANDBOX:-/workspace/dsh-sandbox}"
export DSH_HOME="${DSH_HOME_DISPATCH:-$SANDBOX/dsh-home-dispatch}"
HOST="${DSH_HOST:-127.0.0.1}"
PORT="${DSH_PORT:-3085}"
MOCK_PORT="${MOCK_PORT:-3086}"
PROFILE="${DSH_PROFILE:-dispatch-agent}"

if [[ "$DSH_HOME" == "/workspace/dsh-sandbox/dsh-home" || "$PORT" == "3083" || "$MOCK_PORT" == "3083" ]]; then
  echo "test-dispatch: refusing to use DSH_HOME=$DSH_HOME PORT=$PORT (reserved for 3083)" >&2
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
  if [[ -n "$pid" && "$pid" != "273942" ]]; then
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
  if [[ -n "$pid" && "$pid" != "273942" ]]; then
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
trap cleanup EXIT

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
  if [[ "$OLD" != "273942" ]] && kill -0 "$OLD" 2>/dev/null; then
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
  if [[ "$OLD" != "273942" ]] && kill -0 "$OLD" 2>/dev/null; then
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
- id: dsh-dispatch-board
  config:
    holdRiskTools: true
    riskTools: [bash]
    riskPatterns: ['dsh-risk']
    holdMode: approval-seam
    holdTimeoutMs: 20000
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

# Optional: capture dump-config after overlay for evidence
"$DSH" --profile "$PROFILE" --dump-config --patch "$OVERLAY" >"$LOG_DIR/$PROFILE.dump-config.overlay.yml" 2>/dev/null || true

python3 - "$BASE" "$WORKDIR" "$RESULTS" "$MOCK" "$LOG_FILE" "$MOCK_LOG" <<'PY'
import json, sys, time, urllib.request, urllib.error, pathlib

BASE, WORKDIR, RESULTS, MOCK, LOG_FILE, MOCK_LOG = sys.argv[1:7]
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


def http(method, url, body=None, timeout=30):
    data = None if body is None else json.dumps(body).encode()
    req = urllib.request.Request(url, data=data, method=method)
    if body is not None:
        req.add_header("content-type", "application/json")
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


# --- health ---
st, health = http("GET", f"{BASE}/dispatch-board/api/health")
rec("health", st == 200 and health.get("ok"), evidence=health)
st, mhealth = http("GET", f"{MOCK}/health")
rec("mock_health", st == 200 and mhealth.get("ok"), evidence=mhealth)

# --- create dispatcher session ---
st, front = dispatch("create_front", cwd=str(WORKDIR / "front"))
front_ok = st == 200 and front.get("ok") and front.get("created", {}).get("sessionId")
front_id = (front.get("created") or {}).get("sessionId")
if front_id:
    ACTOR = front_id
rec("create_front", front_ok, evidence={"status": st, "preset": (front.get("created") or {}).get("agentPreset"), "sessionId": front_id, "selected": front.get("selected"), "error": front.get("error")})

model_path = {"attempted": False, "ok": False, "reason": None}
direct_ok = False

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
        st, _ = dispatch("prompt", sessionId=front_id, text=f"请向任务 {tid} 插话：先补一个测试再继续")
        noted = wait_until("note", lambda: next((t for t in live_tasks() if t["id"] == tid and str(t.get("lastSummary") or "").startswith("note:")), None), timeout=30)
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
    cwd=str(WORKDIR / "worker-direct"),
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
    st_sc, added = dispatch("scope_add", actor=front_id, sessions=[appr_session], confirm=True)
    rec("approval_scope_add", st_sc in (200, 409) or added.get("ok") or added.get("code") == "scope-conflict", evidence=added)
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

# ---------- teams + exclusive scope ----------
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
    "routing": {"defaultRole": "writer", "rules": [{"keywords": ["doc", "文档"], "role": "writer"}]},
    "enabled": True,
}, ensure_ascii=False, indent=2))

st, t1 = dispatch("team_create", actor=A, id="team-1", name="Team One", project=proj1, members=[
    {"role": "fixer", "preset": "dispatch-worker", "model": "dispatch-worker-strong", "provider": "dispatch-mock", "maxConcurrent": 1},
    {"role": "reviewer", "preset": "dispatch-worker", "model": "dispatch-worker-strong", "provider": "dispatch-mock", "maxConcurrent": 2},
], routing={"defaultRole": "fixer", "rules": [
    {"keywords": ["bug", "修复"], "role": "fixer"},
    {"keywords": ["review", "审查"], "role": "reviewer"},
]})
st, t2 = dispatch("team_create", actor=A, id="team-2", name="Team Two", project=proj2, members=[
    {"role": "coder", "preset": "dispatch-worker", "model": "dispatch-worker-strong", "provider": "dispatch-mock", "maxConcurrent": 1},
], routing={"defaultRole": "coder", "rules": []})
rec("team_create_two", t1.get("ok") and t2.get("ok"), evidence={"t1": (t1.get("team") or {}).get("id"), "t2": (t2.get("team") or {}).get("id")})

st, need = dispatch("scope_add", actor=A, teams=["team-1"], confirm=False)
rec("scope_add_needs_confirm", st == 400 and need.get("code") == "needs-confirm", evidence=need)

st, sc = dispatch("scope_add", actor=A, teams=["team-1"], confirm=True)
rec("scope_add_team1", sc.get("ok") and "team-1" in (sc.get("scope") or {}).get("teams", []), evidence=sc.get("scope"))

st, scd = dispatch("scope_add", actor=A, teams=["team-docs"], confirm=True)
st, listed_docs = dispatch("team_list", actor=A)
ids = [x.get("id") for x in (listed_docs.get("items") or [])]
rec("team_declared_json", scd.get("ok") and "team-docs" in ids, evidence=ids)

st, empty = dispatch("team_list", actor=B)
rec("team_list_empty_default", st == 200 and not (empty.get("items") or []), evidence=empty)

st, ext = http("POST", f"{BASE}/dispatch-board/api/test/session", {"cwd": ext_dir, "preset": "workspace-write"})
ext_id = (ext.get("created") or {}).get("sessionId")
rec("external_session", bool(ext_id), evidence={"sessionId": ext_id})

st, ts2 = dispatch("team_status", actor=A, teamId="team-2")
rec("scope_team2_status_denied", st == 403 and ts2.get("code") == "not-in-scope", evidence=ts2)
st, c2 = dispatch("create", actor=A, team="team-2", goal="team2 的工作")
rec("scope_team2_create_denied", st == 403 and c2.get("code") == "not-in-scope", evidence=c2)
st, xs = dispatch("status", actor=A, sessionId=ext_id)
rec("scope_external_status_denied", st == 403 and xs.get("code") == "not-in-scope", evidence=xs)
st, xn = dispatch("note", actor=A, sessionId=ext_id, note="hello")
rec("scope_external_note_denied", st == 403 and xn.get("code") == "not-in-scope", evidence=xn)
st, xc = dispatch("cancel", actor=A, sessionId=ext_id, reason="no")
rec("scope_external_cancel_denied", st == 403 and xc.get("code") == "not-in-scope", evidence=xc)

st, scb = dispatch("scope_add", actor=B, teams=["team-2"], confirm=True)
rec("scope_add_team2_for_b", scb.get("ok"), evidence=scb.get("scope"))

sse = subprocess.Popen(
    ["curl", "-Ns", "--max-time", "6", f"{BASE}/dispatch-board/events?actor={A}"],
    stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
)
time.sleep(0.2)
st, btask = dispatch("create", actor=B, team="team-2", goal="在 team2 修后端")
btid = (btask.get("task") or {}).get("id")
rec("team2_create_by_b", btask.get("ok") and bool(btid), evidence={"taskId": btid, "role": (btask.get("task") or {}).get("role")})
st, alist = dispatch("list", actor=A)
rec("scope_team2_list_hidden", st == 200 and all(t.get("id") != btid for t in (alist.get("items") or [])), evidence={"count": len(alist.get("items") or [])})
st, ast = dispatch("status", actor=A, taskId=btid)
rec("scope_team2_status_denied_task", st == 403 and ast.get("code") == "not-in-scope", evidence=ast)
st, an = dispatch("note", actor=A, taskId=btid, note="nope")
rec("scope_team2_note_denied", st == 403 and an.get("code") == "not-in-scope", evidence=an)
st, ac = dispatch("cancel", actor=A, taskId=btid, reason="nope")
rec("scope_team2_cancel_denied", st == 403 and ac.get("code") == "not-in-scope", evidence=ac)
sse_out, _ = sse.communicate(timeout=10)
sse_text = (sse_out or b"").decode("utf-8", "replace")
rec("scope_team2_sse_hidden", btid not in sse_text if btid else False, evidence={"mentioned": bool(btid) and btid in sse_text, "bytes": len(sse_text)})

# After adding the external session, A can manage it
st, no_confirm = dispatch("scope_add", actor=A, sessions=[ext_id], confirm=True)
rec("scope_add_external", no_confirm.get("ok") and ext_id in (no_confirm.get("scope") or {}).get("sessions", []), evidence=no_confirm.get("scope"))
st, xs2 = dispatch("status", actor=A, sessionId=ext_id)
rec("scope_external_status_ok", xs2.get("ok") is True or xs2.get("session") or xs2.get("code") != "not-in-scope", evidence={"ok": xs2.get("ok"), "source": xs2.get("source")})
st, xn2 = dispatch("note", actor=A, sessionId=ext_id, note="已纳管，请继续")
rec("scope_external_note_ok", xn2.get("ok") is True, evidence=xn2)

# Routing: bug -> fixer, review -> reviewer
st, bug = dispatch("create", actor=A, team="team-1", goal="修复 login 的 bug")
rec("route_bug_fixer", bug.get("ok") and (bug.get("task") or {}).get("role") == "fixer" and not bug.get("queued"), evidence={"role": (bug.get("task") or {}).get("role"), "status": (bug.get("task") or {}).get("status")})
bug_id = (bug.get("task") or {}).get("id")
st, rev = dispatch("create", actor=A, team="team-1", goal="请 review 这段改动")
rec("route_review_reviewer", rev.get("ok") and (rev.get("task") or {}).get("role") == "reviewer", evidence={"role": (rev.get("task") or {}).get("role")})

# maxConcurrent=1: switch fixer to resident so the holder session stays
# live (ephemeral children can finish a mock turn before the next create).
st, upd = dispatch("team_update", actor=A, teamId="team-1", members=[
    {"role": "fixer", "preset": "dispatch-worker", "model": "dispatch-worker-strong", "provider": "dispatch-mock", "maxConcurrent": 1, "mode": "resident"},
    {"role": "reviewer", "preset": "dispatch-worker", "model": "dispatch-worker-strong", "provider": "dispatch-mock", "maxConcurrent": 2, "mode": "ephemeral"},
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

# Cross-team reassign: A does not have team-2, should fail; after A cannot add team-2 (B owns it) until B removes
st, cross_fail = dispatch("reassign", actor=A, taskId=bug2_id or bug_id, team="team-2", note="跨到 team2")
rec("reassign_cross_out_of_scope", cross_fail.get("code") == "not-in-scope", evidence=cross_fail)
st, steal = dispatch("scope_add", actor=A, teams=["team-2"], confirm=True)
rec("overlap_add_rejected", st == 409 and steal.get("code") == "scope-conflict" and any(c.get("owner") == B for c in (steal.get("conflicts") or [])), evidence=steal.get("conflicts") or steal)
st, rm = dispatch("scope_remove", actor=B, teams=["team-2"])
rec("scope_remove_team2", rm.get("ok") and "team-2" not in (rm.get("scope") or {}).get("teams", []), evidence=rm.get("scope"))
st, add2 = dispatch("scope_add", actor=A, teams=["team-2"], confirm=True)
rec("overlap_transfer_ok", add2.get("ok") and "team-2" in (add2.get("scope") or {}).get("teams", []), evidence=add2)
target = bug2_id or bug_id
st, cross_ok = dispatch("reassign", actor=A, taskId=target, team="team-2", role="coder", note="范围内跨团队改派")
rec("reassign_cross_in_scope", cross_ok.get("ok") and (cross_ok.get("task") or {}).get("teamId") == "team-2", evidence={"team": (cross_ok.get("task") or {}).get("teamId"), "role": (cross_ok.get("task") or {}).get("role"), "chain": (cross_ok.get("task") or {}).get("reassignChain")})

# Project contains session conflict: A has no claim on ext_dir after... A scoped the session ext_id under ext_dir.
# B adding project ext_dir should conflict with A's session.
st, proj_conflict = dispatch("scope_add", actor=B, projects=[ext_dir], confirm=True)
rec("overlap_project_contains_session", st == 409 and proj_conflict.get("code") == "scope-conflict" and any(c.get("owner") == A for c in (proj_conflict.get("conflicts") or [])), evidence=proj_conflict.get("conflicts") or proj_conflict)

# Concurrent add of a fresh team: only one succeeds
st, t3 = dispatch("team_create", actor=A, id="team-3", name="Team Three", project=str((WORKDIR / "proj-team3").resolve()), members=[
    {"role": "solo", "preset": "dispatch-worker", "maxConcurrent": 1},
], routing={"defaultRole": "solo", "rules": []})
(WORKDIR / "proj-team3").mkdir(exist_ok=True)
rec("team_create_three", t3.get("ok"), evidence=t3.get("team"))
conc = {}
def add_a():
    conc["A"] = dispatch("scope_add", actor=A, teams=["team-3"], confirm=True)
def add_b():
    conc["B"] = dispatch("scope_add", actor=B, teams=["team-3"], confirm=True)
th1 = threading.Thread(target=add_a); th2 = threading.Thread(target=add_b)
th1.start(); th2.start(); th1.join(); th2.join()
resA = conc.get("A") or (None, {})
resB = conc.get("B") or (None, {})
# dispatch returns (st, data)
okA = (resA[1] or {}).get("ok") is True
okB = (resB[1] or {}).get("ok") is True
conflictA = (resA[1] or {}).get("code") == "scope-conflict"
conflictB = (resB[1] or {}).get("code") == "scope-conflict"
rec("overlap_concurrent_add", (okA ^ okB) and (conflictA or conflictB), evidence={"A": resA[1], "B": resB[1]})

# Out-of-scope approvals follow official flow (danger-full-access / never)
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

st, ov = http("GET", f"{BASE}/dispatch-board/api/overview")
rec("panel_overview", st == 200 and isinstance((ov or {}).get("dispatchers"), list), evidence={"dispatchers": len((ov or {}).get("dispatchers") or [])})

# ---------- session-only workers (ephemeral + resident) ----------
hy_dir = str((WORKDIR / "proj-hybrid").resolve()); os.makedirs(hy_dir, exist_ok=True)
st, fh1 = dispatch("create_front", cwd=str(WORKDIR / "front-h1"))
H1 = (fh1.get("created") or {}).get("sessionId")
st, fh2 = dispatch("create_front", cwd=str(WORKDIR / "front-h2"))
H2 = (fh2.get("created") or {}).get("sessionId")
rec("hybrid_fronts", bool(H1 and H2), evidence={"H1": H1, "H2": H2})

st, hteam = dispatch("team_create", actor=H1, id="team-hybrid", name="Hybrid", project=hy_dir, members=[
    {"role": "ephemeral-dev", "preset": "dispatch-worker", "model": "dispatch-worker-strong", "provider": "dispatch-mock", "maxConcurrent": 1, "mode": "ephemeral"},
    {"role": "resident-dev", "preset": "dispatch-worker", "model": "dispatch-worker-strong", "provider": "dispatch-mock", "maxConcurrent": 1, "mode": "resident"},
    {"role": "ephemeral-extra", "preset": "dispatch-worker", "model": "dispatch-worker-strong", "provider": "dispatch-mock", "maxConcurrent": 2, "mode": "ephemeral"},
], routing={"defaultRole": "ephemeral-dev", "rules": [
    {"keywords": ["resident", "常驻"], "role": "resident-dev"},
    {"keywords": ["extra"], "role": "ephemeral-extra"},
]})
rec("hybrid_team_create", hteam.get("ok") and any(m.get("mode") == "ephemeral" for m in ((hteam.get("team") or {}).get("members") or [])), evidence=(hteam.get("team") or {}).get("members"))
st, hsc = dispatch("scope_add", actor=H1, teams=["team-hybrid"], confirm=True)
rec("hybrid_scope_h1", hsc.get("ok"), evidence=hsc.get("scope"))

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
pwd_dir = str((WORKDIR / "proj-hybrid-cwd").resolve()); os.makedirs(pwd_dir, exist_ok=True)
st, pwdt = dispatch("create", actor=H1, team="team-hybrid", role="ephemeral-extra", goal="检查工作目录", prompt="请运行 pwd 并输出工作目录。", cwd=pwd_dir, sourceSessionId=H1)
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
st, eph_risk = dispatch("create", actor=H1, team="team-hybrid", role="ephemeral-extra", goal="短工审批", prompt="请运行 echo dsh-risk-hybrid-eph。", cwd=hy_dir, sourceSessionId=H1)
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
    {"role": "runner", "preset": "dispatch-worker", "model": "dispatch-worker-strong", "provider": "dispatch-mock", "maxConcurrent": 2, "mode": "ephemeral"},
], routing={"defaultRole": "runner", "rules": []})
st, scs = dispatch("scope_add", actor=HS, teams=["team-slots"], confirm=True)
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

# needs-takeover: new ephemeral, mark H1 offline, H2 continues after scope transfer
st, tk = dispatch("create", actor=H1, team="team-hybrid", role="ephemeral-dev", goal="待接管的 ephemeral 任务", prompt="请等待接管。", cwd=hy_dir, sourceSessionId=H1)
tkt = tk.get("task") or {}
st, off = dispatch("dispatcher_offline", sessionId=H1)
st, tst = dispatch("status", actor=H1, taskId=tkt.get("id"))
marked = (tst.get("task") or {})
rec("hybrid_needs_takeover", marked.get("needsTakeover") is True or marked.get("status") == "needs-takeover", evidence={"offline": off, "status": marked.get("status"), "flag": marked.get("needsTakeover"), "summary": marked.get("lastSummary")})
st, rm = dispatch("scope_remove", actor=H1, teams=["team-hybrid"])
st, addh2 = dispatch("scope_add", actor=H2, teams=["team-hybrid"], confirm=True)
rec("hybrid_scope_transfer_h2", addh2.get("ok"), evidence=addh2.get("scope"))
st, take = dispatch("takeover", actor=H2, taskId=tkt.get("id"), note="新调度员接管")
tt = take.get("task") or {}
rec("hybrid_takeover", take.get("ok") and tt.get("parentSessionId") == H2 and not tt.get("needsTakeover") and tt.get("status") in ("running", "queued") and tt.get("backend") == "session", evidence={"parent": tt.get("parentSessionId"), "backend": tt.get("backend"), "mode": tt.get("workerMode"), "status": tt.get("status"), "error": take.get("error"), "chain": tt.get("reassignChain")})
if tt.get("id"):
    dispatch("cancel", actor=H2, taskId=tt.get("id"), reason="takeover done")

# out of scope still denied (H1 no longer has the team)
st, denied = dispatch("note", actor=H1, taskId=tt.get("id") or tkt.get("id"), note="范围外插话")
rec("hybrid_out_of_scope_denied", denied.get("code") == "not-in-scope" or st == 403, evidence=denied)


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
    and (p1.get("askOverride") or {}).get("apply") is False,
    evidence={"id": unrel_id, "p0": p0, "p1": p1, "created": unrelated})

# ---------- 2) team approvalPolicy (tighten only) ----------
pol_dir = str((WORKDIR / "proj-policy").resolve()); os.makedirs(pol_dir, exist_ok=True)
st, fp = dispatch("create_front", cwd=str(WORKDIR / "front-policy"))
P = (fp.get("created") or {}).get("sessionId")
st, tpa = dispatch("team_create", actor=P, id="team-pol-a", name="Policy A", project=pol_dir, members=[
    {"role": "runner", "preset": "dispatch-worker", "model": "dispatch-worker-strong", "provider": "dispatch-mock", "maxConcurrent": 1, "mode": "resident"},
], routing={"defaultRole": "runner", "rules": []}, approvalPolicy={"riskPatterns": ["dsh-team-a-hold"], "holdTimeoutMs": 800})
st, tpb = dispatch("team_create", actor=P, id="team-pol-b", name="Policy B", project=pol_dir, members=[
    {"role": "runner", "preset": "dispatch-worker", "model": "dispatch-worker-strong", "provider": "dispatch-mock", "maxConcurrent": 1, "mode": "resident"},
], routing={"defaultRole": "runner", "rules": []}, approvalPolicy={"holdTimeoutMs": 3000})
st, scp = dispatch("scope_add", actor=P, teams=["team-pol-a", "team-pol-b"], confirm=True)
rec("team_policy_setup", tpa.get("ok") and tpb.get("ok") and scp.get("ok") and bool(P), evidence={"P": P, "a": tpa.get("team"), "b": tpb.get("error") or (tpb.get("team") or {}).get("id")})

st, ta = dispatch("create", actor=P, team="team-pol-a", role="runner", goal="policy A hold", prompt="echo check", cwd=pol_dir, sourceSessionId=P)
st, tb = dispatch("create", actor=P, team="team-pol-b", role="runner", goal="policy B allow", prompt="echo check", cwd=pol_dir, sourceSessionId=P)
wa = (ta.get("task") or {}).get("workerSessionId") or (ta.get("task") or {}).get("executionId")
wb = (tb.get("task") or {}).get("workerSessionId") or (tb.get("task") or {}).get("executionId")

held_a = {"status": None, "data": None}
def run_hold_a():
    st, data = http("POST", f"{BASE}/dispatch-board/api/test/tool", {
        "sessionId": wa,
        "name": "bash",
        "arguments": {"command": "echo dsh-team-a-hold", "description": "team A extra pattern"},
    }, timeout=20)
    held_a["status"] = st
    held_a["data"] = data
if wa:
    th_a = threading.Thread(target=run_hold_a, daemon=True)
    th_a.start()
    pending_a = wait_until(
        "team A hold",
        lambda: next((i for i in (http("GET", f"{BASE}/dispatch-board/api/approvals?actor={P}")[1].get("items") or []) if i.get("sessionId") == wa), None),
        timeout=12,
    )
else:
    pending_a = None
    th_a = None
rec("team_policy_hold_a", bool(pending_a), evidence={"pending": pending_a, "task": ta.get("error") or (ta.get("task") or {}).get("id"), "worker": wa})

# same command on team B should run (global pattern is dsh-risk, B did not add team-a-hold)
st, tool_b = (None, {})
if wb:
    st, tool_b = http("POST", f"{BASE}/dispatch-board/api/test/tool", {
        "sessionId": wb,
        "name": "bash",
        "arguments": {"command": "echo dsh-team-a-hold", "description": "team B should allow"},
    }, timeout=15)
qb = http("GET", f"{BASE}/dispatch-board/api/approvals?actor={P}")[1].get("items") or []
in_b = any(i.get("sessionId") == wb for i in qb)
blob_b = json.dumps(tool_b, ensure_ascii=False)
rec("team_policy_allow_b", (not in_b) and st == 200 and "dsh-team-a-hold" in blob_b, evidence={"status": st, "queued": in_b, "data": tool_b})

# timeouts are independent: hold a global-pattern command on both and compare timeoutMs
held_bt = {"status": None, "data": None}
def run_hold_bt():
    st, data = http("POST", f"{BASE}/dispatch-board/api/test/tool", {
        "sessionId": wb,
        "name": "bash",
        "arguments": {"command": "echo dsh-risk-timeout-b", "description": "team B timeout"},
    }, timeout=20)
    held_bt["status"] = st
    held_bt["data"] = data
pending_bt = None
th_bt = None
if wb:
    th_bt = threading.Thread(target=run_hold_bt, daemon=True)
    th_bt.start()
    pending_bt = wait_until(
        "team B timeout hold",
        lambda: next((i for i in (http("GET", f"{BASE}/dispatch-board/api/approvals?actor={P}")[1].get("items") or []) if i.get("sessionId") == wb), None),
        timeout=12,
    )
timeout_a = (pending_a or {}).get("timeoutMs")
timeout_b = (pending_bt or {}).get("timeoutMs")
rec("team_policy_timeouts", timeout_a == 800 and timeout_b == 3000, evidence={"a": pending_a, "b": pending_bt})
# settle holds so workers are not stuck
if pending_a:
    dispatch("decide_approval", actor=P, approvalId=pending_a["id"], allow=False)
    if th_a: th_a.join(timeout=8)
if pending_bt:
    dispatch("decide_approval", actor=P, approvalId=pending_bt["id"], allow=False)
    if th_bt: th_bt.join(timeout=8)
if (ta.get("task") or {}).get("id"):
    dispatch("cancel", actor=P, taskId=ta["task"]["id"], reason="policy test")
if (tb.get("task") or {}).get("id"):
    dispatch("cancel", actor=P, taskId=tb["task"]["id"], reason="policy test")

st, loose = dispatch("team_update", actor=P, id="team-pol-a", approvalPolicy={"holdTimeoutMs": 999999})
st2, loose2 = dispatch("team_update", actor=P, id="team-pol-b", approvalPolicy={"riskTools": ["python"], "holdRiskTools": False})
rec("team_policy_loosen_rejected",
    (st == 400 and loose.get("code") == "policy-loosen") and (st2 == 400 and loose2.get("code") == "policy-loosen"),
    evidence={"timeout": loose, "tools": loose2})

# ---------- 3) fixed dispatcher identity ----------
st, fi1 = dispatch("create_front", cwd=str(WORKDIR / "front-ident-1"))
st, fi2 = dispatch("create_front", cwd=str(WORKDIR / "front-ident-2"))
I1 = (fi1.get("created") or {}).get("sessionId")
I2 = (fi2.get("created") or {}).get("sessionId")
st, b1 = dispatch("bind", actor=I1, sessionId=I1, dispatcherId="alice")
ident_dir = str((WORKDIR / "proj-ident").resolve()); os.makedirs(ident_dir, exist_ok=True)
st, ident_team = dispatch("team_create", actor=I1, id="team-ident", name="Ident", project=ident_dir, members=[
    {"role": "runner", "preset": "dispatch-worker", "maxConcurrent": 1, "mode": "resident"},
], routing={"defaultRole": "runner", "rules": []})
st, sc_alice = dispatch("scope_add", actor=I1, teams=["team-ident"], confirm=True)
st, listed_alice = dispatch("scope_list", actor=I1)
rec("identity_bind",
    b1.get("ok") and b1.get("dispatcherId") == "alice" and ident_team.get("ok")
    and "team-ident" in ((sc_alice.get("scope") or listed_alice.get("scope") or {}).get("teams") or []),
    evidence={"bind": b1, "team": ident_team.get("error") or (ident_team.get("team") or {}).get("id"), "scope": sc_alice, "list": listed_alice, "I1": I1})

st, b2 = dispatch("bind", actor=I2, sessionId=I2, dispatcherId="alice")
rec("identity_duplicate_online", st == 409 and b2.get("code") == "dispatcher-online" and b2.get("sessionId") == I1, evidence=b2)

st, off_i1 = dispatch("dispatcher_offline", sessionId=I1)
st, b2b = dispatch("bind", actor=I2, sessionId=I2, dispatcherId="alice")
st, scope_i2 = dispatch("scope_list", actor=I2)
rec("identity_takeover",
    b2b.get("ok") and b2b.get("takeover") is True and b2b.get("dispatcherId") == "alice"
    and "team-ident" in ((scope_i2.get("scope") or {}).get("teams") or [])
    and scope_i2.get("dispatcherId") == "alice",
    evidence={"offline": off_i1, "bind": b2b, "scope": scope_i2})

st, mig = dispatch("import_legacy_scope", sessionId="legacy-sess-1", scope={"teams": ["team-pol-b"]})
st, mid = dispatch("identity_status", sessionId="legacy-sess-1")
rec("identity_migrate",
    mig.get("ok") and mid.get("dispatcherId") == "legacy-sess-1"
    and mid.get("migratedFrom") == "legacy-sess-1"
    and "team-pol-b" in ((mid.get("scope") or {}).get("teams") or []),
    evidence={"import": mig, "status": mid})

# ---------- 4) file team source, overlay, blocked mask ----------
src_dir = str((WORKDIR / "proj-file-src").resolve()); os.makedirs(src_dir, exist_ok=True)
declared_src = pathlib.Path(health["dataDir"]) / "declared" / "teams" / "src.json"
file_body = json.dumps({
    "id": "team-file-src",
    "name": "File Source Original",
    "project": src_dir,
    "members": [{"role": "scribe", "preset": "dispatch-worker", "model": "dispatch-worker-strong", "provider": "dispatch-mock", "maxConcurrent": 1, "mode": "resident"}],
    "routing": {"defaultRole": "scribe", "rules": []},
    "enabled": True,
}, ensure_ascii=False, indent=2)
declared_src.write_text(file_body)
st, reloaded = dispatch("reload_declared")
st, scf = dispatch("scope_add", actor=I2, teams=["team-file-src"], confirm=True)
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

st, deleted = dispatch("team_delete", actor=I2, id="team-file-src", confirm=True)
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

required_prefixes = ("health", "mock_health", "create_front", "direct_", "approval_", "preferences_http", "panel_state_http", "team_", "scope_", "route_", "queue_", "overlap_", "external_session", "official_approval", "panel_overview", "hybrid_", "ask_", "team_policy_", "identity_", "source_")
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
