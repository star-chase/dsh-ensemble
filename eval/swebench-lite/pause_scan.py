#!/usr/bin/env python3
"""Find idle gaps in each run's session event streams. A single tool call is capped at 600 s by swebtest and model
calls take seconds, so a gap > 15 min inside a run means the machine/process was not running (VM pause), not agent work.
Usage: pause_scan.py <dsh-home>  -> results/pause_scan.json"""
import json, os, subprocess, sys
from datetime import datetime
from zoneinfo import ZoneInfo
from pathlib import Path
HERE = Path(__file__).resolve().parent
home = Path(sys.argv[1]); sess_root = home / "sessions"
idx = {}
for d in sess_root.glob("*/session-*"):
    idx[d.name] = d
out = {}
for p in sorted((HERE / os.environ.get("SWEB_RESULTS_DIR", "results") / "runs").glob("*/*.json")):
    r = json.loads(p.read_text())
    times = []
    for sid in r["sessions"]:
        d = idx.get(sid)
        if not d:
            continue
        z = subprocess.run(["zstd", "-dc", "--", str(d / "session.v4.jsonl.zstd")], capture_output=True, text=True).stdout
        for l in z.splitlines():
            try:
                e = json.loads(l)
            except Exception:
                continue
            if e.get("time"):
                times.append(e["time"] / 1000)
    tz = ZoneInfo("Asia/Shanghai")
    ts = lambda x: datetime.strptime(x.replace(" Asia/Shanghai", ""), "%Y-%m-%d %H:%M:%S").replace(tzinfo=tz).timestamp()
    t0, t1 = ts(r["started_at"]), ts(r["finished_at"])
    times = [t for t in times if t0 - 5 <= t <= t1 + 5]
    times = sorted(times + [t0, t1])   # window edges count, so a freeze before the first/after the last event shows up
    gaps = [(b - a, a) for a, b in zip(times, times[1:])]
    mx = max(gaps) if gaps else (0, 0)
    paused = sum(g for g, _ in gaps if g > 900)
    out[f"{r['group']}/{r['instance_id']}"] = {"wall_s": r["wall_s"], "max_gap_s": round(mx[0]), "paused_s_over_15min": round(paused),
                                                "wall_minus_paused_s": round(r["wall_s"] - paused), "status": r["status"]}
(HERE / os.environ.get("SWEB_RESULTS_DIR", "results") / "pause_scan.json").write_text(json.dumps(out, indent=1))
for k, v in out.items():
    if v["max_gap_s"] > 600:
        print(k, v)
