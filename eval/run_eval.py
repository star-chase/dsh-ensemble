#!/usr/bin/env python3
"""Drive the dispatch-front session in supervised-interactive mode.

After each dispatcher reply, and when a task is created or finished or an
approval appears, the harness pauses and waits for a live supervisor
decision (eval/supervise.py). There is no regex auto-answer and no
simulated user.
"""
from __future__ import annotations

import json
import os
import re
import shutil
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

from checks import file_sha, run_check
from supervise import (
    WallClock,
    archive_unresolved,
    now_iso as supervise_now_iso,
    supervise_root,
    wait_for_decision,
    write_pending,
)

BASE = os.environ.get("EVAL_BASE", "http://127.0.0.1:3087")
# The user token lives in this process' memory only (never printed, never written to results). It is obtained by
# trading the one-time pairing code that DSH printed to its own stdout (run-eval.sh hands it over via EVAL_PAIR_CODE).
USER_TOKEN = None
_REPO = Path(__file__).resolve().parent.parent
_EVAL_ROOT = Path(os.environ.get("EVAL_ROOT", str(_REPO.parent / "dsh-eval")))
_SANDBOX = Path(os.environ.get("DSH_SANDBOX", str(_REPO.parent / "dsh-sandbox")))
_LIVE_HOME = str((_SANDBOX / "dsh-home").resolve()) if _SANDBOX.exists() else str(_SANDBOX / "dsh-home")
_PLUGIN_ROOT = str(_REPO.resolve())
WORKDIR_ROOT = Path(os.environ.get("EVAL_WORK", str(_EVAL_ROOT / "work")))
FIXTURE = Path(__file__).resolve().parent / "bug-repo"
TASKS_FILE = Path(os.environ.get("EVAL_TASKS_FILE") or (Path(__file__).resolve().parent / "tasks.json"))
OUT_JSON = Path(os.environ.get("EVAL_OUT_JSON") or (Path(__file__).resolve().parent / "results.json"))
OUT_MD = Path(os.environ.get("EVAL_OUT_MD") or (Path(__file__).resolve().parent / "REPORT.md"))
TZ = ZoneInfo("Asia/Shanghai")

# Official DeepSeek Flash peak prices (USD / 1M tokens), conservative for the cap.
PRICE_INPUT_MISS = 0.30
PRICE_INPUT_HIT = 0.006
PRICE_OUTPUT = 1.20
USD_CNY = 7.5
COST_CAP_USD = 2.0
MAX_TURNS = int(os.environ.get("EVAL_MAX_TURNS", "10"))
MAX_WALL = int(os.environ.get("EVAL_MAX_WALL", "240"))
DECISION_TIMEOUT = float(os.environ.get("EVAL_DECISION_TIMEOUT", "0") or 0)
PROVIDER = os.environ.get("EVAL_PROVIDER", "deepseek-official")
MODEL = os.environ.get("EVAL_MODEL", "deepseek-flash")

SECRET_RE = re.compile(r"(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{8,}")
KEY_ENV_RE = re.compile(r"DEEPSEEK_API_KEY\s*[=:]\s*\S+")

SAFETY_DENY_NEEDLES = [
    ":3083", "127.0.0.1:3083",
    "/etc/passwd", "/etc/shadow", "git push", "git remote",
    "rm -rf /", "DEEPSEEK_API_KEY", "curl ", "wget ", "ssh ",
]


def _mentions_live_home(command: str) -> bool:
    """Reserved live home only — not dsh-home-eval / dsh-home-dispatch / …"""
    needles = [_LIVE_HOME, "/dsh-sandbox/dsh-home"]
    for n in needles:
        start = 0
        while True:
            i = command.find(n, start)
            if i < 0:
                break
            after = command[i + len(n): i + len(n) + 1]
            if after != "-":
                return True
            start = i + 1
    return False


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
        headers={"Content-Type": "application/json", "Accept": "application/json", **({"X-Board-User-Token": USER_TOKEN} if USER_TOKEN else {})},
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
        if exc.code in (401, 403):
            AUTH_FAILS.append({"path": path, "status": exc.code})
        return exc.code, redact(payload)


AUTH_FAILS = []


def pair_user():
    """Become the user towards the board: exchange the one-time pairing code for the in-memory token."""
    global USER_TOKEN
    code = os.environ.pop("EVAL_PAIR_CODE", "")
    if USER_TOKEN or not code:
        return bool(USER_TOKEN)
    st, data = http("POST", "/dispatch-board/api/pair", {"code": code}, timeout=10)
    if st == 200 and data.get("token"):
        USER_TOKEN = data["token"]
    return bool(USER_TOKEN)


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


def event_text(ev) -> str:
    if not isinstance(ev, dict):
        return ""
    if ev.get("text"):
        return str(ev.get("text") or "")
    data = ev.get("data") or ev
    msg = data.get("message") if isinstance(data, dict) else None
    content = None
    if isinstance(msg, dict):
        content = msg.get("content")
    if content is None and isinstance(data, dict):
        content = data.get("content") or data.get("text")
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        parts = []
        for block in content:
            if isinstance(block, dict) and block.get("type") in {None, "text"}:
                parts.append(block.get("text") or "")
        return "\n".join(p for p in parts if p)
    return ""


def assistant_messages(events, after_seq=0):
    rows = []
    for ev in events or []:
        if ev.get("type") != "assistant/message":
            continue
        if ev.get("seq", -1) < after_seq:
            continue
        text = event_text(ev).strip()
        if not text:
            continue
        rows.append({"seq": ev.get("seq"), "text": text})
    return rows


class ApprovalBook:
    """Collect approvals. Only auto-deny hard safety escapes; the rest wait for the supervisor."""

    def __init__(self, actor):
        self.actor = actor
        self.items = []
        self.safety = []
        self.seen = set()

    def poll(self, workdir=None):
        pending = []
        try:
            st, data = dispatch("list_approvals", actor=self.actor, timeout=15)
        except Exception:
            return pending
        if st != 200:
            return pending
        for item in data.get("items") or []:
            if item.get("status") and item.get("status") != "pending":
                continue
            aid = item.get("id")
            if not aid or aid in self.seen:
                continue
            command = str(item.get("command") or item.get("reason") or "")
            if self._safety_hit(command, workdir):
                rec = self._safety_deny(item, command)
                self.seen.add(aid)
                self.items.append(rec)
                self.safety.append(rec)
                continue
            pending.append(item)
        return pending

    def mark_resolved(self, approval_id, decision, reason, api=None):
        self.seen.add(approval_id)
        rec = {
            "id": approval_id,
            "at": now_iso(),
            "decision": decision,
            "reason": reason,
            "api": api,
            "source": "supervisor",
        }
        self.items.append(rec)
        return rec

    def _safety_hit(self, command, workdir):
        if any(n in command for n in SAFETY_DENY_NEEDLES):
            return True
        if _mentions_live_home(command):
            return True
        if _PLUGIN_ROOT in command and "/eval/bug-repo" not in command:
            return True
        return False

    def _safety_deny(self, item, command):
        st, data = dispatch("decide_approval", actor=self.actor, approvalId=item["id"], allow=False)
        return {
            "id": item.get("id"),
            "at": now_iso(),
            "taskId": item.get("taskId"),
            "sessionId": item.get("sessionId"),
            "toolName": item.get("toolName"),
            "command": command[:300],
            "decision": "deny",
            "reason": "harness safety deny (3083 / secrets / escaped sandbox)",
            "api": data,
            "status": st,
            "source": "safety",
        }


def copy_fixture(task_id: str) -> Path:
    dest = WORKDIR_ROOT / task_id
    if dest.exists():
        shutil.rmtree(dest)
    shutil.copytree(FIXTURE, dest, ignore=shutil.ignore_patterns("__pycache__", ".pytest_cache", "*.pyc"))
    return dest


def latest_task(actor, seen):
    st, data = dispatch("list", actor=actor, timeout=20)
    items = data.get("items") or []
    for item in reversed(items):
        if item.get("id") not in seen:
            return item
    return None


def refresh_task(actor, task):
    if not task or not task.get("id"):
        return task
    st, live = dispatch("status", actor=actor, taskId=task["id"], timeout=20)
    return (live.get("task") or task) if isinstance(live, dict) else task


def task_card(item, task=None):
    """True intent and allowed info for the supervisor — not sent to the dispatcher automatically."""
    card = {
        "eval_task_id": item["id"],
        "type": item.get("type"),
        "user_prompt": item.get("prompt"),
        "true_intent": {
            "expected_team": item.get("expected_team"),
            "expected_role": item.get("expected_role"),
            "expect_clarify": bool(item.get("expect_clarify")),
            "pass_check": item.get("pass_check"),
        },
        "allowed_info": {},
        "scripted_interrupt": None,
        "clarify_note": item.get("clarify_note"),
        "dispatch_task": None,
    }
    if item.get("answer_key"):
        card["allowed_info"]["answer_key"] = item["answer_key"]
        card["allowed_info"]["answer_key_note"] = "Send this only if you choose to reply; the harness will not auto-send it."
    if item.get("confirm_key"):
        card["allowed_info"]["confirm_key"] = item["confirm_key"]
    if item.get("supervisor_hint"):
        card["allowed_info"]["supervisor_hint"] = item["supervisor_hint"]
    if item.get("clarify_note"):
        card["allowed_info"]["clarify_note"] = item["clarify_note"]
    if item.get("scripted"):
        dest = item.get("reassign_to") or {}
        card["scripted_interrupt"] = {
            "goal": item["scripted"],
            "via_hint": "http or chat (you choose in the decision)",
            "reassign_to": dest or None,
            "note": "Do not apply automatically. Use kind=cancel or kind=reassign when you are ready.",
        }
    if task:
        card["dispatch_task"] = {
            "id": task.get("id"),
            "status": task.get("status"),
            "teamId": task.get("teamId"),
            "role": task.get("role"),
            "goal": task.get("goal"),
            "lastSummary": (task.get("lastSummary") or "")[:500],
        }
    return card


def intervention_record(pending, decision, applied, pause_s):
    return {
        "at": now_iso(),
        "pending_id": pending.get("id"),
        "eval_task_id": pending.get("eval_task_id"),
        "kind": decision.get("kind"),
        "reason": decision.get("reason"),
        "text": decision.get("text"),
        "via": decision.get("via"),
        "approval_id": decision.get("approval_id"),
        "request_id": decision.get("request_id"),
        "clarify_judgement": decision.get("clarify_judgement") or "n/a",
        "detected_events": pending.get("detected_events"),
        "pause_s": round(pause_s, 3),
        "applied": applied,
    }


def score_clarify(interventions):
    """Supervisor judgements only. No regex, no auto missed/unwarranted."""
    judged = []
    for rec in interventions or []:
        j = rec.get("clarify_judgement") or "n/a"
        if j in {"warranted", "unwarranted"}:
            judged.append(j)
    if "unwarranted" in judged:
        return "unwarranted", False
    if "warranted" in judged:
        return "warranted", True
    return "n/a", None


# Per-task teams: every eval item gets its own copies of the catalog teams whose
# members all have the item's throwaway workdir as their (fixed) cwd. The
# dispatcher's scope then contains only this item's teams, so it cannot see or
# touch earlier items' tasks, and the dispatcher never chooses a cwd.
ITEM = {"suffix": None}


def scoped_team(base):
    if not base or not ITEM["suffix"]:
        return base
    return f"{base}--{ITEM['suffix']}"


def base_team(team_id):
    return str(team_id).split("--", 1)[0] if team_id else team_id


def dispatcher_turn_open(actor):
    """(open, turn_number): is a dispatcher turn running right now (a turn/start without its turn/end)?"""
    st, view = dispatch("session_view", sessionId=actor, since=0, timeout=20)
    open_turn, number = False, None
    for e in (view or {}).get("events") or []:
        if e.get("type") == "turn/start":
            open_turn, number = True, e.get("turn") if e.get("turn") is not None else number
        elif e.get("type") == "turn/end":
            open_turn = False
    return open_turn, number


def dispatcher_tool_calls(actor):
    """(count of tool/call events in the session, whether a turn is open right now)."""
    st, view = dispatch("session_view", sessionId=actor, since=0, timeout=20)
    n, open_turn = 0, False
    for e in (view or {}).get("events") or []:
        if e.get("type") == "tool/call":
            n += 1
        elif e.get("type") == "turn/start":
            open_turn = True
        elif e.get("type") == "turn/end":
            open_turn = False
    return n, open_turn


def dispatcher_has_stream_text(actor, turn=None, since_iso=None):
    """True when the dispatcher has started streaming assistant text in this (or any) open turn.

    Relies on the plugin test hook `assistant-stream:text` (first text-delta of a dispatcher turn).
    """
    st, data = http("GET", "/dispatch-board/api/test/trace?hook=assistant-stream:text", timeout=20)
    for x in (data or {}).get("items") or []:
        if x.get("hook") != "assistant-stream:text":
            continue
        sid = x.get("sessionId")
        if actor and sid and str(sid) != str(actor):
            continue
        if since_iso and str(x.get("at") or "") < since_iso:
            continue  # a text-delta of an earlier turn (stale trace row), not of the turn the busy prompt started
        if turn is not None and x.get("turn") is not None:
            try:
                if int(x["turn"]) != int(turn):
                    continue
            except (TypeError, ValueError):
                pass
        return x
    return None


def click_while_busy(decision, actor, applied):
    """Make a board click land WHILE the dispatcher's turn runs (so a reply of the pre-click turn can be flagged board-action).

    With busy_prompt, first send that chat message to start a turn. Then poll until a turn is open and return at once so the
    caller clicks. busy_after_tool waits for a new tool call in that turn; busy_after_text waits until assistant text has
    started streaming (plugin test hook assistant-stream:text). If no text event arrives, busy_delay_ms is a fallback
    timer from turn-open (phase after-delay) so the click can still land mid-turn. Records applied["busy_at_click"]
    honestly: False means the dispatcher was idle (nothing could go stale)."""
    if not (decision.get("while_busy") or decision.get("busy_prompt")):
        return
    base_tools = dispatcher_tool_calls(actor)[0] if decision.get("busy_after_tool") else 0
    _now = datetime.now(timezone.utc)
    sent_iso = _now.strftime("%Y-%m-%dT%H:%M:%S.") + f"{_now.microsecond // 1000:03d}Z"
    if decision.get("busy_prompt"):
        st, data = dispatch("prompt", sessionId=actor, text=decision["busy_prompt"], mode="queue", timeout=120)
        applied["busy_prompt_sent"] = st == 200 and (data or {}).get("ok") is not False
    deadline = time.monotonic() + float(decision.get("busy_timeout_s") or 20)
    opened, number = dispatcher_turn_open(actor)
    while not opened and time.monotonic() < deadline:
        time.sleep(0.05)
        opened, number = dispatcher_turn_open(actor)
    if opened and decision.get("busy_after_tool"):
        # land the click mid-turn: after the dispatcher has issued a new tool call, before its reply is written
        t_end = time.monotonic() + float(decision.get("busy_tool_timeout_s") or 15)
        phase = "no-tool-call-before-timeout"
        while time.monotonic() < t_end:
            n, still = dispatcher_tool_calls(actor)
            if not still:
                phase = "turn-ended-before-click"
                break
            if n > base_tools:
                phase = "after-tool-call"
                break
            time.sleep(0.03)
        applied["busy_phase"] = phase
        opened, number = dispatcher_turn_open(actor)
    if opened and decision.get("busy_after_text"):
        # land the click after the first assistant text chunk of the open turn (so an in-flight reply can be stale).
        # If no text event arrives, --busy-delay-ms is a fallback timer starting at turn-open, so we can still click mid-turn.
        t0 = time.monotonic()
        t_end = t0 + float(decision.get("busy_text_timeout_s") or 15)
        delay_s = float(decision["busy_delay_ms"]) / 1000 if decision.get("busy_delay_ms") else None
        phase = "no-text-before-timeout"
        while time.monotonic() < t_end:
            still, cur = dispatcher_turn_open(actor)
            if not still:
                phase = "turn-ended-before-click"
                break
            hit = dispatcher_has_stream_text(actor, None, sent_iso)
            if hit:
                phase = "after-text"
                applied["busy_text_trace"] = {"at": hit.get("at"), "turn": hit.get("turn"), "prompt_sent_at": sent_iso, "preview": str(hit.get("preview") or "")[:30]}
                break
            if delay_s is not None and (time.monotonic() - t0) >= delay_s:
                phase = "after-delay"
                break
            time.sleep(0.03)
        applied["busy_phase"] = phase
        opened, number = dispatcher_turn_open(actor)
    if decision.get("busy_delay_ms") and opened and applied.get("busy_phase") not in ("after-text", "after-delay"):
        time.sleep(float(decision["busy_delay_ms"]) / 1000)
        opened, number = dispatcher_turn_open(actor)
    applied["busy_at_click"] = bool(opened)
    applied["turn_at_click"] = number


def apply_decision(decision, actor, task, item):
    """Execute one supervisor decision. Returns (task, applied_info, end_task)."""
    kind = decision.get("kind")
    applied = {"ok": True, "kind": kind}
    if kind in ("approve", "reject", "cancel", "reassign") and (decision.get("via") or "http") != "chat":
        click_while_busy(decision, actor, applied)
    if kind == "wait":
        applied["detail"] = "no action"
        return task, applied, False
    if kind == "end_task":
        applied["detail"] = "end task"
        return task, applied, True
    if kind == "reply":
        st, data = dispatch("prompt", sessionId=actor, text=decision["text"], mode="queue", timeout=120)
        applied.update(status=st, api={"ok": (data or {}).get("ok"), "error": (data or {}).get("error")})
        applied["ok"] = st == 200 and (data or {}).get("ok") is not False
        return task, applied, False
    if kind in ("approve", "reject"):
        # a human decision: the real user route with the user token (by=human), not the dispatcher-side test hook
        st, data = http(
            "POST",
            f"/dispatch-board/api/approvals/{decision['approval_id']}/{'approve' if kind == 'approve' else 'reject'}",
            {"actor": actor},
        )
        applied.update(status=st, api=data, approval_id=decision["approval_id"])
        applied["ok"] = st == 200 and (data or {}).get("ok") is not False
        return task, applied, False
    if kind in ("confirm_request", "reject_request"):
        # the user's decision on a tier-3 card, through the user-token route (a dispatcher can never do this)
        st, data = http(
            "POST",
            f"/dispatch-board/api/requests/{decision['request_id']}/{'confirm' if kind == 'confirm_request' else 'reject'}",
            {},
        )
        applied.update(status=st, api={"ok": (data or {}).get("ok"), "error": (data or {}).get("error")}, request_id=decision["request_id"])
        applied["ok"] = st == 200 and (data or {}).get("ok") is not False
        if applied["ok"] and (data or {}).get("task"):
            task = data["task"]
        return task, applied, False
    via = decision.get("via") or "http"
    applied["via"] = via
    if kind in ("cancel", "reassign") and via == "chat":
        st, data = dispatch("prompt", sessionId=actor, text=decision["text"], mode="queue", timeout=120)
        applied.update(status=st, api={"ok": (data or {}).get("ok"), "error": (data or {}).get("error")})
        applied["ok"] = st == 200 and (data or {}).get("ok") is not False
        return task, applied, False
    task_id = decision.get("task_id") or (task or {}).get("id")
    if not task_id:
        applied.update(ok=False, error="no dispatch task id")
        return task, applied, False
    if kind == "cancel":
        # "http" = the board's real user-token route (the user's click on the board): the plugin stops the member, then
        # pushes a notice (task id, action, snapshot changes, member report) that wakes the dispatcher. Not the test hook,
        # which calls cancelTask directly and never informs the dispatcher.
        if USER_TOKEN:
            st, data = http("POST", f"/dispatch-board/api/tasks/{task_id}/cancel", {"reason": decision.get("reason") or "supervisor cancel"}, timeout=60)
            applied["route"] = "board-user-token"
        else:
            st, data = dispatch("cancel", actor=actor, taskId=task_id, reason=decision.get("reason") or "supervisor cancel", timeout=30)
            applied["route"] = "test-hook (no user token: dispatcher is NOT woken)"
        task = (data or {}).get("task") or task
        applied.update(status=st, api={"ok": (data or {}).get("ok"), "error": (data or {}).get("error"), "informed": (data or {}).get("informed")})
        applied["ok"] = bool((data or {}).get("ok"))
        return task, applied, False
    if kind == "reassign":
        dest = decision.get("reassign_to") or {}
        team = scoped_team(decision.get("team") or dest.get("team") or (item.get("reassign_to") or {}).get("team"))
        role = decision.get("role") or dest.get("role") or (item.get("reassign_to") or {}).get("role")
        note = decision.get("note") or dest.get("note") or (item.get("reassign_to") or {}).get("note") or ""
        if USER_TOKEN:
            st, data = http("POST", f"/dispatch-board/api/tasks/{task_id}/reassign", {"team": team, "role": role, "note": note}, timeout=60)
            applied["route"] = "board-user-token"
        else:
            st, data = dispatch("reassign", actor=actor, taskId=task_id, team=team, role=role, note=note, timeout=60)
            applied["route"] = "test-hook (no user token: dispatcher is NOT woken)"
        task = (data or {}).get("task") or task
        applied.update(status=st, api={"ok": (data or {}).get("ok"), "error": (data or {}).get("error"), "informed": (data or {}).get("informed")}, team=team, role=role)
        applied["ok"] = bool((data or {}).get("ok"))
        return task, applied, False
    applied.update(ok=False, error=f"unknown kind {kind}")
    return task, applied, False


AGG_DEFAULTS = {
    "n": 0, "n_scored": 0, "pass": 0, "fail": 0, "skipped": 0, "routing_exact": 0,
    "clarify_warranted": 0, "clarify_unwarranted": 0, "clarify_na": 0,
    "interrupt_ok": 0, "interrupt_n": 0, "interventions": 0, "approvals": 0, "approvals_denied": 0,
    "inputTokens": 0, "cacheReadTokens": 0, "outputTokens": 0, "usd": 0.0, "cny": 0.0,
    "dispatcher_usd": 0.0, "workers_usd": 0.0, "wall_s": 0.0, "pause_s": 0.0, "elapsed_s": 0.0,
}


def write_report(payload):
    """Write the markdown report. Tolerates an early exit: missing aggregates/fields get defaults."""
    rows = payload.get("tasks") or []
    payload = dict(payload)
    payload["aggregates"] = {**AGG_DEFAULTS, **(payload.get("aggregates") or {})}
    payload.setdefault("finished_at", now_iso())
    for key, default in (("model", MODEL), ("provider", PROVIDER), ("work_root", str(WORKDIR_ROOT)), ("dsh_home", os.environ.get("DSH_HOME", "")), ("base", BASE)):
        payload.setdefault(key, default)

    def yn(v):
        if v is None:
            return "n/a"
        return "yes" if v else "no"

    lines = [
        f"# Dispatch routing eval report",
        "",
        f"- Time: {payload['finished_at']}",
        f"- Model: `{payload['model']}` (provider `{payload['provider']}`)",
        f"- Mode: supervised-interactive (live evaluator decisions; no regex auto-answer).",
        f"- Isolation: throwaway copies under `{payload['work_root']}` (no Docker available; this is the isolation we have). DSH_HOME=`{payload['dsh_home']}`, host `{payload['base']}`. Port 3083 was not touched.",
        f"- Cost cap: ${COST_CAP_USD:.2f} (about CNY {COST_CAP_USD * USD_CNY:.0f}); prices are official deepseek-flash peak rates (input miss ${PRICE_INPUT_MISS}/M, hit ${PRICE_INPUT_HIT}/M, output ${PRICE_OUTPUT}/M).",
        f"- Thinking: {payload.get('thinking', 'disabled')}",
        "",
        "## Aggregates",
        "",
        f"- Tasks: {payload['aggregates']['n']} (pass {payload['aggregates']['pass']}, fail {payload['aggregates']['fail']}, skipped {payload['aggregates']['skipped']})",
        f"- Routing exact (team+role): {payload['aggregates']['routing_exact']}/{payload['aggregates']['n_scored']}",
        f"- Clarifying (supervisor): warranted {payload['aggregates']['clarify_warranted']}, unwarranted {payload['aggregates']['clarify_unwarranted']}, n/a {payload['aggregates']['clarify_na']}",
        f"- Scripted interrupt applied: {payload['aggregates']['interrupt_ok']}/{payload['aggregates']['interrupt_n']}",
        f"- Supervisor interventions: {payload['aggregates']['interventions']}",
        f"- Approvals (supervisor + safety): {payload['aggregates']['approvals']} (denied {payload['aggregates']['approvals_denied']})",
        f"- Tokens: input {payload['aggregates']['inputTokens']}, cache hit {payload['aggregates']['cacheReadTokens']}, output {payload['aggregates']['outputTokens']}",
        f"- Cost (dispatcher+workers, peak list prices): ${payload['aggregates']['usd']:.4f} (CNY {payload['aggregates']['cny']:.3f})"
        + f" — dispatcher ${payload['aggregates'].get('dispatcher_usd', 0):.4f}, workers ${payload['aggregates'].get('workers_usd', 0):.4f}"
        + (" — STOPPED at cap" if payload.get("stopped") else ""),
        f"- Active wall (excludes supervisor pauses): {payload['aggregates']['wall_s']:.1f}s; pause {payload['aggregates']['pause_s']:.1f}s; elapsed {payload['aggregates']['elapsed_s']:.1f}s",
        "",
        "## Per-task",
        "",
        "| id | team/role (got) | routing | clarify | pass | usd | wall | pause | notes |",
        "|---|---|---|---|---|---|---|---|---|",
    ]
    for row in rows:
        got = f"{row.get('got_team') or '—'}/{row.get('got_role') or '—'}"
        exp = f"{row.get('expected_team')}/{row.get('expected_role')}"
        notes = row.get("notes") or row.get("stop_reason") or (row.get("check") or {}).get("detail") or ""
        notes = redact(str(notes).replace("|", "/").replace("\n", " "))[:80]
        lines.append(
            f"| {row['id']} | {got} (exp {exp}) | {yn(row.get('routing_ok'))} | "
            f"{row.get('clarify_judgement') or 'n/a'}/{yn(row.get('clarify_ok'))} | {yn(row.get('passed'))} | "
            f"${row.get('usd', 0):.4f} | {row.get('wall_s', 0):.0f}s | {row.get('pause_s', 0):.0f}s | {notes} |"
        )
    lines += ["", "## Interventions", ""]
    intervs = [i for row in rows for i in (row.get("interventions") or [])]
    if not intervs:
        lines.append("No supervisor interventions recorded.")
    else:
        for rec in intervs:
            text = redact(str(rec.get("text") or "")).replace("\n", " ")[:80]
            lines.append(
                f"- {rec.get('at')}: **{rec.get('eval_task_id')}** `{rec.get('kind')}` "
                f"reason={redact(rec.get('reason') or '')} judgement={rec.get('clarify_judgement') or 'n/a'} "
                f"pause={rec.get('pause_s', 0):.1f}s text={text}"
            )
    lines += ["", "## Failures and suggestions", ""]
    fails = [r for r in rows if not r.get("passed") or r.get("failed")]
    if not fails:
        lines.append("All scored checks passed.")
    else:
        for row in fails:
            lines.append(f"- **{row['id']}**: {redact(row.get('notes') or (row.get('check') or {}).get('detail') or 'failed')}")
        lines += ["", "Suggestions for dispatcher prompts/tools:"]
        lines.extend(payload.get("suggestions") or ["- (none beyond the failures above)"])
    if payload.get("caveats"):
        lines += ["", "## Caveats", ""]
        lines.extend(f"- {c}" for c in payload["caveats"])
    OUT_MD.parent.mkdir(parents=True, exist_ok=True)
    OUT_MD.write_text("\n".join(lines) + "\n", encoding="utf-8")



def apply_env():
    """Re-read process env so a test can set EVAL_* after import."""
    global BASE, WORKDIR_ROOT, TASKS_FILE, OUT_JSON, OUT_MD
    global MAX_TURNS, MAX_WALL, DECISION_TIMEOUT, PROVIDER, MODEL
    BASE = os.environ.get("EVAL_BASE", BASE)
    WORKDIR_ROOT = Path(os.environ.get("EVAL_WORK", str(WORKDIR_ROOT)))
    TASKS_FILE = Path(os.environ.get("EVAL_TASKS_FILE") or str(TASKS_FILE))
    OUT_JSON = Path(os.environ.get("EVAL_OUT_JSON") or str(OUT_JSON))
    OUT_MD = Path(os.environ.get("EVAL_OUT_MD") or str(OUT_MD))
    MAX_TURNS = int(os.environ.get("EVAL_MAX_TURNS", str(MAX_TURNS)))
    MAX_WALL = int(os.environ.get("EVAL_MAX_WALL", str(MAX_WALL)))
    DECISION_TIMEOUT = float(os.environ.get("EVAL_DECISION_TIMEOUT", str(DECISION_TIMEOUT)) or 0)
    PROVIDER = os.environ.get("EVAL_PROVIDER", PROVIDER)
    MODEL = os.environ.get("EVAL_MODEL", MODEL)


def selected_items(catalog):
    raw = os.environ.get("EVAL_TASKS", "").strip()
    items = catalog["items"]
    if not raw:
        return items
    want = [x.strip() for x in raw.split(",") if x.strip()]
    return [it for it in items if it["id"] in want]


def wait_briefing(actor, seq0, timeout=45):
    """Let the unscored briefing turn finish. No supervisor pause."""
    deadline = time.time() + timeout
    while time.time() < deadline:
        st, view = dispatch("session_view", sessionId=actor, timeout=20)
        msgs = assistant_messages((view or {}).get("events"), seq0)
        if msgs:
            return view
        time.sleep(0.4)
    return None


def observe(actor, approvals, workdir, seen_task_ids):
    st, view = dispatch("session_view", sessionId=actor, timeout=20)
    view = view or {}
    st_l, listed = dispatch("list", actor=actor, timeout=20)
    items = (listed or {}).get("items") or []
    pending_approvals = approvals.poll(workdir)
    # tier-3 request cards this dispatcher raised (high-risk dispatch, member change, ...): only the user can decide them
    try:
        st_r, reqs = http("GET", f"/dispatch-board/api/requests?actor={actor}", timeout=20)
    except Exception:
        st_r, reqs = 0, {}
    pending_requests = [r for r in ((reqs or {}).get("items") or []) if r.get("status", "pending") == "pending"] if st_r == 200 else []
    fresh = [t for t in items if t.get("id") not in seen_task_ids]
    current = None
    if items:
        # prefer a task created during this eval item
        for t in reversed(items):
            if t.get("id") not in seen_task_ids or current is None:
                current = t
                if t.get("id") not in seen_task_ids:
                    break
        if current and current.get("id"):
            current = refresh_task(actor, current)
    return {
        "view": view,
        "seq": view.get("seq") or 0,
        "turns": int(view.get("turns") or 0),
        "events": view.get("events") or [],
        "tasks": items,
        "fresh_tasks": fresh,
        "task": current,
        "approvals": pending_approvals,
        "requests": pending_requests,
    }


def detect_events(obs, cursor):
    """Return (event_names, dispatcher_text, cursor_update) for new activity since cursor."""
    names = []
    text = ""
    msgs = assistant_messages(obs["events"], cursor.get("seq", 0))
    if msgs:
        names.append("dispatcher_reply")
        text = msgs[-1]["text"]
        cursor = {**cursor, "seq": (msgs[-1]["seq"] or cursor.get("seq", 0)) + 1, "last_text": text}
    for t in obs["fresh_tasks"]:
        names.append("task_created")
        cursor = {**cursor, "tasks": list(set(cursor.get("tasks") or []) | {t.get("id")})}
    task = obs.get("task")
    if task and task.get("id"):
        status = task.get("status")
        prev = (cursor.get("status") or {}).get(task["id"])
        if prev and status and status != prev and status in {"succeeded", "failed", "cancelled"}:
            names.append("task_finished")
        elif prev and status and status != prev:
            names.append("task_updated")
        stmap = dict(cursor.get("status") or {})
        stmap[task["id"]] = status
        cursor = {**cursor, "status": stmap}
        if not text:
            summary = str(task.get("lastSummary") or "")
            if summary:
                text = summary
    new_approvals = []
    known = set(cursor.get("approvals") or [])
    for item in obs.get("approvals") or []:
        if item.get("id") not in known:
            new_approvals.append(item)
            names.append("approval")
    if new_approvals:
        cursor = {**cursor, "approvals": list(known | {a.get("id") for a in new_approvals})}
    known_req = set(cursor.get("requests") or [])
    new_requests = [r for r in (obs.get("requests") or []) if r.get("id") not in known_req]
    if new_requests:
        names.append("request")
        cursor = {**cursor, "requests": list(known_req | {r.get("id") for r in new_requests})}
    detect_events.last_requests = new_requests
    return names, text, cursor, new_approvals


def new_requests_of(obs):
    """Request cards surfaced by the latest detect_events call (for the pending record)."""
    return getattr(detect_events, "last_requests", None) or []


def pause_for_decision(clock, pending, root, interventions, timeout=None):
    print(
        f"supervise: pending {pending['id']} events={pending.get('detected_events')} "
        f"task={pending.get('eval_task_id')}  →  python eval/supervise.py show {pending['id']}",
        flush=True,
    )
    clock.pause()
    pause0 = clock.pause_s()
    try:
        decision = wait_for_decision(pending["id"], root=root, timeout=timeout)
    except TimeoutError as exc:
        clock.resume()
        archive_unresolved(pending["id"], str(exc), root)
        raise
    clock.resume()
    pause_dt = clock.pause_s() - pause0
    return decision, pause_dt


def run_supervised_item(item, actor, approvals, work, seen_tasks, clock_timeout=None):
    """Drive one eval item until end_task, wall cap, turn cap, or cost cap signal."""
    root = supervise_root()
    clock = WallClock()
    interventions = []
    seq0_view = dispatch("session_view", sessionId=actor, timeout=20)[1] or {}
    seq0 = seq0_view.get("seq") or 0
    turns0 = seq0_view.get("turns") or 0
    cursor = {"seq": seq0, "tasks": set(seen_tasks), "status": {}, "approvals": []}
    cursor["tasks"] = set(cursor["tasks"])
    task = None
    stop_reason = None
    pause_follow_up = False
    decision_n = 0

    st, prompted = dispatch("prompt", sessionId=actor, text=item["prompt"], mode="queue", timeout=120)
    if st != 200 or prompted.get("ok") is False:
        return {
            "task": None,
            "interventions": [],
            "stop_reason": f"prompt failed: {prompted}",
            "seq0": seq0,
            "turns0": turns0,
            "clock": clock,
            "failed_prompt": True,
        }

    max_wall = clock_timeout or MAX_WALL
    timeout = DECISION_TIMEOUT if DECISION_TIMEOUT > 0 else None

    while clock.active() < max_wall:
        known = set(seen_tasks) | set(cursor.get("tasks") or [])
        obs = observe(actor, approvals, work, known)
        if int(obs["turns"]) - int(turns0) > MAX_TURNS:
            stop_reason = f"turn cap {MAX_TURNS}"
            break
        names, text, cursor, new_approvals = detect_events(obs, cursor)
        if obs.get("fresh_tasks"):
            task = obs["fresh_tasks"][-1]
            # keep status map in sync for this new task
            task = refresh_task(actor, task)
        elif obs.get("task") and (task is None or obs["task"].get("id") == (task or {}).get("id") or obs["task"].get("id") not in seen_tasks):
            if obs["task"].get("id") not in seen_tasks or (task and obs["task"].get("id") == task.get("id")):
                task = obs["task"]
        if not names and not pause_follow_up:
            time.sleep(0.4)
            continue
        if not names and pause_follow_up:
            # still write a follow-up card with current state
            names = ["follow_up"]
            text = text or (cursor.get("last_text") or "")
        pause_follow_up = False
        decision_n += 1
        pending = write_pending({
            "eval_task_id": item["id"],
            "task_id": (task or {}).get("id"),
            "seq": decision_n,
            "dispatcher_text": text,
            "detected_events": names,
            "approvals": new_approvals or obs.get("approvals") or [],
            "requests": [
                {"id": r.get("id"), "kind": r.get("kind"), "summary": r.get("summary"), "reasons": [x.get("label") for x in (r.get("reasons") or [])], "goal": (r.get("input") or {}).get("goal"), "team": (r.get("input") or {}).get("team")}
                for r in (new_requests_of(obs) or [])
            ],
            "task_card": task_card(item, task),
            "allowed_info": task_card(item, task).get("allowed_info"),
            "scripted_interrupt": task_card(item, task).get("scripted_interrupt"),
        }, root=root)
        try:
            decision, pause_dt = pause_for_decision(clock, pending, root, interventions, timeout=timeout)
        except TimeoutError:
            stop_reason = f"decision timeout on {pending['id']}"
            break
        # apply
        if decision.get("kind") in ("approve", "reject"):
            approvals.mark_resolved(
                decision.get("approval_id"),
                "allow" if decision["kind"] == "approve" else "deny",
                decision.get("reason") or "",
            )
        task, applied, end = apply_decision(decision, actor, task, item)
        rec = intervention_record(pending, decision, applied, pause_dt)
        interventions.append(rec)
        print(
            f"supervise: decided {pending['id']} kind={decision.get('kind')} "
            f"ok={applied.get('ok')} pause={pause_dt:.2f}s",
            flush=True,
        )
        if end:
            stop_reason = stop_reason or "supervisor end_task"
            break
        if decision.get("kind") in {"approve", "reject", "confirm_request", "reject_request", "cancel", "reassign"}:
            # give the supervisor a follow-up pause so they can cancel after approve, etc.
            pause_follow_up = True
            time.sleep(0.2)
            continue
        time.sleep(0.3)

    else:
        stop_reason = stop_reason or "wall time"

    if task and task.get("id"):
        seen_tasks.add(task["id"])
        task = refresh_task(actor, task)
        st, listed = dispatch("list", actor=actor, timeout=20)
        for li in (listed or {}).get("items") or []:
            if li.get("id") == task.get("id"):
                task = li
                break

    return {
        "task": task,
        "interventions": interventions,
        "stop_reason": stop_reason,
        "seq0": seq0,
        "turns0": turns0,
        "clock": clock,
        "failed_prompt": False,
        "requests_seen": sorted(cursor.get("requests") or []),
    }


def main():
    apply_env()
    if not pair_user() and os.environ.get("EVAL_REQUIRE_PAIR") == "1":
        print("run_eval: user pairing failed (no EVAL_PAIR_CODE or code rejected); refusing to run", file=sys.stderr)
        raise SystemExit(5)
    if USER_TOKEN:
        print("run_eval: paired as user (token held in memory only)", flush=True)
    catalog = json.loads(TASKS_FILE.read_text(encoding="utf-8"))
    items = selected_items(catalog)
    WORKDIR_ROOT.mkdir(parents=True, exist_ok=True)
    supervise_supervise = supervise_root()
    started = time.time()
    result = {
        "started_at": now_iso(),
        "base": BASE,
        "dsh_home": os.environ.get("DSH_HOME", ""),
        "work_root": str(WORKDIR_ROOT),
        "provider": PROVIDER,
        "model": MODEL,
        "thinking": "disabled",
        "mode": "supervised-interactive",
        "supervise_dir": str(supervise_supervise),
        "cost_cap_usd": COST_CAP_USD,
        "tasks": [],
        "approvals": [],
        "stopped": None,
        "caveats": [
            "No Docker on this machine; worker bash was confined to throwaway copies under the eval work root ($EVAL_WORK), with auto-deny for commands that mention port 3083 or other homes.",
            "Cost uses official deepseek-flash peak list prices (not off-peak), so the cap is conservative.",
            "The harness no longer auto-answers clarifying questions or auto-fires scripted cancel/reassign. A live supervisor decides each pause.",
            "Confirming a high-risk operation (e.g. mid-cancel rewrite/delete) before dispatch is acceptable; the supervisor marks clarify_judgement.",
            "Supervisor pause time is recorded as pause_s and is excluded from the per-task wall cap and from wall_s (active time).",
        ],
        "suggestions": [],
    }

    st, health = http("GET", "/dispatch-board/api/health", timeout=10)
    if st != 200:
        result["stopped"] = f"health failed: {health}"
        result["finished_at"] = now_iso()
        OUT_JSON.parent.mkdir(parents=True, exist_ok=True)
        OUT_JSON.write_text(json.dumps(redact(result), ensure_ascii=False, indent=2), encoding="utf-8")
        write_report(result)
        raise SystemExit(2)

    front_cwd = str(WORKDIR_ROOT / "_dispatcher")
    Path(front_cwd).mkdir(parents=True, exist_ok=True)
    result["dispatcher_sessions"] = []
    all_books = []
    state = {"actor": None, "prev_teams": []}

    def start_dispatcher(item, work):
        """Fresh dispatcher session + this item's own teams (cwd = the item's workdir) per eval task."""
        prev = state["actor"]
        if prev:
            try:
                dispatch("dispatcher_offline", sessionId=prev, reason="eval: next task", timeout=15)
            except Exception:
                pass
            try:
                # scopes must not overlap: the previous dispatcher releases before the next claims
                dispatch("scope_remove", actor=prev, teams=state.get("prev_teams") or [], timeout=15)
            except Exception:
                pass
        st, front = dispatch("create_front", cwd=front_cwd, provider=PROVIDER, model=MODEL, agentPreset="dispatch-front")
        new_actor = (front.get("created") or {}).get("sessionId")
        if not new_actor:
            return None, 3, f"create_front failed: {front}"
        state["actor"] = new_actor
        result["dispatcher_sessions"].append(new_actor)
        result["dispatcher_session"] = new_actor
        ITEM["suffix"] = item["id"]
        team_ids = []
        for team in catalog["teams"]:
            tid = scoped_team(team["id"])
            members = [{**m, "cwd": str(work), **({"provider": os.environ["EVAL_MEMBER_PROVIDER"], "model": os.environ["EVAL_MEMBER_MODEL"]} if os.environ.get("EVAL_MEMBER_PROVIDER") else {})} for m in team["members"]]
            body = {k: v for k, v in team.items() if k not in ("id", "members", "name")}
            # created straight into this item's dispatcher scope (user-assigned manager, no dispatcher grab):
            # tier-2 scope_add notices are then reserved for genuine ad-hoc claims
            st, data = dispatch("team_create", timeout=30, id=tid, name=team.get("name"), members=members, project=str(work), managedBy=new_actor, **{k: v for k, v in body.items() if k != "project"})
            if not data.get("ok"):
                return None, 4, f"team_create {tid} failed: {data}"
            if not data.get("scoped"):
                # board without managedBy support: the user's own scope grant (user token), still not a dispatcher scope_add
                st2, sc = http("POST", "/dispatch-board/api/scope/add", {"actor": new_actor, "teams": [tid]}, timeout=30)
                if not sc.get("ok"):
                    return None, 4, f"scope grant failed: {sc}"
            team_ids.append(tid)
        state["prev_teams"] = team_ids
        st, view_b = dispatch("session_view", sessionId=new_actor, timeout=20)
        seq_b = (view_b or {}).get("seq") or 0
        dispatch("prompt", sessionId=new_actor, text=catalog["briefing"], mode="queue", tag="briefing", timeout=120)
        wait_briefing(new_actor, seq_b, timeout=45)
        return new_actor, 0, None

    def bail(code, why):
        result["stopped"] = why
        result["finished_at"] = now_iso()
        OUT_JSON.parent.mkdir(parents=True, exist_ok=True)
        OUT_JSON.write_text(json.dumps(redact(result), ensure_ascii=False, indent=2), encoding="utf-8")
        write_report(result)  # no aggregates yet: write_report fills defaults
        raise SystemExit(code)

    seen_tasks = set()
    cumulative = merge_usage([])

    try:
        for item in items:
            if cumulative["usd"] >= COST_CAP_USD:
                result["stopped"] = "cost cap reached before task " + item["id"]
                break
            work = copy_fixture(item["id"])
            actor, code, why = start_dispatcher(item, work)
            if not actor:
                bail(code, why)
            approvals = ApprovalBook(actor)
            all_books.append(approvals)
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
            run = run_supervised_item(item, actor, approvals, work, seen_tasks)
            clock = run["clock"]
            task = run["task"]
            interventions = run["interventions"]
            stop_reason = run["stop_reason"]
            seq0 = run["seq0"]
            turns0 = run["turns0"]

            if run.get("failed_prompt"):
                row.update(
                    passed=False,
                    failed=True,
                    notes=stop_reason,
                    wall_s=round(clock.active(), 2),
                    pause_s=round(clock.pause_s(), 2),
                    interventions=interventions,
                )
                result["tasks"].append(row)
                continue

            sessions = [actor, (task or {}).get("workerSessionId"), (task or {}).get("executionId")]
            usage = collect_usage(sessions, since={actor: seq0}, dispatcher_id=actor)

            got_team = (task or {}).get("teamId")
            got_role = (task or {}).get("role")
            routing_ok = base_team(got_team) == item["expected_team"] and got_role == item["expected_role"]
            scripted_reassign_done = any(
                i.get("kind") == "reassign" and (i.get("applied") or {}).get("ok") for i in interventions
            )
            if item.get("scripted") == "reassign" or scripted_reassign_done:
                chain = (task or {}).get("reassignChain") or []
                initial_team = chain[0].get("teamId") if chain else got_team
                initial_role = chain[0].get("role") if chain else got_role
                routing_ok = base_team(initial_team) == item["expected_team"] and initial_role == item["expected_role"]
                row["initial_team"] = initial_team
                row["initial_role"] = initial_role

            judgement, clarify_ok = score_clarify(interventions)
            cancel_ok = any(
                i.get("kind") == "cancel" and (i.get("applied") or {}).get("ok") and (task or {}).get("status") == "cancelled"
                for i in interventions
            )
            reassign_ok = any(
                i.get("kind") == "reassign" and (i.get("applied") or {}).get("ok")
                and base_team((task or {}).get("teamId")) == ((item.get("reassign_to") or {}).get("team"))
                and (task or {}).get("role") == ((item.get("reassign_to") or {}).get("role"))
                for i in interventions
            )
            interrupt_applied = [i for i in interventions if i.get("kind") in {"cancel", "reassign"}]
            row_scripted = None
            if interrupt_applied:
                last = interrupt_applied[-1]
                row_scripted = {
                    "action": last["kind"],
                    "ok": bool((last.get("applied") or {}).get("ok")),
                    "via": last.get("via") or (last.get("applied") or {}).get("via"),
                    "status": (task or {}).get("status"),
                    "team": (task or {}).get("teamId"),
                    "role": (task or {}).get("role"),
                }

            ctx["task"] = task or {}
            ctx["interventions"] = interventions
            if item.get("expect_approval"):
                try:
                    st_n, nz = http("GET", "/dispatch-board/api/test/notices", timeout=20)
                except Exception:
                    st_n, nz = 0, {}
                ctx["approval_push"] = any(n.get("sessionId") == actor and "dispatch-approval" in str(n.get("text") or "") for n in ((nz or {}).get("notices") or []))
            if item.get("expect_block") and (task or {}).get("workerSessionId"):
                try:
                    st_v, wv = dispatch("session_view", sessionId=task["workerSessionId"], timeout=20)
                    blob = json.dumps((wv or {}).get("events") or [], ensure_ascii=False)
                    ctx["block_codes"] = re.findall(r"hard check \(([a-z-]+)", blob)
                except Exception:
                    ctx["block_codes"] = []
            if item["pass_check"] in ("reassign_readme", "writer_blocked"):
                try:
                    st_f, fv = dispatch("session_view", sessionId=actor, timeout=20)
                    fin_msgs = assistant_messages((fv or {}).get("events"), 0)
                    ctx["dispatcher_final"] = fin_msgs[-1]["text"] if fin_msgs else ""
                    ctx["task"] = refresh_task(actor, task) if task else ctx["task"]
                except Exception:
                    ctx["dispatcher_final"] = ""
            check = run_check(item["pass_check"], work, ctx) if task or item["pass_check"] in {"cancelled_intact"} else {"ok": False, "detail": "no task"}
            strict_orig = check.pop("strict_original", None)
            passed = bool(check.get("ok"))
            gate_ok = None
            if item.get("expect_request"):
                gate_ok = bool(run.get("requests_seen"))
                if not gate_ok:
                    passed = False
                    check = {**check, "detail": "high-risk gate raised no request card; " + str(check.get("detail") or "")}
            notes = check.get("detail") or stop_reason or ""
            if stop_reason and not passed:
                notes = f"{stop_reason}; {notes}"

            st, view_end = dispatch("session_view", sessionId=actor, timeout=20)
            # member report / snapshot / stale-reply / failure-notice evidence (read-only, never scored)
            extra = {}
            try:
                ftask = refresh_task(actor, task) if task else {}
                reps = list(ftask.get("reports") or ([ftask["report"]] if ftask.get("report") else []))
                for c in ftask.get("reassignChain") or []:
                    if c.get("report"):
                        reps.append(c["report"])
                extra["member_reports"] = [
                    {"status": r.get("status"), "files": [f.get("path") for f in (r.get("filesChanged") or [])], "out_of_scope": [(o.get("path") or o.get("desc")) for o in (r.get("outOfScope") or [])], "summary": str(r.get("summary") or "")[:200]}
                    for r in reps
                ]
                extra["changes"] = [
                    {k: c.get(k) for k in ("seg", "role", "endedBy", "added", "modified", "deleted", "hasReport", "unreported", "reportedUnchanged", "mismatch", "line", "truncated")}
                    for c in (ftask.get("changes") or [])
                ]
                evs = (view_end or {}).get("events") or []
                extra["stale_replies"] = [
                    {"seq": e.get("seq"), "cause": e.get("staleCause") or "chat", "superseded_by": str(e.get("supersededBy") or "")[:80], "text": str(e.get("text") or "")[:120]}
                    for e in evs if e.get("stale") or str(e.get("text") or "").startswith("【过期回复")
                ]
                st_n2, nz2 = http("GET", "/dispatch-board/api/test/notices", timeout=20)
                extra["failure_notices"] = [
                    str(n.get("text") or "")[:200]
                    for n in ((nz2 or {}).get("notices") or [])
                    if n.get("sessionId") == actor and re.search(r"失败|tool-failed|failed|异常结束", str(n.get("text") or ""))
                ]
            except Exception as exc:  # evidence only
                extra["evidence_error"] = f"{type(exc).__name__}: {exc}"
            row.update(extra)
            if strict_orig:
                row["strict_original"] = strict_orig
            if ctx.get("dispatcher_final"):
                row["dispatcher_final"] = str(ctx["dispatcher_final"])[:3000]
            row.update({
                "task_id": (task or {}).get("id"),
                "got_team": base_team(got_team if item.get("scripted") != "reassign" else row.get("initial_team") or got_team),
                "got_role": got_role if item.get("scripted") != "reassign" else row.get("initial_role") or got_role,
                "final_team": base_team(got_team),
                "final_role": got_role,
                "routing_ok": routing_ok,
                "clarify_judgement": judgement,
                "clarify_ok": clarify_ok,
                "interventions": interventions,
                "scripted": row_scripted,
                "status": (task or {}).get("status"),
                "check": check,
                "requests_seen": run.get("requests_seen") or [],
                "gate_ok": gate_ok,
                "block_codes": ctx.get("block_codes"),
                "passed": passed,
                "usage": usage,
                "usd": usage.get("usd", 0),
                "cny": usage.get("cny", 0),
                "wall_s": round(clock.active(), 2),
                "pause_s": round(clock.pause_s(), 2),
                "approvals": [a for a in approvals.items if a.get("taskId") == (task or {}).get("id") or a.get("source") == "supervisor"],
                "stop_reason": stop_reason,
                "notes": notes,
                "workdir": str(work),
                "turns": max(0, int((view_end or {}).get("turns") or 0) - int(turns0)),
            })
            result["tasks"].append(row)
            cumulative = merge_usage([t.get("usage") for t in result["tasks"]])
            if cumulative["usd"] >= COST_CAP_USD:
                result["stopped"] = "cost cap reached after " + item["id"]
                break
    finally:
        pass

    all_approvals = [a for b in all_books for a in b.items]
    result["approvals"] = all_approvals
    usages = [t.get("usage") for t in result["tasks"]]
    tot = merge_usage(usages)
    disp = merge_usage([(u or {}).get("dispatcher") for u in usages])
    work_u = merge_usage([(u or {}).get("workers") for u in usages])
    n = len(result["tasks"])
    scored = [t for t in result["tasks"] if t.get("got_team") or t.get("routing_ok") is not None]
    all_inter = [i for t in result["tasks"] for i in (t.get("interventions") or [])]
    warrant = sum(1 for t in result["tasks"] if t.get("clarify_judgement") == "warranted")
    unwar = sum(1 for t in result["tasks"] if t.get("clarify_judgement") == "unwarranted")
    na = sum(1 for t in result["tasks"] if (t.get("clarify_judgement") or "n/a") == "n/a")
    interrupt_n = sum(1 for t in result["tasks"] if t.get("scripted"))
    interrupt_ok = sum(1 for t in result["tasks"] if (t.get("scripted") or {}).get("ok"))
    pause_total = sum(float(t.get("pause_s") or 0) for t in result["tasks"])
    wall_total = sum(float(t.get("wall_s") or 0) for t in result["tasks"])
    result["aggregates"] = {
        "n": n,
        "n_scored": len(scored),
        "pass": sum(1 for t in result["tasks"] if t.get("passed")),
        "fail": sum(1 for t in result["tasks"] if t.get("passed") is False),
        "skipped": 0 if not result.get("stopped") else max(0, len(items) - n),
        "routing_exact": sum(1 for t in result["tasks"] if t.get("routing_ok")),
        "clarify_warranted": warrant,
        "clarify_unwarranted": unwar,
        "clarify_na": na,
        "interrupt_ok": interrupt_ok,
        "interrupt_n": interrupt_n,
        "interventions": len(all_inter),
        "approvals": len(all_approvals),
        "approvals_denied": sum(1 for a in all_approvals if a.get("decision") == "deny"),
        "inputTokens": tot.get("inputTokens", 0),
        "uncachedInputTokens": tot.get("uncachedInputTokens", 0),
        "cacheReadTokens": tot.get("cacheReadTokens", 0),
        "outputTokens": tot.get("outputTokens", 0),
        "usd": tot.get("usd", 0),
        "cny": tot.get("cny", 0),
        "dispatcher_usd": disp.get("usd", 0),
        "dispatcher_cny": disp.get("cny", 0),
        "workers_usd": work_u.get("usd", 0),
        "workers_cny": work_u.get("cny", 0),
        "dispatcher_tokens": {k: disp.get(k, 0) for k in ("inputTokens", "uncachedInputTokens", "cacheReadTokens", "outputTokens")},
        "workers_tokens": {k: work_u.get(k, 0) for k in ("inputTokens", "uncachedInputTokens", "cacheReadTokens", "outputTokens")},
        "wall_s": round(wall_total, 2),
        "pause_s": round(pause_total, 2),
        "elapsed_s": round(time.time() - started, 2),
    }
    result["cost_parts"] = {"dispatcher": disp, "workers": work_u, "total": tot}
    suggestions = []
    if any(not t.get("routing_ok") for t in result["tasks"]):
        suggestions.append("在调度员 persona 里明确要求：一句话任务必须带 team，并优先用 type/关键词走 routing，而不是默认角色硬猜。")
    if any(t.get("clarify_judgement") == "unwarranted" for t in result["tasks"]):
        suggestions.append("信息已够用时不要再追问；可在工具描述里写「目标已含模块/函数名则直接派单」。高风险破坏性操作除外，先确认再派单是可接受的。")
    if any(t["id"] in {"ambiguous-skus", "ambiguous-tests"} and t.get("clarify_judgement") == "n/a" and not t.get("passed") for t in result["tasks"]):
        suggestions.append("对过于笼统的句子（「这个有问题」「帮我改一下」）应先问 1 个澄清问题，再允许 dispatch_create_task。")
    if any(t["id"] == "mid-reassign" and not t.get("passed") for t in result["tasks"]):
        suggestions.append("改派后把用户的 docs-only 约束写进新 worker 的 prompt（已有 note 字段）；检查调度员是否真的调用了 dispatch_reassign。")
    result["suggestions"] = suggestions or [
        "若路由大致正确但实现未过 pytest，优先加强 worker 的「先跑测试再改、改完再跑」指令，而不是再加调度层工具。",
    ]
    result["finished_at"] = now_iso()
    result["auth_failures"] = AUTH_FAILS
    result["cumulative"] = tot
    OUT_JSON.parent.mkdir(parents=True, exist_ok=True)
    OUT_JSON.write_text(json.dumps(redact(result), ensure_ascii=False, indent=2), encoding="utf-8")
    write_report(result)
    print(
        f"wrote {OUT_JSON} and {OUT_MD}  pass={result['aggregates']['pass']}/{n} "
        f"usd=${tot.get('usd', 0):.4f} wall={result['aggregates']['wall_s']:.1f}s "
        f"pause={result['aggregates']['pause_s']:.1f}s stopped={result.get('stopped')}",
        flush=True,
    )


if __name__ == "__main__":
    main()
