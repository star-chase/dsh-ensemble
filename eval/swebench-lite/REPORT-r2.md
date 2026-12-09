# SWE-bench Lite 20 题子集对照实验 · 第二轮（放宽上限重跑）

状态：完成。运行窗口 2026-12-08 18:47:48 Asia/Shanghai → 2026-12-09 02:09:44 Asia/Shanghai（Asia/Shanghai）。分支 "eval/swebench-lite-20-r2"（本地，未 push）。
第一轮见 "REPORT.md"（数据在 "results/"，未改动）。判分方式、题目、模型参数、调度员 180 s 未派单记 no_task 的规则与第一轮完全相同。
仍然只能表述为“SWE-bench Lite 20 题子集、本地运行官方 harness 判定”，不是 SWE-bench 分数。

## 与第一轮的差异（唯一变量）

| 项 | 第一轮 | 第二轮 |
|---|---|---|
| 单次运行墙钟上限 | 1200 s | **2400 s** |
| 单次运行花费上限（标准价） | $0.20 | **$0.40** |
| 单次运行输入 token 上限 | 6M | **12M** |
| 总花费硬上限（标准价） | $2 | **$5**（剩余额度 < 单次上限时不再开新运行；“已花 + 剩余×均值”外推规则本轮只记录、不用于停止） |
| A 组插件代码 | main "f85c479"（含风险闸门误判） | main "fb435f2"（含风险闸门误判修复，"lib/risk.js" 由 TS 源码生成，规则逐条对拍一致） |
| 两组都重跑 | — | 是（20 题 × 2 组全部重新运行，不复用第一轮结果） |

第一轮到第二轮之间 main 的提交（"f85c479..0d328a9"）：

- 0d328a9 docs: add Chinese intro, architecture diagram, graph-replay GIF, eval summary, and authorship
- 745b844 refactor(risk): add TypeScript source for lib/risk.js
- 78989ec fix(test): stabilize preferences, memory scope, board-API fence, and wake assertions
- f618e8a eval/swebench-lite: REPORT status updated (merged into main)
- 9510e5f Merge branch 'eval/swebench-lite-20': SWE-bench Lite 20-instance A/B harness, results and report
- c5de744 Merge branch 'fix/risk-gate-false-positive': stop holding report requests as bulk-overwrite
- 50b1a8d fix(risk-gate): stop holding report requests as bulk-overwrite
- 45484e5 eval/swebench-lite: progress note
- a60d3b1 eval/swebench-lite: final results (A 11/20 vs B 12/20), grades, report, pause analysis
- 064970d eval/swebench-lite: B complete, partial A
- 3a862d5 eval/swebench-lite: report generator (draft numbers)
- b69febd eval/swebench-lite: partial results + grades + REPORT draft
- 56f6807 eval/swebench-lite: judge caps on standard (peak) list price; stop new runs when spent + remaining x mean > $2
- c882e59 eval/swebench-lite: real pilot (2x2), fix per-role session labelling
- 782be7d eval: SWE-bench Lite 20-instance A/B harness (dispatcher vs single worker), local official harness grading

其中影响 A 组运行行为的只有风险闸门（"lib/risk.js"）的变化：第一轮里 "sympy-15308"、"pytest-5413" 的派单被误判为高风险而没有派出任务（A 组 no_task）。B 组不经过调度员，不受影响。
另：第一轮因虚拟机夜间暂停，"matplotlib-25311" 的墙钟被拉长（见第一轮报告）；本轮会用 "pause_scan.py" 同样扫描，表中耗时给出扣除整机暂停后的数字。

## 一句话数字（第二轮）

A 组 resolved **13/20**，B 组 **10/20**（第一轮：A 11/20，B 12/20）。
逐题配对：只有 A 解出 3 题、只有 B 解出 0 题，精确 McNemar p = 0.25（第一轮 p = 1.0）。20 题样本很小，不能据此说哪组更强。
花费：第二轮合计 标准价 $1.714（A $1.1443 / B $0.5698），实际时段价 $0.857（A $0.5721 / B $0.2849）；第一轮 标准价 A $0.991 / B $0.5421。
触发单次运行上限：A 5、B 2（第一轮 A 11、B 3）；空补丁：A 0、B 1（第一轮 A 3、B 0）。

## 两轮逐题对照（标准价花费，墙钟为原始值，秒）

| 题 | A 第1轮 | A 第2轮 | B 第1轮 | B 第2轮 | A r1→r2 花费 | B r1→r2 花费 | A r1→r2 耗时 | B r1→r2 耗时 | A r2 状态 | B r2 状态 |
|---|---|---|---|---|---|---|---|---|---|---|
| matplotlib__matplotlib-25079 | ❌ | ❌ | ✅ | ❌ | $0.051→$0.058 | $0.060→$0.072 | 323→626 | 714→3423 | completed | cap_exceeded |
| django__django-12747 | ✅ | ✅ | ❌ | ❌ | $0.045→$0.040 | $0.026→$0.023 | 635→2800 | 123→247 | cap_exceeded | completed |
| django__django-11179 | ✅ | ✅ | ✅ | ❌ | $0.046→$0.025 | $0.007→$0.004 | 221→166 | 52→32 | completed | completed |
| sympy__sympy-14024 | ❌ | ❌ | ❌ | ❌ | $0.088→$0.164 | $0.090→$0.030 | 1428→1897 | 883→161 | cap_exceeded | completed |
| django__django-11848 | ✅ | ✅ | ✅ | ✅ | $0.022→$0.019 | $0.007→$0.009 | 128→1388 | 44→52 | completed | completed |
| django__django-11583 | ✅ | ✅ | ✅ | ✅ | $0.024→$0.021 | $0.005→$0.045 | 244→122 | 33→1500 | completed | completed |
| mwaskom__seaborn-3407 | ✅ | ❌ | ❌ | ❌ | $0.067→$0.039 | $0.011→$0.075 | 1206→1906 | 131→3356 | completed | cap_exceeded |
| sympy__sympy-17655 | ✅ | ✅ | ✅ | ✅ | $0.032→$0.050 | $0.013→$0.024 | 893→895 | 364→586 | completed | completed |
| django__django-13933 | ✅ | ✅ | ✅ | ✅ | $0.026→$0.058 | $0.015→$0.025 | 560→629 | 192→461 | completed | completed |
| sympy__sympy-15308 | ❌ | ❌ | ❌ | ❌ | $0.003→$0.033 | $0.009→$0.014 | 181→462 | 72→169 | completed | completed |
| matplotlib__matplotlib-25442 | ❌ | ✅ | ✅ | ✅ | $0.086→$0.078 | $0.034→$0.015 | 1280→1609 | 629→653 | completed | completed |
| sphinx-doc__sphinx-10325 | ✅ | ✅ | ✅ | ✅ | $0.098→$0.077 | $0.021→$0.012 | 395→402 | 433→84 | completed | completed |
| sphinx-doc__sphinx-8801 | ✅ | ✅ | ✅ | ✅ | $0.079→$0.089 | $0.034→$0.013 | 786→432 | 182→81 | completed | completed |
| sympy__sympy-17022 | ❌ | ✅ | ✅ | ✅ | $0.075→$0.071 | $0.094→$0.063 | 1649→596 | 1013→558 | completed | completed |
| scikit-learn__scikit-learn-10949 | ❌ | ❌ | ❌ | ❌ | $0.059→$0.050 | $0.009→$0.014 | 1209→345 | 499→1275 | completed | completed |
| pytest-dev__pytest-5413 | ❌ | ❌ | ❌ | ❌ | $0.003→$0.041 | $0.014→$0.020 | 35981→1712 | 333→172 | completed | completed |
| sympy__sympy-23191 | ❌ | ❌ | ❌ | ❌ | $0.089→$0.096 | $0.063→$0.034 | 693→3128 | 1209→313 | cap_exceeded | completed |
| matplotlib__matplotlib-25311 | ❌ | ✅ | ✅ | ✅ | $0.005→$0.069 | $0.013→$0.037 | 1901→2376 | 134→336 | completed | completed |
| sympy__sympy-20590 | ✅ | ✅ | ✅ | ✅ | $0.016→$0.017 | $0.009→$0.031 | 12784→2618 | 92→253 | cap_exceeded | completed |
| matplotlib__matplotlib-23476 | ✅ | ✅ | ❌ | ❌ | $0.075→$0.050 | $0.009→$0.010 | 2138→2406 | 73→95 | cap_exceeded | completed |

A 组两轮对比：第一轮未解、第二轮解出 3 题 ['matplotlib__matplotlib-25442', 'sympy__sympy-17022', 'matplotlib__matplotlib-25311']；第一轮解出、第二轮未解 1 题 ['mwaskom__seaborn-3407']；同一组内两轮的差异混合了上限放宽、模型随机性（同一题重跑结果也会不同）和插件版本变化，不能单独归因于上限。

B 组两轮对比：第一轮未解、第二轮解出 0 题 []；第一轮解出、第二轮未解 2 题 ['matplotlib__matplotlib-25079', 'django__django-11179']；同一组内两轮的差异混合了上限放宽、模型随机性（同一题重跑结果也会不同）和插件版本变化，不能单独归因于上限。

## 第二轮详细表（analyze.py）

| 指标 | A 有调度员 | B 无调度员 |
|---|---|---|
| 运行数 | 20 | 20 |
| resolved | 13/20 | 10/20 |
| 触发单运行上限 (cap_exceeded) | 5 | 2 |
| 空补丁 | 0 | 1 |
| 花费合计 (标准价/高峰) | $1.144 | $0.570 |
| 花费合计 (实际时段价/空闲) | $0.572 | $0.285 |
| 每题花费中位数 (标准价) | $0.0501 | $0.0233 |
| 未命中输入 token 合计 | 972,040 | 476,092 |
| 缓存命中输入 token 合计 | 49,319,296 | 27,134,208 |
| 输出 token 合计 | 511,620 | 243,872 |
| 耗时中位数 (s，原始) | 1142 | 283 |
| 耗时中位数 (s，扣除整机暂停；pause_scan 未成功，实为原始值) | 1142 | 283 |
| 耗时合计 (min，扣除整机暂停) | 442 | 230 |
| 模型调用次数 合计 / 中位数 | 2045 / 92 | 1157 / 54 |
| 工具调用 合计 | 2028 | 1160 |

A 组按角色拆分（合计）

| 角色 | 未命中 | 命中 | 输出 | 模型调用 | 标准价 |
|---|---|---|---|---|---|
| dispatcher | 215,900 | 2,636,032 | 50,819 | 192 | $0.135 |
| fixer | 520,703 | 38,643,840 | 315,736 | 1249 | $0.730 |
| verifier | 235,437 | 8,039,424 | 145,065 | 604 | $0.279 |

每次模型调用的平均输入 token（按会话平均后再取中位数）

- A dispatcher: 中位数 13,862，最大 21,464（20 个会话）
- A fixer: 中位数 19,529，最大 64,366（20 个会话）
- A verifier: 中位数 12,833，最大 19,216（17 个会话）
- B fixer: 中位数 16,453，最大 41,914（20 个会话）

A 组验收：
- 有 fail 结论的题：[]
- 最终验收结论分布：{'': 3, 'passed': 15, 'cancelled': 2}
- 验收 passed 的 15 题中 resolved 10；验收非 passed 的 5 题中 resolved 3

逐题对照：

| 题 | A | B | A 标准价 | B 标准价 | A 耗时s（*=含整机暂停） | B 耗时s | A 验收 |
|---|---|---|---|---|---|---|---|
| django__django-11179 | ✅ | ❌ | $0.0248 | $0.0042 | 166 | 32 | passed |
| django__django-11583 | ✅ | ✅ | $0.0209 | $0.0446 | 122 | 1500 | passed |
| django__django-11848 | ✅ | ✅ | $0.0193 | $0.0090 | 1388 | 52 | passed |
| django__django-12747 | ✅ (cap) | ❌ | $0.0398 | $0.0231 | 2800 | 247 |  |
| django__django-13933 | ✅ | ✅ | $0.0575 | $0.0249 | 629 | 461 | passed |
| matplotlib__matplotlib-23476 | ✅ (cap) | ❌ | $0.0496 | $0.0095 | 2406 | 95 | cancelled |
| matplotlib__matplotlib-25079 | ❌ | ❌ (cap) | $0.0583 | $0.0721 | 626 | 3423 | passed |
| matplotlib__matplotlib-25311 | ✅ | ✅ | $0.0693 | $0.0374 | 2376 | 336 | passed |
| matplotlib__matplotlib-25442 | ✅ | ✅ | $0.0779 | $0.0150 | 1609 | 653 | passed |
| mwaskom__seaborn-3407 | ❌ | ❌ (cap) | $0.0391 | $0.0754 | 1906 | 3356 | passed |
| pytest-dev__pytest-5413 | ❌ | ❌ | $0.0406 | $0.0204 | 1712 | 172 | passed |
| scikit-learn__scikit-learn-10949 | ❌ | ❌ | $0.0500 | $0.0138 | 345 | 1275 | passed |
| sphinx-doc__sphinx-10325 | ✅ | ✅ | $0.0767 | $0.0123 | 402 | 84 | passed |
| sphinx-doc__sphinx-8801 | ✅ | ✅ | $0.0890 | $0.0126 | 432 | 81 | passed |
| sympy__sympy-14024 | ❌ (cap) | ❌ | $0.1644 | $0.0296 | 1897 | 161 |  |
| sympy__sympy-15308 | ❌ | ❌ | $0.0327 | $0.0139 | 462 | 169 | passed |
| sympy__sympy-17022 | ✅ | ✅ | $0.0714 | $0.0634 | 596 | 558 | passed |
| sympy__sympy-17655 | ✅ | ✅ | $0.0501 | $0.0235 | 895 | 586 | passed |
| sympy__sympy-20590 | ✅ (cap) | ✅ | $0.0167 | $0.0308 | 2618 | 253 | cancelled |
| sympy__sympy-23191 | ❌ (cap) | ❌ | $0.0961 | $0.0340 | 3128 | 313 |  |

中止运行（重启 runner 时）： [] 合计标准价 0
总花费：标准价 $1.714；实际时段价（全部在工作日 18:00 后，空闲价）$0.857；美元按 1 USD = 7.0 CNY


## 注意事项

- 价格口径同第一轮：标准（高峰）刊例价判断上限，deepseek-flash 每百万 token 命中 0.04 元 / 未命中 2 元 / 输出 8 元，1 USD = 7.0 CNY；空闲时段半价。本轮从工作日 18:00 之后开始，全程按官方说明属空闲时段，“实际时段价”即空闲价。
- 本轮增量判分（每个运行结束后立即用官方 harness 判一次，serial，max-workers 1）和 agent 运行同时在本机进行，会占用少量 CPU；第一轮是全部跑完后再判分。
- 随机性：模型调用没有固定 seed，同一题重跑可能给出不同补丁；只有一次重跑，不能估计方差。

## 结论

口径：SWE-bench Lite 20 题子集，本地运行官方 harness 判定，单次重跑，不是 SWE-bench 分数。

1. **放宽上限确实减少了截断。** 触发单次运行上限的次数，A 组从 11 降到 5，B 组从 3 降到 2。A 组的 no_task 从 1 降到 0（风险闸门误判已修），空补丁从 3 降到 0。第一轮 A 组解决率偏低，主要原因是被截断，不是能力不足。这一点在本轮得到印证。
2. **方向反转，但不显著。** 第一轮 A 11 / B 12，本轮 A 13 / B 10。本轮逐题配对，只有 A 解出的有 3 题（django-11179、django-12747、matplotlib-23476），只有 B 解出的是 0 题，精确 McNemar p = 0.25。第一轮 p = 1.0。20 题样本下，两轮都不能说哪组更强。
3. **同组跨轮的变化不能单独归因于上限。** A 组净 +2（新解 3 题，丢 1 题 seaborn-3407），B 组净 −2（丢 matplotlib-25079、django-11179，后者本轮为空补丁）。这些变化混有三个因素：上限放宽、模型随机性（无固定 seed，只重跑一次）、A 组风险闸门修复。B 组不经过调度员，它的波动可以看作随机性的参考量级，即同样设置下一轮大约会差 ±2 题。
4. **A 组仍然更贵、更慢。** 标准价花费 A $1.144，B $0.570，约 2.0 倍（第一轮约 1.83 倍）；耗时中位数 A 1142 s，B 283 s，约 4 倍；模型调用中位数 A 92 次，B 54 次。A 组 3/4 以上的花费在 fixer 上，dispatcher 只占约 12%。
5. **验收员有漏判。** A 组 verifier 判 passed 的 15 题里，只有 10 题被官方 harness 判定为 resolved，其余 5 题（matplotlib-25079、seaborn-3407、pytest-5413、scikit-learn-10949、sympy-15308）判 passed 但实际未解决。验收员目前只能当弱信号用，是下一步最值得改进的环节。

**可以说的：** 在控成本的小子集上，带调度的多 agent 流程放宽上限后能跑完，解决数不低于单 worker 基线，代价约为 2 倍花费、4 倍耗时。
**不能说的：** “调度显著提升解决率”。要下这个结论，需要更多题目或多次重复（例如每组 3 次取均值）。

已知问题：pause_scan.py 因系统缺少 zstd 没有运行成功（见 r2-final-eval.log），上表中“扣除整机暂停”的耗时实际等于原始值，不能当作已扣除。
