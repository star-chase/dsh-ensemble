# 第二轮（r2）进度日志

分支 eval/swebench-lite-20-r2（本地，基于 main 0d328a9，未 push）。结果目录 eval/swebench-lite/results-r2/。时间均为 Asia/Shanghai。
本文件由脚本自动追加（run_swebench.py 的 start/run/done 行，r2_grader.py 的 graded/heartbeat 行，r2_launch.sh 的 orchestrator 行）。

## 配置（与第一轮的差异）
- 单次运行：墙钟 2400 s（第一轮 1200）、标准价花费 $0.40（0.20）、输入 token 12M（6M）；总花费硬上限 $5（2），均按标准（高峰）刊例价判断；剩余额度 < 单次上限 $0.40 时不再开新运行；外推停止规则本轮关闭（只记录）。
- 同样：20 题（instances.json）、deepseek-flash、thinking 关闭、调度员 180 s 内未派单记 no_task、官方 swebench 5.0.2 harness 判分、A/B 两组并行。
- 两组全部重跑，不复用第一轮结果。A 组插件：main 0d328a9（第一轮 main f85c479）。两者之间影响运行行为的改动只有风险闸门 lib/risk.js（误判修复，TS 源码生成，规则逐条对拍一致）；其余为测试稳定性、文档和评测脚本。
- 价格：deepseek-flash 每百万 token 命中 0.04 / 未命中 2 / 输出 8 元；1 USD = 7.0 CNY；工作日 9–12、14–18 点高峰，其余空闲半价（18:00 后全程空闲价）。
- 本轮新增：增量判分（每个运行结束后自动用官方 harness 判分并写 graded 行；max-workers 1，会占用少量 CPU）。

## 准备记录（2026-12-08 上午，未调用真实模型）
- 10:44 手动启动 dockerd（sudo，后台，日志 /var/log/dockerd.log）；socket 为 root:docker 0660，没有改成 666，用 sg docker 带组权限运行脚本。docker 26.1.5，23 个镜像，20 题所需镜像全部在本地。
- 10:46 mock 干跑（EVAL_MOCK=1，2 题 × 2 组，SWEB_RUN_CAP_WALL_S=30）：runner 正常启动，caps 写入记录，A 组两题按墙钟上限取消（cap: wall 34s > 30s），B 组正常完成；增量判分器对 4 个运行调用官方 harness 成功。干跑产物已删除。
- 上限停止规则单元检查：已花 4.62 + 0.40 > 5.0 → 停；已花 4.55 + 0.40 ≤ 5.0 → 继续。
- 真实模型调用：18:00:30 之前一律不发（run.sh 内有 SWEB_NOT_BEFORE 保护，真实模式下此前会 exit 3）。
- DEEPSEEK_API_KEY 只用 [ -n ] 检查；不打印、不记录。

## 运行日志（脚本自动追加）
