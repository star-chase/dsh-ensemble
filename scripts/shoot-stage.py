#!/usr/bin/env python3
"""Screenshots, a short screen recording and a frame-rate probe of the orchestra stage (isolated sidebar instance).

  SB_ROOT=... DEMO_DSH_HOME=$SB_ROOT/home DEMO_PORT=3175 DEMO_MOCK_PORT=3176 \
    python3 scripts/shoot-stage.py OUTDIR [--lang zh|en] [--prefix after] [--no-video]

Needs a fresh populated instance (scripts/sidebar-up.sh + demo/seed.py + populate): it adds members up to 12.
Writes <prefix>-1-overview.png, -2-mid-replay.png, -3-12-members.png, -4-hover.png, -5-reduced-motion.png,
<prefix>-stage.webm/.mp4 (< 15 s) and <prefix>-fps.json. Never prints the web token.
"""
import sys, re, json, time, pathlib, argparse, subprocess
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "demo"))
import demo_lib as d
from playwright.sync_api import sync_playwright

ap = argparse.ArgumentParser(); ap.add_argument("out"); ap.add_argument("--lang", default="zh"); ap.add_argument("--prefix", default="stage"); ap.add_argument("--no-video", action="store_true")
a = ap.parse_args(); OUT = pathlib.Path(a.out); OUT.mkdir(parents=True, exist_ok=True)
assert d.PORT not in (3083, 3075, 3076, 3085, 3086, 3088, 3095, 3096), "reserved port"
d.pair(); sid = d.state()["dispatcher"]
LOC = "zh-CN" if a.lang == "zh" else "en-US"
W = {"preset": "dispatch-worker", "provider": "demo-mock", "model": "mock-worker", "maxConcurrent": 1, "lifecycle": "ephemeral", "mode": "readonly"}
tab_re = re.compile("^(合奏|Ensemble)")

def open_graph(pg):
    pg.goto(d.shell_url("/")); pg.wait_for_timeout(4000)
    try: pg.get_by_role("button", name=re.compile("^(Continue|继续)$")).click(timeout=1500); pg.wait_for_timeout(500)
    except Exception: pass
    row = pg.locator(f'[data-row-key="session:{sid}"]')
    if not row.count():
        for label in ("Ungrouped", "未分组", "-"):
            if row.count(): break
            try: pg.get_by_text(label, exact=True).first.click(timeout=1500); pg.wait_for_timeout(500)
            except Exception: pass
    row.first.click(); pg.wait_for_timeout(1500)
    pg.get_by_role("tab", name=tab_re).first.click(); pg.wait_for_selector("[data-ensemble-view]", timeout=20000)
    pg.locator('[data-sw-tab="graph"]').click(); pg.wait_for_selector('[data-sw="stage"]', timeout=10000); pg.wait_for_timeout(900)

def fire(pg, name): pg.get_by_role("button", name=name).dispatch_event("click")
def wrapper(pg): return pg.locator('[data-sw="playbar"]').locator("xpath=..")
def shot(pg, name):
    pg.evaluate("window.scrollTo(0,0); document.querySelector('[data-sw=\"playbar\"]').scrollIntoView({block:'start'})"); pg.wait_for_timeout(250)
    wrapper(pg).screenshot(path=str(OUT / f"{a.prefix}-{name}.png"))

def set_lang(pg):
    pg.evaluate(f"localStorage.setItem('dsh-ensemble:lang','{a.lang}')")

with sync_playwright() as p:
    b = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
    mk = lambda **kw: b.new_context(viewport={"width": 1440, "height": 1250}, locale=LOC, **kw)
    # 1 overview (everything done) + 2 mid replay + 4 hover
    ctx = mk(); pg = ctx.new_page(); pg.goto(d.shell_url("/")); set_lang(pg)
    open_graph(pg)
    shot(pg, "1-overview")
    bar_total = int(re.search(r"/\s*(\d+)", pg.locator('[data-sw="playbar"]').inner_text()).group(1))
    fire(pg, "⏮"); pg.wait_for_timeout(300)
    for _ in range(min(14, bar_total // 2)): fire(pg, "▶|"); pg.wait_for_timeout(70)
    pg.wait_for_timeout(260); shot(pg, "2-mid-replay")
    fire(pg, "● 实时" if a.lang == "zh" else "● Live"); pg.wait_for_timeout(500)
    seat = pg.locator('[data-seat="checker"]').first
    seat.scroll_into_view_if_needed(); box = seat.bounding_box()
    pg.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2); pg.wait_for_timeout(700)
    shot(pg, "4-hover")
    ctx.close()
    # 3: 12 members
    for i in range(12):
        st, r = d.dispatch("member_add", actor=sid, teamId="shop", member={**W, "role": f"extra{i+1}", "description": "bench"}, reason="shoot")
        if not (isinstance(r, dict) and r.get("ok")): break
    ctx = mk(); pg = ctx.new_page(); pg.goto(d.shell_url("/")); set_lang(pg)
    open_graph(pg); pg.wait_for_timeout(600)
    n_seats = pg.locator("[data-seat]").count()
    shot(pg, "3-12-members")
    # frame-rate probe: replay at 8x with all members seated
    pg.evaluate("""() => { window.__fps = { t: [], on: true }; const f = (n) => { if (!window.__fps.on) return; window.__fps.t.push(n); requestAnimationFrame(f) }; requestAnimationFrame(f) }""")
    bar = pg.locator('[data-sw="playbar"]'); bar.locator("select").nth(1).select_option("8")
    fire(pg, "⏮"); pg.wait_for_timeout(200); pg.get_by_role("button", name="▶", exact=True).dispatch_event("click"); pg.wait_for_timeout(5000)
    res = pg.evaluate("() => { window.__fps.on = false; const t = window.__fps.t; const dt = t.slice(1).map((x, i) => x - t[i]).sort((a, b) => a - b); return { frames: t.length, seconds: (t[t.length-1]-t[0])/1000, avgFps: (t.length-1)/((t[t.length-1]-t[0])/1000), p50ms: dt[Math.floor(dt.length*.5)], p95ms: dt[Math.floor(dt.length*.95)], maxms: dt[dt.length-1], nodes: document.querySelector('[data-sw=\"stage\"]').querySelectorAll('*').length } }")
    res["seats"] = n_seats; res["note"] = "headless Chrome, software rendering; relative numbers only"
    json.dump(res, open(OUT / f"{a.prefix}-fps.json", "w"), indent=1); print("fps", json.dumps(res))
    ctx.close()
    # 5 reduced motion
    ctx = b.new_context(viewport={"width": 1440, "height": 1250}, locale=LOC, reduced_motion="reduce"); pg = ctx.new_page(); pg.goto(d.shell_url("/")); set_lang(pg)
    open_graph(pg); fire(pg, "⏮"); pg.wait_for_timeout(200)
    for _ in range(12): fire(pg, "▶|"); pg.wait_for_timeout(60)
    pg.wait_for_timeout(500); shot(pg, "5-reduced-motion"); ctx.close()
    # video (<15 s)
    if not a.no_video:
        vd = OUT / f"{a.prefix}-video-tmp"; vd.mkdir(exist_ok=True)
        t_ctx = time.time()
        ctx = b.new_context(viewport={"width": 1280, "height": 860}, locale=LOC, record_video_dir=str(vd), record_video_size={"width": 1280, "height": 860}); pg = ctx.new_page(); pg.goto(d.shell_url("/")); set_lang(pg)
        open_graph(pg)
        pg.evaluate("window.scrollTo(0,0); document.querySelector('[data-sw=\"playbar\"]').scrollIntoView({block:'start'})"); pg.wait_for_timeout(900)
        t_ready = time.time() - t_ctx  # everything before this is DSH loading: cut it from the clip
        fire(pg, "⏮"); pg.wait_for_timeout(300)
        pg.locator('[data-sw="playbar"]').locator("select").nth(1).select_option("2")
        pg.get_by_role("button", name="▶", exact=True).dispatch_event("click"); pg.wait_for_timeout(5200)
        for k in ("fixer", "checker", "docs"):
            s = pg.locator(f'[data-seat="{k}"]').first
            try:
                bx = s.bounding_box(); pg.mouse.move(bx["x"] + bx["width"] / 2, bx["y"] + bx["height"] / 2, steps=8); pg.wait_for_timeout(1000)
            except Exception: pass
        pg.mouse.move(700, 120); pg.wait_for_timeout(600)
        v = pg.video; ctx.close(); src = pathlib.Path(v.path())
        dst = OUT / f"{a.prefix}-stage.webm"; src.replace(dst)
        subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-ss", f"{max(0.0, t_ready - 0.4):.2f}", "-t", "14", "-i", str(dst), "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "26", str(OUT / f"{a.prefix}-stage.mp4")], check=False)
        try: vd.rmdir()
        except Exception: pass
        dur = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(OUT / f"{a.prefix}-stage.mp4")], capture_output=True, text=True).stdout.strip()
        print("video seconds", dur)
    b.close()
print("done")
