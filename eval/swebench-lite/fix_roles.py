#!/usr/bin/env python3
"""One-off fix for the pilot records written before the role-labelling fix (commit after 782be7d):
the dispatcher/owner session had been relabelled as a member, so the per-role split (not the total)
was wrong. Re-label sessions from the run's own dispatcher/owner id and the board DB's task rows,
then recompute the per-role usage. Totals are unchanged."""
import json, sqlite3, sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent))
import run_swebench as R

db = sqlite3.connect(sys.argv[1])
ws = {}
for tid, role, wsid, data in db.execute("select id, role, worker_session_id, data from tasks"):
    d = json.loads(data) if data else {}
    for s in [wsid] + [d.get("executionId")]:
        if s:
            ws[s] = "verifier" if (d.get("kind") == "verify" or role == "verifier") else "fixer"
for p in sorted((R.RESULTS / "runs").glob("*/*.json")):
    r = json.loads(p.read_text())
    actor = r.get("dispatcher_session") or r.get("owner_session")
    for sid, v in r["sessions"].items():
        if not v.get("ok"):
            continue
        v["role"] = ("dispatcher" if r["group"] == "A" else "owner_stub") if sid == actor else ws.get(sid, v["role"])
    def agg(pred):
        u = R.sum_rows([]); turns = calls = 0
        for v in r["sessions"].values():
            if v.get("ok") and pred(v["role"]):
                for k in ("miss", "hit", "out", "calls"):
                    u[k] += v["usage"][k]
                turns += v["turns"]; calls += v["tool_calls"]
        u["usd"] = round(R.usd(u, r["price_tier"]), 6); u["usd_peak_list"] = round(R.usd(u, "peak"), 6)
        u["turns"] = turns; u["tool_calls"] = calls
        return u
    r["usage"] = {"total": agg(lambda x: x != "owner_stub"), "dispatcher": agg(lambda x: x == "dispatcher"),
                  "fixer": agg(lambda x: x in ("fixer", "worker")), "verifier": agg(lambda x: x == "verifier")}
    r.setdefault("notes", []).append("per-role usage split re-labelled by fix_roles.py (totals unchanged)")
    p.write_text(json.dumps(r, ensure_ascii=False, indent=1))
    print(p.name, r["group"], {k: (v["miss"], v["hit"], v["out"], v["calls"]) for k, v in r["usage"].items()})
