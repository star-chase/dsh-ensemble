"""Fresh demo state: reset the demo repo, create the dispatcher session and the demo-shop team.
Writes the dispatcher session id to $DSH_HOME/demo-state.json (no secrets)."""
import json, subprocess, sys, pathlib
sys.path.insert(0, str(pathlib.Path(__file__).parent))
import demo_lib as d

subprocess.run([str(pathlib.Path(__file__).parent / "make-repo.sh")], check=True, stdout=subprocess.DEVNULL)
assert d.pair(), "pairing failed"
st, fr = d.dispatch("create_front", cwd=d.REPO)
sid = (fr.get("created") or {}).get("sessionId")
assert sid, fr
W = {"preset": "dispatch-worker", "provider": "demo-mock", "model": "mock-worker", "maxConcurrent": 2, "lifecycle": "ephemeral", "mode": "write"}
members = [
    {**W, "role": "fixer", "description": "修 bug，改业务代码", "avatar": "violin"},
    {**W, "role": "tester", "description": "写和跑测试", "avatar": "cello", "writeGlobs": ["test_*.py"]},
    {**W, "role": "docs", "description": "维护 README 和文档", "avatar": "flute", "writeGlobs": ["**/*.md"]},
    {**W, "role": "checker", "description": "只读验收：看改动、跑测试（另一个模型）", "avatar": "tuning-fork", "kind": "verifier", "mode": "readonly", "model": "mock-verifier"},
]
st, ct = d.dispatch("team_create", id="shop", name="demo-shop", description="demo-shop 的修复小队：写手、测试、文档和一名只读验收", project=d.REPO, members=members, managedBy=sid)
assert ct.get("ok"), ct
d.dispatch("prompt", sessionId=sid, text="你好，我们开始吧")
import time
d.wait_until(lambda: any(e.get("type") == "turn/end" for e in (d.dispatch("session_view", sessionId=sid, since=0)[1].get("events") or [])), timeout=30)
time.sleep(1.5)
(pathlib.Path(d.DSH_HOME) / "demo-state.json").write_text(json.dumps({"dispatcher": sid, "team": "shop"}))
print("seeded team shop; dispatcher", sid[:16] + "…")
