# Approval-flow tests (delete dispatch / execution-time approval / chat approve+reject / approval modes).
# Run inline by test-dispatch.sh, or alone with DISPATCH_FOCUS=approval-modes. Needs: rec, http, dispatch, wait_until, WORKDIR, API, BASE, results.
import os, json, pathlib, threading as _th
W = {"preset": "dispatch-worker", "model": "dispatch-worker-strong", "provider": "dispatch-mock", "maxConcurrent": 3, "lifecycle": "resident"}
m_r5 = [{**W, "role": "m1", "description": "d", "mode": "write"}]
def wtool(sid, name, args, timeout=30):
    st, d = http("POST", f"{BASE}/dispatch-board/api/test/tool", {"sessionId": sid, "name": name, "arguments": args}, timeout=timeout)
    return st, d, json.dumps(d, ensure_ascii=False)
def notices():
    return http("GET", f"{BASE}/dispatch-board/api/test/notices")[1]
# 8b-2) delete dispatches carry no confirm card; the dangerous command is held when the member runs it; chat approve / reject
import os, json, pathlib, threading as _th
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

# 8b-3) full-auto approval mode: no approval, a record in feed + audit; ask unchanged; member-mode hard checks still apply
def front_idle(F):
    evs = (dispatch("session_view", sessionId=F, since=0)[1].get("events") or [])
    open_ = False
    for e in evs:
        if e.get("type") == "turn/start": open_ = True
        elif e.get("type") == "turn/end": open_ = False
    return not open_
def mode_of(F): return http("GET", f"{API}/session-board?sessionId={F}")[1].get("approvalMode")
st, fr_au = dispatch("create_front", cwd=str(WORKDIR / "front-auto")); AU = (fr_au.get("created") or {}).get("sessionId")
st, _g, au_no = wtool(AU, "dispatch_set_approval_mode", {"mode": "auto"})
rec("auto_mode_refused_without_a_user_request", "user-request-required" in au_no and mode_of(AU) == "ask", evidence={"blob": au_no[:200], "mode": mode_of(AU)})
dispatch("prompt", sessionId=AU, text="不要开启全自动，每个审批都要问我 [mode:auto]")
wait_until("auto negated turn idle", lambda: front_idle(AU), timeout=30, interval=0.5)
rec("auto_mode_not_switched_by_a_negated_request", mode_of(AU) == "ask", evidence=mode_of(AU))
dispatch("prompt", sessionId=AU, text="请开启全自动，所有审批自动批准，不用再问我 [mode:auto]")
au_on = wait_until("auto mode on", lambda: mode_of(AU) == "auto", timeout=30, interval=0.5)
au_view = json.dumps(dispatch("session_view", sessionId=AU, since=0)[1].get("events") or [], ensure_ascii=False)
rec("auto_mode_switched_by_explicit_user_request_with_risk_reminder", bool(au_on) and "风险提醒" in au_view and "一句话告诉用户" in au_view, evidence={"mode": mode_of(AU), "reminder": "风险提醒" in au_view})
au_audit = [r for r in http("GET", f"{API}/audit?actor={AU}")[1].get("items", []) if r.get("action") == "approval_mode_changed"]
rec("auto_mode_switch_is_audited", len(au_audit) == 1, evidence=au_audit[:1])

au_proj = WORKDIR / "autoproj"; (au_proj / "build-cache").mkdir(parents=True, exist_ok=True); (au_proj / "build-cache" / "a.tmp").write_text("x")
members_au = m_r5 + [{**W, "role": "ro", "description": "只读审阅", "mode": "readonly"}]
dispatch("team_create", id="team-auto", name="AutoT", project=str(au_proj), members=members_au, managedBy=AU)
st, t_au = dispatch("create", actor=AU, team="team-auto", role="m1", goal="删除 build-cache 目录", prompt="check", sourceSessionId=AU)
au_tid = (t_au.get("task") or {}).get("id")
def worker_session(hold_mode):
    st, ss = http("POST", f"{API}/test/session", {"cwd": str(au_proj), "preset": "workspace-write", "holdRiskTools": True, "holdMode": hold_mode, "holdTimeoutMs": 20000})
    return (ss.get("created") or {}).get("sessionId")
for hold_mode, tag_ in (("approval-seam", "seam"), ("pre-execute-bypass", "bypass")):
    (au_proj / f"cache-{tag_}").mkdir(exist_ok=True)
    wsid_ = worker_session(hold_mode)
    if au_tid and wsid_: dispatch("task_patch", taskId=au_tid, patch={"workerSessionId": wsid_})
    st_, d_ = http("POST", f"{API}/test/tool", {"sessionId": wsid_, "name": "bash", "arguments": {"command": f"rm -rf {au_proj}/cache-{tag_}", "description": "auto delete e2e"}}, timeout=30)
    left = http("GET", f"{API}/approvals?actor={AU}")[1]
    au_rows = [r for r in http("GET", f"{API}/audit?actor={AU}")[1].get("items", []) if r.get("action") == "auto_approved" and f"cache-{tag_}" in json.dumps(r, ensure_ascii=False)]
    rec(f"auto_mode_{tag_}_delete_runs_without_an_approval", st_ == 200 and not (au_proj / f"cache-{tag_}").exists() and not (left.get("items") or []) and not (left.get("recentlyResolved") or []), evidence={"status": st_, "dir_gone": not (au_proj / f"cache-{tag_}").exists(), "pending": len(left.get("items") or []), "tool": str(d_)[:160]})
    rec(f"auto_mode_{tag_}_allow_is_logged_in_audit", len(au_rows) == 1 and au_rows[0].get("actor") == "auto", evidence=au_rows[:1])
st, au_gr = http("GET", f"{API}/graph?actor={AU}")
st, au_sb = http("GET", f"{API}/session-board?sessionId={AU}")
au_feed = [p for p in (au_sb.get("posts") or []) if p.get("kind") == "auto-approval"]
au_edges = [r for r in (au_gr.get("rows") or []) if r.get("kind") == "auto-approval"]
rec("auto_mode_allow_is_logged_in_feed", len(au_feed) >= 2 and len(au_edges) >= 2 and all(p.get("tag") == "自动放行" for p in au_feed), evidence={"feed": [(p.get("tag"), p.get("kind")) for p in au_feed][:3], "edges": len(au_edges)})
au_notes = [n["text"][:120] for n in notices()["notices"] if n["sessionId"] == AU and "[dispatch-approval] 待审批" in n["text"]]
rec("auto_mode_sends_no_approval_notice", not au_notes, evidence=au_notes or "no [dispatch-approval] wake")
au_pass = wait_until("auto pass notice", lambda: next((n["text"] for n in notices()["notices"] if n["sessionId"] == AU and "[dispatch-pass]" in n["text"] and "自动放行" in n["text"]), None), timeout=8, interval=0.3)
au_pass_all = "\n".join(n["text"] for n in notices()["notices"] if n["sessionId"] == AU and "[dispatch-pass]" in n["text"])
rec("auto_mode_pass_notifies_the_dispatcher", bool(au_pass) and "cache-seam" in au_pass_all and "cache-bypass" in au_pass_all and "dispatch_cancel" in au_pass_all, evidence=(au_pass_all or "")[:500])
# member-mode checks are role definitions, not approvals: a read-only member is never waved through, even in auto mode
st, t_ro = dispatch("create", actor=AU, team="team-auto", role="ro", goal="只读审阅", prompt="check", sourceSessionId=AU)
ro_sid = (t_ro.get("task") or {}).get("workerSessionId") or (t_ro.get("task") or {}).get("executionId")
(au_proj / "ro-keep").mkdir(exist_ok=True)
ro_out = {}
def _run_ro():
    ro_out["r"] = wtool(ro_sid, "bash", {"command": f"rm -rf {au_proj}/ro-keep", "description": "readonly hard check"}, timeout=60) if ro_sid else (0, {}, "no session")
th_ro = _th.Thread(target=_run_ro, daemon=True); th_ro.start()
ro_pend = wait_until("readonly member still asks in auto mode", lambda: next((i for i in (http("GET", f"{API}/approvals?actor={AU}")[1].get("items") or []) if i.get("sessionId") == ro_sid), None), timeout=20)
ro_audit = [r for r in http("GET", f"{API}/audit?actor={AU}")[1].get("items", []) if r.get("action") == "auto_approved" and "ro-keep" in json.dumps(r, ensure_ascii=False)]
if ro_pend: dispatch("decide_approval", actor=AU, approvalId=ro_pend["id"], allow=False)
th_ro.join(timeout=30)
rec("auto_mode_keeps_member_mode_checks", (au_proj / "ro-keep").exists() and bool(ro_pend) and not ro_audit, evidence={"kept": (au_proj / "ro-keep").exists(), "asked_user": bool(ro_pend), "auto_logged": len(ro_audit)})
for t_ in http("GET", f"{API}/tasks?actor={AU}")[1].get("items", []):
    if t_.get("status") in ("running", "queued"): dispatch("cancel", actor=AU, taskId=t_["id"], reason="test cleanup")
# delete a whole team: auto = direct (recorded), ask = still a confirm card
dispatch("team_create", id="team-auto-del", name="AutoDel", project=str(au_proj), members=m_r5, managedBy=AU)
st, ad = dispatch("request_team_delete", actor=AU, teamId="team-auto-del", reason="不再需要")
gone_auto = http("GET", f"{API}/teams/team-auto-del?actor={AU}")[1]
rec("auto_mode_team_delete_skips_the_confirm", ad.get("ok") and ad.get("auto") is True and gone_auto.get("ok") is False, evidence={"res": {k: ad.get(k) for k in ("ok", "auto", "deleted")}, "after": gone_auto.get("error")})
dispatch("prompt", sessionId=AU, text="恢复审批，改回手动审批 [mode:ask]")
au_off = wait_until("auto mode off", lambda: mode_of(AU) == "ask", timeout=30, interval=0.5)
dispatch("team_create", id="team-ask-del", name="AskDel", project=str(au_proj), members=m_r5, managedBy=AU)
st, kd = dispatch("request_team_delete", actor=AU, teamId="team-ask-del", reason="不再需要")
still = http("GET", f"{API}/teams/team-ask-del?actor={AU}")[1]
rec("ask_mode_unchanged_team_delete_still_needs_confirm", bool(au_off) and kd.get("ok") and not kd.get("auto") and still.get("ok") is not False, evidence={"mode": mode_of(AU), "res": {k: kd.get(k) for k in ("ok", "auto", "kind")}})
wsid_k = worker_session("approval-seam")
(au_proj / "ask-keep").mkdir(exist_ok=True)
out_k = {}
def _run_k():
    out_k["r"] = http("POST", f"{API}/test/tool", {"sessionId": wsid_k, "name": "bash", "arguments": {"command": f"rm -rf {au_proj}/ask-keep", "description": "ask again"}}, timeout=40)
if au_tid and wsid_k: dispatch("task_patch", taskId=au_tid, patch={"workerSessionId": wsid_k})
th_k = _th.Thread(target=_run_k, daemon=True); th_k.start()
pend_k = wait_until("ask-mode approval queued again", lambda: next((i for i in (http("GET", f"{API}/approvals?actor={AU}")[1].get("items") or []) if i.get("sessionId") == wsid_k), None), timeout=15)
rec("ask_mode_unchanged_delete_is_held_after_switching_back", bool(pend_k) and (au_proj / "ask-keep").exists(), evidence={"pending": bool(pend_k), "kept": (au_proj / "ask-keep").exists()})
if pend_k: dispatch("decide_approval", actor=AU, approvalId=pend_k["id"], allow=False)
th_k.join(timeout=25)
for t_ in http("GET", f"{API}/tasks?actor={AU}")[1].get("items", []):
    if t_.get("status") in ("running", "queued"): dispatch("cancel", actor=AU, taskId=t_["id"], reason="test cleanup")

# 8b-4) dispatcher-supervised mode: inside the dispatcher's own rights -> let through by the dispatcher (recorded); beyond -> the user
dp_root = WORKDIR / "dp-root"; dp_proj = dp_root / "proj"; dp_out = WORKDIR / "dp-outside"
for d_ in (dp_proj / "cache", dp_proj / "cache2", dp_proj / "keep-curl", dp_out / "data"): d_.mkdir(parents=True, exist_ok=True)
(dp_out / "data" / "x.txt").write_text("x")
st, fr_dp = dispatch("create_front", cwd=str(dp_root)); DP = (fr_dp.get("created") or {}).get("sessionId")
dispatch("team_create", id="team-dp", name="DP", project=str(dp_proj), members=m_r5, managedBy=DP)
st, t_dp = dispatch("create", actor=DP, team="team-dp", role="m1", goal="清理缓存目录", prompt="check", sourceSessionId=DP)
dp_tid = (t_dp.get("task") or {}).get("id")
dispatch("prompt", sessionId=DP, text="不要让调度员监管审批，每个审批都要问我 [mode:dispatcher]")
wait_until("dp negated turn idle", lambda: front_idle(DP), timeout=40, interval=0.5)
rec("dispatcher_mode_not_switched_by_a_negated_request", mode_of(DP) == "ask", evidence=mode_of(DP))
dispatch("prompt", sessionId=DP, text="请让调度员监管审批：没超出你权限的你直接放行，越权的再来问我 [mode:dispatcher]")
dp_on = wait_until("dispatcher mode on", lambda: mode_of(DP) == "dispatcher", timeout=40, interval=0.5)
dp_view = json.dumps(dispatch("session_view", sessionId=DP, since=0)[1].get("events") or [], ensure_ascii=False)
rec("dispatcher_mode_switched_by_explicit_user_request_with_reminder", bool(dp_on) and "调度员监管" in dp_view and "一句话告诉用户" in dp_view, evidence={"mode": mode_of(DP)})
def dp_session(cwd=None):
    wsid_ = worker_session_at(cwd or dp_proj, "approval-seam")
    if dp_tid and wsid_: dispatch("task_patch", taskId=dp_tid, patch={"workerSessionId": wsid_})
    return wsid_
def worker_session_at(cwd, hold_mode):
    st, ss = http("POST", f"{API}/test/session", {"cwd": str(cwd), "preset": "workspace-write", "holdRiskTools": True, "holdMode": hold_mode, "holdTimeoutMs": 60000})
    return (ss.get("created") or {}).get("sessionId")
# beyond the dispatcher: outside its workspace -> escalated to the user, who answers in the dispatcher chat
dp_ws = dp_session(dp_out)  # a member working outside the dispatcher's workspace (its own sandbox allows its cwd)
dp_res = {}
def _run_dp():
    dp_res["r"] = http("POST", f"{API}/test/tool", {"sessionId": dp_ws, "name": "bash", "arguments": {"command": f"rm -rf {dp_out}/data", "description": "out of reach"}}, timeout=70)
th_dp = _th.Thread(target=_run_dp, daemon=True); th_dp.start()
dp_pend = wait_until("dp escalated approval", lambda: next((i for i in (http("GET", f"{API}/approvals?actor={DP}")[1].get("items") or []) if i.get("sessionId") == dp_ws), None), timeout=20)
dp_note = wait_until("dp escalation notice", lambda: next((n["text"] for n in notices()["notices"] if n["sessionId"] == DP and "待审批" in n["text"] and "调度员" in n["text"] and "权限" in n["text"]), None), timeout=20, interval=0.4)
rec("dispatcher_mode_beyond_dispatcher_rights_escalates_to_the_user", bool(dp_pend) and "超出调度员权限" in str((dp_pend or {}).get("reason")) and (dp_out / "data").exists() and bool(dp_note), evidence={"reason": (dp_pend or {}).get("reason"), "held": (dp_out / "data").exists(), "notice": (dp_note or "")[:200]})
dp_aud = [r.get("action") for r in http("GET", f"{API}/audit?actor={DP}")[1].get("items", [])]
rec("dispatcher_mode_escalation_is_audited", "dispatcher_escalated" in dp_aud and "dispatcher_approved" not in dp_aud, evidence=dp_aud[-4:])
dispatch("prompt", sessionId=DP, text="批准这条审批")
dp_set = wait_until("dp escalation settled in chat", lambda: next((a for a in (http("GET", f"{API}/approvals?actor={DP}")[1].get("recentlyResolved") or []) if dp_pend and a.get("id") == dp_pend.get("id")), None), timeout=60, interval=0.5)
th_dp.join(timeout=30)
rec("dispatcher_mode_escalated_command_runs_after_chat_approval", (dp_set or {}).get("status") == "allowed" and not (dp_out / "data").exists(), evidence={"settled": {k: (dp_set or {}).get(k) for k in ("status", "by")}, "dir_gone": not (dp_out / "data").exists()})
# inside the dispatcher's workspace: reviewed and let through by the dispatcher, no approval, recorded in feed + audit
for hold_mode, tag_ in (("approval-seam", "cache"), ("pre-execute-bypass", "cache2")):
    ws_ = worker_session_at(dp_proj, hold_mode)
    if dp_tid and ws_: dispatch("task_patch", taskId=dp_tid, patch={"workerSessionId": ws_})
    st_, d_ = http("POST", f"{API}/test/tool", {"sessionId": ws_, "name": "bash", "arguments": {"command": f"rm -rf {dp_proj}/{tag_}", "description": "in reach"}}, timeout=30)
    left = http("GET", f"{API}/approvals?actor={DP}")[1]
    rows = [r for r in http("GET", f"{API}/audit?actor={DP}")[1].get("items", []) if r.get("action") == "dispatcher_approved" and f"/{tag_}" in json.dumps(r, ensure_ascii=False)]
    rec(f"dispatcher_mode_{hold_mode.split('-')[0]}_inside_dispatcher_rights_runs_without_the_user", st_ == 200 and not (dp_proj / tag_).exists() and not (left.get("items") or []) and len(rows) == 1 and rows[0].get("actor") == "dispatcher", evidence={"dir_gone": not (dp_proj / tag_).exists(), "pending": len(left.get("items") or []), "audit": [r.get("summary") for r in rows][:1]})
st, dp_sb = http("GET", f"{API}/session-board?sessionId={DP}")
dp_feed = [p for p in (dp_sb.get("posts") or []) if p.get("kind") == "dispatcher-approval"]
rec("dispatcher_mode_allow_is_logged_in_feed", len(dp_feed) >= 2 and all(p.get("tag") == "调度员放行" for p in dp_feed) and dp_sb.get("approvalMode") == "dispatcher", evidence={"feed": [(p.get("tag"), p.get("kind")) for p in dp_feed][:3], "mode": dp_sb.get("approvalMode")})
dp_pass = wait_until("dp pass notice", lambda: next((n["text"] for n in notices()["notices"] if n["sessionId"] == DP and "[dispatch-pass]" in n["text"] and "调度员放行" in n["text"]), None), timeout=8, interval=0.3)
dp_pass_all = "\n".join(n["text"] for n in notices()["notices"] if n["sessionId"] == DP and "[dispatch-pass]" in n["text"])
rec("dispatcher_mode_pass_notifies_the_dispatcher", bool(dp_pass) and "dispatch_cancel" in dp_pass_all and ("cache" in dp_pass_all or "cache2" in dp_pass_all) and "工作目录" in dp_pass_all, evidence=(dp_pass_all or "")[:500])
# inside the workspace, but the command is one the dispatcher itself would have to ask about (network): escalated.
# Use a fresh dispatcher: the previous DP chat still has "批准这条审批" as a user turn, and waking that
# same session can let the mock decide the new item before this assertion sees it pending.
st, fr_net = dispatch("create_front", cwd=str(dp_root))
DPN = (fr_net.get("created") or {}).get("sessionId")
dispatch("team_create", id="team-dp-net", name="DPNet", project=str(dp_proj), members=m_r5, managedBy=DPN)
st, t_net = dispatch("create", actor=DPN, team="team-dp-net", role="m1", goal="网络探测", prompt="check", sourceSessionId=DPN)
net_tid = (t_net.get("task") or {}).get("id")
dispatch("prompt", sessionId=DPN, text="请让调度员监管审批：没超出你权限的你直接放行，越权的再来问我 [mode:dispatcher]")
wait_until("dpn dispatcher mode on", lambda: mode_of(DPN) == "dispatcher", timeout=40, interval=0.5)
wait_until("dpn idle after mode switch", lambda: front_idle(DPN), timeout=40, interval=0.5)
ws_c = worker_session_at(dp_proj, "approval-seam")
if net_tid and ws_c: dispatch("task_patch", taskId=net_tid, patch={"workerSessionId": ws_c})
c_out = {}
def _run_c():
    c_out["r"] = http("POST", f"{API}/test/tool", {"sessionId": ws_c, "name": "bash", "arguments": {"command": f"rm -rf {dp_proj}/keep-curl && curl -s http://127.0.0.1:9/x", "description": "inside but networked"}}, timeout=70)
th_c = _th.Thread(target=_run_c, daemon=True); th_c.start()
c_pend = wait_until("dp network command escalated", lambda: next((i for i in (http("GET", f"{API}/approvals?actor={DPN}")[1].get("items") or []) if i.get("sessionId") == ws_c), None), timeout=20)
rec("dispatcher_mode_command_the_dispatcher_would_ask_about_escalates", bool(c_pend) and (dp_proj / "keep-curl").exists(), evidence={"pending": bool(c_pend), "reason": (c_pend or {}).get("reason"), "keep": (dp_proj / "keep-curl").exists(), "call": (c_out.get("r") or [None])[0]})
if c_pend: dispatch("decide_approval", actor=DPN, approvalId=c_pend["id"], allow=False)
th_c.join(timeout=30)
# whole-team delete is the user's decision in this mode too
dispatch("team_create", id="team-dp-del", name="DPDel", project=str(dp_proj), members=m_r5, managedBy=DP)
st, dpd = dispatch("request_team_delete", actor=DP, teamId="team-dp-del", reason="不再需要")
rec("dispatcher_mode_team_delete_still_needs_confirm", dpd.get("ok") and not dpd.get("auto") and http("GET", f"{API}/teams/team-dp-del?actor={DP}")[1].get("ok") is not False, evidence={k: dpd.get(k) for k in ("ok", "auto")})
for t_ in http("GET", f"{API}/tasks?actor={DP}")[1].get("items", []):
    if t_.get("status") in ("running", "queued"): dispatch("cancel", actor=DP, taskId=t_["id"], reason="test cleanup")
