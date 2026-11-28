"""Record the dsh-ensemble intro footage beats (real UI, scripted mock model).
Usage: python3 record.py A|C|D|E|F|G|H ...   (output: $FOOTAGE, default ../../ensemble-video-footage)
A = 01 dispatch (+zoom) and 02 members (+zoom); C = 03 interrupt (+zoom, stale_reply.png);
D = 04 approval (+zoom); E = 05 verify; F = 06 monitor (+zoom); G = 07 graph; H = 08 repo + 08_eval.png
"""
import json, os, pathlib, subprocess, sys, time
sys.path.insert(0, str(pathlib.Path(__file__).parent))
import demo_lib as d
import recorder as R
from playwright.sync_api import sync_playwright

OUT = pathlib.Path(os.environ.get("FOOTAGE", str(pathlib.Path(__file__).resolve().parents[2] / "ensemble-video-footage")))
OUT.mkdir(parents=True, exist_ok=True)
(OUT / "contact").mkdir(exist_ok=True)
LOG = OUT / "work" / "record-log.jsonl"
LOG.parent.mkdir(exist_ok=True)
BOARD = d.BASE + "/dispatch-board/ui/teams"


def note(**kw):
    kw["at"] = time.strftime("%H:%M:%S")
    with LOG.open("a") as f:
        f.write(json.dumps(kw, ensure_ascii=False) + "\n")
    print(json.dumps(kw, ensure_ascii=False), flush=True)


def ctx_page(b, shell=False):
    ctx = R.new_context(b)
    ctx.add_cookies(d.cookies())
    ctx.add_init_script(R.CURSOR_JS)
    return ctx, ctx.new_page()


def glide(pg, x, y, steps=25):
    pg.mouse.move(x, y, steps=steps)


def tasks(sid):
    return d.http("GET", f"/tasks?actor={sid}")[1].get("items") or []


def composer(pg):
    for sel in ['[contenteditable="true"]', "textarea"]:
        loc = pg.locator(sel)
        if loc.count():
            return loc.last
    raise RuntimeError("composer not found")


def send_chat(pg, text, delay=55):
    c = composer(pg)
    bb = c.bounding_box()
    glide(pg, bb["x"] + 60, bb["y"] + bb["height"] / 2, 18)
    pg.mouse.click(bb["x"] + 60, bb["y"] + bb["height"] / 2)
    pg.wait_for_timeout(250)
    pg.keyboard.type(text, delay=delay)
    pg.wait_for_timeout(450)
    pg.keyboard.press("Enter")


def wait_idle(sid, timeout=60):
    def idle():
        ev = d.dispatch("session_view", sessionId=sid, since=0)[1].get("events") or []
        return sum(e.get("type") == "turn/start" for e in ev) == sum(e.get("type") == "turn/end" for e in ev)
    for _ in range(3):
        d.wait_until(idle, timeout=timeout, interval=0.5)
        time.sleep(1.5)
        if idle():
            return True
    return False


def finish(name, dur_hint=""):
    v = OUT / name
    sheet = OUT / "contact" / (v.stem + ".jpg")
    dur = R.contact_sheet(str(v), str(sheet))
    note(clip=name, duration=round(dur, 2), contact=str(sheet), hint=dur_hint)


# ---------------- A: 01 dispatch + 02 members ----------------
def beat_A(b):
    sid = d.state()["dispatcher"]
    cs, S = ctx_page(b)
    d.open_shell(S, sid)
    ct, T = ctx_page(b)
    T.goto(BOARD + "#/team/shop")
    T.wait_for_selector(".mrow img[data-avatar]", timeout=15000)
    T.wait_for_timeout(800)
    T.evaluate("() => window.scrollTo(0, 165)")
    S.mouse.move(700, 300)
    rS, rT = R.Recorder(S, "s01"), R.Recorder(T, "s02")
    rS.start(); rT.start()
    S.wait_for_timeout(1300)
    send_chat(S, "calc.py 的折扣算错了，帮我修一下，顺便补测试、更新 README")
    rS.mark("q_sent")
    S.get_by_text("先确认一个问题").first.wait_for(timeout=25000)
    S.wait_for_timeout(2300)
    send_chat(S, "对，按百分数，10 就是 10%")
    rS.mark("a_sent")
    t_disp = None
    S.get_by_text("已派给 3 位成员").first.wait_for(timeout=40000)
    S.wait_for_timeout(2600)
    rS.mark("end01")
    cb = composer(S).bounding_box()
    for _ in range(60):
        it = tasks(sid)
        fx = next((x for x in it if x.get("role") == "fixer" and x.get("kind") != "verify"), None)
        if fx and (fx.get("verification") or {}).get("status") == "passed":
            break
        time.sleep(0.5)
    T.wait_for_timeout(4500)
    first = T.locator(".mrow").first.bounding_box()
    rS.stop(); rT.stop()
    from datetime import datetime
    t_disp = min(datetime.fromisoformat(x["createdAt"].replace("Z", "+00:00")).timestamp() for x in tasks(sid) if x.get("createdAt"))
    note(beat="A", marks={k: round(v - rS.marks["start"], 2) for k, v in rS.marks.items()}, t_marks={k: round(v - rT.marks["start"], 2) for k, v in rT.marks.items()}, composer=cb, mrow=first)
    rS.encode(OUT / "01_dispatch_full.mp4", t_to=rS.marks["end01"])
    w = cb["width"] + 90
    h = w * 9 / 16
    x = cb["x"] - 45
    y = cb["y"] + cb["height"] + 14 - h
    rS.encode(OUT / "01_dispatch_zoom.mp4", t_to=rS.marks["end01"], crop=(x, y, w, h))
    rT.encode(OUT / "02_members_full.mp4", t_from=t_disp - 0.6, t_to=t_disp + 11)
    rT.encode(OUT / "02_members_zoom.mp4", t_from=t_disp - 0.6, t_to=t_disp + 11, crop=(first["x"] - 14, first["y"] - 40, 900, 506))
    for n in ("01_dispatch_full.mp4", "01_dispatch_zoom.mp4", "02_members_full.mp4", "02_members_zoom.mp4"):
        finish(n)
    rS.cleanup(); rT.cleanup()
    cs.close(); ct.close()


VIEWER = d.BASE + "/dispatch-board/demo-viewer"


def open_viewer(b, sid, since):
    cv, V = ctx_page(b)
    html = (pathlib.Path(__file__).parent / "viewer.html").read_text()
    V.route(VIEWER + "*", lambda r: r.fulfill(status=200, content_type="text/html; charset=utf-8", body=html))
    V.goto(f"{VIEWER}?sid={sid}&since={since}")
    return cv, V


def last_seq(sid):
    ev = d.dispatch("session_view", sessionId=sid, since=0)[1].get("events") or []
    return max([e.get("seq") or 0 for e in ev] + [0])


# ---------------- C: 03 interrupt ----------------
def beat_C(b, viewer_only=False):
    sid = d.state()["dispatcher"]
    assert wait_idle(sid)
    since = last_seq(sid) + 1
    cs, S = ctx_page(b)
    d.open_shell(S, sid)
    cv, V = open_viewer(b, sid, since)
    V.wait_for_timeout(1200)
    S.mouse.move(760, 330)
    rS, rV = R.Recorder(S, "s03"), R.Recorder(V, "v03")
    rS.start(); rV.start()
    S.wait_for_timeout(1200)
    send_chat(S, "帮我把 calc.py 讲一遍")
    S.get_by_text("calc.py 一共三个函数", exact=False).first.wait_for(timeout=20000)
    S.wait_for_timeout(2600)
    send_chat(S, "不用讲了，只告诉我折扣修好了没有", delay=45)
    rS.mark("interrupt")
    V.locator(".tag").first.wait_for(timeout=40000)
    V.locator(".msg:not(.user):not(.stale)", has_text="只说结论").first.wait_for(timeout=40000)
    S.wait_for_timeout(2600)
    rS.mark("end")
    V.wait_for_timeout(2500)
    rS.stop(); rV.stop()
    V.locator(".msg.stale").first.screenshot(path=str(OUT / "stale_reply.png"))
    V.screenshot(path=str(OUT / "work" / "stale_reply_viewer_full.png"))
    note(beat="C", marks={k: round(v - rS.marks["start"], 2) for k, v in rS.marks.items()})
    if not viewer_only:
        rS.encode(OUT / "03_interrupt_full.mp4", t_to=rS.marks["end"])
    rV.encode(OUT / "03_interrupt_zoom.mp4", t_from=rS.marks["interrupt"] - 1.5)
    for n in (["03_interrupt_zoom.mp4"] if viewer_only else ["03_interrupt_full.mp4", "03_interrupt_zoom.mp4"]):
        finish(n)
    rS.cleanup(); rV.cleanup(); cs.close(); cv.close()


def box169(bb, pad=24, minw=640):
    w = max(bb["width"] + 2 * pad, (bb["height"] + 2 * pad) * 16 / 9, minw)
    h = w * 9 / 16
    cx, cy = bb["x"] + bb["width"] / 2, bb["y"] + bb["height"] / 2
    x = min(max(0, cx - w / 2), R.VIEWPORT["width"] - w)
    y = min(max(0, cy - h / 2), R.VIEWPORT["height"] - h)
    return (x, y, w, h)


# ---------------- D: 04 approval ----------------
def beat_D(b):
    sid = d.state()["dispatcher"]
    assert wait_idle(sid)
    c, P = ctx_page(b)
    P.goto(BOARD)
    P.wait_for_timeout(2500)
    P.mouse.move(900, 600)
    r = R.Recorder(P, "p04")
    r.start()
    P.wait_for_timeout(1000)
    d.dispatch("prompt", sessionId=sid, text="把 build/ 目录里的旧构建产物删掉")
    card = P.locator("[data-draft]").first
    card.wait_for(timeout=30000)
    card.scroll_into_view_if_needed()
    P.wait_for_timeout(400)
    r.mark("card")
    bb = card.bounding_box()
    btn = card.locator("[data-confirm-draft]")
    P.wait_for_timeout(1600)
    b2 = btn.bounding_box()
    glide(P, b2["x"] + b2["width"] / 2, b2["y"] + b2["height"] / 2, 30)
    P.wait_for_timeout(700)
    P.mouse.click(b2["x"] + b2["width"] / 2, b2["y"] + b2["height"] / 2)
    r.mark("click")
    P.wait_for_timeout(3200)
    r.stop()
    note(beat="D", marks={k: round(v - r.marks["start"], 2) for k, v in r.marks.items()}, card=bb)
    t0 = r.marks["card"] - 2.4
    r.encode(OUT / "04_approval_full.mp4", t_from=t0)
    zw = 700
    r.encode(OUT / "04_approval_zoom.mp4", t_from=t0, crop=(bb["x"] - 16, bb["y"] - 40, zw, zw * 9 / 16))
    for n in ("04_approval_full.mp4", "04_approval_zoom.mp4"):
        finish(n)
    r.cleanup(); c.close()


def open_graph(b, sid):
    c, G = ctx_page(b)
    G.add_init_script(f"try {{ localStorage.setItem('dsh-graph-actor', {json.dumps(sid)}) }} catch (e) {{}}")
    G.goto(BOARD + "#/graph")
    G.wait_for_selector("svg#gsvg g.node", timeout=20000)
    G.wait_for_timeout(1500)
    return c, G


# ---------------- F: 06 monitor (stall reminder) ----------------
def beat_F(b):
    sid = d.state()["dispatcher"]
    assert wait_idle(sid)
    c, G = open_graph(b, sid)
    G.mouse.move(1000, 640)
    r = R.Recorder(G, "g06")
    r.start()
    d.dispatch("prompt", sessionId=sid, text="跑一遍完整回归测试")
    mon = G.locator("#g-mon")
    base = mon.inner_text()
    t_seen = None
    for _ in range(200):
        txt = mon.inner_text()
        if txt != base and ("tester" in txt or "回归" in txt):
            t_seen = r.mark("reminder")
            break
        r.tick()
        G.wait_for_timeout(500)
    assert t_seen, "no stall reminder"
    G.wait_for_timeout(3500)
    r.stop()
    mb = G.locator("#g-mon").locator("xpath=..").bounding_box()
    note(beat="F", marks={k: round(v - r.marks["start"], 2) for k, v in r.marks.items()}, mon=mb, mon_text=mon.inner_text()[:300])
    r.encode(OUT / "06_monitor_full.mp4", t_from=t_seen - 2.5, t_to=t_seen + 3.4)
    r.encode(OUT / "06_monitor_zoom.mp4", t_from=t_seen - 2.5, t_to=t_seen + 3.4, crop=box169(mb, pad=12, minw=420))
    for n in ("06_monitor_full.mp4", "06_monitor_zoom.mp4"):
        finish(n)
    G.screenshot(path=str(OUT / "work" / "monitor_graph.png"))
    for x in tasks(sid):
        if x.get("status") in ("running", "queued") and x.get("role") == "tester":
            d.http("POST", f"/tasks/{x['id']}/cancel", {"actor": sid, "reason": "demo: stop the stalled regression"})
    r.cleanup(); c.close()


# ---------------- G: 07 graph replay + drag ----------------
def beat_G(b):
    sid = d.state()["dispatcher"]
    assert wait_idle(sid, timeout=90)
    c, G = open_graph(b, sid)
    G.mouse.move(1000, 640)
    r = R.Recorder(G, "g07")
    r.start()
    G.wait_for_timeout(500)
    sl = G.locator("#g-slider").bounding_box()
    y = sl["y"] + sl["height"] / 2
    glide(G, sl["x"] + 4, y, 25)
    G.mouse.down()
    for i in range(1, 16):
        G.mouse.move(sl["x"] + 4 + (sl["width"] * 0.35) * i / 15, y)
        G.wait_for_timeout(20)
    G.mouse.up()
    G.wait_for_timeout(700)
    pb = G.locator("#g-play").bounding_box()
    glide(G, pb["x"] + pb["width"] / 2, pb["y"] + pb["height"] / 2, 20)
    G.mouse.click(pb["x"] + pb["width"] / 2, pb["y"] + pb["height"] / 2)
    r.mark("play")
    G.wait_for_timeout(3200)
    lb = G.locator("#g-live").bounding_box()
    glide(G, lb["x"] + lb["width"] / 2, lb["y"] + lb["height"] / 2, 20)
    G.mouse.click(lb["x"] + lb["width"] / 2, lb["y"] + lb["height"] / 2)
    G.wait_for_timeout(900)
    node = G.locator('svg#gsvg g.node[data-node*="checker"]')
    node = node.first if node.count() else G.locator("svg#gsvg g.node").first
    nb = node.bounding_box()
    nx, ny = nb["x"] + nb["width"] / 2, nb["y"] + nb["height"] / 2
    glide(G, nx, ny, 22)
    G.mouse.down()
    for i in range(1, 21):
        G.mouse.move(nx - 150 * i / 20, ny + 90 * i / 20)
        G.wait_for_timeout(20)
    G.mouse.up()
    G.wait_for_timeout(1600)
    r.stop()
    note(beat="G", marks={k: round(v - r.marks["start"], 2) for k, v in r.marks.items()}, node=nb)
    r.encode(OUT / "07_graph_full.mp4")
    finish("07_graph_full.mp4")
    r.cleanup(); c.close()


# ---------------- H: 08 public repo page + eval screenshot (logged-out, no DSH) ----------------
REPO_URL = "https://github.com/star-chase/dsh-ensemble"
SCROLL_JS = """async ([to, ms, off]) => { const from = window.scrollY; const t0 = performance.now();
  const target = () => { if (typeof to === 'number') return to; const h = [...document.querySelectorAll('article.markdown-body h2')].find((e) => e.textContent.trim().startsWith(to)); return h.getBoundingClientRect().top + window.scrollY + off };
  const ease = (x) => x < .5 ? 4*x*x*x : 1 - Math.pow(-2*x + 2, 3) / 2;
  await new Promise((res) => { const step = (now) => { const k = Math.min(1, (now - t0) / ms); window.scrollTo(0, from + (target() - from) * ease(k)); k < 1 ? requestAnimationFrame(step) : res() }; requestAnimationFrame(step) }) }"""


def beat_H(b):
    c = R.new_context(b, locale="zh-CN")
    c.add_init_script(R.CURSOR_JS)
    P = c.new_page()
    P.goto(REPO_URL, wait_until="domcontentloaded")
    P.wait_for_selector("article.markdown-body h2", timeout=30000)
    P.wait_for_timeout(2500)
    for _ in range(3):  # lay out and raster the whole README once so the recorded scroll has no blank tiles or layout shifts
        P.evaluate("async () => { for (let y = 0; y < document.body.scrollHeight; y += 500) { window.scrollTo(0, y); await new Promise((r) => setTimeout(r, 60)) } }")
    P.evaluate("() => window.scrollTo(0, 0)")
    P.wait_for_timeout(2000)
    y = P.evaluate("""() => { const h = [...document.querySelectorAll('article.markdown-body h2')].find((e) => e.textContent.trim().startsWith('评测')); return h.getBoundingClientRect().top + window.scrollY }""")
    P.mouse.move(1150, 650)
    r = R.Recorder(P, "h08", dsf=1.5)
    r.start()
    P.wait_for_timeout(1800)
    P.evaluate(SCROLL_JS, [700, 2200, 0])
    P.wait_for_timeout(300)
    P.evaluate(SCROLL_JS, ["评测", 3800, -420])
    r.mark("eval")
    P.wait_for_timeout(500)
    P.evaluate(SCROLL_JS, ["评测", 3000, -70])
    P.wait_for_timeout(1500)
    r.stop()
    note(dbg=P.evaluate("() => { const h = [...document.querySelectorAll('article.markdown-body h2')].filter((e) => e.textContent.includes('评测')).map((e) => [e.textContent.trim().slice(0, 20), Math.round(e.getBoundingClientRect().top)]); return { y: scrollY, h } }"))
    note(beat="H", marks={k: round(v - r.marks["start"], 2) for k, v in r.marks.items()})
    r.encode(OUT / "08_repo_full.mp4")
    finish("08_repo_full.mp4")
    r.cleanup()
    if os.environ.get("EVAL_SHOT", "1") == "0":
        c.close(); return
    # eval numbers (run 10, real deepseek-flash) from eval/REPORT.md on GitHub
    P.goto(REPO_URL + "/blob/main/eval/REPORT.md", wait_until="domcontentloaded")
    P.wait_for_selector("article.markdown-body h2, .markdown-body h2", timeout=30000)
    P.wait_for_timeout(2000)
    box = P.evaluate("""() => { const body = document.querySelector('article.markdown-body') || document.querySelector('.markdown-body');
      const hs = [...body.querySelectorAll('h2')]; const agg = hs.find((e) => e.textContent.includes('Aggregates')); const next = hs[hs.indexOf(agg) + 1];
      const a = body.getBoundingClientRect(), t = agg.getBoundingClientRect(), n = next.getBoundingClientRect();
      return { x: a.left - 8 + window.scrollX, y: t.top - 14 + window.scrollY, width: a.width + 16, height: n.top - t.top + 4 } }""")
    P.screenshot(path=str(OUT / "08_eval.png"), clip=box, full_page=True)
    note(shot="08_eval.png", clip=box)
    c.close()


# ---------------- E: 05 verify (separate fresh instance: run ./fresh.sh first) ----------------
FIX_TASK = {"team": "shop", "role": "fixer", "goal": "修复 apply_discount：percent 按百分数处理（10 表示 10%）",
            "prompt": "修复 calc.py 里 apply_discount 的 bug：percent 是百分数（10 表示 10%），现在被当成小数。只改 calc.py。",
            "brief": {"owns": ["calc.py"], "done": "apply_discount(100, 10) == 90"}}


def beat_E(b):
    sid = d.state()["dispatcher"]
    assert wait_idle(sid)
    ct, T = ctx_page(b)
    T.goto(BOARD + "#/team/shop")
    T.wait_for_selector(".mrow img[data-avatar]", timeout=15000)
    T.wait_for_timeout(800)
    T.evaluate("() => window.scrollTo(0, 165)")
    cg, G = open_graph(b, sid)
    T.mouse.move(1180, 680); G.mouse.move(1180, 680)
    rT, rG = R.Recorder(T, "t05"), R.Recorder(G, "g05")
    rT.start(); rG.start()
    T.wait_for_timeout(1200)
    t0 = rT.mark("create")
    st, res = d.dispatch("create", actor=sid, sourceSessionId=sid, **FIX_TASK)
    tid = (res.get("task") or {}).get("id") or res.get("id")
    assert tid, res
    passed = None
    for _ in range(240):
        x = next((y for y in tasks(sid) if y.get("id") == tid), None)
        if x and (x.get("verification") or {}).get("status") == "passed":
            passed = rT.mark("passed")
            break
        rT.tick(); rG.tick()
        T.wait_for_timeout(500)
    assert passed, "verification never passed"
    T.wait_for_timeout(4600)  # let the 4s team-page redraw show the final state
    rT.stop(); rG.stop()
    real = rT.marks["stop"] - (t0 - 0.8)
    speed = 1.0 if real <= 18 else round(real / 15, 2)
    name = "05_verify_full.mp4" if speed == 1.0 else f"05_verify_full_compressed-{speed:g}x.mp4"
    note(beat="E", real_seconds=round(real, 2), speed=speed, marks={k: round(v - rT.marks["start"], 2) for k, v in rT.marks.items()}, verification=x.get("verification"))
    rT.encode(OUT / name, t_from=t0 - 0.8, speed=speed)
    rG.encode(OUT / "work" / "05_verify_graph_alt.mp4", t_from=t0 - 0.8, speed=speed)
    finish(name, f"real {real:.1f}s, speed {speed}x")
    rT.cleanup(); rG.cleanup(); ct.close(); cg.close()


def populate(b):
    """No recording: run the 01 conversation through the API so the graph has every member (used on the E instance)."""
    sid = d.state()["dispatcher"]
    assert wait_idle(sid)
    d.dispatch("prompt", sessionId=sid, text="calc.py 的折扣算错了，帮我修一下，顺便补测试、更新 README")
    time.sleep(4); assert wait_idle(sid)
    d.dispatch("prompt", sessionId=sid, text="对，按百分数，10 就是 10%")
    time.sleep(6); assert wait_idle(sid, timeout=120)
    for _ in range(120):
        if all(x.get("status") not in ("running", "queued", "verifying") for x in tasks(sid)):
            break
        time.sleep(1)
    time.sleep(3); assert wait_idle(sid, timeout=120)


BEATS = {"P": populate, "E": beat_E, "H": beat_H, "F": beat_F, "G": beat_G, "D": beat_D, "A": beat_A, "C": beat_C, "C2": lambda b: beat_C(b, viewer_only=True)}

if __name__ == "__main__":
    if sys.argv[1:] == ["H"]:  # public GitHub page: no DSH needed; dsf 1.5 = native 1920x1080 and fast enough to raster a long README
        with sync_playwright() as p:
            b = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox", "--force-device-scale-factor=1.5", "--hide-scrollbars"])
            beat_H(b)
            b.close()
        sys.exit(0)
    assert d.pair(), "pairing failed"
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=R.CHROME_ARGS)
        for k in sys.argv[1:]:
            BEATS[k](b)
        b.close()
