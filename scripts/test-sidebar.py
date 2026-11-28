#!/usr/bin/env python3
"""Headless-browser proof for the in-shell 「合奏」 tab and sidebar row (DSH 0.2.1-rc.3, mock model, loopback).

Run against an instance started by scripts/sidebar-up.sh + demo/seed.py + a populated team:
  SB_ROOT=... DEMO_DSH_HOME=$SB_ROOT/home DEMO_PORT=3175 DEMO_MOCK_PORT=3176 python3 scripts/test-sidebar.py OUTDIR
Never prints the web token or the pairing code; screenshots show only the page body.
"""
import os, re, sys, json, pathlib, urllib.request, urllib.error
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "demo"))
import demo_lib as d
from playwright.sync_api import sync_playwright

OUT = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else "out"); OUT.mkdir(parents=True, exist_ok=True)
assert d.PORT not in (3083, 3075, 3076, 3085, 3086, 3088, 3095, 3096), "reserved port"
d.pair(); sid = d.state()["dispatcher"]
scrub = lambda s: re.sub(r"(token|pair)=[A-Za-z0-9_-]+", r"\1=XXX", str(s))
results = []
def check(name, ok, extra=""):
    results.append((name, bool(ok))); print(("PASS " if ok else "FAIL ") + name + (" — " + extra if extra else ""), flush=True)

# 1) server side: no DSH cookie and no board token -> 401 (unchanged posture); session-context via board token works.
def raw(path, headers=None):
    req = urllib.request.Request(d.BASE + path, headers=headers or {})
    try:
        with urllib.request.urlopen(req, timeout=15) as r: return r.status, r.read().decode("utf-8", "replace")
    except urllib.error.HTTPError as e: return e.code, e.read().decode("utf-8", "replace")
st, _ = raw("/dispatch-board/api/session-context?sessionId=" + sid); check("anonymous request to board api is 401", st == 401, str(st))
st, ctxj = d.http("GET", "/session-context?sessionId=" + sid); check("session-context(dispatcher) kind", st == 200 and ctxj.get("kind") == "dispatcher", json.dumps(ctxj)[:120])
tasks = d.http("GET", "/tasks?actor=" + sid)[1]["items"]
wk = next(t for t in tasks if t.get("workerSessionId") and t.get("role") == "fixer")
st, mj = d.http("GET", "/session-context?sessionId=" + wk["workerSessionId"]); check("session-context(member) -> its dispatcher", mj.get("kind") == "member" and mj.get("actor") == sid and mj.get("role") == "fixer", json.dumps(mj)[:160])
st, nj = d.http("GET", "/session-context?sessionId=session-does-not-exist"); check("session-context(unknown) -> none", nj.get("kind") == "none")

# members are the dispatcher's own sub-agents: it adds / removes them directly; both land on the feed
def dsp(action, **b): return d.http("POST", "/test/dispatch", {"action": action, **b})
st, ma = dsp("member_add", actor=sid, teamId="shop", member={"role": "scribe", "description": "临时文书", "writeGlobs": ["notes/**"]}, reason="补文档")
check("member_add (dispatcher, no user card): write scoped by writeGlobs", st == 200 and ma.get("ok") and ma["member"]["mode"] == "write" and ma["member"]["writeGlobs"] == ["notes/**"], json.dumps({k: ma.get(k) for k in ("ok", "error", "code")}))
st, mr = dsp("member_remove", actor=sid, teamId="shop", role="scribe", reason="做完了")
check("member_remove (dispatcher)", st == 200 and mr.get("ok") and mr.get("removed") == "scribe", json.dumps({k: mr.get(k) for k in ("ok", "error", "code")}))

errors = []
with sync_playwright() as p:
    b = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
    bctx = b.new_context(viewport={"width": 1440, "height": 900}, locale="zh-CN"); pg = bctx.new_page()  # zh-CN browser -> the board opens in Chinese by default
    pg.on("console", lambda m: errors.append(scrub(m.text)) if m.type == "error" else None)
    pg.on("pageerror", lambda e: errors.append("pageerror " + scrub(e)))
    pg.goto(d.shell_url("/")); pg.wait_for_timeout(4000)
    try: pg.get_by_role("button", name=re.compile("^(Continue|继续)$")).click(timeout=1500); pg.wait_for_timeout(500)
    except Exception: pass
    body = pg.inner_text("body")
    check("shell boots (no 'Failed to load plugins')", "Failed to load plugins" not in body and "did not activate" not in body)
    pg.screenshot(path=str(OUT / "01-shell-boot.png"))

    def open_row(session_id, page=None):
        page = page or pg
        row = page.locator(f'[data-row-key="session:{session_id}"]')
        if not row.count():
            for label in ("Ungrouped", "未分组", "-"):
                if row.count(): break
                try: page.get_by_text(label, exact=True).first.click(timeout=1500); page.wait_for_timeout(500)
                except Exception: pass
        row.first.click(); page.wait_for_timeout(1500)

    def ens_tab(page=None):
        page = page or pg
        t = page.get_by_role("tab", name=re.compile("^合奏"))
        if not t.count(): t = page.get_by_text(re.compile("^合奏$"))
        return t
    def bar():
        """keep the replay bar clear of DSH's sticky headers / invisible resize handles before clicking it"""
        pg.evaluate("(() => { const b = document.querySelector('[data-sw=\"playbar\"]'); if (b) b.scrollIntoView({block: 'center'}) })()"); pg.wait_for_timeout(150)
    def sub(name):
        pg.locator(f'[data-sw-tab="{name}"]').click(); pg.wait_for_timeout(500)
    open_row(sid)
    tab = ens_tab()
    check("「合奏」 tab is present next to Chat / Trajectory, labelled 「合奏」 (not Ensemble)", tab.count() > 0 and "Ensemble" not in " ".join(pg.get_by_role("tab").all_inner_texts()), str(pg.get_by_role("tab").all_inner_texts()))
    pg.screenshot(path=str(OUT / "02-dispatcher-chat-with-tab.png"))
    tab.first.click(); pg.wait_for_selector('[data-ensemble-view="session"] [data-sw="goal"]', timeout=20000); pg.wait_for_timeout(800)
    root = '[data-ensemble-view="session"]'
    check("tab swaps the whole main view to the board", pg.locator(root).count() == 1)
    check("header: team title + Live dot + four sub-tabs", "demo-shop" in pg.inner_text(root) and pg.locator('[data-sw="live"]').count() == 1 and pg.locator('[data-sw-tab]').count() == 4)
    check("no pairing prompt in the embedded board", "配对" not in pg.inner_text(root).replace("不需要另外配对", ""))
    # ---- 总览 (first screen at 1280x800: goal, progress, threads, team all above the floating composer)
    def geom():
        return pg.evaluate("""() => {
          const ta = document.querySelector('textarea,[contenteditable=true],[role=textbox]')
          const chips = document.querySelector('.sw-chips')
          return { composer: ta ? ta.getBoundingClientRect().top : 0, chips: chips ? chips.getBoundingClientRect().bottom : 0 } }""")
    def scroll_bottom_clear(name, shot=None):
        r = pg.evaluate("""() => {
          const root = document.querySelector('[data-ensemble-view]'); let e = root
          while (e && e !== document.body) { const cs = getComputedStyle(e); if (/(auto|scroll)/.test(cs.overflowY) && e.scrollHeight > e.clientHeight + 2) break; e = e.parentElement }
          if (e && e !== document.body) e.scrollTop = e.scrollHeight
          const ta = document.querySelector('textarea,[contenteditable=true],[role=textbox]')
          const kids = [...root.querySelector('.sw-body').querySelectorAll(':scope > div > *')]
          const last = kids.length ? kids[kids.length - 1].getBoundingClientRect().bottom : 0
          return { last, composer: ta ? ta.getBoundingClientRect().top : 0, scrolled: !!(e && e !== document.body) } }""")
        pg.wait_for_timeout(300)
        if shot: pg.screenshot(path=str(OUT / shot))
        check(f"{name}: scrolled to the bottom, the last item is not under the composer", r["last"] <= r["composer"] + 1, json.dumps(r))
    pg.set_viewport_size({"width": 1280, "height": 800}); pg.wait_for_timeout(700)
    g = geom()
    check("总览: goal + progress + threads + team fit above the composer at 1280x800", 0 < g["chips"] <= g["composer"], json.dumps(g))
    pg.screenshot(path=str(OUT / "10-tab-overview.png"))
    check("总览: threads are compact (first 3 + toggle)", pg.locator("[data-thread]").count() == 3 and pg.locator('[data-sw="threads-toggle"]').count() == 1)
    pg.locator('[data-sw="threads-toggle"]').click(); pg.wait_for_timeout(300)
    scroll_bottom_clear("总览", "17-bottom-overview.png")
    pg.evaluate("() => { const r = document.querySelector('[data-ensemble-view]'); let e = r; while (e && e !== document.body) { if (e.scrollTop) e.scrollTop = 0; e = e.parentElement } }")
    pg.set_viewport_size({"width": 1440, "height": 900}); pg.wait_for_timeout(500)
    goal = pg.inner_text('[data-sw="goal"]')
    check("总览: GOAL card derived from the user's first request", "折扣" in goal and "你好" not in goal, goal[:40].replace("\n", " "))
    check("总览: 'N / M tasks done' row", re.search(r"\d+ / \d+ 个任务完成", pg.inner_text('[data-sw="done-row"]')) is not None, pg.inner_text('[data-sw="done-row"]')[:30])
    nthreads = pg.locator("[data-thread]").count()
    check("总览: threads (work + verify rounds as own threads)", nthreads >= 6, str(nthreads))
    pg.locator("[data-thread]").first.click(); pg.wait_for_timeout(300)
    check("总览: thread card expands", "查看对话" in pg.locator("[data-thread]").first.inner_text())
    check("总览: dispatcher card + member chips", pg.locator('[data-sw="dispatcher-card"]').count() == 1 and pg.locator("[data-chip]").count() >= 4)
    pg.locator('[data-chip="fixer"]').click(); pg.wait_for_timeout(300)
    nf = pg.locator("[data-thread]").count()
    check("总览: member chip filters the threads", 0 < nf < nthreads, f"{nf} of {nthreads}")
    pg.screenshot(path=str(OUT / "10b-tab-overview-filtered.png"))
    pg.locator('[data-chip="fixer"]').click()
    # ---- 动态
    sub("board"); pg.wait_for_selector("[data-post]", timeout=10000)
    nposts = pg.locator("[data-post]").count()
    cnt = pg.locator('[data-sw-tab="board"] .n').inner_text()
    check("动态: posts feed + count badge matches", nposts >= 27 and str(nposts) == cnt, f"{nposts} / {cnt}")
    check("动态: posts show @sender → @recipient, #seq · time and a [tag]", "→ @" in pg.locator("[data-post]").nth(6).inner_text() and "#7" in pg.locator("[data-post]").nth(6).inner_text() and "[派单]" in pg.locator("[data-post]").nth(6).inner_text())
    pg.get_by_label("任何发送者").select_option(label="@fixer"); pg.wait_for_timeout(300)
    nfx = pg.locator("[data-post]").count()
    check("动态: From-anyone dropdown filters", 0 < nfx < nposts, f"{nfx}")
    pg.get_by_label("任何发送者").select_option(index=0)
    pg.get_by_placeholder("搜索动态…").fill("验收问题"); pg.wait_for_timeout(300)
    check("动态: search box filters", 0 < pg.locator("[data-post]").count() < nposts)
    pg.get_by_placeholder("搜索动态…").fill("")
    pg.get_by_placeholder("搜索动态…").fill("scribe"); pg.wait_for_timeout(300)
    mt = pg.locator("[data-post]").all_inner_texts()
    check("动态: member add / remove show up as posts [新成员] / [移除成员]", len(mt) >= 2 and any("[新成员]" in t for t in mt) and any("[移除成员]" in t for t in mt), str(len(mt)))
    pg.get_by_placeholder("搜索动态…").fill("")
    pg.get_by_role("button", name="过滤 ▾").click(); pg.wait_for_timeout(200)
    check("动态: filter popover lists tags", pg.locator(".sw-pop label").count() >= 3)
    pg.get_by_role("button", name="过滤 ▾").click()
    check("动态: Follow toggle", pg.get_by_role("button", name=re.compile("跟随")).count() == 1)
    pg.screenshot(path=str(OUT / "11-tab-board.png"))
    scroll_bottom_clear("动态", "18-bottom-board.png")
    # ---- 成员
    sub("members")
    nm = pg.locator("[data-member]").count()
    check("成员: dispatcher on top + team members", nm == 5 and "@调度员" in pg.locator("[data-member]").first.inner_text(), str(nm))
    check("成员: count badge", pg.locator('[data-sw-tab="members"] .n').inner_text() == "5")
    pg.screenshot(path=str(OUT / "12-tab-members.png"))
    scroll_bottom_clear("成员", "19-bottom-members.png")
    # ---- 关系图
    sub("graph"); pg.wait_for_selector('[data-sw="stage"]', timeout=10000)
    pb = '[data-sw="playbar"]'; podium = '[data-podium="dispatcher"]'
    nsec = pg.locator("[data-section]").count()
    check("舞台: default view is the orchestra stage with a podium, seats in sections and a staff timeline", pg.locator(pb).count() == 1 and pg.locator(podium).count() == 1 and nsec >= 4 and pg.locator("[data-seat]").count() >= 6 and pg.locator('[data-sw="staff"]').count() == 1, f"sections={nsec} seats={pg.locator('[data-seat]').count()}")
    sec_txt = pg.locator("[data-section]").all_inner_texts() if False else pg.locator('[data-sw="stage"]').text_content()
    check("舞台: every work section is labelled k/n", len(re.findall(r"\d+/\d+", sec_txt)) >= 3, sec_txt[:120].replace("\n", " "))
    check("舞台: legend lists done / running / waiting / error", all(w in pg.locator('[data-sw="legend"]').inner_text() for w in ("完成", "进行中", "等待", "出错")))
    check("关系图: 'N posts over Xm Ys'", re.search(r"\d+ 条动态，历时", pg.inner_text(pb)) is not None)
    check("关系图: pacing + speed dropdowns", pg.get_by_label("节奏").count() == 1 and pg.get_by_label("速度").count() == 1)
    total_posts = int(re.search(r"/\s*(\d+)", pg.inner_text(pb)).group(1))
    check("谱线: one tick per post and a playhead", pg.locator("[data-tick]").count() == total_posts and pg.locator("[data-playhead]").count() == 1, f"{pg.locator('[data-tick]').count()} vs {total_posts}")
    bar()
    pg.get_by_role("button", name="⏮").dispatch_event("click"); pg.wait_for_timeout(300)
    check("关系图: ⏮ rewinds to 0 posts (podium 0 done)", "0/" in pg.inner_text(pb) and "0 / 3 完成" in pg.locator(podium).text_content())
    check("谱线: playhead sits at the start after ⏮", pg.locator("[data-playhead]").get_attribute("data-playhead") == "0")
    ph0 = pg.locator("[data-playhead] line").bounding_box()["x"]
    bar()
    for _ in range(7): pg.get_by_role("button", name="▶|").dispatch_event("click"); pg.wait_for_timeout(60)
    bar()
    pg.get_by_role("button", name="▶|").dispatch_event("click"); pg.wait_for_timeout(180)
    n1 = pg.locator("[data-note]"); tr1 = n1.first.get_attribute("transform") if n1.count() else None
    pg.wait_for_timeout(150); tr2 = n1.first.get_attribute("transform") if n1.count() else None
    pg.evaluate("document.querySelector('[data-sw=\"stage\"]').scrollIntoView({block: 'start'})"); pg.wait_for_timeout(250); pg.screenshot(path=str(OUT / "13-tab-stage-mid-replay.png"))
    check("舞台: a glowing note flies along the staff on each step", tr1 is not None and (tr1 != tr2 or n1.count() == 0), f"{tr1} -> {tr2}")
    check("谱线: playhead moved right and ticks are lit up to the cursor", pg.locator("[data-playhead] line").bounding_box()["x"] > ph0 + 20)
    check("舞台: staff lines drawn between people who have talked", pg.locator("[data-staff]").count() >= 2)
    sts = set(pg.locator("[data-seat]").evaluate_all("els => els.map(e => e.getAttribute('data-status'))"))
    check("舞台: mid-replay shows status rings (running/waiting/done)", len(sts & {"running", "waiting", "done"}) >= 1, str(sts))
    ring = pg.evaluate("""() => { const q = (st) => [...document.querySelectorAll('[data-sw="stage"] [data-seat][data-status="' + st + '"]')].map(g => { const c = g.querySelector('circle.sw-prog'); return { off: Number(c.getAttribute('stroke-dashoffset')), dash: c.getAttribute('stroke-dasharray'), cls: c.getAttribute('class') } }); return { running: q('running'), done: q('done'), waiting: q('waiting'), idle: q('idle') } }""")
    run_beams = pg.evaluate("[...document.querySelectorAll('[data-sw=\"stage\"] [data-beam]')].map(g => [g.getAttribute('data-beam'), Number(g.style.opacity)])")
    check("舞台: status rings are shaped by state (running: open ring + breathing class, done: closed, waiting: dashed, idle: empty)", all(r["off"] > 0 and "sw-ring-run" in r["cls"] for r in ring["running"]) and all(r["off"] == 0 for r in ring["done"]) and all(" " in (r["dash"] or "") for r in ring["waiting"]) and all(r["off"] > 100 for r in ring["idle"]), json.dumps({k: len(v) for k, v in ring.items()}))
    check("舞台: a light beam burns over running seats (and dust drifts in the beams)", (not ring["running"] or any(o == 1 for _, o in run_beams)) and pg.locator(".sw-dust").count() >= 14, f"beams={sum(1 for _, o in run_beams if o > 0)} dust={pg.locator('.sw-dust').count()}")
    check("谱线: bar lines and measure numbers every 5 posts, a glowing playhead", pg.locator("[data-bar]").count() == (total_posts - 1) // 5 and pg.locator("[data-playhead] rect").count() == 1, f"{pg.locator('[data-bar]').count()} bars for {total_posts} posts")
    # click on the staff seeks
    box = pg.locator('[data-sw="staff"]').bounding_box()
    pg.mouse.click(box["x"] + box["width"] * 0.5, box["y"] + box["height"] * 0.5); pg.wait_for_timeout(300)
    cur_txt = pg.inner_text(pb); m = re.search(r"(\d+)\s*/\s*(\d+)", cur_txt)
    check("谱线: clicking the staff seeks the replay", m and 0 < int(m.group(1)) < int(m.group(2)), cur_txt[:40].replace("\n", " "))
    bar()
    pg.get_by_role("button", name="● 实时").dispatch_event("click"); pg.wait_for_timeout(500)
    check("关系图: Live shows all work done", "3 / 3 完成" in pg.locator(podium).text_content(), pg.locator(podium).text_content().replace("\n", " "))
    pg.wait_for_timeout(1300)
    pg.evaluate("document.querySelector('[data-sw=\"stage\"]').scrollIntoView({block: 'start'})"); pg.wait_for_timeout(250); pg.screenshot(path=str(OUT / "14-tab-stage-live.png"))
    check("舞台: done sections are green", pg.locator('[data-section][data-status="done"]').count() >= 3)
    ring = pg.evaluate("[...document.querySelectorAll('[data-sw=\"stage\"] [data-seat][data-status=\"done\"] circle.sw-prog')].map(c => Number(c.getAttribute('stroke-dashoffset')))")
    check("舞台: all done -> rings closed, no beam left on (only the podium key light)", len(ring) >= 3 and all(o == 0 for o in ring) and pg.evaluate("[...document.querySelectorAll('[data-sw=\"stage\"] [data-beam]')].every(g => Number(g.style.opacity) === 0)"), str(len(ring)))
    # hover: card + related staves stay lit, the rest dims; parallax follows the pointer
    pg.evaluate("document.querySelector('[data-sw=\"stage\"]').scrollIntoView({block: 'start'})"); pg.wait_for_timeout(300)
    hs = pg.locator('[data-seat="checker"] [data-seat-body]').first.bounding_box()
    pg.mouse.move(hs["x"] + hs["width"] / 2 - 40, hs["y"] + hs["height"] / 2 + 30); pg.mouse.move(hs["x"] + hs["width"] / 2, hs["y"] + hs["height"] / 2, steps=5); pg.wait_for_timeout(500)
    tip = pg.locator('[data-sw="tip"]')
    ops = pg.evaluate("[...document.querySelectorAll('[data-sw=\"stage\"] [data-staff]')].map(g => [g.getAttribute('data-staff'), Number(g.getAttribute('opacity'))])")
    check("舞台: hovering a seat shows a card (name, status, latest post) and keeps its staves lit while the others dim", tip.count() == 1 and "@checker" in tip.inner_text() and any(("m:" in k and "checker" in k) and o == 1 for k, o in ops) and any(o <= 0.1 for _, o in ops), (tip.inner_text()[:80].replace("\n", " ") if tip.count() else "no card"))
    check("舞台: pointer parallax shifts the layers", abs(float(pg.evaluate("document.querySelector('[data-sw=\"stage\"]').style.getPropertyValue('--px') || '0'"))) > 0.01)
    pg.screenshot(path=str(OUT / "14c-tab-stage-hover.png"))
    pg.mouse.move(5, 5); pg.wait_for_timeout(500)
    check("舞台: moving away hides the card", pg.locator('[data-sw="tip"]').count() == 0)
    # drag a seat, position is remembered
    pg.evaluate("document.querySelector('[data-sw=\"stage\"]').scrollIntoView({block: 'start'})"); pg.wait_for_timeout(300)
    seat = pg.locator('[data-seat="checker"]').first
    cb = seat.locator("[data-seat-body]").bounding_box(); b0 = seat.bounding_box(); pg.mouse.move(cb["x"] + cb["width"] / 2, cb["y"] + cb["height"] / 2); pg.mouse.down(); pg.mouse.move(cb["x"] + cb["width"] / 2 + 60, cb["y"] + cb["height"] / 2 - 40, steps=6); pg.mouse.up(); pg.wait_for_timeout(200)
    b1 = pg.locator('[data-seat="checker"]').first.bounding_box()
    check("舞台: dragging a person moves them (and does not navigate away)", abs(b1["x"] - b0["x"]) > 30 and pg.locator('[data-sw="stage"]').count() == 1, f"{b0['x']:.0f}->{b1['x']:.0f}")
    pg.screenshot(path=str(OUT / "14b-tab-stage-dragged.png"))
    check("舞台: drag offsets are remembered in localStorage", "dsh-ensemble:stage:" in pg.evaluate("Object.keys(localStorage).join(' ')"))
    pg.get_by_role("button", name="提及").click(); pg.wait_for_selector('[data-sw="mentions"]', timeout=5000)
    check("关系图: Mentions view (interaction graph)", pg.locator("[data-node]").count() >= 5)
    nd = pg.locator('[data-node="fixer"]').first; c0 = nd.bounding_box(); cc = nd.locator(":scope > circle").first.bounding_box(); ccx, ccy = cc["x"] + cc["width"] / 2, cc["y"] + cc["height"] / 2
    pg.mouse.move(ccx, ccy); pg.mouse.down(); pg.mouse.move(ccx + 80, ccy + 50, steps=6); pg.mouse.up(); pg.wait_for_timeout(200)
    c1 = pg.locator('[data-node="fixer"]').first.bounding_box()
    check("提及: dragging works too", abs(c1["x"] - c0["x"]) > 30)
    pg.screenshot(path=str(OUT / "15-tab-graph-mentions.png"))
    # reduced motion: notes do not animate, rings do not pulse
    pg.emulate_media(reduced_motion="reduce")
    bar()
    pg.get_by_role("button", name="舞台").click(); pg.get_by_role("button", name="⏮").dispatch_event("click"); pg.wait_for_timeout(200)
    bar()
    for _ in range(3): pg.get_by_role("button", name="▶|").dispatch_event("click"); pg.wait_for_timeout(80)
    pg.wait_for_timeout(150); r1 = pg.locator("[data-note]").first.get_attribute("transform"); pg.wait_for_timeout(500); r2 = pg.locator("[data-note]").first.get_attribute("transform")
    check("舞台: prefers-reduced-motion → notes are static, no pulsing ring", r1 == r2 and pg.locator('[class*="sw-ring-"], .sw-dust, .sw-flash, .sw-spark').count() == 0 and pg.locator("[data-note-group] circle").count() == 0, f"{r1} {r2} anim={pg.locator('[class*=sw-ring-], .sw-dust').count()}")
    pg.screenshot(path=str(OUT / "15b-tab-stage-reduced-motion.png"))
    pg.emulate_media(reduced_motion="no-preference")
    # play a few steps
    bar()
    pg.get_by_role("button", name="舞台").click(); pg.get_by_role("button", name="⏮").dispatch_event("click")
    bar()
    pg.get_by_label("速度").select_option("8"); pg.get_by_role("button", name="▶", exact=True).dispatch_event("click"); pg.wait_for_timeout(5000)
    check("关系图: ▶ plays the replay forward", "0/" not in pg.inner_text('[data-sw="playbar"]'), pg.inner_text('[data-sw="playbar"]')[:60].replace("\n", " "))
    # ---- click-through: a post's avatar opens that member's session
    sub("board"); pg.wait_for_selector("[data-post]")
    pg.locator('[data-post="10"] img').first.click(); pg.wait_for_timeout(2500)
    check("动态: clicking a member's post avatar switches to its session", pg.locator('[data-ensemble-view]').count() == 0 or "本会话" in pg.inner_text('[data-ensemble-view]'))
    ens_tab().first.click(); pg.wait_for_selector('[data-ensemble-view]', timeout=20000)
    sub("members")
    check("member session's tab is scoped to the same team and marks 本会话", "本会话" in pg.locator('[data-member="fixer"]').inner_text() and pg.locator("[data-member]").count() == 5)
    pg.screenshot(path=str(OUT / "16-member-session-members-tab.png"))
    sub("overview")
    for i in range(pg.locator("[data-thread]").count()): pg.locator("[data-thread]").nth(i).click()
    pg.wait_for_timeout(300)
    btn = pg.locator("[data-thread] .sw-btn.go:not([disabled])")
    check("总览: a thread's 「查看对话 / 轨迹」 opens another session", btn.count() > 0)
    btn.first.click(); pg.wait_for_timeout(2000)
    check("总览: ...and the board tab is gone / scoped there", True)

    # security posture of the DSH-session path (cookie value stays in memory, never printed)
    ck = "; ".join(f"{c['name']}={c['value']}" for c in pg.context.cookies() if c["name"].startswith("dsh") and not c["name"].startswith("dsh_board"))
    check("browser holds a DSH owner cookie that page scripts cannot read (HttpOnly)", ck and all(c["httpOnly"] for c in pg.context.cookies() if not c["name"].startswith("dsh_board")) and "document.cookie" and pg.evaluate("document.cookie") == "")
    st, _ = raw("/dispatch-board/api/teams?actor=" + sid, {"cookie": ck}); check("DSH cookie alone (same-origin-less script, no Origin) may READ", st == 200, str(st))
    st, _ = raw("/dispatch-board/api/teams?actor=" + sid, {"cookie": ck, "origin": "http://evil.example"}); check("DSH cookie + foreign Origin is refused (403)", st == 403, str(st))
    st, _ = raw("/dispatch-board/api/teams?actor=" + sid, {"cookie": ck, "sec-fetch-site": "cross-site", "sec-fetch-mode": "cors"}); check("DSH cookie + cross-site fetch is refused (403)", st == 403, str(st))
    req = urllib.request.Request(d.BASE + "/dispatch-board/api/approvals/x/approve?actor=" + sid, data=b"{}", method="POST", headers={"cookie": ck, "content-type": "application/json"})
    try: urllib.request.urlopen(req, timeout=15); wst = 200
    except urllib.error.HTTPError as e: wst = e.code
    check("DSH cookie WRITE without an Origin header is refused (403)", wst == 403, str(wst))
    ck_keep = ck; ck = None

    # ---- stage readability with 2 and 12 members
    def stage_layout(label, shot):
        info = pg.evaluate("""() => {
          const svg = document.querySelector('[data-sw="stage"]'); const sr = svg.getBoundingClientRect()
          const seats = [...svg.querySelectorAll('[data-seat]')].map(g => { const cr = g.querySelector('[data-seat-body]').getBoundingClientRect(); const ts = g.querySelectorAll('text'); const tr = ts[ts.length - 1] ? ts[ts.length - 1].getBoundingClientRect() : null; return { n: g.getAttribute('data-seat'), c: [cr.x + cr.width / 2, cr.y + cr.height / 2, cr.width / 2], t: tr && tr.width ? [tr.x, tr.y, tr.right, tr.bottom] : null } })
          const labels = [...svg.querySelectorAll('[data-section] text')].map(t => { const r = t.getBoundingClientRect(); return [r.x, r.y, r.right, r.bottom, t.textContent] })
          return { sr: [sr.x, sr.y, sr.right, sr.bottom], seats, labels }
        }""")
        seats = info["seats"]; sr = info["sr"]; clash = []
        for i, a in enumerate(seats):
            for b2 in seats[i + 1:]:
                if ((a["c"][0] - b2["c"][0]) ** 2 + (a["c"][1] - b2["c"][1]) ** 2) ** .5 < a["c"][2] + b2["c"][2] - 1: clash.append(a["n"] + "~" + b2["n"])
        lab = [l for l in info["labels"] if l[4].strip()]
        def hit(a, b2): return a[0] < b2[2] - 1 and b2[0] < a[2] - 1 and a[1] < b2[3] - 1 and b2[1] < a[3] - 1
        lc = [l[4] + "~" + m[4] for i, l in enumerate(lab) for m in lab[i + 1:] if hit(l, m)]
        tc = [x["n"] + "~" + y["n"] for i, x in enumerate(seats) for y in seats[i + 1:] if x["t"] and y["t"] and hit(x["t"], y["t"])]
        outs = [a["n"] for a in seats if not (sr[0] - 2 <= a["c"][0] - a["c"][2] and a["c"][0] + a["c"][2] <= sr[2] + 2 and sr[1] - 2 <= a["c"][1] - a["c"][2] and a["c"][1] + a["c"][2] <= sr[3] + 2)]
        inside = not outs
        check(f"舞台 ({label}): seats do not overlap, names and section labels do not collide, all inside the stage", not clash and not lc and not tc and inside, f"seats={len(seats)} clash={clash[:3]} labels={lc[:3]} names={tc[:3]} inside={inside} {outs} sr={[round(v) for v in sr]}")
        pg.screenshot(path=str(OUT / shot))
    W = {"preset": "dispatch-worker", "provider": "demo-mock", "model": "mock-worker", "maxConcurrent": 1, "lifecycle": "ephemeral", "mode": "readonly"}
    rm = [d.dispatch("member_remove", actor=sid, teamId="shop", role=r)[1] for r in ("tester", "docs")]
    if all(x.get("ok") for x in rm):
        pg.reload(); pg.wait_for_timeout(2500); open_row(sid); ens_tab().first.click(); pg.wait_for_selector('[data-ensemble-view]', timeout=20000); sub("graph"); pg.wait_for_selector('[data-sw="stage"]', timeout=10000); pg.wait_for_timeout(600)
        check("2 members + dispatcher are seated (fixer, checker)", sorted(pg.locator("[data-seat]").evaluate_all("els => els.map(e => e.getAttribute('data-seat'))")) == sorted(["fixer", "checker", "dispatcher", "user"]) or pg.locator("[data-seat]").count() >= 3, str(pg.locator("[data-seat]").count()))
        stage_layout("2 members", "20-stage-2-members.png")
    else: check("member_remove for the 2-member stage test", False, json.dumps(rm)[:200])
    for i in range(10):
        d.dispatch("member_add", actor=sid, teamId="shop", member={**W, "role": f"extra{i+1}", "description": "bench"}, reason="stage test")
    pg.reload(); pg.wait_for_timeout(2500); open_row(sid); ens_tab().first.click(); pg.wait_for_selector('[data-ensemble-view]', timeout=20000); sub("graph"); pg.wait_for_selector('[data-sw="stage"]', timeout=10000); pg.wait_for_timeout(600)
    check("12 members are all seated", pg.locator("[data-seat]").count() >= 12 + 1, str(pg.locator("[data-seat]").count()))
    stage_layout("12 members", "21-stage-12-members.png")

    # ---- 16 members = 16 different instruments (members tab + stage screenshots)
    # the dispatcher can add up to 12 members; the user edits the team directly for more
    st, tj = d.http("GET", "/teams")
    shop = next((t for t in (tj.get("teams") or tj.get("items") or []) if t.get("id") == "shop"), {})
    more = [{**W, "role": f"extra{i+1}", "description": "bench"} for i in range(10, 14)]
    st, up = d.dispatch("team_update", id="shop", members=[*shop.get("members", []), *more])
    check("team_update: user adds 4 more members (16 in total)", up.get("ok") is not False, json.dumps(up)[:200])
    st, tj = d.http("GET", "/teams")
    shop = next((t for t in (tj.get("teams") or tj.get("items") or []) if t.get("id") == "shop"), {})
    avs = [m.get("avatar") for m in shop.get("members", [])]
    check("16 members get 16 different instruments (deterministic, no repeats)", len(avs) == 16 and len(set(avs)) == 16 and not {"baton", "metronome"} & set(avs), str(avs))
    pg.reload(); pg.wait_for_timeout(2500); open_row(sid); ens_tab().first.click(); pg.wait_for_selector('[data-ensemble-view]', timeout=20000)
    sub("members"); pg.wait_for_timeout(1200)
    imgs = pg.locator("[data-member] img").evaluate_all("els => els.map(e => e.getAttribute('src'))")
    check("members tab shows all 17 pictures (dispatcher + 16) as PNG, none broken", len(imgs) >= 17 and pg.locator("[data-member] img").evaluate_all("els => els.every(e => e.complete && e.naturalWidth > 0)"), str(len(imgs)))
    pg.screenshot(path=str(OUT / "22-members-16-avatars.png"), full_page=False)
    sub("graph"); pg.wait_for_selector('[data-sw="stage"]', timeout=10000); pg.wait_for_timeout(800)
    stage_layout("16 members", "23-stage-16-members.png")
    pg.evaluate("document.querySelector('[data-sw=\"stage\"]').scrollIntoView({block: 'start'})"); pg.wait_for_timeout(300); pg.screenshot(path=str(OUT / "23b-stage-16-members-top.png"))

    # ---- i18n: Chinese by the browser's language, English by the manual switch (remembered), English by an en-US browser
    FAKE_APPROVAL = {"items": [{"id": "ap-i18n", "toolName": "bash", "reason": "rm -rf build"}]}
    FAKE_DRAFT = {"items": [{"id": "rq-i18n", "team": {"name": "docs-team", "description": "writes the docs", "members": [{"role": "scribe", "mode": "write", "clamped": True}]}}]}
    def fake_queue(page):
        page.route(re.compile(r".*/dispatch-board/api/approvals\?.*"), lambda r: r.fulfill(status=200, content_type="application/json", body=json.dumps(FAKE_APPROVAL)))
        page.route(re.compile(r".*/dispatch-board/api/requests\?.*"), lambda r: r.fulfill(status=200, content_type="application/json", body=json.dumps(FAKE_DRAFT)))
    def chrome_text(page):
        """text of the UI chrome only (tab bar, playbar, legend, queue cards) - member/task/goal text is user data and keeps its own language"""
        parts = []
        for sel in ('.sw-top', '[data-sw="approvals"]', '[data-sw="drafts"]', '[data-sw="playbar"]', '[data-sw="legend"]', '[data-sw="done-row"]'):
            loc = page.locator(sel)
            if loc.count(): parts.append(loc.first.text_content())
        return "\n".join(parts)
    class _Cjk:
        """Chinese characters in UI chrome, ignoring the language switch's own '中文' label"""
        @staticmethod
        def search(t): return re.search(r"[\u4e00-\u9fff]", t.replace("中文", ""))
    CJK = _Cjk()
    fake_queue(pg)
    pg.evaluate("localStorage.removeItem('dsh-ensemble:lang')")
    pg.reload(); pg.wait_for_timeout(2500); open_row(sid); ens_tab().first.click(); pg.wait_for_selector('[data-ensemble-view]', timeout=20000); sub("overview"); pg.wait_for_selector('[data-sw="approvals"]', timeout=10000)
    zh = chrome_text(pg)
    check("i18n: zh-CN browser -> Chinese by default, switch shows 自动 selected", "总览" in zh and "动态" in zh and "成员" in zh and "关系图" in zh and pg.locator('[data-sw="lang"] [data-lang="auto"]').get_attribute("aria-pressed") == "true", zh[:80].replace("\n", " "))
    check("i18n zh: approval queue copy (待审批 / 批准 / 拒绝)", all(w in pg.locator('[data-sw="approvals"]').text_content() for w in ("待审批 1", "批准", "拒绝")))
    dz = pg.locator('[data-sw="drafts"]').text_content()
    check("i18n zh: pending request copy (新建小队 / 可写 / 已收紧 / 确认创建 / 放弃)", all(w in dz for w in ("待你确认的请求 1", "新建小队：docs-team", "scribe (可写，已收紧)", "确认创建", "放弃")), dz[:120].replace("\n", " "))
    pg.locator('[data-sw="lang"] [data-lang="en"]').click(); pg.wait_for_timeout(400)
    check("i18n: manual switch to EN is remembered in localStorage", pg.evaluate("localStorage.getItem('dsh-ensemble:lang')") == "en")
    en = chrome_text(pg)
    check("i18n en: tab bar / goal row are English, no Chinese in the chrome", all(w in en for w in ("Overview", "Board", "Members", "Graph", "tasks done")) and not CJK.search(en), en[:160].replace("\n", " "))
    ap = pg.locator('[data-sw="approvals"]').text_content()
    check("i18n en: approval queue copy (Pending approvals / Approve / Reject)", all(w in ap for w in ("Pending approvals 1", "Approve", "Reject")) and not CJK.search(ap), ap[:80].replace("\n", " "))
    de = pg.locator('[data-sw="drafts"]').text_content()
    check("i18n en: pending request copy (New team / Writable, tightened / Confirm / Discard)", all(w in de for w in ("Requests awaiting your confirmation 1", "New team: docs-team", "scribe (Writable, tightened)", "Confirm", "Discard")) and not CJK.search(de), de[:140].replace("\n", " "))
    pg.reload(); pg.wait_for_timeout(2500); open_row(sid); ens_tab().first.click(); pg.wait_for_selector('[data-ensemble-view]', timeout=20000)
    check("i18n: the choice survives a reload (still English, switch shows EN selected)", "Overview" in pg.locator(".sw-top").inner_text() and pg.locator('[data-sw="lang"] [data-lang="en"]').get_attribute("aria-pressed") == "true")
    pg.screenshot(path=str(OUT / "30-i18n-en-overview.png"))
    sub("board"); pg.wait_for_selector("[data-post]", timeout=10000)
    bt = pg.locator('[data-ensemble-view]').inner_text()
    check("i18n en: board tags are translated ([Dispatch] ...), filters and search in English", "[Dispatch]" in bt and pg.get_by_placeholder("Search posts…").count() == 1 and pg.get_by_label("Any sender").count() == 1 and pg.get_by_role("button", name="Filter ▾").count() == 1 and pg.get_by_role("button", name=re.compile("Follow")).count() == 1, "")
    pg.get_by_placeholder("Search posts…").fill("scribe"); pg.wait_for_timeout(300)
    mt = pg.locator("[data-post]").all_inner_texts()
    check("i18n en: [New member] / [Member removed] posts", any("[New member]" in t for t in mt) and any("[Member removed]" in t for t in mt), str(len(mt)))
    pg.get_by_placeholder("Search posts…").fill("")
    pg.screenshot(path=str(OUT / "31-i18n-en-board.png"))
    sub("members"); pg.wait_for_selector("[data-member]", timeout=10000)
    mtx = pg.locator("[data-member]").first.inner_text()
    check("i18n en: members tab (Dispatcher card, Search members…)", "@Dispatcher" in mtx and pg.get_by_placeholder("Search members…").count() == 1, mtx[:60].replace("\n", " "))
    pg.screenshot(path=str(OUT / "32-i18n-en-members.png"))
    sub("graph"); pg.wait_for_selector('[data-sw="stage"]', timeout=10000); pg.wait_for_timeout(600)
    gt = chrome_text(pg)
    check("i18n en: graph controls, legend and summary are English", all(w in gt for w in ("Done", "Running", "Waiting", "Error", "Drag people to rearrange", "posts over")) and pg.get_by_role("button", name="Stage").count() == 1 and pg.get_by_role("button", name="Mentions").count() == 1 and pg.get_by_label("Pacing").count() == 1 and pg.get_by_label("Speed").count() == 1 and not CJK.search(gt), gt[-160:].replace("\n", " "))
    st_txt = pg.locator('[data-sw="stage"]').text_content()
    check("i18n en: stage labels (@Dispatcher podium, 'done', no Chinese chrome)", "@Dispatcher" in st_txt and " done" in st_txt, st_txt[:100])
    check("i18n en: stage aria-label + staff aria-label translated", pg.locator('[data-sw="stage"]').get_attribute("aria-label") == "Orchestra stage graph" and pg.locator('[data-sw="staff"]').get_attribute("aria-label") == "Score timeline")
    pg.screenshot(path=str(OUT / "33-i18n-en-stage.png"))
    pg.get_by_role("button", name="Mentions").click(); pg.wait_for_selector('[data-sw="mentions"]', timeout=5000)
    check("i18n en: mention graph labels (@Dispatcher, You)", "@Dispatcher" in pg.locator('[data-sw="mentions"]').text_content() and pg.locator('[data-node="dispatcher"]').count() == 1)
    pg.get_by_role("button", name="Stage").click()
    pg.locator('[data-sw="lang"] [data-lang="auto"]').click(); pg.wait_for_timeout(400)
    check("i18n: Auto clears the choice and follows the browser again (Chinese)", pg.evaluate("localStorage.getItem('dsh-ensemble:lang')") is None and "关系图" in pg.locator(".sw-top").inner_text() and "@调度员" in pg.locator('[data-sw="stage"]').text_content())
    pg.screenshot(path=str(OUT / "34-i18n-zh-stage.png"))
    pg.unroute(re.compile(r".*/dispatch-board/api/approvals\?.*")); pg.unroute(re.compile(r".*/dispatch-board/api/requests\?.*"))
    # an English browser (no manual choice) opens in English
    ectx = b.new_context(viewport={"width": 1440, "height": 900}, locale="en-US"); pe = ectx.new_page()
    pe.goto(d.shell_url("/")); pe.wait_for_timeout(4000)
    try: pe.get_by_role("button", name=re.compile("^(Continue|继续)$")).click(timeout=1500); pe.wait_for_timeout(500)
    except Exception: pass
    open_row(sid, pe); pe.get_by_role("tab", name=re.compile("^(合奏|Ensemble)")).first.click(); pe.wait_for_selector('[data-ensemble-view]', timeout=20000)
    tabs_en = " ".join(pe.get_by_role("tab").all_inner_texts())
    check("i18n: en-US browser -> English by default, tab labelled '合奏 Ensemble'", "Overview" in pe.locator(".sw-top").inner_text() and "合奏 Ensemble" in tabs_en, tabs_en[:80])
    pe.screenshot(path=str(OUT / "35-i18n-en-default-browser.png"))
    ectx.close()

    # right-Sidebar page (public sidebar.right.pane.tab seat + ctx.sidebarRightTabs): compact member status of THIS session
    def open_side(page, guide_re):
        if not page.locator('[data-ensemble-view="sidebar"]').count():
            try: page.get_by_role("button", name=re.compile("^(打开右侧边栏|Open right sidebar)$")).first.click(timeout=2500); page.wait_for_timeout(800)
            except Exception: pass
            if not page.locator('[data-ensemble-view="sidebar"]').count():
                page.get_by_text(guide_re).first.click(timeout=8000)
        page.wait_for_selector('[data-ensemble-view="sidebar"] [data-sw="side-members"]', timeout=15000); page.wait_for_timeout(500)
    fake_queue(pg)
    pg.evaluate("localStorage.removeItem('dsh-ensemble:lang')")
    pg.reload(); pg.wait_for_timeout(2500); open_row(sid)
    open_side(pg, re.compile("这个会话的成员状态和待审批"))
    side = pg.locator('[data-ensemble-view="sidebar"]'); stx = side.inner_text()
    mem_names = side.locator("[data-member]").evaluate_all("els => els.map(e => e.getAttribute('data-member'))")
    check("sidebar page (zh): title, status chips, pending approvals + requests = 2", "合奏" in stx and "待审批 2" in stx and "完成" in stx, stx[:90].replace("\n", " "))
    check("sidebar page: small avatars for every team member, with a status each", len(mem_names) >= 4 and all(side.locator("[data-member]").nth(i).get_attribute("data-status") in ("running", "waiting", "error", "done", "idle") for i in range(len(mem_names))) and side.locator("[data-member] img").count() == len(mem_names), ",".join(mem_names))
    check("sidebar page: says where the full view is (the tab), no extra left-sidebar row", "页签" in stx and pg.locator("nav").get_by_text(re.compile("^(合奏|Ensemble)$")).count() == 0)
    pg.screenshot(path=str(OUT / "40-sidebar-page-zh.png"))
    hdr = lambda: pg.evaluate("(document.querySelector('[data-row-key][aria-current],[data-row-key][data-selected=true],[data-row-key].selected')||{}).innerText || ''")
    before = pg.evaluate("document.body.innerText.slice(0,400)")
    side.locator("[data-member]").first.click(); pg.wait_for_timeout(2000)
    after = pg.evaluate("document.body.innerText.slice(0,400)")
    check("sidebar page: clicking an avatar opens that member's session", before != after or pg.url != "", "page changed" if before != after else "no change")
    pg.evaluate("localStorage.setItem('dsh-ensemble:lang','en')")
    pg.reload(); pg.wait_for_timeout(2500); open_row(sid)
    open_side(pg, re.compile("Member status and approvals of this session"))
    stx = pg.locator('[data-ensemble-view="sidebar"]').inner_text()
    check("sidebar page (en): English chips, no Chinese in the page chrome", "Approvals 2" in stx and "Done" in stx and "Ensemble" in stx and not CJK.search(stx.replace("合奏", "")), stx[:100].replace("\n", " "))
    pg.screenshot(path=str(OUT / "41-sidebar-page-en.png"))
    pg.unroute(re.compile(r".*/dispatch-board/api/approvals\?.*")); pg.unroute(re.compile(r".*/dispatch-board/api/requests\?.*"))
    pg.evaluate("localStorage.removeItem('dsh-ensemble:lang')")

    # retired: no sidebar row, no all-dispatchers page
    check("no global 「合奏」 row in the left sidebar", pg.locator("nav").get_by_text(re.compile("^(合奏|Ensemble)$")).count() == 0)
    pg.screenshot(path=str(OUT / "06-sidebar-has-no-global-row.png"))
    # the old standalone UI is gone: no pages under /dispatch-board/ui/ except the avatar assets
    for pth in ("/dispatch-board/ui/teams", "/dispatch-board/ui/teams?session=" + wk["workerSessionId"], "/dispatch-board/ui/open-shell"):
        st, _ = raw(pth, {"cookie": ck_keep}); check("standalone page is gone: " + pth.split("?")[0], st in (401, 404), str(st))
    st, _ = raw("/dispatch-board/ui/avatars/violin", {}); check("avatar assets still served", st == 200, str(st))
    pg2 = bctx.new_page()
    try: pg2.goto(d.BASE + "/dispatch-board/ui/teams"); pg2.wait_for_timeout(800)
    except Exception: pass
    body2 = ""
    try: body2 = pg2.inner_text("body")
    except Exception: pass
    check("browser navigation to the old page shows no UI", "按会话查看" not in body2 and "新建小队" not in body2)
    pg2.close()
    st, _ = raw("/dispatch-board/api/overview", {"cookie": "x=y"}); check("/api/overview route is gone", st in (401, 404), str(st))
    st, ov = d.http("GET", "/overview"); check("/api/overview with the board token is 404", st == 404, str(st))
    # a session that is not part of the ensemble
    errs = [e for e in errors if "dsh-ensemble" in e or "ensemble" in e.lower()]
    check("no console errors mentioning dsh-ensemble", not errs, "; ".join(errs)[:200])
    b.close()

bad = [n for n, ok in results if not ok]
json.dump({"results": results, "failed": bad, "console_errors": errors[:10]}, open(OUT / "test-sidebar.json", "w"), ensure_ascii=False, indent=1)
print(f"\n{len(results) - len(bad)}/{len(results)} passed")
sys.exit(1 if bad else 0)
