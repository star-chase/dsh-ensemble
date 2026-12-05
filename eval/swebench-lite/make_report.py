#!/usr/bin/env python3
"""Write REPORT.md from results/ (runs.csv, summary.json, runs/*.json) + analyze.py tables."""
import json, subprocess, sys
from pathlib import Path
HERE = Path(__file__).resolve().parent
R = HERE / "results"
S = json.loads((R / "summary.json").read_text())
tables = subprocess.check_output([sys.executable, str(HERE / "analyze.py")], text=True)
inst = json.loads((HERE / "instances.json").read_text())
A, B, P = S.get("A", {}), S.get("B", {}), S.get("paired", {})
final = "定稿" if A.get("runs") == 20 and B.get("runs") == 20 else f"未完成（A {A.get('runs')}/20，B {B.get('runs')}/20）"
txt = f"""# SWE-bench Lite 20 题子集对照实验：有调度员（A）vs 无调度员（B）

状态：{final}（2026-12-04 18:00 起运行，12-05 12:08 结束）。所有时间为 Asia/Shanghai。分支 `eval/swebench-lite-20`（本地，未 push、未合并）。

## 一句话结论

在 SWE-bench Lite 随机抽取的 20 题上（本地运行官方 harness 判定），A 组 resolved **{A.get('resolved')}/{A.get('runs')}**，B 组 **{B.get('resolved')}/{B.get('runs')}**；
逐题配对：只有 A 解出 {len(P.get('A_only', []))} 题、只有 B 解出 {len(P.get('B_only', []))} 题，精确 McNemar 检验 p = {P.get('mcnemar_exact_p')}，**差异不显著，20 题样本太小，不能据此说哪组更强**。
A 组按标准价花费约为 B 的 {A.get('usd_peak_list', 0) / max(B.get('usd_peak_list', 1e-9), 1e-9):.2f} 倍（${A.get('usd_peak_list')} vs ${B.get('usd_peak_list')}），模型调用次数约 1.6 倍，耗时（扣除整机暂停后）中位数约 3 倍。**A 没有解出更多题，却更贵更慢**：本批数据里“调度员 + 验收员”这层的收益没有体现出来。
另有两条运行不能完全归咎于模型：A 的 `matplotlib-25311` 因整机暂停被误判超时、几乎没干活（见“发现的问题”），A 的 `pytest-5413`、`sympy-15308` 被插件风险闸门误拦；按规则它们都记失败。

## 设置

| | A 有调度员 | B 无调度员 |
|---|---|---|
| 入口 | 调度员会话收到 issue（用户消息），自己选 team/role、写派单说明 | 同一段 issue 文本直接作为任务交给成员 |
| 执行 | `fixer` 成员（write 模式） | 同一 `fixer` 成员定义（同 preset `dispatch-worker`、同模型、同权限、同工作目录） |
| 验收 | 只读 `verifier` 成员，小队策略 auto，最多 2 轮，fail 退回 fixer 返工 | 无 |
| 归属 | 调度员 | 占位归属会话（`owner_stub.py`：固定回复、0 token、不调工具，只为满足插件“任务必须属于某个调度员”的规则） |

共同：DSH 0.2.2-rc.5 + dsh-ensemble（本分支基于 main `f85c479`），模型 deepseek-flash（thinking 关闭），无人值守（调度员被告知用户不会回复；审批由脚本按固定规则代答，两组同规则；本次两组都没有出现审批）。
A、B 两组在同一台机器上并行、按相同题目顺序跑，时间段相同。

单运行上限：标准价花费 > $0.20、或输入 token（命中+未命中）> 6M、或墙钟 > 1200 s（每 10 s 左右检查一次，所以实际会略超；墙钟包含整个运行含等待）→ 取消任务，记 `cap_exceeded`，**补丁按取消时的状态照常判分**（所以 cap_exceeded 也可能 resolved）。调度员 180 s 内没有派出任务记 `no_task`（补丁为空，判失败）。

## 评测路线与官方差异

- 本机原先没有 Docker：安装 Debian `docker.io` 26.1.5，手动启动 `dockerd`；用官方 `swebench` 5.0.2 harness 在本地 Docker 里判分，镜像为数据集 `SWE-bench/SWE-bench_Lite` 指定的已发布实例镜像。resolved 的定义沿用 harness：FAIL_TO_PASS 全过且 PASS_TO_PASS 无退化。
- 与官方的差异：只有 20 题子集；本地运行，没有经过 sb-cli/排行榜复核；agent 可以通过 `swebtest` 在该题官方镜像里（无网络）跑测试。因此只能表述为“**在 SWE-bench Lite 20 题子集上、本地运行官方 harness 判定**”，**不是 SWE-bench 分数**，不能和排行榜数字对比。
- 另一个需要说明的风险：flash 模型可能见过这些开源仓库的上游修复（例如 A 组 verifier 在 django-12747 的验收意见里直接提到“上游修复”的写法）。这对两组同样存在，不影响 A/B 对比，但绝对 resolved 率不宜外推。

## 选题规则与列表

`select_instances.py`：Lite test 集 300 个 instance_id 字典序排序 → `random.Random(20261204).shuffle` → 取前 20；唯一替换规则：gold patch 在本机 harness 上不能 resolved（环境原因）则顺延下一个。
本次跳过 `psf__requests-2674`（FAIL_TO_PASS 需要访问 httpbin.org），顺延补 `matplotlib__matplotlib-23476`；最终 20 题 gold 全部 resolved（`results/gold_check_*.json`）。

题目（按运行顺序）：{', '.join('`'+i+'`' for i in inst['instance_ids'])}

仓库分布：django 5、sympy 6、matplotlib 4、sphinx 2、seaborn 1、scikit-learn 1、pytest 1。

## 结果

价格口径：**以 DeepSeek 官方 deepseek-flash 标准（高峰）刊例价为主**：每百万 token 缓存命中 0.04 元、未命中 2 元、输出 8 元；美元按 1 USD = 7.0 CNY 换算（偏保守）。
官方价格页（https://api-docs.deepseek.com/zh-cn/quick_start/pricing ，2026-12-04 17:05 与 18:29 两次核对原文）写明：“北京时间周一至周五（不含中国法定节假日）9:00 - 12:00、14:00 - 18:00 为高峰时段；其余时段……均为空闲时段”，空闲价为高峰价一半。本次真实调用全部在 12-04（周五）18:00 之后，按该说明实际应按空闲价计费，表中同时给出；$2 上限一律按标准价判断。
花费由 DSH 会话记录里的真实 token 用量计算（调度员 + 所有成员会话；占位归属会话 0 token）。

{tables}

## 对“调度员上下文更精简，可能有利于决策”这一猜想

- **增量更精简，整体并不小**：调度员不接收成员的完整过程，只收里程碑摘要，所以它在每个运行里只调用约 8 次模型（20 个运行合计 157 次，占 A 组 1640 次的约 10%；token 费用约占 A 组的 11%）。但每次调用的平均输入约 1.3 万 token，与 B 组 fixer 的中位数（约 1.28 万）相当，原因是调度员的固定底座（系统提示 + 30 余个调度工具定义）本身就很大。精简的是“随任务增长的那部分”，不是整体上下文。
- **没有减轻执行端负担**：A 组 fixer 收到的派单说明长度与 B 组原始 issue 文本相当（中位数 1745 vs 1504 字符；调度员基本是转述 issue 并补充约束，并没有压缩信息），A 组 fixer 每次调用的输入中位数反而更高（约 1.74 万 vs 1.28 万 token，A 里有返工和验收后追加）。
- **决策质量没有可观察的收益**：resolved 11/20 vs 12/20，配对只有 A 独解 3 题、B 独解 4 题，McNemar 精确 p = 1.0。A 独解的 3 题里，只有 `django-12747` 明确来自验收员拦截返工；另两题（`matplotlib-23476`、`seaborn-3407`）是超限取消时的补丁恰好通过，与调度员决策无直接关系。B 独解的 4 题里，`matplotlib-25311` 是 A 的暂停伪影，`25442`、`17022` 是 A 的墙钟超限，`25079` 是 A 验收 passed 但最终没解出。
- **结论**：这批数据**不支持**“精简的调度员上下文带来更好决策”，也**不能否定**它：20 题、单次运行、最便宜的模型，差异在统计上完全不显著；而且实验并没有隔离“调度员上下文大小”这个变量（A 同时多了验收员、串行流程和插件闸门）。要验证需要专门设计（固定执行端、只改变调度员看到的信息量）和更大的样本。作为设计猜想它仍然只是猜想，README 里应继续保持“猜想”的措辞。

## 验收拦截情况（A 组）

- 20 个 A 运行里只有 11 个到达了验收环节（其余 9 个：2 个被风险闸门拦住没派出任务，7 个在 fixer 阶段就被墙钟/token 上限取消；另有 3 个到达验收后因上限被取消，结论记为 cancelled）。
- 验收给出过 fail 的运行 2 个：`django-12747`（第 1 轮 fail，指出 2 处问题，fixer 返工，第 2 轮 pass，最终 resolved；B 同题没解出 → **返工救回 1 次**）；`scikit-learn-10949`（第 1 轮 fail，返工中遇到墙钟上限被取消，最终没解出 → 未救回）。
- 验收 passed 的 8 题里 7 题 resolved，1 题（`matplotlib-25079`）未 resolved（**漏拦 1 次**）。
- 验收员是只读成员，有时跑不了测试（见下），所以它的 pass 是“读代码 + 部分测试”的结论，不是官方判分。

## 发现的问题

**产品问题**

1. **高风险闸门误判调度员的 brief（A 组 2 题：`sympy-15308`、`pytest-5413`，均记失败）**：调度员的派单说明里写了目录级或文件级的修改范围，插件的风险闸门把它判成“批量改写或覆盖所有文件”，返回 needs-user-confirm 并生成待确认请求，任务没有派出。无人值守下没人确认，所以补丁为空（`sympy-15308` 记 `no_task`；`pytest-5413` 同样没派出任务，墙钟被下面的暂停问题拖长）。真实使用时用户点一下确认就能继续，但这是误报：只是列了要改的位置，并不是重写仓库。建议收紧闸门匹配（区分“范围说明”和“批量改写指令”），或在误判时提示调度员改写后重派。
2. **验收员（只读）有时跑不了测试**：部分轮次里它说明沙箱禁止写工作目录外的路径、容器只能只读挂载，于是只能读代码下结论。验收 passed 的题里有 1 题未 resolved，说明只读验收对正确性的把关有限。
3. **A 组超限多的原因**：A 组 cap_exceeded 11 个（B 组 3 个）。按原因：A 组墙钟超限 9 个、token 超限 2 个；B 组 token 超限 2 个、墙钟 1 个。超限的主因是 **fixer 自己的长循环**（单个 fixer 会话 100+ 次模型调用，每次输入 4 万 token 以上）；调度员在这些运行里只有约 7 次调用、输出约 1.6k token。A 的流程是串行的（调度员派单 → fixer → verifier → 可能返工），额外环节在同样的墙钟上限下更容易超时；另外 A 的 11 个超限里有 3 个（`23476`、`25311`、`20590`）主要是下面的整机暂停造成，另有 `pytest-5413` 的墙钟也被暂停拉长（它本身是闸门问题）。
4. 调度员会话“token 偏高”的部分是固定底座（每次调用约 1.3 万 token 的系统提示和工具定义）。简单 django 题上 A 的单题花费约为 B 的 3–7 倍，主要来自这层底座加验收员。

**实验/基础设施问题（已核实原因）**

5. **A 组 `sympy-20590` 墙钟 12784 s、`pytest-5413` 35981 s、`matplotlib-25311` 1901 s 远超 1200 s 上限，原因是整机被暂停，不是 runner 的上限检查失效**。证据：
   - `dmesg` 里有大量 `random: crng reseeded due to virtual machine fork`（整机快照/暂停恢复）以及 `systemd-timesyncd` 看门狗超时；
   - `board.db` 的交互记录在 2026-12-04 21:00 到 12-05 07:16（CST）之间完全没有条目；`pytest-5413` 的所有会话事件都停在启动后约 18 秒，随后一直到 07:16 才有后续；
   - `sympy-20590` 的 fixer 有一次 bash 调用 08:03:50 开始、11:32:51 才返回，恰好是 runner 恢复后第一次轮询发现墙钟超限、发出 cancel 的时刻；该调用有 `timeout 600`，正常情况下 10 分钟内必定结束；
   - 逐会话事件流的空洞扫描（`pause_scan.py`，> 15 分钟视为暂停）命中 4 个 A 运行，扣除暂停后的有效耗时分别只有 21 s（`25311`）、18 s（`pytest-5413`）、630 s（`20590`）、495 s（`23476`）。
   - 推断：这些时段（我这边会话被中断、没有活动的时候）整机被暂停，恢复后 `time.time()` 跳变，runner 的第一次轮询看到墙钟已超限，立即取消。这是强相关证据，不是直接观测。
   - 影响：判分仍按规则（取消时的补丁、墙钟上限判 cap_exceeded）。`25311` 的 A 运行因此几乎没干活（fixer 刚创建 5 秒就被取消，补丁 0 行），判失败，**是一次伪影，不代表 A 流程做不出这题**；`20590`、`23476` 的补丁在取消时已完成，且恰好 resolved；耗时统计里这 4 个运行的暂停时间已扣除（表中带 * 的是原始值）。
   - 另外 `sympy-20590` 被取消后，调度员又自行派了一个新 fixer 并通过验收（11:32–11:37），这发生在补丁提取之后，不影响判分。
   - 改进方向：runner 应当用单调时钟/按活动时间计墙钟，或检测大幅时钟跳变后重跑受影响的运行。

## 问题与限制

- 20 题小样本，任何差异都不显著；只用了最便宜的 flash 模型，结论不能外推到更强模型。
- 18:30 为了把上限判断切换到标准价，重启过一次 runner，正在跑的两个运行（A/B 的 sympy__sympy-14024）被中止后从头重跑；中止部分的花费按最后一次轮询值计入总花费（偏低，见 `results/aborted_spend.json`，已计入 $1.626）。
- 第一轮 pilot 的 4 条记录在按角色拆分时有标注错误（调度员会话被标成成员），已用 `fix_roles.py` 根据看板数据库重新拆分，总量不变。
- 两组并行运行，共享 8 核机器，耗时受彼此影响（B 组 20:26 就结束，A 后半段独占机器）。
- 不是官方 SWE-bench 分数（见上文）。
- 敏感性：若把 `matplotlib-25311`（暂停伪影）当作 A 解出，A 为 12/20，与 B 持平；仍无显著差异。

## 问题与限制

- 20 题小样本，任何差异都不显著；只用了最便宜的 flash 模型，结论不能外推到更强模型。
- 18:30 为了把上限判断切换到标准价，重启过一次 runner，正在跑的两个运行（A/B 的 sympy__sympy-14024）被中止后从头重跑；中止部分的花费按最后一次轮询值计入总花费（偏低，见 `results/aborted_spend.json`）。
- 第一轮 pilot 的 4 条记录在按角色拆分时有标注错误（调度员会话被标成成员），已用 `fix_roles.py` 根据看板数据库重新拆分，总量不变。
- 两组并行运行共享 8 核机器，耗时受彼此影响，但两组处在相同条件下。
- 不是官方 SWE-bench 分数（见上文）。

## 复现

见 `README.md`。原始逐题记录 `results/runs/<组>/<题>.json`（含补丁、各会话 token、验收历史），判分 `results/grades.json`，汇总 `results/summary.json`、`results/runs.csv`，进度日志 `PROGRESS.md`。
"""
(HERE / "REPORT.md").write_text(txt)
print("REPORT.md written:", final)
