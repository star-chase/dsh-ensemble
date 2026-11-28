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
        with urllib.request.urlopen(req, timeout=15) as r: return r.status, r.read().decode()
    except urllib.error.HTTPError as e: return e.code, e.read().decode()
st, _ = raw("/dispatch-board/api/session-context?sessionId=" + sid); check("anonymous request to board api is 401", st == 401, str(st))
st, ctxj = d.http("GET", "/session-context?sessionId=" + sid); check("session-context(dispatcher) kind", st == 200 and ctxj.get("kind") == "dispatcher", json.dumps(ctxj)[:120])
tasks = d.http("GET", "/tasks?actor=" + sid)[1]["items"]
wk = next(t for t in tasks if t.get("workerSessionId") and t.get("role") == "fixer")
st, mj = d.http("GET", "/session-context?sessionId=" + wk["workerSessionId"]); check("session-context(member) -> its dispatcher", mj.get("kind") == "member" and mj.get("actor") == sid and mj.get("role") == "fixer", json.dumps(mj)[:160])
st, nj = d.http("GET", "/session-context?sessionId=session-does-not-exist"); check("session-context(unknown) -> none", nj.get("kind") == "none")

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

    open_row(sid)
    tab = pg.get_by_role("tab", name=re.compile("合奏|Ensemble"))
    if not tab.count(): tab = pg.get_by_text(re.compile("^(合奏|Ensemble)$"))
    check("「合奏」 tab is present next to Chat / Trajectory", tab.count() > 0)
    pg.screenshot(path=str(OUT / "02-dispatcher-chat-with-tab.png"))
    tab.first.click(); pg.wait_for_selector('[data-ensemble-view="session"] [data-member]', timeout=20000); pg.wait_for_timeout(800)
    check("tab swaps the whole main view to the board (members rendered)", pg.locator('[data-ensemble-view="session"] [data-member]').count() >= 3)
    check("board shows 本会话 = 调度员", "本会话 = 调度员" in pg.inner_text('[data-ensemble-view="session"]'))
    check("no pairing prompt in the embedded board", "配对" not in pg.inner_text('[data-ensemble-view="session"]').replace("不需要另外配对", ""))
    pg.screenshot(path=str(OUT / "03-dispatcher-ensemble-tab.png"))

    # click a member -> that member's session conversation
    pg.locator('[data-member="fixer"] button').first.click(); pg.wait_for_timeout(2500)
    check("clicking a member switches to its session (board gone, chat shown)", pg.locator('[data-ensemble-view]').count() == 0)
    pg.screenshot(path=str(OUT / "04-member-session-opened.png"))
    # that member session has its own 合奏 tab scoped to the same team
    tab = pg.get_by_role("tab", name=re.compile("合奏|Ensemble"))
    if not tab.count(): tab = pg.get_by_text(re.compile("^(合奏|Ensemble)$"))
    tab.first.click(); pg.wait_for_selector('[data-ensemble-view="session"] [data-member]', timeout=20000); pg.wait_for_timeout(600)
    txt = pg.inner_text('[data-ensemble-view="session"]')
    check("member session's tab is scoped to the same dispatcher team", "本会话 = 成员 fixer" in txt and pg.locator('[data-member]').count() >= 3, txt[:60].replace("\n", " "))
    pg.screenshot(path=str(OUT / "05-member-ensemble-tab.png"))
    # back to the dispatcher from the board
    pg.get_by_role("button", name=re.compile("对话 →")).first.click(); pg.wait_for_timeout(1500)
    # the dispatcher session may reopen on its remembered tab (the board): then the chip must name the dispatcher
    shown = pg.locator('[data-ensemble-view="session"]').count() > 0
    check("「对话 →」 on the dispatcher card switches back to the dispatcher session", (not shown) or "本会话 = 调度员" in pg.inner_text('[data-ensemble-view="session"]'))
    # task row -> its trace
    tab = pg.get_by_role("tab", name=re.compile("合奏|Ensemble"))
    if not tab.count(): tab = pg.get_by_text(re.compile("^(合奏|Ensemble)$"))
    tab.first.click(); pg.wait_for_selector('[data-task]', timeout=20000)
    pg.locator('[data-task] button').first.click(); pg.wait_for_timeout(2000)
    check("clicking a task row opens that member session", pg.locator('[data-ensemble-view]').count() == 0)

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
    ck = None

    # retired: no sidebar row, no all-dispatchers page
    check("no global 「合奏」 row in the left sidebar", pg.locator("nav").get_by_text(re.compile("^(合奏|Ensemble)$")).count() == 0)
    pg.screenshot(path=str(OUT / "06-sidebar-has-no-global-row.png"))
    pg2 = bctx.new_page()
    pg2.goto(d.BASE + "/dispatch-board/ui/teams"); pg2.wait_for_timeout(1500)
    t0 = pg2.inner_text("body")
    check("standalone page without ?session shows no team list", "按会话查看" in t0 and "新建小队" not in t0, t0[:50].replace("\n", " "))
    pg2.goto(d.BASE + "/dispatch-board/ui/teams?session=" + wk["workerSessionId"]); pg2.wait_for_selector(".card.click", timeout=15000)
    t1 = pg2.inner_text("body")
    check("standalone page with ?session shows only that session's team", "demo-shop" in t1 and pg2.locator(".card.click").count() == 1, t1[:40].replace("\n", " "))
    pg2.screenshot(path=str(OUT / "07-standalone-page-per-session.png"))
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
