"""Screenshots of the right-sidebar Ensemble page (README / docs). Run against the isolated sidebar instance
(see scripts/sidebar-up.sh, demo/seed.py, demo/record.py P); never prints the web token.
  usage: python3 scripts/shoot-sidebar.py OUTDIR
Writes sidebar-<width>-<overview|members|graph>-zh.png (viewports sized so the sidebar is ~400 px / ~560 px wide),
sidebar-400-graph-en.png and tab-and-sidebar-zh.png."""
import sys, re, pathlib
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent / "demo"))
import demo_lib as d
from playwright.sync_api import sync_playwright

OUT = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else "shots"); OUT.mkdir(parents=True, exist_ok=True)
d.pair(); sid = d.state()["dispatcher"]

def set_lang(page, target):
    page.get_by_role("button", name=re.compile("^(账号菜单|Account menu)$")).click(); page.wait_for_timeout(500)
    page.get_by_text(re.compile("^(设置|Settings)$"), exact=False).first.click(); page.wait_for_timeout(900)
    cur = "中文" if target == "en" else "English"
    page.get_by_role("dialog").get_by_role("button", name=cur, exact=True).first.click(); page.wait_for_timeout(500)
    page.get_by_text("English" if target == "en" else "中文", exact=True).first.click(); page.wait_for_timeout(1200)
    dlg = page.get_by_role("dialog")
    try: dlg.get_by_role("button", name=re.compile("^(关闭|Close)$")).first.click(timeout=3000)
    except Exception: page.keyboard.press("Escape")
    page.wait_for_timeout(600)
    if dlg.count(): page.keyboard.press("Escape"); page.wait_for_timeout(600)

def open_page(pg, width, height=1000, tab=False):
    pg.set_viewport_size({"width": width, "height": height})
    pg.goto(d.shell_url("/")); pg.wait_for_timeout(3500)
    try: pg.get_by_role("button", name=re.compile("^(Continue|继续)$")).click(timeout=1500)
    except Exception: pass
    try: pg.get_by_role("button", name=re.compile("展开侧边栏|打开侧边栏|Open sidebar|Expand sidebar")).first.click(timeout=2000); pg.wait_for_timeout(700)
    except Exception: pass
    row = pg.locator(f'[data-row-key="session:{sid}"]')
    for label in ("Ungrouped", "未分组", "-"):
        if row.count(): break
        try: pg.get_by_text(label, exact=True).first.click(timeout=1500); pg.wait_for_timeout(500)
        except Exception: pass
    row.first.click(); pg.wait_for_timeout(1800)
    if tab:
        pg.get_by_role("tab", name=re.compile("^合奏|^Ensemble")).first.click(); pg.wait_for_selector('[data-ensemble-view="session"] .sw-tabs', timeout=20000)
    vis = '[data-ensemble-view="sidebar"] .sw-tabs:visible'
    if not pg.locator(vis).count():
        try: pg.get_by_role("button", name=re.compile("^(打开右侧边栏|Open right sidebar)$")).first.click(timeout=2500); pg.wait_for_timeout(900)
        except Exception: pass
        if not pg.locator(vis).count():
            pg.get_by_text(re.compile("这个会话的完整合奏视图|The full Ensemble view of this session")).first.click(timeout=8000)
    pg.wait_for_selector('[data-ensemble-view="sidebar"] .sw-tabs', timeout=15000); pg.wait_for_timeout(1500)
    return pg.locator('[data-ensemble-view="sidebar"]')

with sync_playwright() as p:
    b = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
    pg = b.new_context(locale="zh-CN").new_page()
    for width in (900, 1250):
        side = open_page(pg, width)
        w = int(side.get_attribute("data-width") or 0)
        print("viewport", width, "-> sidebar", w, "px")
        for sub in ("overview", "members", "graph"):
            side.locator(f'[data-sw-tab="{sub}"]').click(); pg.wait_for_timeout(1500)
            pg.screenshot(path=str(OUT / f"sidebar-{400 if width == 900 else 560}-{sub}-zh.png"))
    side = open_page(pg, 1500, tab=True)
    print("tab + sidebar: sidebar", side.get_attribute("data-width"), "px")
    pg.wait_for_timeout(500)
    pg.screenshot(path=str(OUT / "tab-and-sidebar-zh.png"))
    set_lang(pg, "en")
    side = open_page(pg, 900)
    side.locator('[data-sw-tab="graph"]').click(); pg.wait_for_timeout(1500)
    pg.screenshot(path=str(OUT / "sidebar-400-graph-en.png"))
    set_lang(pg, "zh")
    b.close()
