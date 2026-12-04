# SWE-bench Lite 20 题子集对照实验：有调度员（A）vs 无调度员（B）

状态：未完成（A 11/20，B 16/20）。所有时间为 Asia/Shanghai。分支 `eval/swebench-lite-20`（本地，未 push、未合并）。

## 一句话结论

在 SWE-bench Lite 随机抽取的 20 题上（本地运行官方 harness 判定），A 组 resolved **7/11**，B 组 **10/16**；
逐题配对：只有 A 解出 2 题、只有 B 解出 2 题，精确 McNemar 检验 p = 1.0，**差异不显著，20 题样本太小，不能据此说哪组更强**。
A 组按标准价花费约为 B 的 1.10 倍，耗时中位数约为 B 的 1.7 倍。

## 设置

| | A 有调度员 | B 无调度员 |
|---|---|---|
| 入口 | 调度员会话收到 issue（用户消息），自己选 team/role、写派单说明 | 同一段 issue 文本直接作为任务交给成员 |
| 执行 | `fixer` 成员（write 模式） | 同一 `fixer` 成员定义（同 preset `dispatch-worker`、同模型、同权限、同工作目录） |
| 验收 | 只读 `verifier` 成员，小队策略 auto，最多 2 轮，fail 退回 fixer 返工 | 无 |
| 归属 | 调度员 | 占位归属会话（`owner_stub.py`：固定回复、0 token、不调工具，只为满足插件“任务必须属于某个调度员”的规则） |

共同：DSH 0.2.2-rc.5 + dsh-ensemble（本分支基于 main `f85c479`），模型 deepseek-flash（thinking 关闭），无人值守（调度员被告知用户不会回复；审批由脚本按固定规则代答，两组同规则；本次两组都没有出现审批）。
A、B 两组在同一台机器上并行、按相同题目顺序跑，时间段相同。

单运行上限：标准价花费 > $0.20、或输入 token（命中+未命中）> 6M、或墙钟 > 1200 s（每 10 s 左右检查一次，所以实际会略超）→ 取消任务，记 `cap_exceeded`，**补丁按取消时的状态照常判分**（所以 cap_exceeded 也可能 resolved）。调度员 180 s 内没有派出任务记 `no_task`（补丁为空，判失败）。

## 评测路线与官方差异

- 本机原先没有 Docker：安装 Debian `docker.io` 26.1.5，手动启动 `dockerd`；用官方 `swebench` 5.0.2 harness 在本地 Docker 里判分，镜像为数据集 `SWE-bench/SWE-bench_Lite` 指定的已发布实例镜像。resolved 的定义沿用 harness：FAIL_TO_PASS 全过且 PASS_TO_PASS 无退化。
- 与官方的差异：只有 20 题子集；本地运行，没有经过 sb-cli/排行榜复核；agent 可以通过 `swebtest` 在该题官方镜像里（无网络）跑测试。因此只能表述为“**在 SWE-bench Lite 20 题子集上、本地运行官方 harness 判定**”，**不是 SWE-bench 分数**，不能和排行榜数字对比。
- 另一个需要说明的风险：flash 模型可能见过这些开源仓库的上游修复（例如 A 组 verifier 在 django-12747 的验收意见里直接提到“上游修复”的写法）。这对两组同样存在，不影响 A/B 对比，但绝对 resolved 率不宜外推。

## 选题规则与列表

`select_instances.py`：Lite test 集 300 个 instance_id 字典序排序 → `random.Random(20261204).shuffle` → 取前 20；唯一替换规则：gold patch 在本机 harness 上不能 resolved（环境原因）则顺延下一个。
本次跳过 `psf__requests-2674`（FAIL_TO_PASS 需要访问 httpbin.org），顺延补 `matplotlib__matplotlib-23476`；最终 20 题 gold 全部 resolved（`results/gold_check_*.json`）。

题目（按运行顺序）：`matplotlib__matplotlib-25079`, `django__django-12747`, `django__django-11179`, `sympy__sympy-14024`, `django__django-11848`, `django__django-11583`, `mwaskom__seaborn-3407`, `sympy__sympy-17655`, `django__django-13933`, `sympy__sympy-15308`, `matplotlib__matplotlib-25442`, `sphinx-doc__sphinx-10325`, `sphinx-doc__sphinx-8801`, `sympy__sympy-17022`, `scikit-learn__scikit-learn-10949`, `pytest-dev__pytest-5413`, `sympy__sympy-23191`, `matplotlib__matplotlib-25311`, `sympy__sympy-20590`, `matplotlib__matplotlib-23476`

仓库分布：django 5、sympy 6、matplotlib 4、sphinx 2、seaborn 1、scikit-learn 1、pytest 1。

## 结果

价格口径：**以 DeepSeek 官方 deepseek-flash 标准（高峰）刊例价为主**：每百万 token 缓存命中 0.04 元、未命中 2 元、输出 8 元；美元按 1 USD = 7.0 CNY 换算（偏保守）。
官方价格页（https://api-docs.deepseek.com/zh-cn/quick_start/pricing ，2026-12-04 17:05 与 18:29 两次核对原文）写明：“北京时间周一至周五（不含中国法定节假日）9:00 - 12:00、14:00 - 18:00 为高峰时段；其余时段……均为空闲时段”，空闲价为高峰价一半。本次真实调用全部在 12-04（周五）18:00 之后，按该说明实际应按空闲价计费，表中同时给出；$2 上限一律按标准价判断。
花费由 DSH 会话记录里的真实 token 用量计算（调度员 + 所有成员会话；占位归属会话 0 token）。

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
- 最终验收结论分布：{'': 3, 'passed': 7, 'cancelled': 1}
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


## 对“调度员上下文更精简，可能有利于决策”这一猜想

- 调度员确实不接收成员的完整过程：A 组调度员每个运行只有个位数到十几次模型调用，合计 token 只占 A 组很小一部分（见上表按角色拆分）。
- 但“每次调用的上下文”并不比成员小：调度员每次调用的平均输入约 1.3 万 token，与 fixer 的中位数相当。原因是调度员的底座很重（系统提示 + 30 余个调度工具的定义），而它真正接收的任务信息（里程碑摘要等）只有几百字。也就是说，“精简”的是增量信息，不是整体上下文。
- 决策质量方面，本实验没有观察到可归因于“精简上下文”的收益：A、B 的 resolved 差异不显著；A 解出而 B 没解出的题，从记录看主要来自**验收员拦截返工**（例如 django-12747：verifier 第 1 轮给 fail 并指出 2 处问题，fixer 返工后第 2 轮 pass，最终 resolved；B 组同题未 resolved），而不是调度员的决策。另一方面，A 也有因调度员/插件环节失败而丢分的题（见下节 sympy-15308）。
- 结论：**这批数据不支持、也不能否定该猜想**。调度员上下文在增量上更精简，但每次调用的总上下文并不小，且 20 题小样本下观察不到决策质量差异。要验证需要专门设计（例如固定执行端、只改变调度员看到的信息量），并且需要更大样本。

## 发现的产品问题

1. **高风险闸门误判调度员的 brief（A sympy__sympy-15308，记失败）**：调度员在派单说明里写了目录级范围（如 `sympy/printing/`），插件的风险闸门把它判成“批量改写或覆盖所有文件”，返回 needs-user-confirm 并生成待确认请求。无人值守下没有人确认，任务始终没有派出（no_task，补丁为空）。真实使用时用户点一下确认就能继续，但这是一次误报：只写了改动范围目录、并不是重写仓库。建议收紧闸门的匹配（区分“范围说明”和“批量改写指令”），或在误判时给调度员可以改写重派的提示。
2. **cap_exceeded 的原因（A 组 3 题、B 组 2 题）**：拆分到会话看，超限的主因都是 **fixer 自己的长循环**（单个 fixer 会话 100+ 次模型调用、每次输入 4 万 token 以上），调度员在这些运行里只调用约 7 次、输出约 1.6k token。A 组的超限全部是**墙钟**超限：A 的流程是串行的（调度员派单 → fixer → verifier 验收 → 可能返工），额外环节吃掉了时间；B 组的超限是**输入 token**超限（单一 fixer 跑得更久、上下文更长）。调度员会话“偏高”的部分是固定底座：每次调用约 1.3 万 token 的系统提示和工具定义，在简单题上这部分加上验收员的花费，使 A 的单题花费明显高于 B（简单 django 题上约 3–7 倍）。
3. **只读验收员有时跑不了测试**：verifier 是只读模式，部分轮次里它说明“沙箱禁止在工作目录外写入、只能只读挂载”，于是只能读代码下结论，没有实跑测试。验收结论 passed 的题里也有未 resolved 的，说明“只读验收”对正确性的把关有限。
4. 运行记录里的 `turns` 是 DSH 的“轮次”（一次用户消息算一轮），成员一轮里会有几十到上百个 step，所以对比用“模型调用次数”（每次 LLM 请求一条用量记录）和“工具调用次数”。

## 问题与限制

- 20 题小样本，任何差异都不显著；只用了最便宜的 flash 模型，结论不能外推到更强模型。
- 18:30 为了把上限判断切换到标准价，重启过一次 runner，正在跑的两个运行（A/B 的 sympy__sympy-14024）被中止后从头重跑；中止部分的花费按最后一次轮询值计入总花费（偏低，见 `results/aborted_spend.json`）。
- 第一轮 pilot 的 4 条记录在按角色拆分时有标注错误（调度员会话被标成成员），已用 `fix_roles.py` 根据看板数据库重新拆分，总量不变。
- 两组并行运行共享 8 核机器，耗时受彼此影响，但两组处在相同条件下。
- 不是官方 SWE-bench 分数（见上文）。

## 复现

见 `README.md`。原始逐题记录 `results/runs/<组>/<题>.json`（含补丁、各会话 token、验收历史），判分 `results/grades.json`，汇总 `results/summary.json`、`results/runs.csv`，进度日志 `PROGRESS.md`。
