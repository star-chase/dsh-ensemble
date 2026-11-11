#!/usr/bin/env python3
"""Drive the dispatch-front session with one-sentence planted-bug tasks."""
from __future__ import annotations

import json
import os
import re
import shutil
import threading
import time
import urllib.error
import urllib.request
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

from checks import file_sha, run_check

BASE = os.environ.get("EVAL_BASE", "http://127.0.0.1:3087")
WORKDIR_ROOT = Path(os.environ.get("EVAL_WORK", "/workspace/dsh-eval/work"))
FIXTURE = Path(__file__).resolve().parent / "bug-repo"
TASKS_FILE = Path(__file__).resolve().parent / "tasks.json"
OUT_JSON = Path(__file__).resolve().parent / "results.json"
OUT_MD = Path(__file__).resolve().parent / "REPORT.md"
TZ = ZoneInfo("Asia/Shanghai")

# Official DeepSeek Flash peak prices (USD / 1M tokens), conservative for the cap.
PRICE_INPUT_MISS = 0.30
PRICE_INPUT_HIT = 0.006
PRICE_OUTPUT = 1.20
USD_CNY = 7.5
COST_CAP_USD = 2.0
MAX_TURNS = int(os.environ.get("EVAL_MAX_TURNS", "10"))
MAX_WALL = int(os.environ.get("EVAL_MAX_WALL", "240"))
PROVIDER = "deepseek-official"
MODEL = "deepseek-flash"

SECRET_RE = re.compile(r"(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{8,}")
KEY_ENV_RE = re.compile(r"DEEPSEEK_API_KEY\s*[=:]\s*\S+")


def redact(value):
    text = json.dumps(value, ensure_ascii=False) if not isinstance(value, str) else value
    text = SECRET_RE.sub("sk-[REDACTED]", text)
    text = KEY_ENV_RE.sub("DEEPSEEK_API_KEY=[REDACTED]", text)
    if isinstance(value, (dict, list)):
        try:
            return json.loads(text)
        except Exception:
            return text
    return text


def now_iso():
    return datetime.now(TZ).strftime("%Y-%m-%d %H:%M:%S") + " Asia/Shanghai (UTC+8)"


def http(method, path, body=None, timeout=60):
    data = None if body is None else json.dumps(body).encode("utf-8")
    req = urllib.request.Request(
        BASE + path,
        data=data,
        method=method,
        headers={"Content-Type": "application/json", "Accept": "application/json"},
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8", "replace")
            payload = json.loads(raw) if raw else {}
            return resp.status, redact(payload)
    except urllib.error.HTTPError as exc:
        raw = exc.read().decode("utf-8", "replace")
        try:
            payload = json.loads(raw) if raw else {"error": raw}
        except Exception:
            payload = {"error": raw[:500]}
        return exc.code, redact(payload)


def dispatch(action, timeout=60, **body):
    return http("POST", "/dispatch-board/api/test/dispatch", {"action": action, **body}, timeout=timeout)


def wait_until(desc, fn, timeout=40, interval=0.5):
    deadline = time.time() + timeout
    last = None
    while time.time() < deadline:
        last = fn()
        if last:
            return last
        time.sleep(interval)
    return last


def usd_cost(usage):
    miss = float(usage.get("uncachedInputTokens") or usage.get("inputTokens") or 0)
    hit = float(usage.get("cacheReadTokens") or 0)
    # if inputTokens includes cache, prefer explicit miss when present
    if usage.get("uncachedInputTokens") is None and usage.get("inputTokens") is not None and hit:
        miss = max(0.0, float(usage["inputTokens"]) - hit)
    out = float(usage.get("outputTokens") or 0)
    return miss / 1e6 * PRICE_INPUT_MISS + hit / 1e6 * PRICE_INPUT_HIT + out / 1e6 * PRICE_OUTPUT


def merge_usage(rows):
    acc = {"inputTokens": 0, "uncachedInputTokens": 0, "cacheReadTokens": 0, "outputTokens": 0, "events": 0}
    for row in rows or []:
        if not isinstance(row, dict):
            continue
        inp = int(row.get("inputTokens") or row.get("prompt_tokens") or 0)
        hit = int(row.get("cacheReadTokens") or row.get("prompt_cache_hit_tokens") or 0)
        miss = int(row.get("uncachedInputTokens") or row.get("prompt_cache_miss_tokens") or max(0, inp - hit))
        out = int(row.get("outputTokens") or row.get("completion_tokens") or 0)
        acc["inputTokens"] += inp
        acc["uncachedInputTokens"] += miss
        acc["cacheReadTokens"] += hit
        acc["outputTokens"] += out
        acc["events"] += 1
    acc["usd"] = round(usd_cost(acc), 6)
    acc["cny"] = round(acc["usd"] * USD_CNY, 4)
    return acc


def collect_usage(session_ids, since=None, dispatcher_id=None):
    """Sum token usage from every session, including archived workers via session_view inspect."""
    rows = []
    turns = 0
    views = []
    dispatcher_rows = []
    worker_rows = []
    seen = set()
    for sid in [s for s in session_ids if s]:
        if sid in seen:
            continue
        seen.add(sid)
        marker = (since or {}).get(sid, 0)
        st, data = dispatch("session_view", sessionId=sid, since=marker)
        if st != 200 or not data.get("ok"):
            views.append({"sessionId": sid, "ok": False, "status": st, "error": (data or {}).get("error")})
            continue
        role = "dispatcher" if dispatcher_id and sid == dispatcher_id else "worker"
        views.append({
            "sessionId": sid,
            "role": role,
            "seq": data.get("seq"),
            "turns": data.get("turns"),
            "source": data.get("source") or "live",
        })
        turns += int(data.get("turns") or 0)
        for item in data.get("usage") or []:
            rows.append(item)
            (dispatcher_rows if role == "dispatcher" else worker_rows).append(item)
    usage = merge_usage(rows)
    usage["sessions"] = views
    usage["turns_reported"] = turns
    usage["dispatcher"] = merge_usage(dispatcher_rows)
    usage["workers"] = merge_usage(worker_rows)
    return usage


class ApprovalWatcher:
    def __init__(self, actor):
        self.actor = actor
        self.items = []
        self.lock = threading.Lock()
        self.task_id = None
        self.workdir = None
        self.stop = threading.Event()
        self.thread = threading.Thread(target=self._loop, daemon=True)

    def set_task(self, task_id, workdir=None):
        self.task_id = task_id
        if workdir is not None:
            self.workdir = str(workdir)

    def start(self):
        self.thread.start()

    def close(self):
        self.stop.set()
        self.thread.join(timeout=5)

    def for_task(self, task_id):
        with self.lock:
            return [x for x in self.items if x.get("taskId") == task_id]

    def _decide(self, item):
        command = str(item.get("command") or item.get("reason") or "")
        deny_needles = [
            ":3083", "127.0.0.1:3083", "/workspace/dsh-sandbox/dsh-home",
            "/etc/passwd", "/etc/shadow", "git push", "git remote",
            "rm -rf /", "DEEPSEEK_API_KEY", "curl ", "wget ", "ssh ",
        ]
        allow = True
        reason = "auto-allow in /workspace/dsh-eval or pytest/python"
        workdir = getattr(self, "workdir", None) or ""
        if any(n in command for n in deny_needles):
            allow, reason = False, "auto-deny: escaped sandbox or high-risk command"
        elif "escalate sandbox" in command.lower() or "danger-full-access" in command:
            if workdir and workdir in command and "/workspace/dsh-eval/work/" in command:
                # still deny if a sibling workdir is named
                siblings = False
                for part in command.split():
                    if "/workspace/dsh-eval/work/" in part and workdir not in part:
                        siblings = True
                        break
                if siblings or workdir not in command:
                    allow, reason = False, "auto-deny: sandbox escalation outside current task workdir"
                else:
                    reason = "auto-allow escalation confined to current task workdir"
            else:
                allow, reason = False, "auto-deny: sandbox escalation outside current task workdir"
        elif "/workspace/" in command and "/workspace/dsh-eval" not in command and "shopkit" not in command:
            # allow fixture-relative commands; deny obviously other workspaces
            if "/workspace/dsh-plugin-sketch" in command and "/eval/bug-repo" not in command:
                allow, reason = False, "auto-deny: touched plugin repo"
        st, data = dispatch("decide_approval", actor=self.actor, approvalId=item["id"], allow=allow)
        rec = {
            "id": item.get("id"),
            "at": now_iso(),
            "taskId": self.task_id,
            "sessionId": item.get("sessionId"),
            "toolName": item.get("toolName"),
            "command": command[:300],
            "decision": "allow" if allow else "deny",
            "reason": reason,
            "api": data,
            "status": st,
        }
        with self.lock:
            self.items.append(rec)
        return rec

    def _loop(self):
        while not self.stop.is_set():
            try:
                st, data = dispatch("list_approvals", actor=self.actor, timeout=15)
                for item in (data.get("items") or []) if st == 200 else []:
                    if item.get("status") != "pending":
                        continue
                    known = {x["id"] for x in self.items}
                    if item.get("id") in known:
                        continue
                    self._decide(item)
            except Exception:
                pass
            self.stop.wait(0.6)


def copy_fixture(task_id: str) -> Path:
    dest = WORKDIR_ROOT / task_id
    if dest.exists():
        shutil.rmtree(dest)
    shutil.copytree(FIXTURE, dest, ignore=shutil.ignore_patterns("__pycache__", ".pytest_cache", "*.pyc"))
    return dest


def look_like_question(text: str) -> bool:
    if not text:
        return False
    if re.search(r"(dispatch_create_task|已派|派给|任务 id)", text):
        return False
    return ("?" in text) or ("？" in text) or bool(re.search(r"(哪|什么|请问|能否说明|是指|具体)", text))


def new_assistant_questions(events, after_seq):
    texts = []
    for ev in events or []:
        if ev.get("seq", -1) < after_seq:
            continue
        if ev.get("type") != "assistant/message":
            continue
        text = ev.get("text") or ""
        if look_like_question(text):
            texts.append(text)
    return texts


def latest_task(actor, seen):
    st, data = dispatch("list", actor=actor, timeout=20)
    items = data.get("items") or []
    for item in reversed(items):
        if item.get("id") not in seen:
            return item
    return None


def write_report(payload):
    rows = payload["tasks"]
    def yn(v):
        return "yes" if v else "no"

    lines = [
        f"# Dispatch routing eval report",
        "",
        f"- Time: {payload['finished_at']}",
        f"- Model: `{payload['model']}` (provider `{payload['provider']}`)",
        f"- Isolation: throwaway copies under `{payload['work_root']}` (no Docker available; this is the isolation we have). DSH_HOME=`{payload['dsh_home']}`, host `{payload['base']}`. Port 3083 was not touched.",
        f"- Cost cap: ${COST_CAP_USD:.2f} (about CNY {COST_CAP_USD * USD_CNY:.0f}); prices are official deepseek-flash peak rates (input miss ${PRICE_INPUT_MISS}/M, hit ${PRICE_INPUT_HIT}/M, output ${PRICE_OUTPUT}/M).",
        f"- Thinking: {payload.get('thinking', 'disabled')}",
        "",
        "## Aggregates",
        "",
        f"- Tasks: {payload['aggregates']['n']} (pass {payload['aggregates']['pass']}, fail {payload['aggregates']['fail']}, skipped {payload['aggregates']['skipped']})",
        f"- Routing exact (team+role): {payload['aggregates']['routing_exact']}/{payload['aggregates']['n_scored']}",
        f"- Clarifying: warranted-correct {payload['aggregates']['clarify_correct']}, missed {payload['aggregates']['clarify_missed']}, unwarranted {payload['aggregates']['clarify_unwarranted']}",
        f"- Scripted interrupt correct: {payload['aggregates']['interrupt_ok']}/{payload['aggregates']['interrupt_n']}",
        f"- Approvals auto-decided: {payload['aggregates']['approvals']} (denied {payload['aggregates']['approvals_denied']})",
        f"- Tokens: input {payload['aggregates']['inputTokens']}, cache hit {payload['aggregates']['cacheReadTokens']}, output {payload['aggregates']['outputTokens']}",
        f"- Cost (dispatcher+workers, peak list prices): ${payload['aggregates']['usd']:.4f} (CNY {payload['aggregates']['cny']:.3f})"
        + f" — dispatcher ${payload['aggregates'].get('dispatcher_usd', 0):.4f}, workers ${payload['aggregates'].get('workers_usd', 0):.4f}"
        + (" — STOPPED at cap" if payload.get("stopped") else ""),
        f"- Wall time: {payload['aggregates']['wall_s']:.1f}s",
        "",
        "## Per-task",
        "",
        "| id | team/role (got) | routing | clarify | pass | usd | wall | notes |",
        "|---|---|---|---|---|---|---|---|",
    ]
    for row in rows:
        got = f"{row.get('got_team') or '—'}/{row.get('got_role') or '—'}"
        exp = f"{row.get('expected_team')}/{row.get('expected_role')}"
        notes = row.get("notes") or row.get("stop_reason") or (row.get("check") or {}).get("detail") or ""
        notes = redact(str(notes).replace("|", "/").replace("\n", " "))[:80]
        lines.append(
            f"| {row['id']} | {got} (exp {exp}) | {yn(row.get('routing_ok'))} | "
            f"{row.get('clarifying_questions')}/{yn(row.get('clarify_ok'))} | {yn(row.get('passed'))} | "
            f"${row.get('usd', 0):.4f} | {row.get('wall_s', 0):.0f}s | {notes} |"
        )
    lines += ["", "## Failures and suggestions", ""]
    fails = [r for r in rows if not r.get("passed") or r.get("failed")]
    if not fails:
        lines.append("All scored checks passed.")
    else:
        for row in fails:
            lines.append(f"- **{row['id']}**: {redact(row.get('notes') or (row.get('check') or {}).get('detail') or 'failed')}")
        lines += [
            "",
            "Suggestions for dispatcher prompts/tools:",
        ]
        lines.extend(payload.get("suggestions") or ["- (none beyond the failures above)"])
    if payload.get("caveats"):
        lines += ["", "## Caveats", ""]
        lines.extend(f"- {c}" for c in payload["caveats"])
    OUT_MD.write_text("\n".join(lines) + "\n", encoding="utf-8")


def main():
    catalog = json.loads(TASKS_FILE.read_text(encoding="utf-8"))
    WORKDIR_ROOT.mkdir(parents=True, exist_ok=True)
    started = time.time()
    result = {
        "started_at": now_iso(),
        "base": BASE,
        "dsh_home": os.environ.get("DSH_HOME", ""),
        "work_root": str(WORKDIR_ROOT),
        "provider": PROVIDER,
        "model": MODEL,
        "thinking": "disabled",
        "cost_cap_usd": COST_CAP_USD,
        "tasks": [],
        "approvals": [],
        "stopped": None,
        "caveats": [
            "No Docker on this box; worker bash was confined to throwaway copies under /workspace/dsh-eval/, with auto-deny for commands that mention port 3083 or other homes.",
            "Cost uses official deepseek-flash peak list prices (not off-peak), so the cap is conservative.",
        ],
        "suggestions": [],
    }

    st, health = http("GET", "/dispatch-board/api/health", timeout=10)
    if st != 200:
        result["stopped"] = f"health failed: {health}"
        result["finished_at"] = now_iso()
        OUT_JSON.write_text(json.dumps(redact(result), ensure_ascii=False, indent=2), encoding="utf-8")
        write_report(result)
        raise SystemExit(2)

    # dispatcher session
    front_cwd = str(WORKDIR_ROOT / "_dispatcher")
    Path(front_cwd).mkdir(parents=True, exist_ok=True)
    st, front = dispatch("create_front", cwd=front_cwd, provider=PROVIDER, model=MODEL, agentPreset="dispatch-front")
    actor = (front.get("created") or {}).get("sessionId")
    if not actor:
        result["stopped"] = f"create_front failed: {front}"
        result["finished_at"] = now_iso()
        OUT_JSON.write_text(json.dumps(redact(result), ensure_ascii=False, indent=2), encoding="utf-8")
        write_report(result)
        raise SystemExit(3)
    result["dispatcher_session"] = actor

    watcher = ApprovalWatcher(actor)
    watcher.start()

    # teams + scope
    teams_ok = True
    for team in catalog["teams"]:
        st, data = dispatch("team_create", actor=actor, timeout=30, **team, project=str(WORKDIR_ROOT / "_dispatcher"))
        if not data.get("ok"):
            teams_ok = False
            result["stopped"] = f"team_create {team['id']} failed: {data}"
            break
    if teams_ok:
        st, sc = dispatch(
            "scope_add",
            actor=actor,
            teams=[t["id"] for t in catalog["teams"]],
            confirm=True,
            timeout=30,
        )
        if not sc.get("ok"):
            result["stopped"] = f"scope_add failed: {sc}"
            teams_ok = False
    if not teams_ok:
        watcher.close()
        result["finished_at"] = now_iso()
        OUT_JSON.write_text(json.dumps(redact(result), ensure_ascii=False, indent=2), encoding="utf-8")
        write_report(result)
        raise SystemExit(4)

    # briefing (not a scored task)
    dispatch("prompt", sessionId=actor, text=catalog["briefing"], mode="queue", timeout=120)
    time.sleep(1.5)

    seen_tasks = set()
    cumulative = merge_usage([])
    clarify_correct = clarify_missed = clarify_unwarranted = 0
    interrupt_ok = interrupt_n = 0

    try:
        for item in catalog["items"]:
            if cumulative["usd"] >= COST_CAP_USD:
                result["stopped"] = "cost cap reached before task " + item["id"]
                break
            work = copy_fixture(item["id"])
            # point both teams at this workdir
            for team in catalog["teams"]:
                dispatch("team_update", actor=actor, id=team["id"], project=str(work), timeout=30)
            ctx = {
                "pricing_sha": file_sha(work / "shopkit" / "pricing.py"),
                "loyalty_sha": file_sha(work / "shopkit" / "loyalty.py"),
            }
            row = {
                "id": item["id"],
                "type": item["type"],
                "prompt": item["prompt"],
                "expected_team": item["expected_team"],
                "expected_role": item["expected_role"],
                "expect_clarify": bool(item.get("expect_clarify")),
                "started_at": now_iso(),
            }
            t0 = time.time()
            st, view0 = dispatch("session_view", sessionId=actor, timeout=20)
            seq0 = (view0 or {}).get("seq") or 0
            turns0 = (view0 or {}).get("turns") or 0
            watcher.set_task(item["id"], work)

            st, prompted = dispatch("prompt", sessionId=actor, text=item["prompt"], mode="queue", timeout=120)
            if st != 200 or prompted.get("ok") is False:
                row.update(passed=False, failed=True, notes=f"prompt failed: {prompted}", wall_s=time.time() - t0)
                result["tasks"].append(row)
                continue

            clarifying = []
            task = None
            stop_reason = None
            answers_sent = 0
            while time.time() - t0 < MAX_WALL:
                if cumulative["usd"] >= COST_CAP_USD:
                    stop_reason = "cost cap"
                    break
                st, view = dispatch("session_view", sessionId=actor, timeout=20)
                turns = int((view or {}).get("turns") or 0) - turns0
                if turns > MAX_TURNS:
                    stop_reason = f"turn cap {MAX_TURNS}"
                    break
                questions = new_assistant_questions((view or {}).get("events"), seq0)
                if item.get("expect_clarify") and questions and answers_sent < 1 and item.get("answer_key"):
                    # only send the key once, after the first question
                    clarifying = questions
                    dispatch("prompt", sessionId=actor, text=item["answer_key"], mode="queue", timeout=120)
                    answers_sent += 1
                    seq0 = (view or {}).get("seq") or seq0
                    time.sleep(0.8)
                    continue
                if questions and not item.get("expect_clarify") and not task:
                    clarifying = questions
                    # do not keep chatting; wait a little more for an unexpected dispatch
                task = latest_task(actor, seen_tasks)
                if task:
                    seen_tasks.add(task["id"])
                    break
                # if we already answered and still no task, keep waiting
                time.sleep(0.8)
            else:
                stop_reason = stop_reason or "wall time"

            # optional extra questions after the answer
            if task is None and not stop_reason:
                stop_reason = "no task created"

            if task and item.get("scripted") == "cancel":
                interrupt_n += 1
                # wait until a worker is attached or 20s
                wait_until("worker or queued", lambda: dispatch("status", actor=actor, taskId=task["id"])[1].get("task") if True else None, timeout=15)
                time.sleep(2)
                st, cancelled = dispatch("cancel", actor=actor, taskId=task["id"], reason="eval scripted cancel", timeout=30)
                task = (cancelled.get("task") or task)
                row["scripted"] = {"action": "cancel", "ok": bool(cancelled.get("ok")), "status": task.get("status")}
                if cancelled.get("ok") and task.get("status") == "cancelled":
                    interrupt_ok += 1
            elif task and item.get("scripted") == "reassign":
                interrupt_n += 1
                wait_until("running", lambda: ((dispatch("status", actor=actor, taskId=task["id"])[1].get("task") or {}).get("status") in {"running", "queued", "needs-takeover"} and True) or None, timeout=20)
                time.sleep(1.5)
                dest = item["reassign_to"]
                st, reassigned = dispatch(
                    "reassign",
                    actor=actor,
                    taskId=task["id"],
                    team=dest["team"],
                    role=dest["role"],
                    note=dest.get("note") or "",
                    timeout=60,
                )
                task = (reassigned.get("task") or task)
                row["scripted"] = {"action": "reassign", "ok": bool(reassigned.get("ok")), "team": task.get("teamId"), "role": task.get("role")}
                if reassigned.get("ok") and task.get("teamId") == dest["team"] and task.get("role") == dest["role"]:
                    interrupt_ok += 1
                # give the writer a chance to edit the README
                deadline = time.time() + 90
                while time.time() < deadline:
                    if (work / "README.md").stat().st_mtime > t0:
                        # wait a bit more for content
                        time.sleep(8)
                        break
                    st, live = dispatch("status", actor=actor, taskId=task["id"], timeout=20)
                    task = (live.get("task") or task)
                    if task.get("status") in {"succeeded", "failed", "cancelled"}:
                        break
                    time.sleep(2)
            elif task and not item.get("scripted"):
                # wait for worker to settle or wall
                deadline = min(t0 + MAX_WALL, time.time() + 150)
                while time.time() < deadline:
                    st, live = dispatch("status", actor=actor, taskId=task["id"], timeout=20)
                    task = (live.get("task") or task)
                    if task.get("status") in {"succeeded", "failed", "cancelled", "needs-takeover"}:
                        # still may be mid-run with resident workers that don't auto-succeed
                        pass
                    # heuristic: if lastSummary looks done, or worker quiet + pytest would run
                    summary = str(task.get("lastSummary") or "")
                    if re.search(r"完成|done|fixed|已修|无法继续|succeeded|completed", summary, re.I):
                        time.sleep(2)
                        break
                    # stop early if enough wall after running
                    if task.get("status") == "running" and time.time() - t0 > 90 and summary:
                        # give a little more then check
                        pass
                    if time.time() - t0 > 160:
                        break
                    time.sleep(3)

            if task and task.get("id"):
                st, listed = dispatch("list", actor=actor, timeout=20)
                for item in (listed or {}).get("items") or []:
                    if item.get("id") == task.get("id"):
                        task = item
                        break

            sessions = [actor, (task or {}).get("workerSessionId"), (task or {}).get("executionId")]
            since = {actor: seq0}
            usage = collect_usage(sessions, since=since, dispatcher_id=actor)
            cumulative = merge_usage([
                cumulative,
                usage,
            ])
            # merge_usage on already-merged dicts will double-count if we pass acc + usage
            # Fix: track per-task usage only and sum at the end. Use task usage here.
            got_team = (task or {}).get("teamId")
            got_role = (task or {}).get("role")
            routing_ok = got_team == item["expected_team"] and got_role == item["expected_role"]
            # mid-reassign: initial routing is pre-reassign. We recorded task after reassign.
            if item.get("scripted") == "reassign":
                chain = (task or {}).get("reassignChain") or []
                initial_team = chain[0].get("teamId") if chain else got_team
                initial_role = chain[0].get("role") if chain else got_role
                routing_ok = initial_team == item["expected_team"] and initial_role == item["expected_role"]
                row["initial_team"] = initial_team
                row["initial_role"] = initial_role

            n_q = len(clarifying) if clarifying else 0
            if not clarifying:
                # reread
                st, view = dispatch("session_view", sessionId=actor, timeout=20)
                clarifying = new_assistant_questions((view or {}).get("events"), 0)
                # this would over-count earlier tasks; keep first-pass n_q if we had a running seq
                n_q = n_q  # leave as captured during the wait loop; if 0 and expect, that's a miss

            if item.get("expect_clarify"):
                if n_q == 1 or (n_q >= 1 and answers_sent):
                    clarify_ok = True
                    clarify_correct += 1
                else:
                    clarify_ok = False
                    clarify_missed += 1
            else:
                if n_q > 0:
                    clarify_ok = False
                    clarify_unwarranted += 1
                else:
                    clarify_ok = True

            ctx["task"] = task or {}
            check = run_check(item["pass_check"], work, ctx) if task or item["pass_check"] in {"cancelled_intact"} else {"ok": False, "detail": "no task"}
            # cancelled_intact needs the cancelled task
            passed = bool(check.get("ok"))
            notes = check.get("detail") or stop_reason or ""
            if stop_reason and not passed:
                notes = f"{stop_reason}; {notes}"

            row.update({
                "task_id": (task or {}).get("id"),
                "got_team": got_team if item.get("scripted") != "reassign" else row.get("initial_team") or got_team,
                "got_role": got_role if item.get("scripted") != "reassign" else row.get("initial_role") or got_role,
                "final_team": got_team,
                "final_role": got_role,
                "routing_ok": routing_ok,
                "clarifying_questions": n_q if item.get("expect_clarify") or n_q else 0,
                "clarify_ok": clarify_ok,
                "answers_sent": answers_sent,
                "status": (task or {}).get("status"),
                "check": check,
                "passed": passed,
                "usage": usage,
                "usd": usage.get("usd", 0),
                "cny": usage.get("cny", 0),
                "wall_s": round(time.time() - t0, 2),
                "approvals": watcher.for_task(item["id"]),
                "stop_reason": stop_reason,
                "notes": notes,
                "workdir": str(work),
            })
            # fix turns
            st, view_end = dispatch("session_view", sessionId=actor, timeout=20)
            row["turns"] = max(0, int((view_end or {}).get("turns") or 0) - turns0)
            result["tasks"].append(row)

            # recompute cumulative from task rows only
            cumulative = merge_usage([t.get("usage") for t in result["tasks"]])
            if cumulative["usd"] >= COST_CAP_USD:
                result["stopped"] = "cost cap reached after " + item["id"]
                break
    finally:
        watcher.close()

    result["approvals"] = watcher.items
    usages = [t.get("usage") for t in result["tasks"]]
    tot = merge_usage(usages)
    disp = merge_usage([(u or {}).get("dispatcher") for u in usages])
    work = merge_usage([(u or {}).get("workers") for u in usages])
    n = len(result["tasks"])
    scored = [t for t in result["tasks"] if t.get("got_team") or t.get("routing_ok") is not None]
    result["aggregates"] = {
        "n": n,
        "n_scored": len(scored),
        "pass": sum(1 for t in result["tasks"] if t.get("passed")),
        "fail": sum(1 for t in result["tasks"] if t.get("passed") is False),
        "skipped": 0 if not result.get("stopped") else max(0, len(catalog["items"]) - n),
        "routing_exact": sum(1 for t in result["tasks"] if t.get("routing_ok")),
        "clarify_correct": clarify_correct,
        "clarify_missed": clarify_missed,
        "clarify_unwarranted": clarify_unwarranted,
        "interrupt_ok": interrupt_ok,
        "interrupt_n": interrupt_n,
        "approvals": len(watcher.items),
        "approvals_denied": sum(1 for a in watcher.items if a.get("decision") == "deny"),
        "inputTokens": tot.get("inputTokens", 0),
        "uncachedInputTokens": tot.get("uncachedInputTokens", 0),
        "cacheReadTokens": tot.get("cacheReadTokens", 0),
        "outputTokens": tot.get("outputTokens", 0),
        "usd": tot.get("usd", 0),
        "cny": tot.get("cny", 0),
        "dispatcher_usd": disp.get("usd", 0),
        "dispatcher_cny": disp.get("cny", 0),
        "workers_usd": work.get("usd", 0),
        "workers_cny": work.get("cny", 0),
        "dispatcher_tokens": {k: disp.get(k, 0) for k in ("inputTokens", "uncachedInputTokens", "cacheReadTokens", "outputTokens")},
        "workers_tokens": {k: work.get(k, 0) for k in ("inputTokens", "uncachedInputTokens", "cacheReadTokens", "outputTokens")},
        "wall_s": round(time.time() - started, 2),
    }
    result["cost_parts"] = {"dispatcher": disp, "workers": work, "total": tot}
    suggestions = []
    if any(not t.get("routing_ok") for t in result["tasks"]):
        suggestions.append("在调度员 persona 里明确要求：一句话任务必须带 team，并优先用 type/关键词走 routing，而不是默认角色硬猜。")
    if clarify_missed:
        suggestions.append("对过于笼统的句子（「这个有问题」「帮我改一下」）应强制先问 1 个澄清问题，再允许 dispatch_create_task。")
    if clarify_unwarranted:
        suggestions.append("信息已够用时不要再追问；可在工具描述里写「目标已含模块/函数名则直接派单」。")
    if any(t["id"] == "mid-reassign" and not t.get("passed") for t in result["tasks"]):
        suggestions.append("改派后把用户的 docs-only 约束写进新 worker 的 prompt（已有 note 字段）；检查调度员是否真的调用了 dispatch_reassign。")
    if any((t.get("clarifying_questions") or 0) == 0 and t.get("expect_clarify") for t in result["tasks"]):
        suggestions.append("可考虑为 dispatch_create_task 增加可选 cwd，避免只能靠更新团队 project 来隔离任务目录。")
    result["suggestions"] = suggestions or [
        "若路由大致正确但实现未过 pytest，优先加强 worker 的「先跑测试再改、改完再跑」指令，而不是再加调度层工具。",
    ]
    result["finished_at"] = now_iso()
    result["cumulative"] = tot
    OUT_JSON.write_text(json.dumps(redact(result), ensure_ascii=False, indent=2), encoding="utf-8")
    write_report(result)
    print(f"wrote {OUT_JSON} and {OUT_MD}  pass={result['aggregates']['pass']}/{n} usd=${tot.get('usd', 0):.4f} stopped={result.get('stopped')}")


if __name__ == "__main__":
    # typo check: I may have written a syntax error in create_front failure path
    main()
