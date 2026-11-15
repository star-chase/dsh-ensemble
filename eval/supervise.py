#!/usr/bin/env python3
"""Supervised-interactive queue for the dispatch eval harness.

The harness writes a pending-decision record and blocks on a matching
decision file. A live supervisor (or a test driver) fills the decision
with `eval/supervise.py decide`.

Runtime dirs (not committed):
  $EVAL_SUPERVISE_DIR/pending/<id>.json
  $EVAL_SUPERVISE_DIR/decisions/<id>.json
  $EVAL_SUPERVISE_DIR/archive/<id>.json

Default EVAL_SUPERVISE_DIR is <repo>/eval/supervise/run
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import time
import uuid
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

TZ = ZoneInfo("Asia/Shanghai")

KINDS = ("reply", "approve", "reject", "confirm_request", "reject_request", "cancel", "reassign", "wait", "end_task")
JUDGEMENTS = ("warranted", "unwarranted", "n/a")
VIA = ("http", "chat")


def now_iso() -> str:
    return datetime.now(TZ).strftime("%Y-%m-%d %H:%M:%S") + " Asia/Shanghai (UTC+8)"


def supervise_root(root: str | os.PathLike | None = None) -> Path:
    if root is None:
        raw = os.environ.get("EVAL_SUPERVISE_DIR")
        if raw:
            root = raw
        else:
            root = Path(__file__).resolve().parent / "supervise" / "run"
    path = Path(root)
    for name in ("pending", "decisions", "archive"):
        (path / name).mkdir(parents=True, exist_ok=True)
    return path


def atomic_write(path: Path, payload) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + f".{os.getpid()}.tmp")
    tmp.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    os.replace(tmp, path)


def pending_path(root: Path, rec_id: str) -> Path:
    return root / "pending" / f"{rec_id}.json"


def decision_path(root: Path, rec_id: str) -> Path:
    return root / "decisions" / f"{rec_id}.json"


def new_id(task_id: str, seq: int) -> str:
    slug = "".join(ch if ch.isalnum() or ch in "-_" else "-" for ch in (task_id or "task"))
    return f"{slug}-{seq:03d}-{uuid.uuid4().hex[:8]}"


def validate_decision(data) -> str | None:
    if not isinstance(data, dict):
        return "decision must be a JSON object"
    kind = data.get("kind")
    if kind not in KINDS:
        return f"kind must be one of {', '.join(KINDS)}"
    reason = data.get("reason")
    if not isinstance(reason, str) or not reason.strip():
        return "reason is required"
    judgement = data.get("clarify_judgement")
    if judgement is not None and judgement not in JUDGEMENTS:
        return f"clarify_judgement must be one of {', '.join(JUDGEMENTS)}"
    if kind == "reply":
        if not str(data.get("text") or "").strip():
            return "reply requires --text"
    elif kind in ("approve", "reject"):
        if not data.get("approval_id"):
            return f"{kind} requires --approval-id"
    elif kind in ("confirm_request", "reject_request"):
        if not data.get("request_id"):
            return f"{kind} requires --request-id (a tier-3 request card id from the pending record)"
    elif kind in ("cancel", "reassign"):
        via = data.get("via") or "http"
        if via not in VIA:
            return "via must be http or chat"
        if via == "chat" and not str(data.get("text") or "").strip():
            return f"{kind} via=chat requires --text"
        if kind == "reassign" and via == "http":
            dest = data.get("reassign_to") or {}
            team = data.get("team") or dest.get("team")
            role = data.get("role") or dest.get("role")
            if not team or not role:
                return "reassign via=http requires --team and --role"
    busy_prompt = data.get("busy_prompt")
    if busy_prompt is not None and not str(busy_prompt).strip():
        return "busy_prompt must not be empty"
    if (data.get("while_busy") or busy_prompt) and kind not in ("approve", "reject", "cancel", "reassign"):
        return "while_busy / busy_prompt only apply to approve, reject, cancel and reassign"
    if (data.get("while_busy") or busy_prompt) and (data.get("via") or "http") == "chat":
        return "while_busy / busy_prompt apply to the board user-token route (via=http), not chat"
    return None


def write_pending(record: dict, root: Path | None = None) -> dict:
    root = supervise_root(root)
    rec = dict(record)
    rec.setdefault("id", new_id(rec.get("eval_task_id") or rec.get("task_id") or "task", rec.get("seq") or 1))
    rec.setdefault("created_at", now_iso())
    rec["status"] = "pending"
    atomic_write(pending_path(root, rec["id"]), rec)
    return rec


def list_pending(root: Path | None = None) -> list[dict]:
    root = supervise_root(root)
    rows = []
    for path in sorted((root / "pending").glob("*.json")):
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except Exception:
            continue
        if not isinstance(data, dict):
            continue
        if decision_path(root, data.get("id") or path.stem).exists():
            continue
        rows.append(data)
    return rows


def load_pending(rec_id: str, root: Path | None = None) -> dict | None:
    root = supervise_root(root)
    path = pending_path(root, rec_id)
    if not path.is_file():
        # also search by suffix/unique tail
        matches = list((root / "pending").glob(f"*{rec_id}*.json"))
        if len(matches) == 1:
            path = matches[0]
        else:
            return None
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return None
    return data if isinstance(data, dict) else None


def write_decision(rec_id: str, decision: dict, root: Path | None = None) -> dict:
    root = supervise_root(root)
    pending = load_pending(rec_id, root)
    if pending is None:
        raise FileNotFoundError(f"no pending decision {rec_id}")
    rec_id = pending["id"]
    payload = dict(decision)
    payload["id"] = rec_id
    payload["decided_at"] = now_iso()
    err = validate_decision(payload)
    if err:
        raise ValueError(err)
    atomic_write(decision_path(root, rec_id), payload)
    return payload


def wait_for_decision(rec_id: str, root: Path | None = None, timeout: float | None = None, interval: float = 0.2) -> dict:
    """Block until a valid decision file appears. Invalid files are set aside."""
    root = supervise_root(root)
    deadline = (time.time() + timeout) if timeout and timeout > 0 else None
    path = decision_path(root, rec_id)
    last_warn = time.time()
    while True:
        if path.is_file():
            try:
                data = json.loads(path.read_text(encoding="utf-8"))
            except json.JSONDecodeError:
                time.sleep(interval)
                continue
            err = validate_decision(data)
            if err:
                bad = path.with_suffix(".json.invalid")
                try:
                    os.replace(path, bad)
                except OSError:
                    pass
                print(f"supervise: rejected invalid decision {rec_id}: {err}", file=sys.stderr, flush=True)
                time.sleep(interval)
                continue
            # archive the pair
            try:
                pend = pending_path(root, rec_id)
                if pend.is_file():
                    archive = {
                        "pending": json.loads(pend.read_text(encoding="utf-8")),
                        "decision": data,
                        "resolved_at": now_iso(),
                    }
                    atomic_write(root / "archive" / f"{rec_id}.json", archive)
                    pend.unlink(missing_ok=True)
            except Exception:
                pass
            return data
        if deadline is not None and time.time() >= deadline:
            raise TimeoutError(f"timed out waiting for decision {rec_id}")
        now = time.time()
        if now - last_warn >= 30:
            print(f"supervise: waiting for decision {rec_id}  (python eval/supervise.py show {rec_id})", flush=True)
            last_warn = now
        time.sleep(interval)


def archive_unresolved(rec_id: str, reason: str, root: Path | None = None) -> None:
    root = supervise_root(root)
    pend = pending_path(root, rec_id)
    if not pend.is_file():
        return
    try:
        payload = {"pending": json.loads(pend.read_text(encoding="utf-8")), "decision": None, "abandoned": reason, "resolved_at": now_iso()}
        atomic_write(root / "archive" / f"{rec_id}.json", payload)
    except Exception:
        pass
    pend.unlink(missing_ok=True)


class WallClock:
    """Active (running) time vs pause (waiting for a supervisor decision).

    Pause time does not count toward the task wall cap or as dispatcher latency.
    """

    def __init__(self):
        self.elapsed_active = 0.0
        self.elapsed_pause = 0.0
        self._mark = time.time()
        self._paused = False

    def pause(self) -> None:
        if self._paused:
            return
        now = time.time()
        self.elapsed_active += now - self._mark
        self._paused = True
        self._mark = now

    def resume(self) -> None:
        if not self._paused:
            return
        now = time.time()
        self.elapsed_pause += now - self._mark
        self._paused = False
        self._mark = now

    def active(self) -> float:
        if self._paused:
            return self.elapsed_active
        return self.elapsed_active + (time.time() - self._mark)

    def pause_s(self) -> float:
        if self._paused:
            return self.elapsed_pause + (time.time() - self._mark)
        return self.elapsed_pause

    def snapshot(self) -> dict:
        return {
            "wall_s": round(self.active(), 3),
            "pause_s": round(self.pause_s(), 3),
        }


def _snippet(text: str, n: int = 120) -> str:
    one = " ".join((text or "").split())
    return one if len(one) <= n else one[: n - 1] + "…"


def cmd_list(root: Path) -> int:
    rows = list_pending(root)
    if not rows:
        print("no pending decisions")
        return 0
    for rec in rows:
        events = ",".join(rec.get("detected_events") or []) or "—"
        text = _snippet((rec.get("dispatcher_text") or ""))
        print(f"{rec.get('id')}\t{rec.get('eval_task_id') or rec.get('task_id') or '—'}\t{events}\t{rec.get('created_at')}\t{text}")
    return 0


def cmd_show(root: Path, rec_id: str) -> int:
    rec = load_pending(rec_id, root)
    if rec is None:
        print(f"no pending decision {rec_id}", file=sys.stderr)
        return 1
    print(json.dumps(rec, ensure_ascii=False, indent=2))
    return 0


def cmd_decide(root: Path, rec_id: str, args: argparse.Namespace) -> int:
    dest = {}
    if args.team or args.role or args.note:
        dest = {"team": args.team, "role": args.role, "note": args.note or ""}
    decision = {
        "kind": args.kind,
        "reason": args.reason,
        "text": args.text,
        "via": args.via,
        "approval_id": args.approval_id,
        "request_id": args.request_id,
        "clarify_judgement": args.clarify_judgement,
        "reassign_to": dest or None,
        "team": args.team,
        "role": args.role,
        "note": args.note,
        "task_id": args.task_id,
    }
    if getattr(args, "busy_prompt", None):
        decision["busy_prompt"] = args.busy_prompt
        decision["while_busy"] = True
    elif getattr(args, "while_busy", False):
        decision["while_busy"] = True
    if getattr(args, "busy_after_tool", False):
        decision["busy_after_tool"] = True
        decision["while_busy"] = True
    if getattr(args, "busy_after_text", False):
        decision["busy_after_text"] = True
        decision["while_busy"] = True
    if getattr(args, "busy_delay_ms", None):
        decision["busy_delay_ms"] = args.busy_delay_ms
        decision["while_busy"] = True
    # drop empty optionals so validate stays strict only on required fields
    decision = {k: v for k, v in decision.items() if v is not None and v != ""}
    try:
        payload = write_decision(rec_id, decision, root)
    except (FileNotFoundError, ValueError) as exc:
        print(f"decide failed: {exc}", file=sys.stderr)
        return 1
    print(json.dumps({"ok": True, "id": payload["id"], "kind": payload["kind"]}, ensure_ascii=False))
    return 0


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(description="Supervise a live dispatch eval run")
    p.add_argument("--dir", default=None, help="override EVAL_SUPERVISE_DIR")
    sub = p.add_subparsers(dest="cmd", required=True)
    sub.add_parser("list", help="list pending decision records")
    p_show = sub.add_parser("show", help="print one pending record")
    p_show.add_argument("id")
    p_dec = sub.add_parser("decide", help="write a decision for a pending id")
    p_dec.add_argument("id")
    p_dec.add_argument("--kind", required=True, choices=KINDS)
    p_dec.add_argument("--reason", required=True)
    p_dec.add_argument("--text", default=None)
    p_dec.add_argument("--via", choices=VIA, default=None)
    p_dec.add_argument("--approval-id", dest="approval_id", default=None)
    p_dec.add_argument("--request-id", dest="request_id", default=None, help="tier-3 request card id (confirm_request / reject_request)")
    p_dec.add_argument("--clarify-judgement", dest="clarify_judgement", choices=JUDGEMENTS, default=None)
    p_dec.add_argument("--team", default=None)
    p_dec.add_argument("--role", default=None)
    p_dec.add_argument("--note", default=None)
    p_dec.add_argument("--task-id", dest="task_id", default=None, help="dispatch task id (cancel/reassign)")
    p_dec.add_argument("--while-busy", dest="while_busy", action="store_true", help="click the board action only while the dispatcher's turn is running (waits for it; records whether it really was busy)")
    p_dec.add_argument("--busy-prompt", dest="busy_prompt", default=None, help="send this chat message to the dispatcher first to start a turn, then click while that turn runs (implies --while-busy)")
    p_dec.add_argument("--busy-after-tool", dest="busy_after_tool", action="store_true", help="with --busy-prompt/--while-busy: wait until the dispatcher has issued a NEW tool call in the open turn, then click (mid-turn, before its reply)")
    p_dec.add_argument("--busy-after-text", dest="busy_after_text", action="store_true", help="with --busy-prompt/--while-busy: wait until assistant reply text has started streaming in the open turn, then click (so an in-flight reply can be flagged board-action)")
    p_dec.add_argument("--busy-delay-ms", dest="busy_delay_ms", type=int, default=None, help="extra delay (ms) after the turn is open / tool call; with --busy-after-text, a fallback timer from turn-open if no text event arrives")
    return p


def main(argv=None) -> int:
    args = build_parser().parse_args(argv)
    root = supervise_root(args.dir)
    if args.cmd == "list":
        return cmd_list(root)
    if args.cmd == "show":
        return cmd_show(root, args.id)
    if args.cmd == "decide":
        return cmd_decide(root, args.id, args)
    return 2


if __name__ == "__main__":
    raise SystemExit(main())
