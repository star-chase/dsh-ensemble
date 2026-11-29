#!/usr/bin/env bash
# Isolated approval-hold tests for dsh-ensemble.
# Uses a separate DSH_HOME + profile + port. Never touches 127.0.0.1:3083
# or the reserved live DSH_HOME (sibling ../dsh-sandbox/dsh-home).
# No real model API keys, no paid model calls. Stops only the processes it starts.
set -euo pipefail

SKETCH_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# Default sandbox is a sibling of this repo (`../dsh-sandbox`). Override with DSH_SANDBOX.
SANDBOX="${DSH_SANDBOX:-$SKETCH_DIR/../dsh-sandbox}"
if [[ -d "$SANDBOX" ]]; then SANDBOX="$(cd "$SANDBOX" && pwd)"; fi
# shellcheck source=scripts/_kill-safety.sh
source "$SKETCH_DIR/scripts/_kill-safety.sh"
export DSH_HOME="${DSH_HOME_APPROVAL:-$SANDBOX/dsh-home-approval}"
HOST="${DSH_HOST:-127.0.0.1}"
PORT="${DSH_PORT:-3084}"
PROFILE="${DSH_PROFILE:-dispatch-approval}"
# Safety: refuse to use the 3083 isolation home or port.
if [[ "$(basename "$DSH_HOME")" == "dsh-home" || "$PORT" == "3083" ]]; then
  echo "test-approval: refusing to use DSH_HOME=$DSH_HOME PORT=$PORT (reserved live home / port 3083)" >&2
  exit 2
fi
if [[ "$HOST" != "127.0.0.1" && "$HOST" != "::1" ]]; then
  echo "test-approval: loopback only" >&2
  exit 1
fi

unset DEEPSEEK_API_KEY OPENAI_API_KEY ANTHROPIC_API_KEY DASHSCOPE_API_KEY || true
export PATH="$SANDBOX/node_modules/.bin:$PATH"
DSH="$SANDBOX/node_modules/.bin/dsh"
LOG_DIR="$DSH_HOME/logs"
PID_FILE="$DSH_HOME/dispatch-approval.pid"
LOG_FILE="$LOG_DIR/dispatch-approval.web.log"
WORKDIR="$SANDBOX/sessions-scratch-approval"
BASE="http://$HOST:$PORT"
RESULTS="${APPROVAL_TEST_RESULTS:-$LOG_DIR/approval-test-results.json}"

mkdir -p "$DSH_HOME" "$LOG_DIR" "$WORKDIR"

STARTED_PID=""
cleanup() {
  local pid="${STARTED_PID:-}"
  if [[ -z "$pid" && -f "$PID_FILE" ]]; then pid=$(cat "$PID_FILE"); fi
  if [[ -n "$pid" ]] && ! pid_is_reserved "$pid"; then
    if kill -0 "$pid" 2>/dev/null; then
      local cmd
      cmd=$(ps -p "$pid" -o args= || true)
      if [[ "$cmd" == *"--port $PORT"* || "$cmd" == *"dispatch-approval"* ]]; then
        echo "test-approval: stopping pid=$pid (port $PORT)"
        kill "$pid" 2>/dev/null || true
        sleep 0.5
        kill -9 "$pid" 2>/dev/null || true
      else
        echo "test-approval: refusing to kill pid=$pid (cmdline mismatch)" >&2
      fi
    fi
  fi
}
trap cleanup EXIT

if [[ ! -x "$DSH" ]]; then
  echo "test-approval: missing $DSH — run scripts/dev-up.sh first (or npm install @deepseek-ai/dsh@0.2.2-rc.5 under $SANDBOX)" >&2
  exit 1
fi

if [[ ! -f "$DSH_HOME/profiles/$PROFILE/package.json" ]]; then
  echo "test-approval: creating profile $PROFILE from web template"
  "$DSH" --profile "$PROFILE" --from-default-profile web --dump-config >"$LOG_DIR/$PROFILE.dump-config.yml"
fi

echo "test-approval: plugin add $SKETCH_DIR"
"$DSH" plugin --profile "$PROFILE" add "$SKETCH_DIR"

# Stop a previous approval-test instance on this pid file only.
if [[ -f "$PID_FILE" ]]; then
  OLD=$(cat "$PID_FILE")
  if ! pid_is_reserved "$OLD" && kill -0 "$OLD" 2>/dev/null; then
    cmd=$(ps -p "$OLD" -o args= || true)
    if [[ "$cmd" == *"--port $PORT"* ]]; then
      echo "test-approval: replacing previous pid=$OLD"
      kill "$OLD" 2>/dev/null || true
      sleep 0.6
      kill -9 "$OLD" 2>/dev/null || true
    fi
  fi
fi

# Overlay: enable hold in this profile only (does not change the sketch's default patch).
OVERLAY="$LOG_DIR/approval-hold.overlay.yml"
cat >"$OVERLAY" <<'YAML'
- id: dsh-ensemble
  config:
    holdRiskTools: true
    riskTools: [bash]
    riskPatterns: ['dsh-risk']
    holdMode: approval-seam
    holdTimeoutMs: 8000
    testRoutes: true   # this script drives /api/test/*; off by default
YAML

echo "test-approval: starting $PROFILE on $HOST:$PORT"
: >"$LOG_FILE"
nohup "$DSH" --profile "$PROFILE" --patch "$OVERLAY" --no-open --host "$HOST" --port "$PORT" \
  >"$LOG_FILE" 2>&1 &
STARTED_PID=$!
echo "$STARTED_PID" >"$PID_FILE"
# wait for listen
ok=0
for i in $(seq 1 50); do
  if curl -sf "$BASE/dispatch-board/api/health" >/dev/null 2>&1; then ok=1; break; fi
  sleep 0.2
done
if [[ "$ok" != 1 ]]; then
  echo "test-approval: server failed to start; log:" >&2
  cat "$LOG_FILE" >&2 || true
  exit 1
fi
echo "test-approval: up pid=$STARTED_PID  $(curl -sS "$BASE/dispatch-board/api/health")"

PAIR_CODE=$(grep -o 'pair=[A-Za-z0-9_-]*' "$LOG_FILE" | head -1 | cut -d= -f2 || true)
export PAIR_CODE
python3 - "$BASE" "$WORKDIR" "$RESULTS" <<'PY'
import json, sys, time, urllib.request, subprocess, pathlib
BASE, WORKDIR, RESULTS = sys.argv[1], pathlib.Path(sys.argv[2]), sys.argv[3]
WORKDIR.mkdir(parents=True, exist_ok=True)
results=[]

import os
TOKEN=None  # user token: memory only (exchanged from the one-time pairing code in the DSH stdout log)

def http(method, path, body=None, timeout=30):
    data=None if body is None else json.dumps(body).encode()
    req=urllib.request.Request(BASE+path, data=data, method=method)
    if data is not None: req.add_header('content-type','application/json')
    if TOKEN: req.add_header('X-Board-User-Token', TOKEN)
    with urllib.request.urlopen(req, timeout=timeout) as res:
        return json.loads(res.read().decode() or 'null')

_pr=urllib.request.Request(BASE+'/dispatch-board/api/pair', data=json.dumps({'code': os.environ.pop('PAIR_CODE','')}).encode(), method='POST', headers={'content-type':'application/json'})
TOKEN=json.loads(urllib.request.urlopen(_pr, timeout=10).read().decode()).get('token')

def create(preset, holdMode='approval-seam', holdTimeoutMs=8000):
    body=http('POST','/dispatch-board/api/test/session',{
        'cwd':str(WORKDIR),'preset':preset,'holdMode':holdMode,
        'holdTimeoutMs':holdTimeoutMs,'holdRiskTools':True
    })
    assert body.get('ok'), body
    return body

def start_tool(sessionId, arguments, holdMode=None, holdTimeoutMs=None, timeout=25):
    payload={'sessionId':sessionId,'name':'bash','arguments':arguments,'holdRiskTools':True}
    if holdMode: payload['holdMode']=holdMode
    if holdTimeoutMs: payload['holdTimeoutMs']=holdTimeoutMs
    out=f'/tmp/dsh-appr-tool-{time.time_ns()}.json'
    proc=subprocess.Popen(['curl','-sS','--max-time',str(timeout),'-X','POST',
        BASE+'/dispatch-board/api/test/tool','-H','content-type: application/json','-H','X-Board-User-Token: '+TOKEN,
        '-d',json.dumps(payload),'-o',out], text=True)
    return proc, out

def wait_pending(timeout=8):
    deadline=time.time()+timeout
    while time.time()<deadline:
        items=http('GET','/dispatch-board/api/approvals').get('items') or []
        if items: return items[0]
        time.sleep(0.1)
    return None

def rec(name, ok, evidence):
    results.append({'name':name,'ok':bool(ok),'evidence':evidence})
    print(('PASS' if ok else 'FAIL'), name)
    print(' ', json.dumps(evidence, default=str)[:900])

# A1 approve
marker=WORKDIR/'approved-marker.txt'
if marker.exists(): marker.unlink()
s=create('workspace-write')
sid=s['created']['sessionId']
proc,out=start_tool(sid, {'description':'Write harmless risk marker','command':f"echo dsh-risk-hold > '{marker}' && echo WROTE"})
item=wait_pending()
assert item, 'A1: no pending approval'
dec=http('POST',f"/dispatch-board/api/approvals/{item['id']}/approve")
proc.wait(timeout=15)
tool=json.loads(pathlib.Path(out).read_text() or '{}')
rec('A1 approve workspace-write seam', marker.exists() and tool.get('result',{}).get('isError') is False,
    {'id':item['id'],'source':item.get('source'),'dec':dec,'stdout':tool.get('result',{}).get('value',{}).get('stdout'),
     'sandbox':tool.get('result',{}).get('value',{}).get('sandbox'),'elapsedMs':tool.get('elapsedMs')})

# A2 reject
rej=WORKDIR/'rejected-marker.txt'
if rej.exists(): rej.unlink()
s=create('workspace-write')
sid=s['created']['sessionId']
proc,out=start_tool(sid, {'description':'Should be rejected','command':f"echo dsh-risk-hold > '{rej}' && echo WROTE"})
item=wait_pending()
dec=http('POST',f"/dispatch-board/api/approvals/{item['id']}/reject")
proc.wait(timeout=15)
tool=json.loads(pathlib.Path(out).read_text() or '{}')
rec('A2 reject workspace-write seam', (not rej.exists()) and tool.get('result',{}).get('isError') is True,
    {'dec':dec,'exists':rej.exists(),'content':tool.get('result',{}).get('content'),'elapsedMs':tool.get('elapsedMs')})

# B never + seam: auto-reject, no queue
s=create('danger-full-access','approval-seam',8000)
sid=s['created']['sessionId']
t0=time.time()
tool=http('POST','/dispatch-board/api/test/tool',{
    'sessionId':sid,'name':'bash','holdMode':'approval-seam','holdRiskTools':True,
    'arguments':{'description':'Risk under never','command':'echo dsh-risk-hold NEVER'}
}, timeout=12)
pending=http('GET','/dispatch-board/api/approvals').get('items') or []
rec('B never+seam auto-reject', tool.get('result',{}).get('isError') is True and pending==[] and (time.time()-t0)<8,
    {'elapsedMs':tool.get('elapsedMs'),'content':tool.get('result',{}).get('content'),
     'policy':tool.get('policy'),'preset':tool.get('preset'),'pending':pending})

# C bypass + never, approve
okfile=WORKDIR/'bypass-ok.txt'
if okfile.exists(): okfile.unlink()
s=create('danger-full-access','pre-execute-bypass',10000)
sid=s['created']['sessionId']
proc,out=start_tool(sid, {'description':'Bypass hold','command':f"echo dsh-risk-hold > '{okfile}' && echo BYPASS_OK"}, holdMode='pre-execute-bypass')
item=wait_pending()
dec=http('POST',f"/dispatch-board/api/approvals/{item['id']}/approve") if item else None
if item: proc.wait(timeout=15)
else: proc.kill()
tool=json.loads(pathlib.Path(out).read_text() or '{}') if item else {}
rec('C bypass+never approve', bool(item and item.get('source')=='pre-execute-bypass' and okfile.exists() and tool.get('result',{}).get('isError') is False),
    {'source':item and item.get('source'),'dec':dec,'exists':okfile.exists(),
     'stdout':tool.get('result',{}).get('value',{}).get('stdout'),'policy':tool.get('policy')})

# D official escalation under workspace-write
tmp_esc=pathlib.Path('/tmp/dsh-approval-harmless-ask.txt')
if tmp_esc.exists(): tmp_esc.unlink()
s=create('workspace-write')
sid=s['created']['sessionId']
proc,out=start_tool(sid, {
    'description':'Touch tmp via official escalation',
    'command':f"touch '{tmp_esc}' && echo ESC_OK",
    'sandbox_permissions':'danger-full-access',
    'justification':'isolation test of official sandbox escalation, harmless touch'
})
item=wait_pending()
dec=http('POST',f"/dispatch-board/api/approvals/{item['id']}/approve") if item else None
if item: proc.wait(timeout=15)
else: proc.kill()
tool=json.loads(pathlib.Path(out).read_text() or '{}') if item else {}
rec('D official escalation ask+approve', bool(item and item.get('source')=='approval-seam' and tmp_esc.exists() and tool.get('result',{}).get('isError') is False),
    {'reason':item and item.get('reason'),'source':item and item.get('source'),'exists':tmp_esc.exists(),
     'sandbox':tool.get('result',{}).get('value',{}).get('sandbox'),
     'stdout':tool.get('result',{}).get('value',{}).get('stdout')})

# E danger-full-access: same-mode escalation is a no-ask
tmp_esc2=pathlib.Path('/tmp/dsh-approval-harmless-never.txt')
if tmp_esc2.exists(): tmp_esc2.unlink()
s=create('danger-full-access')
sid=s['created']['sessionId']
tool=http('POST','/dispatch-board/api/test/tool',{
    'sessionId':sid,'name':'bash',
    'arguments':{
        'description':'Touch tmp already full access',
        'command':f"touch '{tmp_esc2}' && echo ESC_NEVER_OK",
        'sandbox_permissions':'danger-full-access',
        'justification':'should be no-op when already full access'
    }
}, timeout=12)
pending=http('GET','/dispatch-board/api/approvals').get('items') or []
rec('E danger-full-access official escalation no-ask', tool.get('result',{}).get('isError') is False and tmp_esc2.exists() and pending==[],
    {'elapsedMs':tool.get('elapsedMs'),'exists':tmp_esc2.exists(),'pending':pending,
     'sandbox':tool.get('result',{}).get('value',{}).get('sandbox'),'preset':tool.get('preset'),'policy':tool.get('policy')})

# F timeout then still works
s=create('workspace-write','approval-seam',1500)
sid=s['created']['sessionId']
tool=http('POST','/dispatch-board/api/test/tool',{
    'sessionId':sid,'name':'bash','holdTimeoutMs':1500,'holdRiskTools':True,
    'arguments':{'description':'Timeout hold','command':'echo dsh-risk-hold TIMEOUT'}
}, timeout=12)
pending=http('GET','/dispatch-board/api/approvals').get('items') or []
elapsed=tool.get('elapsedMs') or 0
marker2=WORKDIR/'after-timeout.txt'
if marker2.exists(): marker2.unlink()
proc,out=start_tool(sid, {'description':'After timeout still works','command':f"echo dsh-risk-hold > '{marker2}' && echo AFTER"}, holdTimeoutMs=8000)
item=wait_pending()
second_ok=False
if item:
    http('POST',f"/dispatch-board/api/approvals/{item['id']}/approve")
    proc.wait(timeout=15)
    tool2=json.loads(pathlib.Path(out).read_text() or '{}')
    second_ok=marker2.exists() and tool2.get('result',{}).get('isError') is False
else:
    proc.kill()
rec('F timeout auto-reject then still works', bool(tool.get('result',{}).get('isError') and pending==[] and 800<=elapsed<=6000 and second_ok),
    {'elapsedMs':elapsed,'pendingAfter':pending,'content':tool.get('result',{}).get('content'),'second_ok':second_ok})

# G disconnect abort
s=create('workspace-write','approval-seam',20000)
sid=s['created']['sessionId']
proc,out=start_tool(sid, {'description':'Will abort','command':'echo dsh-risk-hold ABORT'}, holdTimeoutMs=20000, timeout=30)
item=wait_pending()
try: proc.send_signal(9)
except Exception: pass
time.sleep(1.5)
pending=http('GET','/dispatch-board/api/approvals').get('items') or []
health=http('GET','/dispatch-board/api/health')
for p in pending:
    try: http('POST', f"/dispatch-board/api/approvals/{p['id']}/reject")
    except Exception: pass
rec('G abort does not permanently stuck', pending==[] and health.get('ok') is True,
    {'pending':pending,'healthPending':health.get('pendingApprovals'),'item_seen':bool(item)})

pathlib.Path(RESULTS).write_text(json.dumps(results, indent=2, default=str))
failed=[r for r in results if not r['ok']]
print('\n==== SUMMARY ====')
for r in results:
    print(('PASS' if r['ok'] else 'FAIL'), r['name'])
print('wrote', RESULTS)
sys.exit(1 if failed else 0)
PY
echo "test-approval: done, will stop $STARTED_PID"
# trap cleanup stops the server
