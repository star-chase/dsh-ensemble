# Focused loop for the three interrupt-timing tests.
# Exec'd from scripts/test-dispatch.sh when DISPATCH_FOCUS=interrupt-flakes.
# Relies on helpers already defined there: rec, dispatch, http, wait_until,
# wait_session_idle, wait_mock_slow_inflight, BASE, WORKDIR, MOCK, TOKEN.
import uuid as _uuid

def _notices():
    return http("GET", f"{BASE}/dispatch-board/api/test/notices")[1]

_W = {
    "preset": "dispatch-worker",
    "model": "dispatch-worker-strong",
    "provider": "dispatch-mock",
    "maxConcurrent": 3,
    "lifecycle": "resident",
}

_LOOPS = int(_os.environ.get("INTERRUPT_FLAKE_LOOPS") or "10")
print(f"interrupt-flakes: {_LOOPS} loops", flush=True)

for i in range(1, _LOOPS + 1):
    tag = f"#{i}"
    stem = f"ifl-{i}-{_uuid.uuid4().hex[:6]}"
    proj = str(WORKDIR / stem)
    _os.makedirs(proj, exist_ok=True)

    st, fr = dispatch("create_front", cwd=str(WORKDIR / f"front-{stem}"))
    sid = (fr.get("created") or {}).get("sessionId")
    rec(f"interrupt_flakes_front{tag}", bool(sid), evidence={"status": st, "sessionId": sid, "error": fr.get("error")})
    if not sid:
        rec(f"userfirst_stale_turn_interrupted_and_new_message_answered_first{tag}", False, evidence="no front")
        rec(f"userfirst_interrupt_message_is_answered_once_not_twice{tag}", False, evidence="no front")
        rec(f"stale_reply_marked_superseded_in_event_stream{tag}", False, evidence="no front")
        continue

    team = f"team-{stem}"
    dispatch("team_create", actor=sid, id=team, name=f"Ifl{i}", project=proj, members=[
        {**_W, "role": "fx", "mode": "write"},
    ])
    dispatch("scope_add", actor=sid, teams=[team])

    # --- userfirst interrupt: cancel a task while a slow turn is in flight ---
    st, task = dispatch("create", actor=sid, team=team, role="fx", goal="interrupt target", prompt="echo", sourceSessionId=sid)
    tid = (task.get("task") or {}).get("id")
    idle = wait_session_idle(sid, f"front idle before userfirst{tag}", timeout=40)
    ni0 = len(_notices()["notices"])
    dispatch("prompt", sessionId=sid, text="[mock-slow] 先聊一会儿，别派任务")
    slow = wait_mock_slow_inflight("先聊一会儿，别派任务", timeout=20, session_id=sid)
    if not (idle and slow and tid):
        rec(f"userfirst_stale_turn_interrupted_and_new_message_answered_first{tag}", False, evidence={"idle": idle, "slow": bool(slow), "tid": tid})
        rec(f"userfirst_interrupt_message_is_answered_once_not_twice{tag}", False, evidence={"idle": idle, "slow": bool(slow), "tid": tid})
    else:
        dispatch("prompt", sessionId=sid, text=f"取消任务 {tid}")
        cx = wait_until(
            f"interrupt cancel{tag}",
            lambda: next((t for t in (dispatch("list", actor=sid)[1].get("items") or []) if t.get("id") == tid and t.get("status") == "cancelled"), None),
            timeout=30,
            interval=0.3,
        )
        ints = [n for n in _notices()["notices"][ni0:] if n["sessionId"] == sid and n.get("interrupted")]
        tr_i = http("GET", f"{BASE}/dispatch-board/api/test/trace?hook=chat-fastpath")[1].get("items") or []
        skipped = http("GET", f"{BASE}/dispatch-board/api/test/trace?hook=interrupt-notice")[1].get("items") or []
        ev = dispatch("session_view", sessionId=sid, since=0)[1].get("events") or []
        own = [e for e in ev if e.get("type") == "user/message" and tid in (e.get("text") or "") and (e.get("text") or "").startswith("取消任务")]
        dup = [e for e in ev if e.get("type") == "user/message" and tid in (e.get("text") or "") and (e.get("text") or "").startswith("【用户最新指令")]
        rec(
            f"userfirst_stale_turn_interrupted_and_new_message_answered_first{tag}",
            bool(cx) and any(x.get("hook") == "chat-fastpath:interrupted-stale-turn" and x.get("delivered") for x in tr_i)
            and (bool(own) or (bool(ints) and ints[0]["text"].startswith("【用户最新指令") and tid in ints[0]["text"])),
            evidence={"cancelled": bool(cx), "own_message_logged": len(own), "interrupted_notices": len(ints), "skipped_traces": len(skipped),
                      "trace": [(x.get("hook"), x.get("text", "")[:20], x.get("delivered")) for x in tr_i[-8:]]},
        )
        rec(
            f"userfirst_interrupt_message_is_answered_once_not_twice{tag}",
            bool(cx) and len(own) + len(dup) == 1 and (not own or (not ints and bool(skipped))),
            evidence={"own": len(own), "board_prompt_duplicates": len(dup), "interrupted_notices": len(ints), "skipped": len(skipped),
                      "events": [(e.get("seq"), e.get("type"), (e.get("text") or "")[:24]) for e in ev][-14:]},
        )

    # --- stale reply: interrupt a confirmed in-flight slow turn with a new user message ---
    idle2 = wait_session_idle(sid, f"front idle before stale-reply{tag}", timeout=40)
    dispatch("prompt", sessionId=sid, text="[mock-slow] 先聊一会儿，别派任务")
    slow2 = wait_mock_slow_inflight("先聊一会儿，别派任务", timeout=20, session_id=sid)
    if not (idle2 and slow2):
        rec(f"stale_reply_marked_superseded_in_event_stream{tag}", False, evidence={"idle": idle2, "slow": bool(slow2)})
        continue
    dispatch("prompt", sessionId=sid, text="你好，换个话题聊聊")

    def _events():
        return dispatch("session_view", sessionId=sid, since=0)[1].get("events") or []

    def _stale_ready():
        evs = _events()
        return evs if any(e.get("stale") for e in evs) and sum(1 for e in evs if e.get("type") == "turn/end") >= 1 and any(
            e.get("type") == "user/message" and "换个话题" in (e.get("text") or "") for e in evs
        ) else None

    evs = wait_until(f"stale reply marked{tag}", _stale_ready, timeout=30, interval=0.5) or _events()
    # One extra poll after the turn settles; do not use a long fixed sleep.
    evs = wait_until(f"stale reply settled{tag}", lambda: ([e for e in _events() if e.get("stale")] or None), timeout=8, interval=0.4) or evs
    stale_ev = [e for e in evs if e.get("stale")]
    if not stale_ev:
        evs = _events()
        stale_ev = [e for e in evs if e.get("stale")]
    tr_st = http("GET", f"{BASE}/dispatch-board/api/test/trace?hook=stale-reply")[1].get("items") or []
    rec(
        f"stale_reply_marked_superseded_in_event_stream{tag}",
        bool(stale_ev) and all(e["text"].startswith("【过期回复") for e in stale_ev)
        and "换个话题" in (stale_ev[0].get("supersededBy") or "")
        and any(x.get("hook") == "stale-reply:marked" for x in tr_st),
        evidence={"n": len(stale_ev), "head": (stale_ev[0]["text"][:80] if stale_ev else None),
                  "by": (stale_ev[0].get("supersededBy") if stale_ev else None)},
    )
