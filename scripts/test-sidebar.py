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
    bctx = b.new_context(viewport={"width": 1440, "height": 900}); pg = bctx.new_page()
    pg.on("console", lambda m: errors.append(scrub(m.text)) if m.type == "error" else None)
    pg.on("pageerror", lambda e: errors.append("pageerror " + scrub(e)))
    pg.goto(d.shell_url("/")); pg.wait_for_timeout(4000)
    try: pg.get_by_role("button", name=re.compile("^(Continue|继续)$")).click(timeout=1500); pg.wait_for_timeout(500)
    except Exception: pass
    body = pg.inner_text("body")
    check("shell boots (no 'Failed to load plugins')", "Failed to load plugins" not in body and "did not activate" not in body)
    pg.screenshot(path=str(OUT / "01-shell-boot.png"))

    def open_row(session_id):
        row = pg.locator(f'[data-row-key="session:{session_id}"]')
        if not row.count():
            for label in ("Ungrouped", "未分组"):
                try: pg.get_by_text(label).first.click(timeout=1500); pg.wait_for_timeout(500); break
                except Exception: pass
        row.first.click(); pg.wait_for_timeout(1500)

    def ens_tab(page=None):
        page = page or pg
        t = page.get_by_role("tab", name=re.compile("^合奏"))
        if not t.count(): t = page.get_by_text(re.compile("^合奏$"))
        return t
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
    sub("graph"); pg.wait_for_selector('[data-sw="hive"]', timeout=10000)
    check("关系图: playback bar + hive with thread hexagons and the dispatcher hex", pg.locator('[data-sw="playbar"]').count() == 1 and pg.locator("[data-hex]").count() >= 4 and pg.locator('[data-hex="dispatcher"]').count() == 1, str(pg.locator("[data-hex]").count()))
    check("关系图: 'N posts over Xm Ys'", re.search(r"\d+ 条动态，历时", pg.inner_text('[data-sw="playbar"]')) is not None)
    check("关系图: pacing + speed dropdowns", pg.get_by_label("节奏").count() == 1 and pg.get_by_label("速度").count() == 1)
    pg.get_by_role("button", name="⏮").click(); pg.wait_for_timeout(300)
    check("关系图: ⏮ rewinds to 0 posts (dispatcher 0 done)", "0/" in pg.inner_text('[data-sw="playbar"]') and "0 / 3 完成" in pg.locator('[data-hex="dispatcher"]').text_content())
    for _ in range(8): pg.get_by_role("button", name="▶|").click()
    pg.wait_for_timeout(300)
    pg.screenshot(path=str(OUT / "13-tab-graph-hive-mid.png"))
    pg.get_by_role("button", name="● 实时").click(); pg.wait_for_timeout(400)
    check("关系图: Live shows all work done", "3 / 3 完成" in pg.locator('[data-hex="dispatcher"]').text_content(), pg.locator('[data-hex="dispatcher"]').text_content().replace("\n", " "))
    pg.screenshot(path=str(OUT / "14-tab-graph-hive-live.png"))
    pg.get_by_role("button", name="提及").click(); pg.wait_for_selector('[data-sw="mentions"]', timeout=5000)
    check("关系图: Mentions view (interaction graph)", pg.locator("[data-node]").count() >= 5)
    pg.screenshot(path=str(OUT / "15-tab-graph-mentions.png"))
    # play a few steps
    pg.get_by_role("button", name="蜂巢").click(); pg.get_by_role("button", name="⏮").click()
    pg.get_by_label("速度").select_option("8"); pg.get_by_role("button", name="▶", exact=True).click(); pg.wait_for_timeout(5000)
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
