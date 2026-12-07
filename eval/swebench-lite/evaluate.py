#!/usr/bin/env python3
"""Grade finished runs with the official SWE-bench harness (local Docker) and aggregate.

  evaluate.py [--results results] [--max-workers 3]

For each group writes predictions_<G>.jsonl, runs
`python -m swebench.harness.run_evaluation` (dataset SWE-bench/SWE-bench_Lite,
published instance images), caches per-instance reports under harness/, then
writes results/summary.json, results/runs.csv. Empty patches count as unresolved.
Re-running only grades runs that have no report yet.
"""
import csv, json, os, subprocess, sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
args = sys.argv[1:]
RES = HERE / (args[args.index("--results") + 1] if "--results" in args else "results")
MAXW = args[args.index("--max-workers") + 1] if "--max-workers" in args else "3"
PY = os.environ.get("SWEB_PY", str(HERE.parents[2] / "swebench-venv" / ".venv" / "bin" / "python"))
HARN = Path(os.environ.get("SWEB_WORK", str(HERE.parents[2] / "swebench-lite-work"))) / "harness"
GRADES = RES / "grades.json"


def load_runs():
    rows = []
    for p in sorted((RES / "runs").glob("*/*.json")):
        rows.append(json.loads(p.read_text()))
    return rows


def grade(rows):
    grades = json.loads(GRADES.read_text()) if GRADES.exists() else {}
    HARN.mkdir(parents=True, exist_ok=True)
    for g in ("A", "B"):
        todo = [r for r in rows if r["group"] == g and f"{g}/{r['instance_id']}" not in grades]
        if not todo:
            continue
        for r in todo:
            if not r.get("model_patch", "").strip():
                grades[f"{g}/{r['instance_id']}"] = {"resolved": False, "empty_patch": True}
        todo = [r for r in todo if r.get("model_patch", "").strip()]
        if not todo:
            continue
        run_id = f"dsh-ensemble-{RES.name}-{g}-{len(grades)}"
        pred = HARN / f"predictions_{run_id}.jsonl"
        with open(pred, "w") as f:
            for r in todo:
                f.write(json.dumps({"instance_id": r["instance_id"], "model_name_or_path": f"dsh-ensemble-{g}",
                                    "model_patch": r["model_patch"]}) + "\n")
        cmd = [PY, "-m", "swebench.harness.run_evaluation", "--split", "test", "--predictions_path", str(pred),
               "--instance_ids", *[r["instance_id"] for r in todo], "--max_workers", MAXW, "--run_id", run_id, "--timeout", "1800"]
        print("grading", g, len(todo), "instances ...", flush=True)
        with open(HARN / f"{run_id}.log", "w") as log:
            subprocess.run(cmd, cwd=HARN, stdout=log, stderr=subprocess.STDOUT)
        for r in todo:
            rp = HARN / "logs" / "run_evaluation" / run_id / f"dsh-ensemble-{g}" / r["instance_id"] / "report.json"
            key = f"{g}/{r['instance_id']}"
            if rp.exists():
                rep = json.loads(rp.read_text())[r["instance_id"]]
                ts = rep.get("tests_status") or {}
                grades[key] = {"resolved": bool(rep.get("resolved")), "patch_applied": rep.get("patch_successfully_applied"),
                               "f2p_fail": len((ts.get("FAIL_TO_PASS") or {}).get("failure") or []),
                               "p2p_fail": len((ts.get("PASS_TO_PASS") or {}).get("failure") or []),
                               "infra_failure": rep.get("infra_failure"), "run_id": run_id}
            else:
                grades[key] = {"resolved": False, "error": "no report (harness error; see log)", "run_id": run_id}
        GRADES.write_text(json.dumps(grades, indent=1))
    GRADES.write_text(json.dumps(grades, indent=1))
    return grades


def main():
    rows = load_runs()
    grades = grade(rows)
    out = []
    for r in rows:
        g = grades.get(f"{r['group']}/{r['instance_id']}", {})
        u = r["usage"]
        out.append({
            "group": r["group"], "instance_id": r["instance_id"], "status": r["status"], "resolved": g.get("resolved"),
            "patch_applied": g.get("patch_applied"), "f2p_fail": g.get("f2p_fail"), "p2p_fail": g.get("p2p_fail"),
            "patch_lines": r["patch_lines"], "wall_s": r["wall_s"],
            "miss": u["total"]["miss"], "hit": u["total"]["hit"], "out": u["total"]["out"], "usd": u["total"]["usd"],
            "usd_peak_list": u["total"]["usd_peak_list"], "turns": u["total"]["turns"], "tool_calls": u["total"]["tool_calls"],
            "disp_miss": u["dispatcher"]["miss"], "disp_hit": u["dispatcher"]["hit"], "disp_out": u["dispatcher"]["out"], "disp_turns": u["dispatcher"]["turns"],
            "fixer_miss": u["fixer"]["miss"], "fixer_hit": u["fixer"]["hit"], "fixer_out": u["fixer"]["out"], "fixer_turns": u["fixer"]["turns"],
            "ver_miss": u["verifier"]["miss"], "ver_hit": u["verifier"]["hit"], "ver_out": u["verifier"]["out"],
            "verify_rounds": r["verify"]["rounds"], "verify_fail_verdicts": r["verify"]["fail_verdicts"],
            "verify_final": ";".join(map(str, r["verify"]["final"])),
            "disp_max_call_input": max([s.get("max_call_input", 0) for s in r["sessions"].values() if s.get("role") == "dispatcher"] or [0]),
            "disp_mean_call_input": max([s.get("mean_call_input", 0) for s in r["sessions"].values() if s.get("role") == "dispatcher"] or [0]),
            "fixer_max_call_input": max([s.get("max_call_input", 0) for s in r["sessions"].values() if s.get("role") in ("fixer", "worker")] or [0]),
            "fixer_mean_call_input": max([s.get("mean_call_input", 0) for s in r["sessions"].values() if s.get("role") in ("fixer", "worker")] or [0]),
            "approvals": len(r.get("approvals") or []), "nudged": r.get("nudged"), "notes": " | ".join(r.get("notes") or []),
        })
    if out:
        with open(RES / "runs.csv", "w", newline="") as f:
            w = csv.DictWriter(f, fieldnames=list(out[0].keys()))
            w.writeheader(); w.writerows(out)
    summ = {}
    for g in ("A", "B"):
        rs = [o for o in out if o["group"] == g]
        if not rs:
            continue
        summ[g] = {"runs": len(rs), "resolved": sum(1 for o in rs if o["resolved"]),
                   "completed": sum(1 for o in rs if o["status"] == "completed"),
                   "cap_exceeded": sum(1 for o in rs if o["status"] == "cap_exceeded"),
                   "empty_patch": sum(1 for o in rs if not o["patch_lines"]),
                   "usd": round(sum(o["usd"] for o in rs), 4), "usd_peak_list": round(sum(o["usd_peak_list"] for o in rs), 4),
                   "miss": sum(o["miss"] for o in rs), "hit": sum(o["hit"] for o in rs), "out": sum(o["out"] for o in rs),
                   "wall_s_median": sorted(o["wall_s"] for o in rs)[len(rs) // 2], "wall_s_total": round(sum(o["wall_s"] for o in rs)),
                   "turns": sum(o["turns"] for o in rs)}
    both = {o["instance_id"] for o in out if o["group"] == "A"} & {o["instance_id"] for o in out if o["group"] == "B"}
    res = {(o["group"], o["instance_id"]): bool(o["resolved"]) for o in out}
    summ["paired"] = {"n": len(both), "A_only": sorted(i for i in both if res[("A", i)] and not res[("B", i)]),
                      "B_only": sorted(i for i in both if res[("B", i)] and not res[("A", i)]),
                      "both": sorted(i for i in both if res[("A", i)] and res[("B", i)])}
    # exact two-sided McNemar (binomial) on discordant pairs
    b, c = len(summ["paired"]["A_only"]), len(summ["paired"]["B_only"])
    from math import comb
    n = b + c
    p = min(1.0, 2 * sum(comb(n, k) for k in range(0, min(b, c) + 1)) / 2 ** n) if n else 1.0
    summ["paired"]["mcnemar_exact_p"] = round(p, 4)
    (RES / "summary.json").write_text(json.dumps(summ, indent=1, ensure_ascii=False))
    print(json.dumps(summ, indent=1, ensure_ascii=False))


if __name__ == "__main__":
    main()
