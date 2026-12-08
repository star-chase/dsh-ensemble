# SWE-bench Lite 20 题对照实验：有调度员 vs 无调度员

在 SWE-bench Lite 的 20 题子集上，比较 dsh-ensemble 的两种用法（同一 DSH 0.2.2-rc.5、同一模型 deepseek-flash、thinking 关闭）：

| 组 | 流程 |
|---|---|
| **A 有调度员** | 调度员会话收到 issue（作为用户消息）→ 自己选 team/role、写派单说明 → `fixer` 成员（write）改代码 → 只读 `verifier` 成员验收（小队验收策略 auto，最多 2 轮，fail 会退回 fixer 返工）→ 调度员汇报 |
| **B 无调度员** | 同一个 `fixer` 成员定义（同 preset / 模型 / 权限模式 / 工作目录）直接拿到同一段 issue 文本作为任务，不验收，没有调度员模型参与 |

B 组的任务挂在一个“占位归属会话”名下：插件规定只有拥有小队的调度员会话才能建任务，所以 B 组用 `owner_stub.py`（本地桩模型，固定回复「收到。」、0 token、不调用任何工具）充当归属方，它不规划、不改派、不验收。

## 评测方式（与官方的差异）

- 判分用 **SWE-bench 官方 harness**（`swebench` 5.0.2，`python -m swebench.harness.run_evaluation`），在本机 Docker 中运行，使用数据集 `SWE-bench/SWE-bench_Lite` 指定的已发布实例镜像。resolved = FAIL_TO_PASS 全部通过且 PASS_TO_PASS 无退化（harness 自己的判定）。
- 这不是排行榜提交：没有经过 sb-cli / 官方复核，只有 20 题子集，所以只能写成“在 SWE-bench Lite 20 题子集上、本地运行官方 harness 判定”，**不能称为 SWE-bench 分数**。
- agent 的工作目录是从该题官方镜像里拷出的 `/testbed`（HEAD 为镜像里的 “SWE-bench” 提交，即 base_commit 的子提交）。agent 运行代码/测试用 `bin/swebtest`：在同一镜像里 `--network none` 运行、挂载工作目录、限制 4 GB / 2 CPU / 600 s。两组同样可用。
- 补丁 = 工作目录相对 HEAD 的全部改动（含新文件，忽略 `__pycache__`、`.pytest_cache`）。

## 选题规则（可复现）

`select_instances.py`：取 Lite test 集全部 300 个 instance_id，字典序排序，`random.Random(20261204).shuffle`，取前 20。
唯一的替换规则：若官方 gold patch 在本机 harness 上不能 resolved（环境问题，例如需要联网），跳过该题，顺延取下一个。
本次跳过 1 题：`psf__requests-2674`（FAIL_TO_PASS 依赖访问 httpbin.org），由 `matplotlib__matplotlib-23476` 顺延补上。最终 20 题的 gold patch 在本机全部 resolved（`results/gold_check_*.json`）。

## 运行

前置：Docker 可用；`../swebench-venv/.venv` 装有 `swebench datasets`；`../dsh-sandbox-022` 里是 `@deepseek-ai/dsh@0.2.2-rc.5`；`DEEPSEEK_API_KEY` 在环境变量里（脚本只做 `[ -n ]` 检查，不打印）。

```bash
# 数据集缓存（一次）
../swebench-venv/.venv/bin/python -c "from datasets import load_dataset; import json; json.dump([dict(x) for x in load_dataset('SWE-bench/SWE-bench_Lite', split='test')], open('../swebench-venv/lite-new.json','w'))"
EVAL_MOCK=1 eval/swebench-lite/run.sh pilot      # 本地 mock 模型冒烟，$0
eval/swebench-lite/run.sh pilot                 # 前 2 题 × 2 组，写 results/pilot_estimate.json
eval/swebench-lite/run.sh full                  # 20 题 × 2 组；外推超出 $2 时拒绝运行；已完成的运行自动跳过（断点续跑）
../swebench-venv/.venv/bin/python eval/swebench-lite/evaluate.py   # 官方 harness 判分 + 汇总 results/summary.json / runs.csv
```

隔离：独立 `DSH_HOME`（`../swebench-lite-work/dsh-home-swebench-eval`）、`127.0.0.1:3091`（桩模型 3093，mock 3092），不碰 3083，不启动 superagent；agent 工作目录在 `../swebench-lite-work/runs/<组>/<题>/repo`。每次启动前看板数据会被移到备份目录。

## 上限

- 每个运行：花费 > $0.20、或输入 token（未命中+命中）> 6M、或墙钟 > 1200 s，即取消任务、判为 `cap_exceeded`（补丁仍按当时状态判分）。
- 总花费硬上限 $2（两组并行时互相计入对方进行中的花费）；剩余额度不足一个单运行上限时不再开新运行。
- 价格：DeepSeek 官方 deepseek-flash 刊例价（https://api-docs.deepseek.com/zh-cn/quick_start/pricing，2026-12-04 核对），每百万 token：缓存命中 0.04 元 / 未命中 2 元 / 输出 8 元（高峰），空闲时段半价（北京时间工作日 9–12、14–18 点之外为空闲）。按运行开始时段计价，同时给出高峰价上界；美元按 1 USD = 7.0 CNY 换算（偏保守）。

## 文件

- `instances.json` / `skipped.json`：选题结果与跳过原因
- `run.sh`、`run_swebench.py`：启动隔离 DSH、执行两组运行（每个运行结束即落盘 `results/runs/<组>/<题>.json`）
- `evaluate.py`：官方 harness 判分与汇总；`owner_stub.py`：B 组占位归属桩；`bin/swebtest`：容器内运行测试；`leak_scan.py`：密钥泄露扫描
- `PROGRESS.md`：进度日志；`REPORT.md`：结论


## 第二轮（r2）：放宽上限、两组全部重跑

分支 eval/swebench-lite-20-r2（基于 main 0d328a9，本地分支，worktree 在 ../dsh-plugin-sketch-r2）。结果在 results-r2/，进度在 PROGRESS-r2.md，报告 REPORT-r2.md（运行结束后自动生成）。第一轮的 results/、PROGRESS.md、REPORT.md 不改动。
同样的 20 题、模型（deepseek-flash，thinking 关闭）、提示词、判分方式、调度员 180 s 未派单记 no_task；A 组用 main 0d328a9 的插件（含风险闸门误判修复），差异见 REPORT-r2.md。

上限全部做成环境变量（默认值 = 第一轮的值；r2 在 r2_launch.sh 里显式设置，并写进每个运行记录的 caps 字段和 PROGRESS-r2.md 的 start 行）：

| 环境变量 | 第一轮 | 第二轮 | 含义 |
|---|---|---|---|
| SWEB_RUN_CAP_USD | 0.20 | 0.40 | 单次运行花费上限（标准/高峰刊例价） |
| SWEB_RUN_CAP_INPUT_TOKENS | 6000000 | 12000000 | 单次运行输入 token（命中+未命中） |
| SWEB_RUN_CAP_WALL_S | 1200 | 2400 | 单次运行墙钟 |
| SWEB_TOTAL_CAP_USD | 2.0 | 5.0 | 总花费硬上限（标准价）；剩余额度 < 单次上限时不再开新运行 |
| SWEB_PROJECTION_STOP | 1 | 0 | 1 = 另外按“已花 + 剩余运行数 × 当前均值 > 总上限”停止新运行；r2 只记录不据此停止 |
| SWEB_NO_TASK_S | 180 | 180 | A 组调度员未派单判 no_task 的秒数 |
| SWEB_RESULTS_DIR / SWEB_PROGRESS_FILE | results / PROGRESS.md | results-r2 / PROGRESS-r2.md | 输出位置 |
| SWEB_NOT_BEFORE | - | 2026-12-08 18:00:30 | run.sh 在此之前拒绝真实模型运行（exit 3） |

脚本：r2_launch.sh（脱离会话的总控：等到 18:00:30、跑 run.sh full、增量判分、收尾判分、生成报告、本地提交、不 push）、r2_grader.py（每约 3 分钟用官方 harness 给新完成的运行判分并写进度，每 30 分钟一条心跳）、make_report_r2.py。
手动补救：全部跑完后若没有自动生成，执行
../swebench-venv/.venv/bin/python eval/swebench-lite/evaluate.py --results results-r2 ，再 SWEB_RESULTS_DIR=results-r2 ../swebench-venv/.venv/bin/python eval/swebench-lite/make_report_r2.py 。
