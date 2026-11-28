# Swarm-inspired features: e2e checks against the live DSH + mock model.
# exec()'d from scripts/test-dispatch.sh inside its Python harness (shares rec / http / dispatch / wait_until / BASE / WORKDIR / TOKEN).
# Prefixes: brief_ / verify_ / monitor_ / graph_ / swarm_. Mock markers: [mock-write:path] [mock-verdict:fail,pass|none] [mock-hang:N] [mock-slow].
import json as _j, os as _o, pathlib as _pl, subprocess as _sub, time as _t, traceback as _tb

SW_API = f"{BASE}/dispatch-board/api"
SW_W = {"preset": "dispatch-worker", "model": "dispatch-worker-strong", "provider": "dispatch-mock", "maxConcurrent": 3, "lifecycle": "ephemeral"}
SW_V = {**SW_W, "mode": "readonly", "kind": "verifier", "model": "dispatch-verifier-alt"}


SW_FRONTS = set()  # dispatcher sessions: a test tool call is only made while the dispatcher is idle (as a real tool call would be)


def sw_tool(sid, name, args, timeout=40):
    if sid in SW_FRONTS:
        # stable idle: a wake that is still debounced would start a real turn on top of the test's tool turn
        for _ in range(3):
            wait_until("dispatcher idle before tool", lambda: sw_idle(sid), timeout=20, interval=0.3)
            time.sleep(1.2)
            if sw_idle(sid):
                break
    try:
        st, d = http("POST", f"{SW_API}/test/tool", {"sessionId": sid, "name": name, "arguments": args}, timeout=timeout)
    except Exception as e:  # a hung test tool call must not take the whole section down
        st, d = 0, {"ok": False, "error": f"test tool call failed: {str(e)[:80]}"}
    blob = _j.dumps(d, ensure_ascii=False)
    parsed = None
    try:
        # the tool output is JSON text inside the result
        txt = d.get("result", {}).get("output") if isinstance(d.get("result"), dict) else None
        if txt is None:
            txt = d.get("output") or d.get("text")
        if isinstance(txt, list):
            txt = "".join((x.get("text") or "") for x in txt if isinstance(x, dict))
        parsed = _j.loads(txt) if isinstance(txt, str) and txt.strip().startswith("{") else None
    except Exception:
        parsed = None
    return st, d, blob, parsed


def sw_notices():
    return http("GET", f"{SW_API}/test/notices")[1].get("notices") or []


def sw_notes(sid, *needles):
    return [n for n in sw_notices() if n.get("sessionId") == sid and all(str(x) in (n.get("text") or "") for x in needles)]


def sw_tasks(actor):
    return http("GET", f"{SW_API}/tasks?actor={actor}")[1].get("items") or []


def sw_task(actor, tid):
    st, d = http("GET", f"{SW_API}/tasks/{tid}?actor={actor}")
    t = d.get("task") if isinstance(d, dict) else None
    if t:
        return t
    return next((x for x in sw_tasks(actor) if x.get("id") == tid), {})


def sw_wait_task(actor, tid, pred, timeout=40, interval=0.3):
    return wait_until("swarm task", lambda: (lambda t: t if t and pred(t) else None)(sw_task(actor, tid)), timeout=timeout, interval=interval)


def sw_view(sid):
    return dispatch("session_view", sessionId=sid, since=0)[1].get("events") or []


def sw_idle(sid):
    evs = sw_view(sid)
    return sum(1 for e in evs if e.get("type") == "turn/start") == sum(1 for e in evs if e.get("type") == "turn/end")


def sw_front(name):
    st, fr = dispatch("create_front", cwd=str(WORKDIR / name))
    sid = (fr.get("created") or {}).get("sessionId")
    if sid:
        SW_FRONTS.add(sid)
    return sid


def sw_proj(name, files):
    p = WORKDIR / name
    p.mkdir(parents=True, exist_ok=True)
    for fn, body in files.items():
        (p / fn).parent.mkdir(parents=True, exist_ok=True)
        (p / fn).write_text(body)
    return p


def sw_ver(t):
    return (t or {}).get("verification") or {}


SW_ONLY_SECTIONS = [x for x in _o.environ.get("SWARM_SECTIONS", "").split(",") if x]


def sw_guard(name, fn):
    if SW_ONLY_SECTIONS and name not in SW_ONLY_SECTIONS:
        return
    try:
        fn()
    except Exception as e:  # one broken section must not hide the rest
        frames = [f"{fr.lineno}:{fr.name}:{(fr.line or '')[:90]}" for fr in _tb.extract_tb(e.__traceback__) if "http/client" not in fr.filename and "socket" not in fr.filename and "playwright" not in fr.filename]
        rec(f"swarm_section_{name}_raised", False, evidence={"error": f"{type(e).__name__}: {str(e)[:300]}", "frames": frames[-6:]})


def run_swarm():
    S = {}

    # ---------------- units (pure modules) ----------------
    def units():
        r = _sub.run(["node", f"{SKETCH_DIR}/scripts/test-swarm-units.mjs", "--json"], capture_output=True, text=True, timeout=60)
        rows = _j.loads(r.stdout or "[]")
        for row in rows:
            rec(row["name"], row["ok"], evidence=None if row["ok"] else row.get("evidence"))
        rec("swarm_units_ran", r.returncode in (0, 1) and len(rows) >= 25, evidence={"rc": r.returncode, "n": len(rows)})
    sw_guard("units", units)

    # ---------------- setup: one dispatcher + a team with writers, verifiers and a plain reader ----------------
    SV = sw_front("front-swarm")
    S["SV"] = SV
    proj = sw_proj("swarm-proj", {"a.py": "x = 1\n", "b.py": "y = 2\n", "README.md": "# swarm\n", "tests/test_a.py": "def test_x():\n    pass\n"})
    S["proj"] = proj
    members = [
        {**SW_W, "role": "fixer", "description": "改代码", "mode": "write"},
        {**SW_W, "role": "docs", "description": "写文档", "mode": "write", "writeGlobs": ["**/*.md"], "lifecycle": "resident"},
        {**SW_V, "role": "checker", "description": "复查改动、跑测试（另一个模型）"},
        {**SW_V, "role": "checker2", "description": "复查改动（与写手同模型）", "model": "dispatch-worker-strong"},
        {**SW_W, "role": "reader", "description": "只读调研", "mode": "readonly"},
    ]
    # suggest is opt-in now (default is auto when a verifier exists); this team exercises the suggest path
    st, ct = dispatch("team_create", id="team-sv", name="Swarm", project=str(proj), members=members, managedBy=SV, verify={"policy": "suggest"})
    tm = {m["role"]: m for m in ((ct.get("team") or {}).get("members") or [])}
    rec("verify_team_member_kind_normalized", ct.get("ok") and tm.get("checker", {}).get("kind") == "verifier" and tm.get("checker", {}).get("mode") == "readonly" and "kind" not in tm.get("reader", {}) and "kind" not in tm.get("fixer", {}),
        evidence={r: {"mode": m.get("mode"), "kind": m.get("kind")} for r, m in tm.items()} if tm else ct)
    wait_until("sv idle", lambda: sw_idle(SV), timeout=10, interval=0.3)

    def roster():
        st, tl = dispatch("team_list", actor=SV)
        row = next((x for x in (tl.get("items") or []) if x.get("id") == "team-sv"), {})
        blob = _j.dumps(row, ensure_ascii=False)
        rec("verify_roster_shows_verifier_kind_model_and_policy", '"kind": "verifier"' in blob and "dispatch-verifier-alt" in blob and '"suggest"' in blob, evidence=blob[:400])
    sw_guard("roster", roster)

    # ---------------- 1) brief ----------------
    def brief_flow():
        brief = {"owns": ["a.py", "tests/"], "mustNotTouch": ["README.md"], "done": "x == 42 且测试通过"}
        st, d, blob, out = sw_tool(SV, "dispatch_create_task", {"team": "team-sv", "role": "fixer", "goal": "改 a.py 的取值", "prompt": "[mock-slow] 改 a.py 的取值 [mock-write:README.md]", "brief": brief})
        tid = (out or {}).get("task", {}).get("id") if out else None
        if not tid:
            m = re.search(r"task-[0-9a-f-]{8,}", blob)
            tid = m.group(0) if m else None
        S["B1"] = tid
        t = sw_task(SV, tid) if tid else {}
        rec("brief_stored_on_task_via_dispatcher_tool", bool(tid) and (t.get("brief") or {}).get("owns") == ["a.py", "tests/"] and (t.get("brief") or {}).get("mustNotTouch") == ["README.md"] and (t.get("brief") or {}).get("done") == "x == 42 且测试通过", evidence={"tid": tid, "brief": t.get("brief"), "blob": blob[:200] if not tid else None})
        wsid = t.get("workerSessionId")
        first = wait_until("b1 prompt", lambda: next((e for e in sw_view(wsid) if e.get("type") == "user/message"), None) if wsid else None, timeout=10)
        ftxt = (first or {}).get("text") or ""
        rec("brief_shown_to_member_in_prompt", "【任务简报" in ftxt and "不要碰：README.md" in ftxt and "负责：a.py" in ftxt and "outOfScope" in ftxt, evidence=ftxt[:300])
        # while B1 runs: a second task whose owns overlap -> warning; its member sees B1's brief as a peer
        st, c2 = dispatch("create", actor=SV, team="team-sv", role="docs", goal="补 a.py 的文档", prompt="[mock-slow] echo docs", sourceSessionId=SV, brief={"owns": ["a.py"], "done": "文档写好"})
        b2 = (c2.get("task") or {})
        S["B2"] = b2.get("id")
        rec("brief_overlap_warns_not_blocks", c2.get("ok") and any(tid in w and "a.py" in w for w in (c2.get("briefWarnings") or [])), evidence={"ok": c2.get("ok"), "warnings": c2.get("briefWarnings"), "err": c2.get("error")})
        p2 = wait_until("b2 prompt", lambda: next((e for e in sw_view(b2.get("workerSessionId")) if e.get("type") == "user/message"), None) if b2.get("workerSessionId") else None, timeout=10)
        p2t = (p2 or {}).get("text") or ""
        rec("brief_peer_briefs_shown_to_member", "fixer" in p2t and "README.md" in p2t and "其他成员" in p2t or ("fixer：" in p2t), evidence=p2t[:400])
        st, snap = dispatch("snapshot_text", actor=SV)
        stext = snap.get("text") or snap.get("snapshot") or _j.dumps(snap, ensure_ascii=False)
        rec("brief_in_dispatcher_snapshot", "简报：" in stext and "a.py" in stext, evidence=stext[:400])
        # reassign B2 with a replaced brief: the chain keeps the old one
        st, ra = dispatch("reassign", actor=SV, taskId=b2.get("id"), role="docs", note="换个范围", brief={"owns": ["README.md"], "done": "README 补全"})
        rt = ra.get("task") or {}
        chain = rt.get("reassignChain") or []
        rec("brief_reassign_replaces_and_chain_keeps_old", ra.get("ok") and (rt.get("brief") or {}).get("owns") == ["README.md"] and bool(chain) and ((chain[-1].get("brief") or {}).get("owns") == ["a.py"]), evidence={"ok": ra.get("ok"), "brief": rt.get("brief"), "chainBrief": chain[-1].get("brief") if chain else None, "err": ra.get("error")})
        st, bad = dispatch("create", actor=SV, team="team-sv", role="fixer", goal="坏简报", prompt="echo", sourceSessionId=SV, brief="随便改改")
        rec("brief_bad_input_rejected", bad.get("ok") is not True and bad.get("code") == "bad-brief", evidence=bad)
        done = sw_wait_task(SV, tid, lambda x: x.get("status") == "succeeded", timeout=90)  # [mock-slow] task; the full regression host is loaded
        readme = (proj / "README.md").read_text()
        rec("brief_never_blocks_writes", "mock-edit" in readme, evidence=readme[-60:])
        rows = (done or {}).get("changes") or []
        bc = next((r.get("briefCheck") for r in reversed(rows) if r.get("briefCheck")), None) or (done or {}).get("briefCheck")
        forb = {x.get("path"): x.get("disclosed") for x in ((bc or {}).get("forbidden") or [])}
        rec("brief_violation_detected_from_snapshot", "README.md" in forb and forb["README.md"] is None, evidence={"briefCheck": bc, "status": (done or {}).get("status")})
        wake = wait_until("b1 wake", lambda: (sw_notes(SV, f"任务 {tid}（fixer）完成") or [None])[0], timeout=15)
        wt = (wake or {}).get("text") or ""
        rec("brief_violation_flagged_in_completion_notice", "简报核对" in wt and "README.md（未申报）" in wt, evidence=wt[:500])
        rec("verify_suggest_line_in_completion_notice", "【待验收】" in wt and "dispatch_verify_task" in wt and "checker" in wt, evidence=wt[:500])
        ver = sw_ver(sw_task(SV, tid))
        cands = [c.get("role") for c in (ver.get("candidates") or [])]
        rec("verify_suggested_state_with_ranked_candidates", ver.get("status") == "suggested" and cands[:1] == ["checker"] and "fixer" not in cands and "docs" not in cands, evidence={"status": ver.get("status"), "cands": cands})
        st, res = dispatch("status", actor=SV, taskId=tid)
        rblob = _j.dumps(res, ensure_ascii=False)
        rec("brief_and_check_in_task_result", "mustNotTouch" in rblob and "forbidden" in rblob, evidence=rblob[:200])
    sw_guard("brief", brief_flow)

    def brief_disclosed():
        st, c = dispatch("create", actor=SV, team="team-sv", role="fixer", goal="改 b.py 旁边的东西", prompt="[mock-slow] echo look", sourceSessionId=SV, brief={"owns": ["a.py"], "mustNotTouch": ["b.py"]})
        t = c.get("task") or {}
        S["B3"] = t.get("id")
        (proj / "b.py").write_text("y = 3\n")
        sw_tool(t.get("workerSessionId"), "member_report", {"status": "progress", "summary": "顺手改了 b.py", "outOfScope": [{"path": "b.py", "why": "接口必须同步"}]})
        done = sw_wait_task(SV, t.get("id"), lambda x: x.get("status") == "succeeded", timeout=30)
        rows = (done or {}).get("changes") or []
        bc = next((r.get("briefCheck") for r in reversed(rows) if r.get("briefCheck")), None)
        forb = {x.get("path"): x.get("disclosed") for x in ((bc or {}).get("forbidden") or [])}
        wake = wait_until("b3 wake", lambda: (sw_notes(SV, f"任务 {t.get('id')}（fixer）完成") or [None])[0], timeout=15)
        wt = (wake or {}).get("text") or ""
        rec("brief_disclosed_out_of_scope_marked", forb.get("b.py") == "outOfScope" and "b.py（" in wt and "b.py（未申报）" not in wt, evidence={"forb": forb, "wake": wt[:300]})
    sw_guard("brief_disclosed", brief_disclosed)

    # ---------------- 2) verifier ----------------
    def writer(goal, team="team-sv", role="fixer", actor=None, extra=None):
        st, c = dispatch("create", actor=actor or SV, team=team, role=role, goal=goal, prompt=goal, sourceSessionId=actor or SV, **(extra or {}))
        return c

    def verify_validations():
        tid = S.get("B1")
        res = {}
        for role in ("fixer", "docs", "nobody"):  # (reader is readonly, so it IS a valid verifier)
            st, d, blob, out = sw_tool(SV, "dispatch_verify_task", {"taskId": tid, "role": role})
            res[role] = blob
        rec("verify_rejects_write_member_as_verifier", "not-a-verifier" in res["fixer"] and "not-a-verifier" in res["docs"], evidence={k: v[:160] for k, v in res.items() if k in ("fixer", "docs")})
        rec("verify_rejects_unknown_role", "unknown-role" in res["nobody"], evidence=res["nobody"][:200])
        st, c = dispatch("create", actor=SV, team="team-sv", role="fixer", goal="还在跑的任务", prompt="[mock-slow] echo still running", sourceSessionId=SV)
        st, d, blob, out = sw_tool(SV, "dispatch_verify_task", {"taskId": (c.get("task") or {}).get("id"), "role": "checker"})
        rec("verify_rejects_unfinished_writer", "not-finished" in blob, evidence=blob[:200])
        # a different project's verifier cannot see the writer's cwd
        other = sw_proj("swarm-other", {"z.py": "z = 0\n"})
        dispatch("team_create", id="team-sv-other", name="Other", project=str(other), members=[{**SW_V, "role": "far", "description": "别处的验收"}], managedBy=SV)
        st, d, blob, out = sw_tool(SV, "dispatch_verify_task", {"taskId": tid, "role": "far", "team": "team-sv-other"})
        rec("verify_rejects_cwd_mismatch", "cwd-mismatch" in blob, evidence=blob[:240])
        st, d, blob, out = sw_tool(SV, "dispatch_create_task", {"team": "team-sv", "role": "fixer", "goal": "派单时指定写手当验收", "prompt": "echo", "verifyWith": "docs"})
        rec("verify_verifyWith_validated_at_dispatch", "not-a-verifier" in blob and not any(t.get("goal") == "派单时指定写手当验收" for t in sw_tasks(SV)), evidence=blob[:240])
    sw_guard("verify_validations", verify_validations)

    def verify_loop():
        c = writer("修 a.py 的取值 [mock-write:a.py] [mock-verdict:fail,pass]")
        L = (c.get("task") or {}).get("id")
        S["L"] = L
        sw_wait_task(SV, L, lambda x: x.get("status") == "succeeded" and sw_ver(x).get("status") == "suggested", timeout=30)
        n_before = len(sw_notes(SV, L, "dispatch-milestone"))
        st, d, blob, out = sw_tool(SV, "dispatch_verify_task", {"taskId": L, "role": "checker", "focus": "边界值"})
        rec("verify_dispatch_verify_task_starts_round_1", '"ok": true' in blob.replace('\\"', '"') or "verifyTaskId" in blob or "验收" in blob, evidence=blob[:300])
        fin = sw_wait_task(SV, L, lambda x: sw_ver(x).get("status") in ("passed", "failed", "unknown", "error", "cancelled"), timeout=90, interval=0.5)
        ver = sw_ver(fin)
        hist = [h.get("verdict") for h in (ver.get("history") or [])]
        rec("verify_fail_fix_pass_loop", ver.get("status") == "passed" and hist == ["fail", "pass"] and ver.get("round") == 2 and ver.get("maxRounds") == 2, evidence={"ver": {k: ver.get(k) for k in ("status", "round", "maxRounds", "verifierRole", "sameModel")}, "hist": hist})
        vts = [t for t in sw_tasks(SV) if t.get("verifiesTaskId") == L]
        rec("verify_rounds_are_separate_readonly_verify_tasks", len(vts) == 2 and all(t.get("kind") == "verify" and t.get("role") == "checker" and t.get("cwd") == (fin or {}).get("cwd") for t in vts) and sorted(t.get("round") for t in vts) == [1, 2],
            evidence=[{k: t.get(k) for k in ("id", "kind", "role", "round", "status", "cwd")} for t in vts])
        if vts:
            p = dispatch("get_policy", sessionId=vts[0].get("workerSessionId"))[1]
            rec("verify_verifier_runs_readonly", p.get("preset") == "read-only" or (p.get("member") or {}).get("mode") == "readonly", evidence={"preset": p.get("preset"), "mode": (p.get("member") or {}).get("mode")})
            vfirst = next((e for e in sw_view(vts[0].get("workerSessionId")) if e.get("type") == "user/message"), {})
            vt = vfirst.get("text") or ""
            rec("verify_prompt_has_diff_steps_and_focus", "【验收任务·第 1/2 轮】" in vt and "a.py" in vt and "verdict" in vt and "边界值" in vt and "【任务简报" not in vt, evidence=vt[:300])
        fix_prompt = (fin or {}).get("prompt") or ""
        rec("verify_problems_handed_back_to_writer", fix_prompt.startswith("【验收未通过·第 1 轮反馈】") and "x 应为 42" in fix_prompt, evidence=fix_prompt[:200])
        a = (proj / "a.py").read_text()
        rec("verify_writer_fixed_in_second_segment", a.count("mock-edit") >= 2 and len((fin or {}).get("changes") or []) >= 2, evidence={"edits": a.count("mock-edit"), "segments": len((fin or {}).get("changes") or [])})
        final = wait_until("pass wake", lambda: (sw_notes(SV, L, "通过验收") or [None])[0], timeout=15)
        ft = (final or {}).get("text") or ""
        mil = sw_notes(SV, L, "dispatch-milestone")
        rec("verify_pass_wakes_dispatcher_once", bool(final) and "第 2/2 轮" in ft and len(mil) == n_before + 1, evidence={"text": ft[:240], "milestones_before": n_before, "after": len(mil)})
        rec("verify_verify_tasks_do_not_wake_separately", not any(any(v.get("id") in (n.get("text") or "") for v in vts) and "dispatch-milestone" in (n.get("text") or "") and "通过验收" not in (n.get("text") or "") for n in sw_notices() if n.get("sessionId") == SV), evidence=len(vts))
        st, snap = dispatch("snapshot_text", actor=SV)
        stext = snap.get("text") or _j.dumps(snap, ensure_ascii=False)
        rec("verify_label_in_snapshot", "验收通过" in stext, evidence=stext[:300])
    sw_guard("verify_loop", verify_loop)

    def verify_exhausted_and_same_model():
        c = writer("改 a.py [mock-write:a.py] [mock-verdict:fail]")
        L2 = (c.get("task") or {}).get("id")
        sw_wait_task(SV, L2, lambda x: x.get("status") == "succeeded" and sw_ver(x).get("status") == "suggested", timeout=30)
        st, d, blob, out = sw_tool(SV, "dispatch_verify_task", {"taskId": L2, "role": "checker", "maxRounds": 1})
        fin = sw_wait_task(SV, L2, lambda x: sw_ver(x).get("status") in ("passed", "failed", "unknown", "error"), timeout=40)
        wk = wait_until("exhausted wake", lambda: (sw_notes(SV, L2, "仍未通过") or [None])[0], timeout=15)
        rec("verify_exhausted_rounds_stop_and_report", sw_ver(fin).get("status") == "failed" and bool(wk) and "不再自动修" in (wk or {}).get("text", "") and "改动没有回滚" in (wk or {}).get("text", ""), evidence={"ver": sw_ver(fin).get("status"), "wake": (wk or {}).get("text", "")[:240]})
        st, d, blob, out = sw_tool(SV, "dispatch_verify_task", {"taskId": L2, "role": "checker2", "maxRounds": 1})
        rec("verify_same_model_verifier_warns", "同一个模型" in blob and "checker" in blob, evidence=blob[:300])
        fin2 = sw_wait_task(SV, L2, lambda x: sw_ver(x).get("status") in ("passed", "failed", "unknown", "error") and sw_ver(x).get("verifierRole") == "checker2", timeout=40)
        rec("verify_rerun_archives_previous_verification", len((fin2 or {}).get("verifications") or []) >= 1 and sw_ver(fin2).get("sameModel") is True, evidence={"archived": len((fin2 or {}).get("verifications") or []), "sameModel": sw_ver(fin2).get("sameModel")})
    sw_guard("verify_exhausted", verify_exhausted_and_same_model)

    def verify_unknown_and_cancel():
        c = writer("改 a.py [mock-write:a.py] [mock-verdict:none]")
        L3 = (c.get("task") or {}).get("id")
        sw_wait_task(SV, L3, lambda x: x.get("status") == "succeeded" and sw_ver(x).get("status") == "suggested", timeout=30)
        sw_tool(SV, "dispatch_verify_task", {"taskId": L3, "role": "checker"})
        fin = sw_wait_task(SV, L3, lambda x: sw_ver(x).get("status") in ("passed", "failed", "unknown", "error"), timeout=40)
        wk = wait_until("unknown wake", lambda: (sw_notes(SV, L3, "没有用 member_report 给出 verdict") or [None])[0], timeout=15)
        rec("verify_no_verdict_is_unknown_not_pass", sw_ver(fin).get("status") == "unknown" and bool(wk), evidence={"ver": sw_ver(fin).get("status"), "wake": bool(wk)})
        c = writer("改 a.py [mock-write:a.py] [mock-verdict:pass]")
        L4 = (c.get("task") or {}).get("id")
        sw_wait_task(SV, L4, lambda x: x.get("status") == "succeeded" and sw_ver(x).get("status") == "suggested", timeout=30)
        sw_tool(SV, "dispatch_verify_task", {"taskId": L4, "role": "checker", "focus": "[mock-hang:25] 慢慢看"})
        V = wait_until("v running", lambda: next((t for t in sw_tasks(SV) if t.get("verifiesTaskId") == L4 and t.get("status") == "running"), None), timeout=10)
        st, ra = dispatch("reassign", actor=SV, taskId=(V or {}).get("id"), role="fixer", note="换人")
        rec("verify_task_cannot_be_reassigned_to_writer", ra.get("ok") is not True and ra.get("code") == "not-a-verifier", evidence=ra)
        st, cc = dispatch("cancel", actor=SV, taskId=(V or {}).get("id"), reason="不用验了")
        w4 = sw_wait_task(SV, L4, lambda x: sw_ver(x).get("status") == "cancelled", timeout=15)
        time.sleep(4.5)  # the hung verifier call may still return; a cancelled verify task must not deliver a verdict
        # a verify task that already finished keeps its verdict (B: the earlier verify task of L3, finished with no verdict)
        V3 = next((t for t in sw_tasks(SV) if t.get("verifiesTaskId") == L3 and t.get("status") in ("succeeded", "failed")), None)
        st, c2 = dispatch("cancel", actor=SV, taskId=(V3 or {}).get("id"), reason="已经完成的验收")
        rec("verify_cancel_finished_verify_task_keeps_outcome", bool(V3) and c2.get("ok") is not True and c2.get("code") == "already-finished" and sw_task(SV, V3["id"]).get("status") == V3.get("status") and sw_ver(sw_task(SV, L3)).get("status") == "unknown", evidence={"V3": (V3 or {}).get("status"), **{k: c2.get(k) for k in ("ok", "code", "error")}})
        # decided 2026-11-28: a finished *writer* task still relabels as cancelled (only verify tasks keep their outcome)
        st, cw = dispatch("cancel", actor=SV, taskId=L3, reason="已经完成的写手任务")
        rec("verify_cancel_finished_writer_task_relabels_cancelled", cw.get("ok") is True and sw_task(SV, L3).get("status") == "cancelled" and (cw.get("code") != "already-finished"), evidence={k: cw.get(k) for k in ("ok", "code", "error", "task") if k != "task"} | {"status": sw_task(SV, L3).get("status")})
        rec("verify_cancel_verify_task_closes_loop", bool(w4) and sw_ver(sw_task(SV, L4)).get("status") == "cancelled" and (w4 or {}).get("status") == "succeeded",
            evidence={"cancel": {k: cc.get(k) for k in ("ok", "code", "error")}, "V": sw_task(SV, (V or {}).get("id")).get("status"), "ver": sw_ver(sw_task(SV, L4)).get("status"),
                      "W": sw_ver(sw_task(SV, L4)), "Vreport": (sw_task(SV, (V or {}).get("id")).get("report") or {}).get("verdict"),
                      "trace": [(x.get("at", "")[11:23], x.get("hook"), x.get("kind"), x.get("action")) for x in (http("GET", f"{SW_API}/test/trace")[1].get("items") or []) if (V or {}).get("id") in _j.dumps(x) or L4 in _j.dumps(x) or (V or {}).get("workerSessionId", "-") in _j.dumps(x)][-14:]})
    sw_guard("verify_unknown_cancel", verify_unknown_and_cancel)

    def verify_default_policy():
        # no explicit policy: a team with a verifier member defaults to auto (decided 2026-11-28)
        dp = sw_proj("swarm-default-auto", {"d.py": "d = 0\n"})
        st, ct = dispatch("team_create", id="team-svd", name="DefaultAuto", project=str(dp), managedBy=SV, members=[
            {**SW_W, "role": "coder", "description": "写", "mode": "write"},
            {**SW_V, "role": "checker", "description": "复查"},
        ])
        st, ts = dispatch("team_status", actor=SV, teamId="team-svd")
        vp = ts.get("verifyPolicy") or {}
        rec("verify_default_policy_is_auto_when_verifier_exists", (ct.get("team") or {}).get("verify") in (None, {},) and vp.get("policy") == "auto" and vp.get("source") == "default", evidence={"saved": (ct.get("team") or {}).get("verify"), "effective": vp})
        np = sw_proj("swarm-default-off", {"e.py": "e = 0\n"})
        st, ct2 = dispatch("team_create", id="team-svn", name="NoVerifier", project=str(np), managedBy=SV, members=[
            {**SW_W, "role": "coder", "description": "写", "mode": "write"},
        ])
        st, ts2 = dispatch("team_status", actor=SV, teamId="team-svn")
        vp2 = ts2.get("verifyPolicy") or {}
        rec("verify_default_policy_is_off_without_verifier", vp2.get("policy") == "off" and vp2.get("source") == "default", evidence=vp2)
        c = writer("改 d.py [mock-write:d.py] [mock-verdict:pass]", team="team-svd", role="coder")
        Ld = (c.get("task") or {}).get("id")
        fin = sw_wait_task(SV, Ld, lambda x: sw_ver(x).get("status") in ("passed", "failed", "unknown", "error", "unavailable"), timeout=60)
        mil = sw_notes(SV, Ld, "dispatch-milestone")
        notes = sw_notes(SV, Ld)
        rec("verify_default_auto_routes_without_dispatcher", sw_ver(fin).get("status") == "passed", evidence=sw_ver(fin or {}))
        rec("verify_default_auto_no_interim_wake", bool(fin) and len(mil) == 1 and "通过验收" in mil[0].get("text", "") and not any("【待验收】" in (n.get("text") or "") or "已改完，正在验收" in (n.get("text") or "") for n in notes), evidence={"milestones": [n.get("text", "")[:160] for n in mil], "n_notes": len(notes)})
        st, d, blob, out = sw_tool(SV, "dispatch_create_task", {"team": "team-svd", "role": "coder", "goal": "默认自动不可跳过 [mock-write:d.py] [mock-verdict:pass]", "prompt": "默认自动不可跳过 [mock-write:d.py] [mock-verdict:pass]", "verify": False})
        Ls = next((t.get("id") for t in sw_tasks(SV) if t.get("goal", "").startswith("默认自动不可跳过")), None)
        fins = sw_wait_task(SV, Ls, lambda x: sw_ver(x).get("status") in ("passed", "failed", "unknown", "error", "unavailable", "skipped"), timeout=40) if Ls else None
        rec("verify_dispatcher_cannot_skip_default_auto_policy", sw_ver(fins).get("status") == "passed", evidence={"tid": Ls, "ver": sw_ver(fins or {}).get("status"), "saved": (dispatch("team_status", actor=SV, teamId="team-svd")[1].get("verifyPolicy") or {})})
    sw_guard("verify_default", verify_default_policy)

    def verify_auto_policy():
        ap = sw_proj("swarm-auto", {"c.py": "c = 0\n"})
        st, ct = dispatch("team_create", id="team-sva", name="Auto", project=str(ap), managedBy=SV, verify={"policy": "auto", "role": "checker"}, members=[
            {**SW_W, "role": "coder", "description": "写代码", "mode": "write"},
            {**SW_V, "role": "checker", "description": "复查"},
        ])
        rec("verify_team_policy_saved", ((ct.get("team") or {}).get("verify") or {}).get("policy") == "auto", evidence=(ct.get("team") or {}).get("verify"))
        c = writer("改 c.py [mock-write:c.py] [mock-verdict:fail,pass]", team="team-sva", role="coder")
        L6 = (c.get("task") or {}).get("id")
        fin = sw_wait_task(SV, L6, lambda x: sw_ver(x).get("status") in ("passed", "failed", "unknown", "error", "unavailable"), timeout=90, interval=0.5)
        time.sleep(1.2)
        mil = sw_notes(SV, L6, "dispatch-milestone")
        rec("verify_auto_policy_routes_without_dispatcher", sw_ver(fin).get("status") == "passed" and [h.get("verdict") for h in sw_ver(fin).get("history") or []] == ["fail", "pass"], evidence=sw_ver(fin))
        auto_notes = [n for n in sw_notes(SV, L6) if "dispatch-monitor" not in (n.get("text") or "")]
        rec("verify_auto_policy_single_wake_after_pass", len(mil) == 1 and "通过验收" in mil[0].get("text", ""), evidence=[n.get("text", "")[:120] for n in mil])
        rec("verify_auto_no_interim_wake", len(mil) == 1 and not any("【待验收】" in (n.get("text") or "") or "已改完，正在验收" in (n.get("text") or "") for n in auto_notes) and not any("dispatch-milestone" in (n.get("text") or "") and "通过验收" not in (n.get("text") or "") and "仍未通过" not in (n.get("text") or "") and "没有用 member_report" not in (n.get("text") or "") for n in auto_notes), evidence={"milestones": [n.get("text", "")[:160] for n in mil], "notes": [n.get("text", "")[:120] for n in auto_notes]})
        st, d, blob, out = sw_tool(SV, "dispatch_create_task", {"team": "team-sva", "role": "coder", "goal": "小改动 [mock-write:c.py] [mock-verdict:pass]", "prompt": "小改动 [mock-write:c.py] [mock-verdict:pass]", "verify": False})
        L7 = next((t.get("id") for t in sw_tasks(SV) if t.get("goal", "").startswith("小改动")), None)
        fin7 = sw_wait_task(SV, L7, lambda x: sw_ver(x).get("status") in ("passed", "failed", "unknown", "error"), timeout=40) if L7 else None
        rec("verify_dispatcher_cannot_skip_user_auto_policy", sw_ver(fin7).get("status") == "passed", evidence={"tid": L7, "ver": sw_ver(fin7 or {}).get("status")})
        # verifyWith at dispatch (team-sv is explicitly `suggest`): the dispatcher's plan routes it
        t0 = time.time()
        try:
            st, d, blob, out = sw_tool(SV, "dispatch_create_task", {"team": "team-sv", "role": "fixer", "goal": "按计划验收 [mock-write:a.py] [mock-verdict:pass]", "prompt": "按计划验收 [mock-write:a.py] [mock-verdict:pass]", "verifyWith": "checker2"})
        except Exception as e:
            rec("swarm_debug_verifyWith_tool_call", False, evidence={"secs": round(time.time() - t0, 1), "err": str(e)[:80], "idle": sw_idle(SV), "trace": [(x.get("at", "")[11:23], x.get("hook")) for x in (http("GET", f"{SW_API}/test/trace")[1].get("items") or [])][-12:]})
        L8 = next((t.get("id") for t in sw_tasks(SV) if t.get("goal", "").startswith("按计划验收")), None)
        fin8 = sw_wait_task(SV, L8, lambda x: sw_ver(x).get("status") in ("passed", "failed", "unknown", "error"), timeout=40) if L8 else None
        rec("verify_verifyWith_routes_after_writer", sw_ver(fin8).get("status") == "passed" and sw_ver(fin8).get("verifierRole") == "checker2" and sw_ver(fin8).get("sameModel") is True, evidence={"tid": L8, "ver": sw_ver(fin8 or {})})
        c = writer("只看看不改")
        L9 = (c.get("task") or {}).get("id")
        S["L9"] = L9
        fin9 = sw_wait_task(SV, L9, lambda x: x.get("status") == "succeeded" and sw_ver(x).get("status"), timeout=30)
        rec("verify_no_changes_skips_suggestion", sw_ver(fin9).get("status") == "skipped", evidence=sw_ver(fin9 or {}))
    sw_guard("verify_auto", verify_auto_policy)

    def verify_user_button():
        c = writer("用户点验收 [mock-write:a.py] [mock-verdict:pass]")
        L10 = (c.get("task") or {}).get("id")
        sw_wait_task(SV, L10, lambda x: x.get("status") == "succeeded" and sw_ver(x).get("status") == "suggested", timeout=30)
        st, uv = http("POST", f"{SW_API}/tasks/{L10}/verify", {"role": "checker"})
        nt = wait_until("user verify notice", lambda: (sw_notes(SV, "用户在看板上把任务", L10) or [None])[0], timeout=10)
        fin = sw_wait_task(SV, L10, lambda x: sw_ver(x).get("status") == "passed", timeout=40)
        rec("verify_user_board_button_routes_and_tells_dispatcher", uv.get("ok") and bool(nt) and bool(fin) and sw_ver(fin).get("policy") == "user", evidence={"http": {k: uv.get(k) for k in ("ok", "code", "error")}, "notice": bool(nt), "ver": sw_ver(fin or {}).get("status")})
        X = sw_front("front-swarm-x")
        st, wv = http("POST", f"{SW_API}/tasks/{L10}/verify", {"role": "checker", "actor": X})
        rec("verify_http_route_scoped_for_dispatchers", wv.get("ok") is not True and wv.get("code") == "not-in-scope", evidence={"status": st, "code": wv.get("code")})
    sw_guard("verify_user", verify_user_button)

    def verify_tier3():
        st, dr = dispatch("draft_team", **{"actor": SV, "name": "带验收的草稿", "project": str(S["proj"]), "verify": {"policy": "auto"}, "members": [
            {"role": "w", "description": "写"}, {"role": "v", "description": "验收", "kind": "verifier", "mode": "write"}]})
        draft = dr.get("draft") or dr.get("request") or {}
        dblob = _j.dumps(dr, ensure_ascii=False)
        vm = next((m for m in (draft.get("members") or (draft.get("team") or {}).get("members") or []) if m.get("role") == "v"), {})
        rec("verify_draft_clamps_verifier_readonly", vm.get("mode") == "readonly" and vm.get("kind") == "verifier" and "只读" in dblob, evidence={"v": vm, "blob": dblob[:300]})
        rec("verify_draft_is_a_request_not_a_team", not any(t.get("name") == "带验收的草稿" for t in (dispatch("team_list", actor=SV)[1].get("items") or [])), evidence="draft only")
        st, mc = dispatch("request_member_change", actor=SV, teamId="team-sv", addMembers=[{"role": "auditor", "description": "复查", "kind": "verifier", "mode": "write"}], verify={"policy": "auto", "role": "auditor"}, reason="需要自动验收")
        rid = mc.get("requestId") or (mc.get("request") or {}).get("id")
        rq = mc.get("request") or {}
        rblob = _j.dumps(mc, ensure_ascii=False)
        add = next((m for m in (rq.get("add") or rq.get("addMembers") or []) if m.get("role") == "auditor"), {})
        rec("verify_member_change_request_clamps_and_carries_policy", bool(rid) and add.get("mode") == "readonly" and (rq.get("verify") or {}).get("policy") == "auto", evidence=rblob[:400])
        before = (dispatch("team_status", actor=SV, teamId="team-sv")[1].get("team") or {})
        rec("verify_member_change_needs_user_confirm", not any(m.get("role") == "auditor" for m in before.get("members") or []), evidence=[m.get("role") for m in before.get("members") or []])
        st, cf = http("POST", f"{SW_API}/requests/{rid}/confirm", {}) if rid else (0, {})
        after = (dispatch("team_status", actor=SV, teamId="team-sv")[1].get("team") or {})
        aud = next((m for m in after.get("members") or [] if m.get("role") == "auditor"), {})
        rec("verify_member_change_confirmed_by_user", cf.get("ok") and aud.get("kind") == "verifier" and aud.get("mode") == "readonly" and (after.get("verify") or {}).get("policy") == "auto", evidence={"confirm": {k: cf.get(k) for k in ("ok", "error", "code")}, "aud": aud, "verify": after.get("verify")})
        st, bv = dispatch("request_member_change", actor=SV, teamId="team-sv", verify={"policy": "sometimes"}, reason="x")
        rec("verify_member_change_bad_policy_rejected", bv.get("ok") is not True and bv.get("code") == "bad-verify", evidence=bv)
        # put team-sv back to suggest (the user can, directly)
        http("PATCH", f"{SW_API}/teams/team-sv", {"verify": {"policy": "suggest"}})
    sw_guard("verify_tier3", verify_tier3)

    # ---------------- 3) monitor ----------------
    def monitor_flow():
        MO = sw_front("front-monitor")
        S["MO"] = MO
        mp = sw_proj("swarm-mon", {"m.py": "m = 0\n"})
        dispatch("team_create", id="team-mo", name="Mon", project=str(mp), managedBy=MO, members=[
            {**SW_W, "role": "slow", "description": "慢", "mode": "write"},
            {**SW_W, "role": "q", "description": "排队", "mode": "write", "maxConcurrent": 1},
        ])
        wait_until("mo idle", lambda: sw_idle(MO), timeout=10, interval=0.3)
        TICK = f"{SW_API}/test/monitor-tick"
        st, off = http("POST", TICK, {})
        rec("monitor_off_in_regression_overlay", off.get("disabled") is True, evidence=off)
        # stuck: the member's model call hangs, so no session events arrive
        st, c = dispatch("create", actor=MO, team="team-mo", role="slow", goal="监控卡住探针", prompt="[mock-hang:25] echo hang", sourceSessionId=MO)
        H = (c.get("task") or {}).get("id")
        time.sleep(2.2)
        st, tk = http("POST", TICK, {"enabled": True, "stallMs": 1500, "quietMs": 600000, "cooldownMs": 0, "floor": 0})
        found = [f for f in tk.get("found") or [] if f.get("taskId") == H]
        sent = [s for s in tk.get("sent") or [] if "stuck" in (s.get("kinds") or [])]
        rec("monitor_detects_stuck_member", bool(found) and found[0].get("kind") == "stuck", evidence={"found": [(f.get("kind"), f.get("taskId")) for f in tk.get("found") or []]})
        nt = wait_until("monitor notice", lambda: (sw_notes(MO, "[dispatch-monitor]", H) or [None])[0], timeout=8)
        ntx = (nt or {}).get("text") or ""
        rec("monitor_wakes_dispatcher_with_scoped_notice", bool(sent) and bool(nt) and ntx.startswith("[dispatch-monitor]") and "不要因此重复派单" in ntx and len(ntx) < 600 and "…" not in ntx, evidence=ntx[:300])
        rec("monitor_flag_on_task", (sw_task(MO, H).get("monitor") or {}).get("kind") == "stuck", evidence=sw_task(MO, H).get("monitor"))
        st, tk2 = http("POST", TICK, {"enabled": True, "stallMs": 1500, "quietMs": 600000, "cooldownMs": 0, "floor": 0})
        time.sleep(0.8)
        # the tick is global: in the full regression, tasks left running by older sections (other dispatchers) may be reported; only MO / H matter here
        mine2 = [x for x in tk2.get("sent") or [] if x.get("dispatcherId") == MO or H in (x.get("text") or "")]
        rec("monitor_dedupes_same_episode", not mine2 and len(sw_notes(MO, "[dispatch-monitor]", H)) == 1, evidence={"mine": mine2, "others": len(tk2.get("sent") or []) - len(mine2), "n": len(sw_notes(MO, "[dispatch-monitor]", H))})
        st, mv = http("GET", f"{SW_API}/monitor?actor={MO}")
        st, mv_other = http("GET", f"{SW_API}/monitor?actor={SV}")
        rec("monitor_alerts_visible_and_scoped", any(a.get("taskId") == H for a in mv.get("alerts") or []) and not any(a.get("taskId") == H for a in mv_other.get("alerts") or []), evidence={"mine": len(mv.get("alerts") or []), "other": len(mv_other.get("alerts") or [])})
        st, snap = dispatch("snapshot_text", actor=MO)
        stext = snap.get("text") or _j.dumps(snap, ensure_ascii=False)
        rec("monitor_flag_in_dispatcher_snapshot", "监控：疑似卡住" in stext, evidence=stext[:300])
        wait_until("mo idle after nudge", lambda: sw_idle(MO), timeout=15, interval=0.4)
        rec("monitor_never_acts_on_its_own", sw_task(MO, H).get("status") == "running", evidence=sw_task(MO, H).get("status"))
        dispatch("cancel", actor=MO, taskId=H, reason="探针结束")
        # pending approval: a member waiting for the user is not "stuck"
        st, c = dispatch("create", actor=MO, team="team-mo", role="slow", goal="监控审批探针", prompt="跑一下 dsh-risk 检查", sourceSessionId=MO)
        P = (c.get("task") or {}).get("id")
        pend = wait_until("pending", lambda: next((a for a in (http("GET", f"{SW_API}/approvals?actor={MO}")[1].get("items") or []) if a.get("status") == "pending"), None), timeout=15, interval=0.2)
        time.sleep(1.2)
        st, tk3 = http("POST", TICK, {"enabled": True, "stallMs": 500, "quietMs": 500, "cooldownMs": 0, "floor": 0})
        rec("monitor_skips_member_waiting_for_approval", bool(pend) and not any(f.get("taskId") == P for f in tk3.get("found") or []), evidence={"pending": bool(pend), "found": [(f.get("kind"), f.get("taskId")) for f in tk3.get("found") or []]})
        dispatch("cancel", actor=MO, taskId=P, reason="探针结束")
        # idle-running: the task says running but its member has stopped
        st, c = dispatch("create", actor=MO, team="team-mo", role="q", goal="监控空转探针", prompt="echo q", sourceSessionId=MO)
        Q = (c.get("task") or {}).get("id")
        sw_wait_task(MO, Q, lambda x: x.get("status") == "succeeded", timeout=20)
        dispatch("task_patch", taskId=Q, patch={"status": "running"})
        time.sleep(1.0)
        st, tk4 = http("POST", TICK, {"enabled": True, "stallMs": 600000, "quietMs": 600, "cooldownMs": 0, "floor": 0})
        rec("monitor_detects_running_task_with_idle_member", any(f.get("taskId") == Q and f.get("kind") == "idle-running" for f in tk4.get("found") or []), evidence=[(f.get("kind"), f.get("taskId")) for f in tk4.get("found") or []])
        dispatch("task_patch", taskId=Q, patch={"status": "succeeded"})
        wait_until("mo idle", lambda: sw_idle(MO), timeout=15, interval=0.4)
        # all-quiet: work is left (a queued task) but nobody is running and the dispatcher is idle
        st, c = dispatch("create", actor=MO, team="team-mo", role="q", goal="监控排队探针", prompt="echo q2", sourceSessionId=MO)
        Q2 = (c.get("task") or {}).get("id")
        sw_wait_task(MO, Q2, lambda x: x.get("status") == "succeeded", timeout=20)
        dispatch("task_patch", taskId=Q2, patch={"status": "queued", "workerSessionId": None})
        st, tk5 = http("POST", TICK, {"enabled": True, "stallMs": 600000, "quietMs": 2000, "cooldownMs": 0, "floor": 0, "shiftMs": 5000})
        aq = [f for f in tk5.get("found") or [] if f.get("kind") == "all-quiet" and Q2 in (f.get("taskIds") or [])]
        rec("monitor_detects_all_quiet_with_open_work", bool(aq) and any("all-quiet" in (s.get("kinds") or []) for s in tk5.get("sent") or []), evidence={"found": [(f.get("kind"), f.get("taskIds")) for f in tk5.get("found") or []], "sent": tk5.get("sent")})
        st, c = dispatch("create", actor=MO, team="team-mo", role="q", goal="监控冷却探针", prompt="echo q3", sourceSessionId=MO)
        Q3 = (c.get("task") or {}).get("id")
        sw_wait_task(MO, Q3, lambda x: x.get("status") == "succeeded", timeout=20)
        dispatch("task_patch", taskId=Q3, patch={"status": "queued", "workerSessionId": None})
        st, tk6 = http("POST", TICK, {"enabled": True, "stallMs": 600000, "quietMs": 2000, "cooldownMs": 600000, "floor": 0, "shiftMs": 9000})
        rec("monitor_cooldown_holds_new_findings", bool(tk6.get("found")) and not tk6.get("sent"), evidence={"found": len(tk6.get("found") or []), "sent": tk6.get("sent")})
        for x in (Q2, Q3):
            dispatch("task_patch", taskId=x, patch={"status": "succeeded"})
        st, g = http("GET", f"{SW_API}/graph?actor={MO}")
        rows = g.get("rows") or []
        rec("graph_monitor_nudges_recorded", any(r.get("kind") == "nudge" and r.get("from") == "monitor" for r in rows) and any(n.get("id") == "monitor" for n in (g.get("graph") or g).get("nodes") or []), evidence={"kinds": sorted({r.get("kind") for r in rows})})
        rec("graph_scoped_to_dispatcher", not any(r.get("taskId") == S.get("L") for r in rows), evidence=len(rows))
    sw_guard("monitor", monitor_flow)

    # ---------------- 4) graph ----------------
    def graph_flow():
        st, g = http("GET", f"{SW_API}/graph?actor={SV}")
        rows = g.get("rows") or []
        gr = g.get("graph") or g
        kinds = {r.get("kind") for r in rows}
        rec("graph_rows_cover_team_interactions", {"dispatch", "done", "verify", "problems", "resubmit", "verdict", "report"} <= kinds, evidence=sorted(kinds))
        edges = {e.get("id"): e for e in gr.get("edges") or []}
        nodes = {n.get("id"): n for n in gr.get("nodes") or []}
        d2f = edges.get("dispatcher\u2192m:team-sv/fixer") or {}
        rec("graph_edges_weighted", (d2f.get("weight") or 0) >= 3 and "m:team-sv/checker\u2192m:team-sv/fixer" in edges and nodes.get("m:team-sv/checker", {}).get("kind") == "verifier", evidence={"d2f": d2f.get("weight"), "edges": list(edges)[:12]})
        rec("graph_labels_are_short_plugin_labels", bool(rows) and all(len(r.get("label") or "") <= 80 for r in rows) and not any("【" in (r.get("label") or "") for r in rows), evidence=[r.get("label") for r in rows[:8]])
        sse = _sub.Popen(["curl", "-Ns", "--max-time", "5", "-H", f"X-Board-User-Token: {TOKEN}", f"{BASE}/dispatch-board/events?actor={SV}"], stdout=_sub.PIPE, stderr=_sub.DEVNULL)
        sse_mo = _sub.Popen(["curl", "-Ns", "--max-time", "5", "-H", f"X-Board-User-Token: {TOKEN}", f"{BASE}/dispatch-board/events?actor={S.get('MO')}"], stdout=_sub.PIPE, stderr=_sub.DEVNULL)
        time.sleep(0.4)
        mark = f"图谱实时探针{int(time.time())}"
        dispatch("prompt", sessionId=SV, text=f"现在进度怎么样？{mark}")
        out, _ = sse.communicate(timeout=10)
        out_mo, _ = sse_mo.communicate(timeout=10)
        txt = (out or b"").decode("utf-8", "replace")
        txt_mo = (out_mo or b"").decode("utf-8", "replace")
        rec("graph_live_over_sse", "event: graph" in txt and '"kind":"message"' in txt, evidence={"graphEvents": txt.count("event: graph")})
        rec("graph_sse_scoped", '"kind":"message"' not in txt_mo or SV not in txt_mo, evidence={"moGraphEvents": txt_mo.count("event: graph")})
        rec("graph_user_message_has_no_text", mark not in txt and not any(mark in (r.get("label") or "") for r in (http("GET", f"{SW_API}/graph?actor={SV}")[1].get("rows") or [])), evidence="label only")
        wait_until("sv reply", lambda: sw_idle(SV), timeout=20, interval=0.4)
        rows2 = wait_until("reply row", lambda: (lambda rs: rs if any(r.get("kind") == "reply" for r in rs) else None)(http("GET", f"{SW_API}/graph?actor={SV}")[1].get("rows") or []), timeout=10) or []
        rec("graph_user_and_dispatcher_edges", any(r.get("kind") == "message" and r.get("from") == "user" for r in rows2) and any(r.get("kind") == "reply" and r.get("to") == "user" for r in rows2), evidence=sorted({r.get("kind") for r in rows2}))
        mx = max((r.get("seq") or 0) for r in rows2) if rows2 else 0
        st, gs = http("GET", f"{SW_API}/graph?actor={SV}&since={mx - 2}")
        rec("graph_since_for_incremental_replay", all((r.get("seq") or 0) > mx - 2 for r in gs.get("rows") or []) and len(gs.get("rows") or []) <= 2, evidence=len(gs.get("rows") or []))
        f = _pl.Path(_o.environ.get("DSH_HOME", "")) / "dispatch-board" / "interactions.json"
        ok = wait_until("graph persisted", lambda: f.exists() and len(_j.loads(f.read_text()).get("rows") or []) > 5, timeout=8)
        rec("graph_persisted_without_secrets", bool(ok) and (TOKEN not in f.read_text() if f.exists() and TOKEN else True), evidence={"exists": f.exists()})
        st, gu = http("GET", f"{SW_API}/graph", token=None)
        rec("graph_needs_identity", st in (401, 403), evidence={"status": st})
    sw_guard("graph", graph_flow)

    # ---------------- 5) board UI: graph view (drag / replay / live), chips, verify button — real headless browser ----------------
    def ui_flow():
        st_, page = 0, ""
        try:
            with urllib.request.urlopen(urllib.request.Request(f"{BASE}/dispatch-board/ui/teams", headers={"X-Board-User-Token": TOKEN}), timeout=10) as resp:
                page = resp.read().decode()
        except Exception as e:
            page = ""
        rec("graph_ui_page_has_graph_view", all(x in page for x in ("#/graph", "viewGraph", "g-slider", "pointerdown", "EventSource", "dsh-graph-pos:", "data-verify", "m-verifier", "m-avatar", "f-vp", "/ui/avatars/")), evidence={"bytes": len(page)})
        from playwright.sync_api import sync_playwright
        shots = _pl.Path(_o.environ.get("SWARM_WORK") or str(_pl.Path(__file__).resolve().parents[1] / ".sandbox" / "swarm-work"))
        shots.mkdir(parents=True, exist_ok=True)
        with sync_playwright() as p:
            browser = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
            ctx = browser.new_context(viewport={"width": 1280, "height": 900})
            ctx.add_cookies([{"name": "dsh_board_user", "value": TOKEN, "domain": "127.0.0.1", "path": "/dispatch-board"}])
            pg = ctx.new_page()
            errs = []
            pg.on("pageerror", lambda e: errs.append(str(e)[:200]))
            pg.on("console", lambda m: errs.append("console:" + m.type + ":" + m.text[:160]) if m.type == "error" and "Failed to load resource" not in m.text else None)
            pg.on("response", lambda r: errs.append(f"http {r.status} {r.url.split('?')[0][-80:]}") if r.status >= 400 and not r.url.endswith("favicon.ico") else None)
            pg.goto(f"{BASE}/dispatch-board/ui/teams#/")
            pg.wait_for_selector("text=协作图 / 回放", timeout=10000)
            pg.evaluate("(a) => localStorage.setItem('dsh-graph-actor', a)", SV)
            pg.click("text=协作图 / 回放")
            pg.wait_for_selector("svg#gsvg g.node", timeout=10000)
            n_nodes = pg.locator("svg#gsvg g.node").count()
            n_edges = pg.locator("svg#gsvg g.edge").count()
            has_ver = pg.locator('svg#gsvg g.node[data-node="m:team-sv/checker"]').count()
            heavy = pg.evaluate("() => Math.max(...[...document.querySelectorAll('svg#gsvg g.edge')].map(e => +e.dataset.weight))")
            rec("graph_ui_renders_nodes_and_weighted_edges", n_nodes >= 5 and n_edges >= 6 and has_ver == 1 and heavy >= 3, evidence={"nodes": n_nodes, "edges": n_edges, "checker": has_ver, "maxWeight": heavy})
            g_avs = pg.locator("#gsvg image[data-avatar]").evaluate_all("els => els.map(e => e.getAttribute('data-avatar'))")
            rec("graph_ui_nodes_have_avatars", "baton" in g_avs and "tuning-fork" in g_avs, evidence=g_avs)
            pg.screenshot(path=str(shots / "graph-live.png"))
            pg.screenshot(path=str(shots / "graph-avatars.png"))
            def _av_info(sel):
                return pg.locator(sel).first.evaluate("""e => {
                    const href = e.tagName.toLowerCase() === 'image' || e.tagName === 'image';
                    const src = href ? (e.getAttribute('href') || '') : (e.getAttribute('src') || e.src || '');
                    return { src, stat: e.getAttribute('data-static'), webp: e.getAttribute('data-webp'), gif: e.getAttribute('data-gif'), live: e.getAttribute('data-live'), busy: e.classList.contains('is-busy') || !!(e.closest && e.closest('g.node') && e.closest('g.node').classList.contains('is-busy')) };
                }""")
            idle_graph = "svg#gsvg g.node:not(.is-busy) image[data-avatar]"
            rec("graph_ui_avatars_static_by_default", pg.locator(idle_graph).count() >= 1 and (lambda baton: bool(baton["src"]) and baton["src"] == baton["stat"] and "/ui/avatars/" in baton["src"] and not (baton["src"] or "").endswith(".webp") and not (baton["src"] or "").endswith(".gif") and (baton["webp"] or "").endswith(".webp") and (baton["gif"] or "").endswith(".gif") and not baton["live"] and not baton["busy"])(_av_info(idle_graph)), evidence=_av_info(idle_graph) if pg.locator(idle_graph).count() else {"missing": True})
            idle_node = "svg#gsvg g.node:not(.is-busy)"
            pg.locator(idle_node).first.hover()
            pg.wait_for_timeout(250)
            hovered = _av_info(idle_graph)
            rec("graph_ui_avatars_hover_plays_webp", (hovered["src"] or "").endswith(".webp") and hovered["live"] == "1", evidence=hovered)
            pg.locator("#g-pos").hover()
            pg.wait_for_timeout(250)
            left = _av_info(idle_graph)
            rec("graph_ui_avatars_hover_out_restores_static", left["src"] == left["stat"] and not left["live"] and not left["busy"], evidence=left)
            pg.emulate_media(reduced_motion="reduce")
            pg.locator(idle_node).first.hover()
            pg.wait_for_timeout(250)
            reduced = _av_info(idle_graph)
            rec("graph_ui_avatars_reduced_motion_stays_static", reduced["src"] == reduced["stat"] and not reduced["live"], evidence=reduced)
            pg.emulate_media(reduced_motion="no-preference")
            pg.mouse.move(8, 8)
            pg.wait_for_timeout(150)
            pg.screenshot(path=str(shots / "neon-graph.png"))
            # replay: move the slider back to step 3 -> only 3 events, one highlighted edge
            pg.evaluate("() => { const s = document.getElementById('g-slider'); s.value = '3'; s.dispatchEvent(new Event('input', {bubbles: true})) }")
            pg.wait_for_timeout(200)
            evn = pg.locator("#g-ev .ev").count()
            hot = pg.locator("svg#gsvg g.edge.hot").count()
            pos_txt = pg.inner_text("#g-pos")
            rec("graph_ui_replay_slider_rewinds", evn == 3 and hot == 1 and pos_txt.startswith("3/"), evidence={"events": evn, "hot": hot, "pos": pos_txt})
            pg.click("#g-play")
            pg.wait_for_timeout(1100)
            moved = pg.inner_text("#g-pos")
            pg.click("#g-play")
            rec("graph_ui_replay_plays", int(moved.split("/")[0]) > 3, evidence=moved)
            pg.screenshot(path=str(shots / "graph-replay.png"))
            pg.click("#g-live")
            # drag the dispatcher node; the position is kept in localStorage
            box = pg.locator('svg#gsvg g.node[data-node="dispatcher"] circle').bounding_box()
            pg.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
            pg.mouse.down()
            pg.mouse.move(box["x"] + box["width"] / 2 + 80, box["y"] + box["height"] / 2 + 60, steps=6)
            pg.mouse.up()
            pg.wait_for_timeout(150)
            saved = pg.evaluate("(a) => JSON.parse(localStorage.getItem('dsh-graph-pos:' + a) || '{}')", SV)
            box2 = pg.locator('svg#gsvg g.node[data-node="dispatcher"] circle').bounding_box()
            rec("graph_ui_nodes_draggable_and_remembered", "dispatcher" in saved and box2["x"] > box["x"] + 30, evidence={"saved": list(saved), "dx": round(box2["x"] - box["x"], 1)})
            # live: a new interaction arrives over SSE without reload
            before = int(pg.inner_text("#g-pos").split("/")[1].split(" ")[0])
            lt = S.get("L9") or S.get("B3") or next((t.get("id") for t in sw_tasks(SV) if t.get("kind") != "verify" and t.get("status") == "succeeded"), None)
            dispatch("note", actor=SV, taskId=lt, note="补一句说明")
            ok_live = False
            for _ in range(25):
                pg.wait_for_timeout(200)
                try:
                    if int(pg.inner_text("#g-pos").split("/")[1].split(" ")[0]) > before:
                        ok_live = True
                        break
                except Exception:
                    pass
            rec("graph_ui_live_updates_over_sse", ok_live, evidence={"before": before, "now": pg.inner_text("#g-pos")})
            mon = pg.inner_text("#g-mon")
            rec("graph_ui_monitor_panel", "不花 token" in mon or "监控已关闭" in mon, evidence=mon[:120])
            # team page: verifier chip, policy chip, task chips, brief, verify button
            pg.evaluate("() => { location.hash = '#/team/team-sv' }")
            try:
                pg.wait_for_selector('[data-kind="verifier"]', timeout=20000)
            except Exception:
                diag = pg.evaluate("""async () => {
                    const t0 = Date.now(); const ac = new AbortController(); setTimeout(() => ac.abort(), 5000)
                    let st = null
                    try { const r = await fetch('/dispatch-board/api/teams/team-sv', { signal: ac.signal, credentials: 'same-origin' }); st = r.status } catch (e) { st = String(e) }
                    const t1 = Date.now(); let ts = null
                    try { const r2 = await fetch('/dispatch-board/api/tasks', { credentials: 'same-origin' }); ts = r2.status } catch (e) { ts = String(e) }
                    return { nav: typeof NAV === 'undefined' ? null : NAV, hash: location.hash, fetchStatus: st, fetchMs: t1 - t0, tasksStatus: ts, tasksMs: Date.now() - t1, top: (document.querySelector('.top h1') || {}).textContent }
                }""")
                pg.wait_for_timeout(8000)
                rec("swarm_debug_team_page", False, evidence={"diag": diag, "later": pg.evaluate("() => (document.querySelector('.top h1') || {}).textContent || ''"), "errs": errs[:6], "url": pg.url})
                raise
            chips = {
                "verifierMember": pg.locator('[data-kind="verifier"]').count(),
                "policy": pg.locator("[data-verify-policy]").count(),
                "verification": pg.locator('[data-chip="verification"]').count(),
                "verifyTask": pg.locator('[data-chip="verify-task"]').count(),
                "briefFlag": pg.locator('[data-flag="brief"]').count(),
                "brief": pg.locator("[data-brief]").count(),
                "verifyButton": pg.locator("[data-verify]").count(),
            }
            rec("graph_ui_team_page_swarm_chips", chips["verifierMember"] >= 2 and chips["policy"] == 1 and chips["verification"] >= 3 and chips["verifyTask"] >= 2 and chips["briefFlag"] >= 1 and chips["brief"] >= 1, evidence=chips)
            avs = pg.locator(".mrow img[data-avatar]").evaluate_all("els => els.map(e => e.getAttribute('data-avatar'))")
            rec("graph_ui_team_page_member_avatars", len(avs) >= 4 and "tuning-fork" in avs and any(x in avs for x in ("violin", "cello", "flute", "trumpet", "piano")), evidence=avs)
            pg.screenshot(path=str(shots / "team-avatars.png"))
            pg.screenshot(path=str(shots / "team-page.png"), full_page=True)
            idle_sel = ".mrow img[data-avatar]:not(.is-busy)"
            rec("graph_ui_team_avatars_static_by_default", pg.locator(idle_sel).count() >= 1 and (lambda team0: "/ui/avatars/" in (team0["src"] or "") and not (team0["src"] or "").endswith(".webp") and not (team0["src"] or "").endswith(".gif") and (team0["webp"] or "").endswith(".webp") and not team0.get("busy") and not team0.get("live"))(_av_info(idle_sel)), evidence=_av_info(idle_sel) if pg.locator(idle_sel).count() else {"missing": True})
            pg.locator(idle_sel).first.hover()
            pg.wait_for_timeout(250)
            team_h = _av_info(idle_sel)
            rec("graph_ui_team_avatars_hover_plays_webp", (team_h["src"] or "").endswith(".webp"), evidence=team_h)
            pg.mouse.move(8, 8)
            pg.wait_for_timeout(150)
            busy_tid = None
            st_b, created = dispatch("create", actor=SV, team="team-sv", role="fixer", goal="头像忙碌探针", prompt="[mock-hang:25] echo avatar-busy", sourceSessionId=SV)
            busy_tid = ((created or {}).get("task") or created or {}).get("id") if isinstance(created, dict) else None
            running = sw_wait_task(SV, busy_tid, lambda x: x.get("status") == "running", timeout=25) if busy_tid else None
            pg.evaluate("() => { location.hash = '#/' }")
            pg.wait_for_timeout(200)
            pg.evaluate("() => { location.hash = '#/team/team-sv' }")
            try:
                pg.wait_for_selector(".mrow img.is-busy", timeout=15000)
            except Exception:
                pass
            busy_n = pg.locator(".mrow img.is-busy").count()
            busy_info = _av_info(".mrow img.is-busy") if busy_n else {"src": "", "missing": True, "running": bool(running), "tid": busy_tid, "create": {k: (created or {}).get(k) for k in ("ok", "error", "code")} if isinstance(created, dict) else created}
            rec("graph_ui_team_avatars_busy_plays_animated", busy_n >= 1 and ((busy_info.get("src") or "").endswith(".webp") or (busy_info.get("src") or "").endswith(".gif")), evidence=busy_info)
            pg.screenshot(path=str(shots / "neon-team.png"), full_page=True)
            pg.route("**/dispatch-board/ui/avatars/*.webp", lambda route: route.fulfill(status=404, content_type="text/plain", body="not found"))
            free = pg.locator(".mrow img[data-avatar]:not(.is-busy)")
            if free.count() == 0:
                free = pg.locator(".mrow img[data-avatar]").nth(1)
            free.first.hover()
            pg.wait_for_timeout(500)
            fb = free.first.evaluate("e => e.getAttribute('src') || e.src || ''")
            rec("graph_ui_avatars_webp_fallback_to_gif", str(fb).endswith(".gif"), evidence=fb)
            pg.unroute("**/dispatch-board/ui/avatars/*.webp")
            if busy_tid:
                dispatch("cancel", actor=SV, taskId=busy_tid, reason="头像探针结束")
            errs[:] = [e for e in errs if not (isinstance(e, str) and "http 404" in e and ".webp" in e)]
            if chips["verifyButton"]:
                tid = pg.locator("[data-verify]").first.get_attribute("data-verify")
                pg.locator("[data-verify]").first.click()
                got = sw_wait_task(SV, tid, lambda x: sw_ver(x).get("status") in ("verifying", "passed", "failed", "unknown", "fixing"), timeout=10)
                rec("graph_ui_verify_button_routes_to_verifier", bool(got) and sw_ver(got).get("policy") == "user", evidence={"tid": tid, "ver": sw_ver(got or {}).get("status")})
            else:
                rec("graph_ui_verify_button_routes_to_verifier", False, evidence="no verify button rendered")
            # member form: the verifier checkbox locks the mode to read-only
            pg.evaluate("() => { location.hash = '#/team/team-sv/member/new' }")
            pg.wait_for_selector("#m-verifier", timeout=10000)
            pg.check("#m-verifier")
            locked = pg.evaluate("() => [...document.querySelectorAll('#m-mode button')].map(b => (b.classList.contains('on') ? '*' : '') + (b.disabled ? '-' : '') + b.dataset.v)")
            rec("graph_ui_member_form_verifier_forces_readonly", locked == ["*readonly", "-write", "-auto"], evidence=locked)
            rec("graph_ui_member_form_has_avatar_picker", pg.locator("#m-avatar button[data-av]").count() == 8 and pg.locator("#m-avatar img[data-avatar=\"tuning-fork\"]").count() == 1, evidence=pg.locator("#m-avatar button[data-av]").evaluate_all("els => els.map(e => e.getAttribute('data-av'))"))
            pg.evaluate("() => { location.hash = '#/team/team-sv/edit' }")
            pg.wait_for_selector("#f-vp", timeout=10000)
            rec("graph_ui_team_form_has_verify_policy", pg.locator("#f-vp button").count() == 3 and pg.locator("#f-vrounds option").count() == 3, evidence=pg.locator("#f-vp button.on").inner_text())
            rec("graph_ui_no_page_errors", not errs, evidence=errs[:3])
            browser.close()
    sw_guard("ui", ui_flow)
    return S


SWARM_STATE = run_swarm()
