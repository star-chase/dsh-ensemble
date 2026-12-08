#!/usr/bin/env python3
"""Round-2 incremental grader + heartbeat.
Every ~3 min: grade finished runs with the official harness (evaluate.py, --max-workers 1, serial) and append one line per newly
graded run (resolved or not) and a heartbeat (done counts, spent) to PROGRESS-r2.md. Stops when the flag file exists.
Usage: r2_grader.py <flag-file>"""
import json, os, subprocess, sys, time
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo
HERE = Path(__file__).resolve().parent
RES = HERE / os.environ.get("SWEB_RESULTS_DIR", "results-r2")
PROG = HERE / os.environ.get("SWEB_PROGRESS_FILE", "PROGRESS-r2.md")
PY = os.environ.get("SWEB_PY", str(HERE.parents[2] / "swebench-venv" / ".venv" / "bin" / "python"))
flag = Path(sys.argv[1])
TZ = ZoneInfo("Asia/Shanghai")
last_hb = 0.0

def now(): return datetime.now(TZ).strftime("%Y-%m-%d %H:%M:%S") + " Asia/Shanghai"
def log(line):
    with open(PROG, "a") as f: f.write(f"- {now()} {line}\n")
def runs():
    out = {}
    for p in sorted((RES / "runs").glob("*/*.json")):
        try: r = json.loads(p.read_text())
        except Exception: continue
        out[f"{r['group']}/{r['instance_id']}"] = r
    return out
def grades():
    try: return json.loads((RES / "grades.json").read_text())
    except Exception: return {}

while True:
    stop = flag.exists()
    rs, gr = runs(), grades()
    todo = [k for k in rs if k not in gr]
    if todo and not stop:
        log(f"[grader] grading {len(todo)} finished run(s) with the official harness: {', '.join(todo)}")
        subprocess.run([PY, str(HERE / "evaluate.py"), "--results", RES.name, "--max-workers", "1"],
                       stdout=open(Path(os.environ.get("SWEB_WORK", str(RES.parent))) / "r2-grader-evaluate.log", "a"), stderr=subprocess.STDOUT)
        gr = grades()
        for k in todo:
            g = gr.get(k)
            r = rs[k]
            if g is None:
                log(f"[grader] {k}: not graded (see r2-grader-evaluate.log)")
                continue
            u = r["usage"]["total"]
            log(f"[graded] {k} resolved={g.get('resolved')} status={r['status']} wall={r['wall_s']}s ${u['usd_peak_list']:.4f} peak (${u['usd']:.4f} actual) patch_lines={r['patch_lines']}"
                + (" EMPTY_PATCH" if g.get('empty_patch') else "") + (f" harness_error={g.get('error')}" if g.get('error') else ""))
    if time.time() - last_hb > 1800 or stop:
        last_hb = time.time()
        spent = sum(r["usage"]["total"]["usd_peak_list"] for r in rs.values())
        inflight = 0.0
        for g_ in ("A", "B"):
            try: inflight += float(json.loads((RES / f"inflight_{g_}.json").read_text()).get("usd") or 0)
            except Exception: pass
        nA = sum(k.startswith("A/") for k in rs); nB = sum(k.startswith("B/") for k in rs)
        res = {g_: sum(1 for k, v in gr.items() if k.startswith(g_ + "/") and v.get("resolved")) for g_ in ("A", "B")}
        log(f"[heartbeat] finished A {nA}/20, B {nB}/20; graded resolved so far A {res['A']}, B {res['B']}; "
            f"spent (finished runs, standard price) ${spent:.3f}; in-flight ${inflight:.3f}; cumulative incl. in-flight ${spent + inflight:.3f} / cap $5.00")
    if stop:
        break
    for _ in range(18):
        if flag.exists(): break
        time.sleep(10)
