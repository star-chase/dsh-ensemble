#!/usr/bin/env python3
"""Print the tables used in REPORT.md from results/runs.csv + results/runs/*.json (+ grades)."""
import csv, json, os, statistics as st
from pathlib import Path
HERE = Path(__file__).resolve().parent
R = HERE / os.environ.get("SWEB_RESULTS_DIR", "results")
rows = list(csv.DictReader(open(R / "runs.csv")))
num = lambda v: float(v or 0)
recs = {(j["group"], j["instance_id"]): j for j in (json.loads(p.read_text()) for p in (R / "runs").glob("*/*.json"))}
PS = json.loads((R / "pause_scan.json").read_text()) if (R / "pause_scan.json").exists() else {}
adj = lambda r: num(r["wall_s"]) - PS.get(f"{r['group']}/{r['instance_id']}", {}).get("paused_s_over_15min", 0)
ab = json.loads((R / "aborted_spend.json").read_text()) if (R / "aborted_spend.json").exists() else []

def grp(g): return [r for r in rows if r["group"] == g]
print("| 指标 | A 有调度员 | B 无调度员 |\n|---|---|---|")
def line(name, f):
    print(f"| {name} | {f(grp('A'))} | {f(grp('B'))} |")
line("运行数", lambda rs: len(rs))
line("resolved", lambda rs: f"{sum(r['resolved'] == 'True' for r in rs)}/{len(rs)}")
line("触发单运行上限 (cap_exceeded)", lambda rs: sum(r["status"] == "cap_exceeded" for r in rs))
line("空补丁", lambda rs: sum(num(r["patch_lines"]) == 0 for r in rs))
line("花费合计 (标准价/高峰)", lambda rs: f"${sum(num(r['usd_peak_list']) for r in rs):.3f}")
line("花费合计 (实际时段价/空闲)", lambda rs: f"${sum(num(r['usd']) for r in rs):.3f}")
line("每题花费中位数 (标准价)", lambda rs: f"${st.median(num(r['usd_peak_list']) for r in rs):.4f}")
line("未命中输入 token 合计", lambda rs: f"{sum(num(r['miss']) for r in rs):,.0f}")
line("缓存命中输入 token 合计", lambda rs: f"{sum(num(r['hit']) for r in rs):,.0f}")
line("输出 token 合计", lambda rs: f"{sum(num(r['out']) for r in rs):,.0f}")
line("耗时中位数 (s，原始)", lambda rs: f"{st.median(num(r['wall_s']) for r in rs):.0f}")
line("耗时中位数 (s，扣除整机暂停)", lambda rs: f"{st.median(adj(r) for r in rs):.0f}")
line("耗时合计 (min，扣除整机暂停)", lambda rs: f"{sum(adj(r) for r in rs)/60:.0f}")
calls = lambda g, k: [recs[(g, r["instance_id"])]["usage"][k]["calls"] for r in grp(g)]
line("模型调用次数 合计 / 中位数", lambda rs: (lambda c: f"{sum(c)} / {st.median(c):.0f}")([recs[(rs[0]['group'], r['instance_id'])]["usage"]["total"]["calls"] for r in rs]))
line("工具调用 合计", lambda rs: f"{sum(num(r['tool_calls']) for r in rs):.0f}")
print()
A = grp("A")
print("A 组按角色拆分（合计）\n\n| 角色 | 未命中 | 命中 | 输出 | 模型调用 | 标准价 |\n|---|---|---|---|---|---|")
for k in ("dispatcher", "fixer", "verifier"):
    us = [recs[("A", r["instance_id"])]["usage"][k] for r in A]
    print(f"| {k} | {sum(u['miss'] for u in us):,} | {sum(u['hit'] for u in us):,} | {sum(u['out'] for u in us):,} | {sum(u['calls'] for u in us)} | ${sum(u['usd_peak_list'] for u in us):.3f} |")
print()
# per-call context size
def percall(g, role):
    xs = []
    for r in grp(g):
        for s in recs[(g, r["instance_id"])]["sessions"].values():
            if s.get("ok") and s.get("role") == role and s["usage"]["calls"]:
                xs.append((s["usage"]["miss"] + s["usage"]["hit"]) / s["usage"]["calls"])
    return xs
print("每次模型调用的平均输入 token（按会话平均后再取中位数）\n")
for g, role in (("A", "dispatcher"), ("A", "fixer"), ("A", "verifier"), ("B", "fixer")):
    xs = percall(g, role)
    if xs:
        print(f"- {g} {role}: 中位数 {st.median(xs):,.0f}，最大 {max(xs):,.0f}（{len(xs)} 个会话）")
print()
# verification
print("A 组验收：")
fails = [(r["instance_id"], r["verify_fail_verdicts"], r["verify_rounds"], r["verify_final"], r["resolved"]) for r in A]
print(f"- 有 fail 结论的题：{[f for f in fails if num(f[1]) > 0]}")
print(f"- 最终验收结论分布：{ {v: sum(1 for f in fails if f[3] == v) for v in set(f[3] for f in fails)} }")
pv = [f for f in fails if "passed" in f[3]]
print(f"- 验收 passed 的 {len(pv)} 题中 resolved {sum(f[4] == 'True' for f in pv)}；验收非 passed 的 {len(fails)-len(pv)} 题中 resolved {sum(f[4] == 'True' for f in fails if 'passed' not in f[3])}")
print()
print("逐题对照：\n\n| 题 | A | B | A 标准价 | B 标准价 | A 耗时s（*=含整机暂停） | B 耗时s | A 验收 |\n|---|---|---|---|---|---|---|---|")
B = {r["instance_id"]: r for r in grp("B")}
for r in A:
    b = B.get(r["instance_id"], {})
    mark = lambda x: "✅" if x.get("resolved") == "True" else ("—" if not x else "❌")
    print(f"| {r['instance_id']} | {mark(r)}{' (cap)' if r['status']=='cap_exceeded' else ''} | {mark(b)}{' (cap)' if b.get('status')=='cap_exceeded' else ''} | ${num(r['usd_peak_list']):.4f} | ${num(b.get('usd_peak_list')):.4f} | {num(r['wall_s']):.0f}{'*' if adj(r) != num(r['wall_s']) else ''} | {num(b.get('wall_s')):.0f} | {r['verify_final']}{' (fail×'+r['verify_fail_verdicts']+')' if num(r['verify_fail_verdicts']) else ''} |")
print()
print("中止运行（重启 runner 时）：", ab, "合计标准价", round(sum(x["usd_peak_list"] for x in ab), 4))
tot_peak = sum(num(r["usd_peak_list"]) for r in rows) + sum(x["usd_peak_list"] for x in ab)
tot_act = sum(num(r["usd"]) for r in rows) + sum(x["usd_offpeak"] for x in ab)
print(f"总花费：标准价 ${tot_peak:.3f}；实际时段价（全部在工作日 18:00 后，空闲价）${tot_act:.3f}；美元按 1 USD = 7.0 CNY")
