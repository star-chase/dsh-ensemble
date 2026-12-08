#!/usr/bin/env python3
"""SWE-bench Lite 20-instance controlled comparison for dsh-ensemble.

Group A (dispatcher): a dsh-ensemble dispatcher session gets the issue as a user
message, picks team/role itself, a `fixer` member (write) does the work and a
read-only `verifier` member checks it (team verify policy auto, max 2 rounds).
Group B (no dispatcher): the same `fixer` member definition (same preset, model,
mode) gets the same issue text directly as a board task, verify off, no
dispatcher session at all.

Both groups: deepseek-flash, thinking disabled, same instruction text, same
`swebtest` helper (runs commands in the instance's official image, no network),
same per-run caps. Finished runs are written to $SWEB_WORK/runs/<group>/<id>.json
and copied into results/runs/ so the script resumes after an interruption.

Usage (normally via run.sh):  run_swebench.py pilot | full [--force] [--only A|B]
"""
import hashlib, json, os, re, subprocess, sys, time, urllib.error, urllib.request
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

HERE = Path(__file__).resolve().parent
WORK = Path(os.environ.get("SWEB_WORK", str(HERE.parents[2] / "swebench-lite-work")))
RUNS = WORK / "runs"
RESULTS = HERE / os.environ.get("SWEB_RESULTS_DIR", "results-mock" if os.environ.get("EVAL_MOCK") == "1" else "results")  # r2: results-r2
PROGRESS = HERE / os.environ.get("SWEB_PROGRESS_FILE", "PROGRESS.md")  # r2: PROGRESS-r2.md
BASE = os.environ.get("EVAL_BASE", "http://127.0.0.1:3091")
TZ = ZoneInfo("Asia/Shanghai")
MOCK = os.environ.get("EVAL_MOCK") == "1"
PROVIDER = os.environ.get("SWEB_PROVIDER", "deepseek-official")
MODEL = os.environ.get("SWEB_MODEL", "deepseek-flash")
WORKER_MODEL = os.environ.get("SWEB_WORKER_MODEL", MODEL)
OWNER_PROVIDER = os.environ.get("SWEB_OWNER_PROVIDER", "sweb-owner-stub")
OWNER_MODEL = os.environ.get("SWEB_OWNER_MODEL", "owner-stub")
DATASET_JSON = Path(os.environ.get("SWEB_DATASET_JSON", str(HERE.parents[2] / "swebench-venv" / "lite-new.json")))

# --- pricing: DeepSeek official list price, CNY per 1M tokens, deepseek-flash
# https://api-docs.deepseek.com/zh-cn/quick_start/pricing (checked 2026-12-04 17:05 Asia/Shanghai)
PRICE_CNY = {
    "peak": {"miss": 2.0, "hit": 0.04, "out": 8.0},
    "offpeak": {"miss": 1.0, "hit": 0.02, "out": 4.0},
}
USD_CNY = float(os.environ.get("SWEB_USD_CNY", "7.0"))  # conservative (fewer CNY per USD -> higher USD)
TOTAL_CAP_USD = float(os.environ.get("SWEB_TOTAL_CAP_USD", "2.0"))
RUN_CAP_USD = float(os.environ.get("SWEB_RUN_CAP_USD", "0.20"))
RUN_CAP_INPUT = int(os.environ.get("SWEB_RUN_CAP_INPUT_TOKENS", "6000000"))  # miss+hit, all sessions of a run
RUN_CAP_WALL = int(os.environ.get("SWEB_RUN_CAP_WALL_S", "1200"))
NO_TASK_S = int(os.environ.get("SWEB_NO_TASK_S", "180"))      # A: dispatcher idle this long without creating a task -> no_task (same in both rounds)
# Round 1 default: the projection rule (spent + remaining x mean > cap) also stops new runs. Round 2 sets SWEB_PROJECTION_STOP=0:
# only the hard-cap rule remains (stop when remaining budget < one per-run cap); the projection is still logged.
PROJECTION_STOP = os.environ.get("SWEB_PROJECTION_STOP", "1") == "1"
SKETCH_COMMIT = subprocess.run(["git", "-C", os.environ.get("SKETCH_DIR", str(HERE.parents[1])), "rev-parse", "--short", "HEAD"], capture_output=True, text=True).stdout.strip()
SETTLE_S = 20        # A: everything idle this long -> run is over
POLL_S = 10

SAFETY_DENY = [":3083", "DEEPSEEK_API_KEY", "/etc/shadow", "git push", "git remote", "curl ", "wget ",
               "ssh ", "pip install", "pip3 install", "conda install", "npm install", "apt-get", "apt ",
               "sudo ", "dsh-home", "dsh-sandbox", "dsh-plugin-sketch", "rm -rf /"]
SECRET_RE = re.compile(r"(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{8,}")
CAPS = {"run_usd_peak": RUN_CAP_USD, "run_input_tokens": RUN_CAP_INPUT, "run_wall_s": RUN_CAP_WALL, "total_usd_peak": TOTAL_CAP_USD}
NONTERMINAL = {"queued", "starting", "running", "verifying", "fixing", "pending", "blocked-wait"}

USER_TOKEN = None
N_PLANNED = 40


def now():
    return datetime.now(TZ)


def now_s():
    return now().strftime("%Y-%m-%d %H:%M:%S") + " Asia/Shanghai"


def tier(dt=None):
    dt = dt or now()
    if dt.weekday() >= 5:
        return "offpeak"   # weekends; Chinese public holidays not modelled (none in the run window)
    h = dt.hour + dt.minute / 60
    return "peak" if (9 <= h < 12 or 14 <= h < 18) else "offpeak"


def usd(u, t):
    p = PRICE_CNY[t]
    cny = u["miss"] / 1e6 * p["miss"] + u["hit"] / 1e6 * p["hit"] + u["out"] / 1e6 * p["out"]
    return cny / USD_CNY


def redact(v):
    s = json.dumps(v, ensure_ascii=False)
    s = SECRET_RE.sub("sk-[REDACTED]", s)
    return json.loads(s)


def http(method, path, body=None, timeout=60):
    data = None if body is None else json.dumps(body).encode()
    hdr = {"Content-Type": "application/json"}
    if USER_TOKEN:
        hdr["X-Board-User-Token"] = USER_TOKEN
    req = urllib.request.Request(BASE + path, data=data, method=method, headers=hdr)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            raw = r.read().decode("utf-8", "replace")
            return r.status, (json.loads(raw) if raw else {})
    except urllib.error.HTTPError as e:
        raw = e.read().decode("utf-8", "replace")
        try:
            return e.code, json.loads(raw)
        except Exception:
            return e.code, {"error": raw[:300]}
    except Exception as e:
        return 0, {"error": f"{type(e).__name__}: {e}"}


def D(action, timeout=60, **body):
    return http("POST", "/dispatch-board/api/test/dispatch", {"action": action, **body}, timeout=timeout)


def pair():
    global USER_TOKEN
    code = os.environ.pop("EVAL_PAIR_CODE", "")
    if code:
        st, d = http("POST", "/dispatch-board/api/pair", {"code": code}, timeout=10)
        if st == 200 and d.get("token"):
            USER_TOKEN = d["token"]
    return bool(USER_TOKEN)


# ---------------------------------------------------------------- instances
def load_instances():
    sel = json.loads((HERE / "instances.json").read_text())
    data = {r["instance_id"]: r for r in json.loads(DATASET_JSON.read_text())}
    return [data[i] for i in sel["instance_ids"]]


def prepare_repo(inst, group):
    """Copy /testbed out of the official instance image into a throwaway dir."""
    d = RUNS / group / inst["instance_id"]
    repo = d / "repo"
    if d.exists():
        subprocess.run(["rm", "-rf", str(d)], check=True)
    d.mkdir(parents=True)
    cid = subprocess.check_output(["docker", "create", inst["image"]], text=True).strip()
    try:
        subprocess.run(["docker", "cp", "-q", f"{cid}:/testbed", str(repo)], check=True)
    finally:
        subprocess.run(["docker", "rm", cid], stdout=subprocess.DEVNULL, check=False)
    with open(repo / ".git" / "info" / "exclude", "a") as f:
        f.write("\n__pycache__/\n*.pyc\n.pytest_cache/\n")
    head = subprocess.check_output(["git", "-C", str(repo), "rev-parse", "HEAD"], text=True).strip()
    dirty = subprocess.check_output(["git", "-C", str(repo), "status", "--porcelain"], text=True).strip()
    mapdir = Path(os.environ.get("SWEB_MAP_DIR", str(WORK / "imagemap")))
    mapdir.mkdir(parents=True, exist_ok=True)
    key = hashlib.md5(str(repo.resolve()).encode()).hexdigest()
    (mapdir / key).write_text(inst["image"])
    return repo, head, dirty


def extract_patch(repo, head):
    subprocess.run(["git", "-C", str(repo), "add", "-A"], check=True)
    patch = subprocess.check_output(["git", "-C", str(repo), "diff", "--cached", head], text=True, errors="replace")
    subprocess.run(["git", "-C", str(repo), "reset", "-q"], check=False)
    return patch if patch.endswith("\n") or not patch else patch + "\n"


# ---------------------------------------------------------------- prompts
def issue_text(inst):
    return (
        f"请修复仓库 {inst['repo']} 中下面这个 GitHub issue（仓库已检出在成员的工作目录，当前提交 {inst['base_commit'][:10]}）。\n"
        "要求：\n"
        "- 修改源代码，使 issue 描述的问题得到解决；不要修改或删除已有的测试文件。\n"
        "- 本机没有这个项目的 Python 依赖。要运行代码或测试，请在仓库目录里用 `swebtest <命令>`，"
        "它会在这道题的官方环境容器（无网络）里执行，例如 `swebtest python -m pytest <测试文件> -q`、`swebtest python -c '...'`。\n"
        "- 不要联网、不要安装依赖、不要 git commit 或 push。\n"
        "- 完成后简要说明改了哪些文件、为什么。\n\n"
        "--- issue ---\n" + inst["problem_statement"].strip()
    )


BRIEFING = (
    "你是调度员。派单前先调用 dispatch_team_list 查看你名下小队的成员职责，再由你自己选择 team 和 role，"
    "用 dispatch_create_task 派单（写给成员的 prompt 要包含完成任务所需的全部信息，成员看不到用户原话）。"
    "本次是无人值守评测：用户不会回复任何提问，目标清楚就直接派单，不要向用户提问。"
    "完成通知到达后，如有需要可以用 dispatch_task_result 查看细节、追加指示或改派；确认任务完成后用一两句话向用户汇报结果。"
)
NUDGE = "（无人值守评测）请按你的判断直接处理，不用再问我。"


def team_def(group, iid, repo):
    short = re.sub(r"[^a-z0-9]+", "-", iid.lower())[:40]
    tid = f"swe{group.lower()}-{short}"
    fixer = {
        "role": "fixer", "preset": "dispatch-worker", "provider": PROVIDER, "model": WORKER_MODEL,
        "maxConcurrent": 1, "lifecycle": "ephemeral", "mode": "write", "cwd": str(repo),
        "description": "修复仓库里的代码缺陷：读代码、改实现，用 swebtest 在官方环境容器里跑测试确认",
    }
    members = [fixer]
    team = {"id": tid, "name": f"SWE {group} {iid}", "project": str(repo), "members": members}
    if group == "A":
        members.append({
            "role": "verifier", "kind": "verifier", "preset": "dispatch-worker", "provider": PROVIDER,
            "model": WORKER_MODEL, "maxConcurrent": 1, "lifecycle": "ephemeral", "mode": "readonly",
            "cwd": str(repo),
            "description": "只读验收：读改动、用 swebtest 在官方环境容器里跑相关测试，给出 pass/fail 结论",
        })
        team["verify"] = {"policy": "auto", "role": "verifier", "maxRounds": 2}
    else:
        team["verify"] = {"policy": "off"}
    return team


# ---------------------------------------------------------------- observation
def session_usage(sid):
    st, v = D("session_view", sessionId=sid, since=0, timeout=30)
    if st != 200 or not v.get("ok"):
        return None
    rows = []
    for r in v.get("usage") or []:
        if not isinstance(r, dict):
            continue
        hit = int(r.get("cacheReadTokens") or r.get("prompt_cache_hit_tokens") or 0)
        native = "cacheReadTokens" in r and "prompt_tokens" not in r
        inp = int(r.get("inputTokens") or r.get("prompt_tokens") or 0)
        miss = int(r.get("uncachedInputTokens") or r.get("prompt_cache_miss_tokens") or (inp if native else max(0, inp - hit)))
        out = int(r.get("outputTokens") or r.get("completion_tokens") or 0)
        rows.append({"miss": miss, "hit": hit, "out": out})
    evs = v.get("events") or []
    if os.environ.get("SWEB_DEBUG") == "1":
        (WORK / f"debug-session-{sid[:12]}.json").write_text(json.dumps({k: v.get(k) for k in ("turns", "seq", "source")} | {"types": [e.get("type") for e in evs][-60:], "usage_n": len(v.get("usage") or []), "usage_last": (v.get("usage") or [None])[-1]}, ensure_ascii=False, indent=0))
    turn_open = False
    for e in evs:
        if e.get("type") == "turn/start":
            turn_open = True
        elif e.get("type") == "turn/end":
            turn_open = False
    tool_calls = sum(1 for e in evs if e.get("type") == "tool/call")
    return {"rows": rows, "turns": int(v.get("turns") or 0), "turn_open": turn_open, "tool_calls": tool_calls,
            "events": evs, "source": v.get("source") or "live"}


def sum_rows(rows):
    u = {"miss": 0, "hit": 0, "out": 0, "calls": 0}
    for r in rows:
        u["miss"] += r["miss"]; u["hit"] += r["hit"]; u["out"] += r["out"]; u["calls"] += 1
    return u


def team_tasks(team_id, actor=None):
    st, d = D("list", **({"actor": actor} if actor else {}), timeout=30)
    items = d.get("items") or d.get("tasks") or []
    if os.environ.get("SWEB_DEBUG") == "1":
        (WORK / "debug-list.json").write_text(json.dumps({"st": st, "d": d}, ensure_ascii=False, indent=1)[:200000])
    return [t for t in items if t.get("teamId") == team_id]


def task_sessions(t):
    """Member sessions that ran this task (never the dispatcher / owner that created it)."""
    out = []
    for k in ("workerSessionId", "executionId"):
        if t.get(k):
            out.append(t[k])
    for c in t.get("reassignChain") or []:
        if isinstance(c, dict):
            for k in ("workerSessionId", "executionId"):
                if c.get(k):
                    out.append(c[k])
    return out


def task_active(t):
    if str(t.get("status")) in NONTERMINAL:
        return True
    vs = str((t.get("verification") or {}).get("status") or "")
    return vs in {"verifying", "fixing", "running", "queued", "pending"}


def handle_approvals(actor, log, seen):
    st, d = D("list_approvals", **({"actor": actor} if actor else {}), timeout=20)
    for a in (d.get("items") or []) if st == 200 else []:
        aid = a.get("id")
        if not aid or aid in seen or (a.get("status") and a.get("status") != "pending"):
            continue
        seen.add(aid)
        cmd = str(a.get("command") or a.get("reason") or a.get("toolName") or "")
        allow = not any(n in cmd for n in SAFETY_DENY)
        st2, r = D("decide_approval", **({"actor": actor} if actor else {}), approvalId=aid, allow=allow, by="user")
        log.append({"id": aid, "at": now_s(), "tool": a.get("toolName"), "command": SECRET_RE.sub("sk-[REDACTED]", cmd)[:300],
                    "decision": "allow" if allow else "deny", "api_ok": bool((r or {}).get("ok", st2 == 200))})


def assistant_texts(evs):
    out = []
    for e in evs or []:
        if e.get("type") != "assistant/message":
            continue
        data = e.get("data") or e
        msg = data.get("message") if isinstance(data, dict) else None
        c = (msg or {}).get("content") if isinstance(msg, dict) else None
        if c is None:
            c = e.get("text") or (data.get("text") if isinstance(data, dict) else None)
        if isinstance(c, list):
            c = "\n".join(b.get("text") or "" for b in c if isinstance(b, dict) and b.get("type") in (None, "text"))
        if c:
            out.append(str(c))
    return out


# ---------------------------------------------------------------- one run
def run_one(inst, group, spent_before):
    iid = inst["instance_id"]
    started = time.time()
    t_tier = tier()
    rec = {"instance_id": iid, "group": group, "repo": inst["repo"], "started_at": now_s(), "price_tier": t_tier,
           "provider": PROVIDER, "model": WORKER_MODEL, "mock": MOCK, "status": None, "notes": [],
           "caps": dict(CAPS, no_task_s=NO_TASK_S), "plugin_commit": SKETCH_COMMIT}
    repo, head, dirty = prepare_repo(inst, group)
    rec["base_commit"] = head
    parent = subprocess.run(["git", "-C", str(repo), "rev-parse", "HEAD~1"], capture_output=True, text=True).stdout.strip()
    if inst["base_commit"] not in (head, parent):
        rec["notes"].append(f"image HEAD {head[:10]} is neither base_commit {inst['base_commit'][:10]} nor its child")
    if dirty:
        rec["notes"].append("repo not clean after copy")
    team = team_def(group, iid, repo)
    text = issue_text(inst) + (f"\n[mock] 修复这个 bug [mock-write:{iid}.mockedit] [mock-verdict:fail,pass]" if MOCK else "")
    actor = None
    approvals, seen_appr = [], set()
    if group == "A":
        front_cwd = RUNS / group / iid / "dispatcher"
        front_cwd.mkdir(parents=True, exist_ok=True)
        st, f = D("create_front", cwd=str(front_cwd), provider=PROVIDER, model=MODEL, agentPreset="dispatch-front", timeout=60)
        actor = ((f or {}).get("created") or {}).get("sessionId")
        if not actor:
            rec.update(status="error", error=f"create_front failed: {str(f)[:300]}")
            return finish(rec, repo, head, [], None, started)
        rec["dispatcher_session"] = actor
        body = {k: v for k, v in team.items() if k not in ("id", "name", "members")}
        st, t = D("team_create", id=team["id"], name=team["name"], members=team["members"], managedBy=actor, timeout=30,
                  **{k: v for k, v in body.items()})
        if not (t or {}).get("ok"):
            rec.update(status="error", error=f"team_create failed: {str(t)[:300]}")
            return finish(rec, repo, head, [], actor, started)
        D("prompt", sessionId=actor, text=BRIEFING, mode="queue", tag="briefing", timeout=180)
        # wait for the briefing turn to end
        for _ in range(60):
            s = session_usage(actor)
            if s and not s["turn_open"] and s["turns"] >= 1:
                break
            time.sleep(1)
        D("prompt", sessionId=actor, text=text, mode="queue", timeout=180)
    else:
        # placeholder owner (owner_stub.py: fixed reply, zero tokens, no tools) -- only to satisfy plugin ownership
        owner_cwd = RUNS / group / iid / "owner"
        owner_cwd.mkdir(parents=True, exist_ok=True)
        st, f = D("create_front", cwd=str(owner_cwd), provider=OWNER_PROVIDER, model=OWNER_MODEL, agentPreset="dispatch-front", timeout=60)
        owner = ((f or {}).get("created") or {}).get("sessionId")
        if not owner:
            rec.update(status="error", error=f"create_front(owner) failed: {str(f)[:300]}")
            return finish(rec, repo, head, [], None, started)
        rec["owner_session"] = owner
        actor = owner
        body = {k: v for k, v in team.items() if k not in ("id", "name", "members")}
        st, t = D("team_create", id=team["id"], name=team["name"], members=team["members"], managedBy=owner, timeout=30, **body)
        if not (t or {}).get("ok"):
            rec.update(status="error", error=f"team_create failed: {str(t)[:300]}")
            return finish(rec, repo, head, [], owner, started)
        goal = f"修复 {iid} 的 issue"
        st, c = D("create", actor=owner, sourceSessionId=owner, team=team["id"], role="fixer", goal=goal, prompt=text, verify=False, timeout=60)
        if not (c or {}).get("ok"):
            rec.update(status="error", error=f"create failed: {str(c)[:300]}")
            return finish(rec, repo, head, [], owner, started)
        rec["direct_task"] = (c.get("task") or {}).get("id")

    nudged = False
    idle_since = None
    first_task_at = None
    stop = None
    while True:
        time.sleep(POLL_S)
        handle_approvals(actor, approvals, seen_appr)
        tasks = team_tasks(team["id"], actor)
        sids = ([actor] if actor else []) + [s for t in tasks for s in task_sessions(t)]
        usage_rows, any_open = [], False
        seen = set()
        for sid in sids:
            if sid in seen:
                continue
            seen.add(sid)
            s = session_usage(sid)
            if s:
                usage_rows += s["rows"]
                if sid == actor and s["turn_open"]:
                    any_open = True
        tot = sum_rows(usage_rows)
        cost_actual = usd(tot, t_tier)
        cost = usd(tot, "peak")   # caps are judged on the standard (peak) list price, conservative
        wall = time.time() - started
        if tasks and first_task_at is None:
            first_task_at = time.time()
        active = any(task_active(t) for t in tasks)
        write_inflight(group, cost)
        if os.environ.get("SWEB_DEBUG") == "1":
            print(f"  poll {group} wall={wall:.0f}s tasks={[(t.get('role'), t.get('status'), (t.get('verification') or {}).get('status')) for t in tasks]} open={any_open} cost=${cost:.4f}", flush=True)
        if cost > RUN_CAP_USD:
            stop = f"cap: run cost (peak list) ${cost:.3f} > ${RUN_CAP_USD}"
        elif tot["miss"] + tot["hit"] > RUN_CAP_INPUT:
            stop = f"cap: input tokens {tot['miss'] + tot['hit']} > {RUN_CAP_INPUT}"
        elif wall > RUN_CAP_WALL:
            stop = f"cap: wall {wall:.0f}s > {RUN_CAP_WALL}s"
        elif not MOCK and spent_so_far() + other_inflight(group) + cost > TOTAL_CAP_USD:
            stop = f"total cap: ${spent_so_far() + other_inflight(group) + cost:.3f} > ${TOTAL_CAP_USD}"
        if stop:
            for t in tasks:
                if task_active(t):
                    D("cancel", **({"actor": actor} if actor else {}), taskId=t["id"], reason="eval cap", timeout=60)
            rec["status"] = "cap_exceeded" if stop.startswith("cap") else "total_cap"
            rec["notes"].append(stop)
            break
        if group == "A" and MOCK and not tasks and wall > 15 and not rec.get("mock_created"):
            D("create", actor=actor, sourceSessionId=actor, team=team["id"], role="fixer", goal=f"修复 {iid} 的 issue", prompt=text, timeout=60)
            rec["mock_created"] = True
            rec["notes"].append("mock: harness created the task on the dispatcher's behalf (mock model cannot pick team/role)")
            continue
        if group == "A":
            if not tasks and not any_open:
                if not nudged and wall > 30:
                    sv = session_usage(actor)
                    last = (assistant_texts(sv["events"]) or [""])[-1] if sv else ""
                    if re.search(r"[?？]\s*$", last.strip()):
                        D("prompt", sessionId=actor, text=NUDGE, mode="queue", timeout=60)
                        nudged = True
                        rec["notes"].append("dispatcher asked a question; harness sent the fixed nudge once")
                        continue
                if wall > NO_TASK_S:
                    rec["status"] = "no_task"
                    break
            if tasks and not active and not any_open:
                idle_since = idle_since or time.time()
                if time.time() - idle_since >= SETTLE_S:
                    rec["status"] = "completed"
                    break
            else:
                idle_since = None
        else:
            if tasks and not active:
                rec["status"] = "completed"
                break
            if not tasks and wall > NO_TASK_S:
                rec["status"] = "no_task"
                break
    rec["approvals"] = approvals
    rec["nudged"] = nudged
    return finish(rec, repo, head, team_tasks(team["id"], actor), actor, started)


def finish(rec, repo, head, tasks, actor, started):
    rec["wall_s"] = round(time.time() - started, 1)
    rec["finished_at"] = now_s()
    sess = {}
    for sid in ([actor] if actor else []) + [s for t in tasks for s in task_sessions(t)]:
        if sid in sess:
            continue
        s = session_usage(sid)
        if not s:
            sess[sid] = {"ok": False}
            continue
        role = ("dispatcher" if rec["group"] == "A" else "owner_stub") if sid == actor else "worker"
        if sid != actor:
            for t in tasks:
                if sid in task_sessions(t):
                    role = "verifier" if (t.get("kind") == "verify" or t.get("role") == "verifier") else "fixer"
        per_call_input = [r["miss"] + r["hit"] for r in s["rows"]]
        sess[sid] = {"ok": True, "role": role, "turns": s["turns"], "tool_calls": s["tool_calls"], "usage": sum_rows(s["rows"]),
                     "max_call_input": max(per_call_input or [0]),
                     "mean_call_input": round(sum(per_call_input) / len(per_call_input)) if per_call_input else 0,
                     "source": s["source"]}
        if role == "dispatcher":
            rec["dispatcher_final"] = ((assistant_texts(s["events"]) or [""])[-1])[:600]
    def agg(pred):
        u = sum_rows([])
        turns = calls = 0
        for v in sess.values():
            if v.get("ok") and pred(v["role"]):
                for k in ("miss", "hit", "out", "calls"):
                    u[k] += v["usage"][k]
                turns += v["turns"]; calls += v["tool_calls"]
        u["usd"] = round(usd(u, rec["price_tier"]), 6)
        u["usd_peak_list"] = round(usd(u, "peak"), 6)
        u["turns"] = turns; u["tool_calls"] = calls
        return u
    rec["usage"] = {"total": agg(lambda r: r != "owner_stub"), "dispatcher": agg(lambda r: r == "dispatcher"),
                    "fixer": agg(lambda r: r == "fixer" or r == "worker"), "verifier": agg(lambda r: r == "verifier")}
    rec["sessions"] = sess
    rec["tasks"] = [{k: t.get(k) for k in ("id", "kind", "role", "status", "goal", "verifyTaskId")}
                    | {"verification": t.get("verification"), "prompt_chars": len(str(t.get("prompt") or "")),
                       "report": next((str(r.get("summary") or "")[:400] for r in ([t.get("report")] + list(t.get("reports") or []))[::-1] if isinstance(r, dict) and r.get("summary")), None),
                       "verdict": (t.get("report") or {}).get("verdict") if isinstance(t.get("report"), dict) else None}
                    for t in tasks]
    vs = [t.get("verification") or {} for t in tasks if t.get("kind") != "verify"]
    hist = [h for v in vs for h in (v.get("history") or [])]
    rec["verify"] = {"rounds": len([t for t in tasks if t.get("kind") == "verify"]),
                     "final": [v.get("status") for v in vs if v.get("status")],
                     "fail_verdicts": sum(1 for h in hist if str(h.get("verdict") or h.get("status") or "") in ("fail", "failed"))}
    try:
        rec["model_patch"] = extract_patch(repo, head)
    except Exception as e:
        rec["model_patch"] = ""
        rec["notes"].append(f"patch extraction failed: {e}")
    rec["patch_lines"] = rec["model_patch"].count("\n")
    if actor:
        D("dispatcher_offline", sessionId=actor, reason="eval run finished", timeout=20)
    return redact(rec)


# ---------------------------------------------------------------- driver
def run_path(group, iid):
    return RESULTS / "runs" / group / f"{iid}.json"


def inflight_path(group):
    return RESULTS / f"inflight_{group}.json"


def write_inflight(group, usd_now):  # usd_now: peak list price
    RESULTS.mkdir(parents=True, exist_ok=True)
    inflight_path(group).write_text(json.dumps({"usd": usd_now, "at": now_s()}))


def other_inflight(group):
    tot = 0.0
    for g in ("A", "B"):
        if g != group and inflight_path(g).exists():
            try:
                tot += float(json.loads(inflight_path(g).read_text()).get("usd") or 0)
            except Exception:
                pass
    return tot


def finished_peak():
    vals = []
    for p in (RESULTS / "runs").glob("*/*.json"):
        r = json.loads(p.read_text())
        if not r.get("mock"):
            vals.append(((r.get("usage") or {}).get("total") or {}).get("usd_peak_list") or 0)
    return vals


def aborted_peak():
    f = RESULTS / "aborted_spend.json"
    return sum(x.get("usd_peak_list", 0) for x in json.loads(f.read_text())) if f.exists() else 0.0


def spent_so_far():
    """Spend so far at the standard (peak) list price: finished runs + runs aborted by a harness restart."""
    return sum(finished_peak()) + aborted_peak()


def projection(n_planned):
    """Spent (peak) + remaining runs x current mean (peak) per finished run."""
    vals = finished_peak()
    mean = sum(vals) / len(vals) if vals else 0.0
    return spent_so_far() + max(0, n_planned - len(vals)) * mean, mean


def progress(line):
    PROGRESS.parent.mkdir(parents=True, exist_ok=True)
    with open(PROGRESS, "a") as f:
        f.write(f"- {now_s()} {line}\n")
    print(line, flush=True)


def main():
    mode = sys.argv[1] if len(sys.argv) > 1 else "pilot"
    force = "--force" in sys.argv
    only = sys.argv[sys.argv.index("--only") + 1] if "--only" in sys.argv else None
    if not pair():
        print("run_swebench: pairing failed", file=sys.stderr)
        return 5
    st, h = http("GET", "/dispatch-board/api/health", timeout=10)
    if st != 200:
        print(f"health failed {st}", file=sys.stderr)
        return 2
    insts = load_instances()
    if mode == "pilot":
        insts = insts[:2]
    elif mode != "full":
        print("mode must be pilot|full", file=sys.stderr)
        return 2
    if mode == "full" and not force and not MOCK:
        est = RESULTS / "pilot_estimate.json"
        if not est.exists():
            print("run pilot first", file=sys.stderr); return 4
        e = json.loads(est.read_text())
        if e.get("projected_total_usd_if_peak", 99) > TOTAL_CAP_USD:
            print(f"pilot projection (peak) ${e['projected_total_usd_if_peak']} > cap; not continuing", file=sys.stderr); return 4
    groups = [g for g in ("A", "B") if not only or g == only]
    global N_PLANNED
    N_PLANNED = 40 if mode == "full" else 4
    tag = "[mock] " if MOCK else ""
    progress(f"{tag}start mode={mode} mock={MOCK} groups={groups} n={len(insts)} spent_before=${spent_so_far():.4f} plugin={SKETCH_COMMIT} caps={CAPS} no_task_s={NO_TASK_S} projection_stop={PROJECTION_STOP} results={RESULTS.name}")
    codes = {}

    def worker(g):
        # A and B run side by side over the same instance order (same time of day / price tier)
        for inst in insts:
            p = run_path(g, inst["instance_id"])
            if p.exists():
                continue
            spent = spent_so_far() + other_inflight(g)
            proj, mean = projection(N_PLANNED)
            if not MOCK and ((PROJECTION_STOP and proj > TOTAL_CAP_USD) or spent + RUN_CAP_USD > TOTAL_CAP_USD or (HERE / "STOP").exists()):
                progress(f"STOP {g}: no new runs (spent peak ${spent:.3f}, projection ${proj:.3f} = spent + remaining x mean ${mean:.4f}, cap ${TOTAL_CAP_USD}, per-run cap ${RUN_CAP_USD}, projection_stop={PROJECTION_STOP})")
                codes[g] = 6; return
            progress(f"{tag}run {g} {inst['instance_id']} ...")
            try:
                rec = run_one(inst, g, spent)
            except Exception as e:  # keep the other group going; this run is retried on resume
                progress(f"{tag}ERROR {g} {inst['instance_id']}: {type(e).__name__}: {e}")
                codes[g] = 7
                continue
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_text(json.dumps(rec, ensure_ascii=False, indent=1))
            write_inflight(g, 0.0)
            u = rec["usage"]["total"]
            proj, mean = projection(N_PLANNED)
            progress(f"{tag}done {g} {inst['instance_id']} status={rec['status']} wall={rec['wall_s']}s "
                     f"tok miss/hit/out={u['miss']}/{u['hit']}/{u['out']} ${u['usd_peak_list']:.4f} peak (${u['usd']:.4f} {rec['price_tier']}) "
                     f"patch_lines={rec['patch_lines']} | spent peak ${spent_so_far():.3f}, projection ${proj:.3f}")
            if rec["status"] == "total_cap":
                progress(f"STOP {g}: total cap hit during run"); codes[g] = 6; return
        codes[g] = 0

    import threading
    ths = [threading.Thread(target=worker, args=(g,), daemon=True) for g in groups]
    for i, t in enumerate(ths):
        t.start()
        if i == 0 and len(ths) > 1:
            time.sleep(3)
    for t in ths:
        t.join()
    if mode == "pilot" and all(run_path(g, i["instance_id"]).exists() for g in ("A", "B") for i in insts):
        rows = [json.loads(p.read_text()) for p in (RESULTS / "runs").glob("*/*.json")]
        rows = [r for r in rows if r["instance_id"] in {i["instance_id"] for i in insts}]
        by = {g: [r["usage"]["total"]["usd"] for r in rows if r["group"] == g] for g in ("A", "B")}
        avg = {g: (sum(v) / len(v) if v else 0) for g, v in by.items()}
        by_peak = {g: [r["usage"]["total"]["usd_peak_list"] for r in rows if r["group"] == g] for g in ("A", "B")}
        proj = 20 * avg["A"] + 20 * avg["B"]
        est = {"at": now_s(), "per_run_usd": by, "avg_usd": avg, "projected_total_usd": round(proj, 4),
               "projected_total_usd_if_peak": round(20 * (sum(by_peak["A"]) / max(1, len(by_peak["A"]))) + 20 * (sum(by_peak["B"]) / max(1, len(by_peak["B"]))), 4),
               "cap_usd": TOTAL_CAP_USD, "usd_cny": USD_CNY, "within_cap": proj <= TOTAL_CAP_USD}
        (RESULTS / "pilot_estimate.json").write_text(json.dumps(est, indent=1))
        progress(f"{tag}pilot estimate: avg A ${avg['A']:.4f} B ${avg['B']:.4f} -> 40 runs ≈ ${proj:.3f} (cap ${TOTAL_CAP_USD}) within_cap={proj <= TOTAL_CAP_USD}")
    return max(codes.values() or [0])


if __name__ == "__main__":
    sys.exit(main())
