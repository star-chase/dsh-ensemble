"""Helpers for recording the dsh-ensemble demo footage (mock model only, loopback only).

Secrets: the DSH web token and the board pairing code are read from the demo DSH log
and kept in memory only; nothing here prints them.
"""
import json, os, re, time, urllib.request, urllib.error, pathlib

DEMO_HOME = os.environ.get("DEMO_HOME", "/home/dev")
DSH_HOME = os.environ.get("DEMO_DSH_HOME", str(pathlib.Path(__file__).resolve().parents[2] / "demo-video-state" / "dsh-home"))
PORT = int(os.environ.get("DEMO_PORT", "3095"))
MOCK_PORT = int(os.environ.get("DEMO_MOCK_PORT", "3096"))
assert PORT != 3083 and MOCK_PORT != 3083
BASE = f"http://127.0.0.1:{PORT}"
API = BASE + "/dispatch-board/api"
REPO = DEMO_HOME + "/demo-repo"
_LOG = pathlib.Path(DSH_HOME) / "logs" / "dsh.log"
TOKEN = None      # board user token (memory only)
WEB_TOKEN = None  # DSH web shell token (memory only)


def _scan_log():
    txt = _LOG.read_text(errors="replace") if _LOG.exists() else ""
    pair = re.findall(r"pair=([A-Za-z0-9_-]+)", txt)
    web = re.findall(r"\?token=([A-Za-z0-9_-]+)", txt)
    return (pair[-1] if pair else None), (web[-1] if web else None)


def http(method, url, body=None, timeout=45, token="default"):
    data = None if body is None else json.dumps(body).encode()
    req = urllib.request.Request(url if url.startswith("http") else API + url, data=data, method=method)
    if body is not None:
        req.add_header("content-type", "application/json")
    tok = TOKEN if token == "default" else token
    if tok:
        req.add_header("X-Board-User-Token", tok)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            raw = r.read().decode()
            return r.status, (json.loads(raw) if raw else {})
    except urllib.error.HTTPError as e:
        raw = e.read().decode() if e.fp else ""
        try:
            return e.code, json.loads(raw)
        except Exception:
            return e.code, {"error": raw[:200]}


_TOKFILE = pathlib.Path(DSH_HOME) / ".demo-board-token"  # 0600, outside the repo, never printed


def pair():
    global TOKEN, WEB_TOKEN
    code, WEB_TOKEN = _scan_log()
    if TOKEN:
        return True
    if _TOKFILE.exists() and _TOKFILE.stat().st_mtime > _LOG.stat().st_mtime - 5:
        TOKEN = _TOKFILE.read_text().strip()
        if http("GET", "/teams")[0] == 200:
            return True
    st, d = http("POST", "/pair", {"code": code}, token=None)
    TOKEN = d.get("token")
    if TOKEN:
        _TOKFILE.write_text(TOKEN)
        os.chmod(_TOKFILE, 0o600)
    return bool(TOKEN)


def dispatch(action, **body):
    return http("POST", "/test/dispatch", {"action": action, **body})


def wait_until(fn, timeout=40, interval=0.3):
    end = time.time() + timeout
    while time.time() < end:
        v = fn()
        if v:
            return v
        time.sleep(interval)
    return None


def cookies():
    return [{"name": "dsh_board_user", "value": TOKEN, "domain": "127.0.0.1", "path": "/dispatch-board"}]


def shell_url(path="/"):
    sep = "&" if "?" in path else "?"
    return BASE + path + (f"{sep}token={WEB_TOKEN}" if WEB_TOKEN else "")


def open_shell(pg, sid):
    pg.goto(shell_url("/"))
    pg.wait_for_timeout(2500)
    try:
        pg.get_by_role("button", name="Continue").click(timeout=1500)
        pg.wait_for_timeout(600)
    except Exception:
        pass
    row = pg.locator(f'[data-row-key="session:{sid}"]')
    if not row.count():
        try:
            pg.get_by_text("Ungrouped").first.click(timeout=2000)
            pg.wait_for_timeout(600)
        except Exception:
            pass
    row.click()
    pg.wait_for_timeout(2000)


def state():
    return json.loads((pathlib.Path(DSH_HOME) / "demo-state.json").read_text())
