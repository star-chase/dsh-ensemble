#!/usr/bin/env python3
"""Screenshot the team-management page (headless chromium via playwright).

usage: screenshot_teams.py BASE OUTDIR TEAM_ID [MEMBER_ROLE]
Only talks to the loopback test DSH it is given. Writes OUTDIR/{teams-list,team-create,team-detail,member-form,team-draft}.png
"""
import os
import pathlib
import sys

from playwright.sync_api import sync_playwright

base, outdir, team_id = sys.argv[1], pathlib.Path(sys.argv[2]), sys.argv[3]
role = sys.argv[4] if len(sys.argv) > 4 else None
assert base.startswith("http://127.0.0.1:") and not base.endswith(":3083"), base
outdir.mkdir(parents=True, exist_ok=True)
session = os.environ.get("BOARD_SESSION", "")  # the page is per session: ?session=<dispatcher or member session id>
root = base + "/dispatch-board/ui/teams" + ("?session=" + session if session else "")

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
    page = browser.new_page(viewport={"width": 1180, "height": 860}, device_scale_factor=1)
    pair = os.environ.get("BOARD_PAIR_CODE")  # one-time code from POST /api/pair/new; the cookie it sets is the user identity
    if pair:
        page.goto(base + "/dispatch-board/ui/teams?pair=" + pair)
        page.wait_for_timeout(500)

    def shot(hash_, name, ready, full=True, before=None):
        page.goto(root + "#" + hash_)
        page.wait_for_selector(ready, timeout=60000)  # slow boards (many tasks) render late
        page.wait_for_timeout(400)
        if before:
            before()
        page.wait_for_timeout(250)
        page.screenshot(path=str(outdir / f"{name}.png"), full_page=full)
        print("wrote", outdir / f"{name}.png")

    shot("/", "teams-list", ".grid")  # includes a pending draft card when one exists

    def fill_create():
        page.fill("#f-name", "文档小队")
        page.click("#f-auto")
    shot("/new", "team-create", "#f-name", before=fill_create)
    shot(f"/team/{team_id}", "team-detail", "#del-team")
    if role:
        shot(f"/team/{team_id}/member/{role}", "member-form", "#m-save")
    shot(f"/team/{team_id}/member/new", "member-new", "#m-save")
    browser.close()
