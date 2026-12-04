# REPORT 草稿（运行未结束，数字为 2026-12-04 20:11:57 Asia/Shanghai 时已完成部分，定稿时会替换）

| 指标 | A 有调度员 | B 无调度员 |
|---|---|---|
| 运行数 | 11 | 16 |
| resolved | 7/11 | 10/16 |
| 触发单运行上限 (cap_exceeded) | 3 | 2 |
| 空补丁 | 1 | 0 |
| 花费合计 (标准价/高峰) | $0.491 | $0.448 |
| 花费合计 (实际时段价/空闲) | $0.246 | $0.224 |
| 每题花费中位数 (标准价) | $0.0454 | $0.0146 |
| 未命中输入 token 合计 | 445,108 | 333,234 |
| 缓存命中输入 token 合计 | 19,361,152 | 22,386,944 |
| 输出 token 合计 | 221,655 | 196,572 |
| 耗时中位数 (s) | 560 | 262 |
| 耗时合计 (min) | 118 | 95 |
| 模型调用次数 合计 / 中位数 | 854 / 78 | 841 / 35 |
| 工具调用 合计 | 860 | 836 |

A 组按角色拆分（合计）

| 角色 | 未命中 | 命中 | 输出 | 模型调用 | 标准价 |
|---|---|---|---|---|---|
| dispatcher | 83,408 | 1,061,760 | 23,778 | 87 | $0.057 |
| fixer | 234,876 | 14,718,336 | 133,658 | 499 | $0.304 |
| verifier | 126,824 | 3,581,056 | 64,219 | 268 | $0.130 |

每次模型调用的平均输入 token（按会话平均后再取中位数）

- A dispatcher: 中位数 12,889，最大 15,829（11 个会话）
- A fixer: 中位数 13,857，最大 44,598（10 个会话）
- A verifier: 中位数 12,190，最大 19,241（9 个会话）
- B fixer: 中位数 13,293，最大 46,575（16 个会话）

A 组验收：
- 有 fail 结论的题：[('django__django-12747', '1', '2', 'passed', 'True')]
- 最终验收结论分布：{'': 3, 'cancelled': 1, 'passed': 7}
- 验收 passed 的 7 题中 resolved 6；验收非 passed 的 4 题中 resolved 1

逐题对照：

| 题 | A | B | A 标准价 | B 标准价 | A 耗时s | B 耗时s | A 验收 |
|---|---|---|---|---|---|---|---|
| django__django-11179 | ✅ | ✅ | $0.0465 | $0.0069 | 221 | 52 | passed |
| django__django-11583 | ✅ | ✅ | $0.0238 | $0.0052 | 244 | 33 | passed |
| django__django-11848 | ✅ | ✅ | $0.0217 | $0.0065 | 128 | 44 | passed |
| django__django-12747 | ✅ | ❌ | $0.0454 | $0.0256 | 635 | 123 | passed (fail×1) |
| django__django-13933 | ✅ | ✅ | $0.0262 | $0.0153 | 560 | 192 | passed |
| matplotlib__matplotlib-25079 | ❌ | ✅ | $0.0512 | $0.0600 | 323 | 714 | passed |
| matplotlib__matplotlib-25442 | ❌ (cap) | ✅ | $0.0859 | $0.0345 | 1280 | 629 |  |
| mwaskom__seaborn-3407 | ✅ (cap) | ❌ | $0.0670 | $0.0110 | 1206 | 131 | cancelled |
| sympy__sympy-14024 | ❌ (cap) | ❌ (cap) | $0.0881 | $0.0897 | 1428 | 883 |  |
| sympy__sympy-15308 | ❌ | ❌ | $0.0034 | $0.0092 | 181 | 72 |  |
| sympy__sympy-17655 | ✅ | ✅ | $0.0318 | $0.0127 | 893 | 364 | passed |

中止运行（重启 runner 时）： [{'group': 'A', 'instance_id': 'sympy__sympy-14024', 'usd_offpeak': 0.019566, 'usd_peak_list': 0.039133, 'last_poll': '2026-12-04 18:30:06 Asia/Shanghai', 'why': 'harness restarted at ~18:30 to switch the cap rule to peak list price; run aborted and re-run from scratch'}, {'group': 'B', 'instance_id': 'sympy__sympy-14024', 'usd_offpeak': 0.02703, 'usd_peak_list': 0.05406, 'last_poll': '2026-12-04 18:30:04 Asia/Shanghai', 'why': 'harness restarted at ~18:30 to switch the cap rule to peak list price; run aborted and re-run from scratch'}] 合计标准价 0.0932
总花费：标准价 $1.032；实际时段价（全部在工作日 18:00 后，空闲价）$0.516；美元按 1 USD = 7.0 CNY
