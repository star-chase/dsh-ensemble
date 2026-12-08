#!/usr/bin/env python3
"""Write REPORT-r2.md (round 2, grace caps) from results-r2/ and compare with round 1 (results/). Numbers only; the narrative
conclusion is left to a human (see the last section)."""
import csv, json, os, subprocess, sys, statistics as st
from math import comb
from pathlib import Path
HERE = Path(__file__).resolve().parent
os.environ.setdefault("SWEB_RESULTS_DIR", "results-r2")
R2, R1 = HERE / os.environ["SWEB_RESULTS_DIR"], HERE / "results"
S2 = json.loads((R2 / "summary.json").read_text())
S1 = json.loads((R1 / "summary.json").read_text())
G2 = json.loads((R2 / "grades.json").read_text()); G1 = json.loads((R1 / "grades.json").read_text())
def runs(d): return {(j["group"], j["instance_id"]): j for j in (json.loads(p.read_text()) for p in sorted((d / "runs").glob("*/*.json")))}
r1, r2 = runs(R1), runs(R2)
ids = json.loads((HERE / "instances.json").read_text())["instance_ids"]
tables = subprocess.check_output([sys.executable, str(HERE / "analyze.py")], text=True, env=os.environ)
A, B, P = S2.get("A", {}), S2.get("B", {}), S2.get("paired", {})
done = f"A {A.get('runs', 0)}/20，B {B.get('runs', 0)}/20"
complete = A.get("runs") == 20 and B.get("runs") == 20
starts = sorted(r["started_at"] for r in r2.values()); ends = sorted(r["finished_at"] for r in r2.values())
commits = subprocess.run(["git", "-C", str(HERE), "log", "--oneline", "f85c479..0d328a9"], capture_output=True, text=True).stdout.strip()
plug = sorted({r.get("plugin_commit") for r in r2.values()})
total_peak = sum(r["usage"]["total"]["usd_peak_list"] for r in r2.values())
total_act = sum(r["usage"]["total"]["usd"] for r in r2.values())
def res(G, g, i): return bool(G.get(f"{g}/{i}", {}).get("resolved"))
def mc(b, c):
    n = b + c
    return round(min(1.0, 2 * sum(comb(n, k) for k in range(0, min(b, c) + 1)) / 2 ** n), 4) if n else 1.0
lines = [f"""# SWE-bench Lite 20 题子集对照实验 · 第二轮（放宽上限重跑）

状态：{'完成' if complete else '未完成（' + done + '）'}。运行窗口 {starts[0] if starts else '-'} → {ends[-1] if ends else '-'}（Asia/Shanghai）。分支 "eval/swebench-lite-20-r2"（本地，未 push）。
第一轮见 "REPORT.md"（数据在 "results/"，未改动）。判分方式、题目、模型参数、调度员 180 s 未派单记 no_task 的规则与第一轮完全相同。
仍然只能表述为“SWE-bench Lite 20 题子集、本地运行官方 harness 判定”，不是 SWE-bench 分数。

## 与第一轮的差异（唯一变量）

| 项 | 第一轮 | 第二轮 |
|---|---|---|
| 单次运行墙钟上限 | 1200 s | **2400 s** |
| 单次运行花费上限（标准价） | $0.20 | **$0.40** |
| 单次运行输入 token 上限 | 6M | **12M** |
| 总花费硬上限（标准价） | $2 | **$5**（剩余额度 < 单次上限时不再开新运行；“已花 + 剩余×均值”外推规则本轮只记录、不用于停止） |
| A 组插件代码 | main "f85c479"（含风险闸门误判） | main "{', '.join(plug)}"（含风险闸门误判修复，"lib/risk.js" 由 TS 源码生成，规则逐条对拍一致） |
| 两组都重跑 | — | 是（20 题 × 2 组全部重新运行，不复用第一轮结果） |

第一轮到第二轮之间 main 的提交（"f85c479..0d328a9"）：

""" + "\n".join("- " + l for l in commits.splitlines()) + """

其中影响 A 组运行行为的只有风险闸门（"lib/risk.js"）的变化：第一轮里 "sympy-15308"、"pytest-5413" 的派单被误判为高风险而没有派出任务（A 组 no_task）。B 组不经过调度员，不受影响。
另：第一轮因虚拟机夜间暂停，"matplotlib-25311" 的墙钟被拉长（见第一轮报告）；本轮会用 "pause_scan.py" 同样扫描，表中耗时给出扣除整机暂停后的数字。

## 一句话数字（第二轮）

A 组 resolved **""" + f"""{A.get('resolved')}/{A.get('runs')}**，B 组 **{B.get('resolved')}/{B.get('runs')}**（第一轮：A {S1['A']['resolved']}/20，B {S1['B']['resolved']}/20）。
逐题配对：只有 A 解出 {len(P.get('A_only', []))} 题、只有 B 解出 {len(P.get('B_only', []))} 题，精确 McNemar p = {P.get('mcnemar_exact_p')}（第一轮 p = {S1['paired'].get('mcnemar_exact_p')}）。20 题样本很小，不能据此说哪组更强。
花费：第二轮合计 标准价 ${total_peak:.3f}（A ${A.get('usd_peak_list')} / B ${B.get('usd_peak_list')}），实际时段价 ${total_act:.3f}（A ${A.get('usd')} / B ${B.get('usd')}）；第一轮 标准价 A ${S1['A']['usd_peak_list']} / B ${S1['B']['usd_peak_list']}。
触发单次运行上限：A {A.get('cap_exceeded')}、B {B.get('cap_exceeded')}（第一轮 A {S1['A']['cap_exceeded']}、B {S1['B']['cap_exceeded']}）；空补丁：A {A.get('empty_patch')}、B {B.get('empty_patch')}（第一轮 A {S1['A']['empty_patch']}、B {S1['B']['empty_patch']}）。
"""]
txt = lines[0]
txt += "\n## 两轮逐题对照（标准价花费，墙钟为原始值，秒）\n\n| 题 | A 第1轮 | A 第2轮 | B 第1轮 | B 第2轮 | A r1→r2 花费 | B r1→r2 花费 | A r1→r2 耗时 | B r1→r2 耗时 | A r2 状态 | B r2 状态 |\n|---|---|---|---|---|---|---|---|---|---|---|\n"
mk = lambda ok, ex: ("✅" if ok else "❌") if ex else "—"
for i in ids:
    row = []
    cells = []
    for g in ("A", "B"):
        cells.append((g, r1.get((g, i)), r2.get((g, i))))
    f = lambda r, k: (r["usage"]["total"][k] if r else None)
    txt += (f"| {i} | {mk(res(G1,'A',i), ('A',i) in r1)} | {mk(res(G2,'A',i), ('A',i) in r2)} | {mk(res(G1,'B',i), ('B',i) in r1)} | {mk(res(G2,'B',i), ('B',i) in r2)} | "
            + " | ".join(f"${(f(r1.get((g,i)),'usd_peak_list') or 0):.3f}→${(f(r2.get((g,i)),'usd_peak_list') or 0):.3f}" for g in ("A", "B")) + " | "
            + " | ".join(f"{(r1.get((g,i)) or {}).get('wall_s', 0):.0f}→{(r2.get((g,i)) or {}).get('wall_s', 0):.0f}" for g in ("A", "B")) + " | "
            + f"{(r2.get(('A',i)) or {}).get('status', '-')} | {(r2.get(('B',i)) or {}).get('status', '-')} |\n")
for g in ("A", "B"):
    both = [i for i in ids if (g, i) in r1 and (g, i) in r2]
    up = [i for i in both if res(G2, g, i) and not res(G1, g, i)]; down = [i for i in both if res(G1, g, i) and not res(G2, g, i)]
    txt += f"\n{g} 组两轮对比：第一轮未解、第二轮解出 {len(up)} 题 {up}；第一轮解出、第二轮未解 {len(down)} 题 {down}；同一组内两轮的差异混合了上限放宽、模型随机性（同一题重跑结果也会不同）和插件版本变化，不能单独归因于上限。\n"
txt += "\n## 第二轮详细表（analyze.py）\n\n" + tables + "\n"
txt += """
## 注意事项

- 价格口径同第一轮：标准（高峰）刊例价判断上限，deepseek-flash 每百万 token 命中 0.04 元 / 未命中 2 元 / 输出 8 元，1 USD = 7.0 CNY；空闲时段半价。本轮从工作日 18:00 之后开始，全程按官方说明属空闲时段，“实际时段价”即空闲价。
- 本轮增量判分（每个运行结束后立即用官方 harness 判一次，serial，max-workers 1）和 agent 运行同时在本机进行，会占用少量 CPU；第一轮是全部跑完后再判分。
- 随机性：模型调用没有固定 seed，同一题重跑可能给出不同补丁；只有一次重跑，不能估计方差。

## 结论（待人工解读）

（脚本只产出数字；解读时请对照第一轮报告，尤其是 no_task、cap_exceeded 的变化，以及 A 组花费/耗时相对 B 组的倍数。）
"""
(HERE / "REPORT-r2.md").write_text(txt)
print("wrote REPORT-r2.md", len(txt))
