# 进度日志（断点续跑用）

续跑方法：重新执行 `eval/swebench-lite/run.sh full`（或 `pilot`），已有 `results/runs/<组>/<题>.json` 的运行会被跳过；然后 `evaluate.py` 只给还没有判分的运行判分。

## 已完成的准备（2026-12-04，Asia/Shanghai）
- 17:01 本机安装 docker.io 26.1.5（Debian 包），无 systemd，手动 `dockerd` 后台启动；hello-world 通过。
- 17:03 安装 swebench 5.0.2（uv venv，Python 3.11）。官方 harness 需要新版数据集 `SWE-bench/SWE-bench_Lite`（与 princeton-nlp 版 300 个 id 完全一致，多了 image/eval_script 字段）。
- 17:05 核对 DeepSeek 官方价格页（deepseek-flash：命中 0.04 / 未命中 2 / 输出 8 元每百万 token，空闲半价）。
- 17:06 选题（seed 20261204），拉取 20 个实例镜像。
- 17:08–17:12 gold patch 校验：19/20 resolved，`psf__requests-2674` 需联网判为环境无效，按规则顺延 `matplotlib__matplotlib-23476`，其 gold 校验 resolved → 最终 20 题 gold 全部通过。
- 17:10–17:25 编写 run.sh / run_swebench.py / evaluate.py / owner_stub.py / swebtest，mock 模型冒烟：两组 4 次运行全部走通（A：调度员会话 + fixer + verifier 验收轮；B：占位归属 + fixer）。
- 约定：18:00（Asia/Shanghai）前不调用真实模型 API。

## 运行日志（脚本自动追加）
- 2026-12-04 17:34:22 Asia/Shanghai [mock] start mode=pilot mock=True groups=['A', 'B'] n=2 spent_before=$0.0000
- 2026-12-04 17:34:22 Asia/Shanghai [mock] run A matplotlib__matplotlib-25079 ...
- 2026-12-04 17:34:25 Asia/Shanghai [mock] run B matplotlib__matplotlib-25079 ...
- 2026-12-04 17:34:39 Asia/Shanghai [mock] done B matplotlib__matplotlib-25079 status=completed wall=13.2s tok miss/hit/out=0/0/0 $0.0000 patch_lines=7
- 2026-12-04 17:34:39 Asia/Shanghai [mock] run B django__django-12747 ...
- 2026-12-04 17:34:52 Asia/Shanghai [mock] done B django__django-12747 status=completed wall=13.1s tok miss/hit/out=0/0/0 $0.0000 patch_lines=7
- 2026-12-04 17:35:17 Asia/Shanghai [mock] done A matplotlib__matplotlib-25079 status=completed wall=54.4s tok miss/hit/out=0/0/0 $0.0000 patch_lines=7
- 2026-12-04 17:35:17 Asia/Shanghai [mock] run A django__django-12747 ...
- 2026-12-04 17:36:11 Asia/Shanghai [mock] done A django__django-12747 status=completed wall=53.7s tok miss/hit/out=0/0/0 $0.0000 patch_lines=7
- 2026-12-04 17:36:11 Asia/Shanghai [mock] pilot estimate: avg A $0.0000 B $0.0000 -> 40 runs ≈ $0.000 (cap $2.0) within_cap=True
- 2026-12-04 18:00:23 Asia/Shanghai 已过 18:00，开始真实 pilot（2 题 × 2 组）
- 2026-12-04 18:00:29 Asia/Shanghai start mode=pilot mock=False groups=['A', 'B'] n=2 spent_before=$0.0000
- 2026-12-04 18:00:29 Asia/Shanghai run A matplotlib__matplotlib-25079 ...
- 2026-12-04 18:00:32 Asia/Shanghai run B matplotlib__matplotlib-25079 ...
- 2026-12-04 18:05:52 Asia/Shanghai done A matplotlib__matplotlib-25079 status=completed wall=322.7s tok miss/hit/out=58012/1739136/21580 $0.0256 patch_lines=48
- 2026-12-04 18:05:52 Asia/Shanghai run A django__django-12747 ...
- 2026-12-04 18:12:26 Asia/Shanghai done B matplotlib__matplotlib-25079 status=completed wall=713.9s tok miss/hit/out=42019/3296000/25546 $0.0300 patch_lines=111
- 2026-12-04 18:12:26 Asia/Shanghai run B django__django-12747 ...
- 2026-12-04 18:14:29 Asia/Shanghai done B django__django-12747 status=completed wall=123.0s tok miss/hit/out=17812/876800/13574 $0.0128 patch_lines=30
- 2026-12-04 18:16:27 Asia/Shanghai done A django__django-12747 status=completed wall=635.1s tok miss/hit/out=53906/1280768/19875 $0.0227 patch_lines=23
- 2026-12-04 18:16:27 Asia/Shanghai pilot estimate: avg A $0.0242 B $0.0214 -> 40 runs ≈ $0.911 (cap $2.0) within_cap=True
- 2026-12-04 18:23 Asia/Shanghai pilot 完成：4 次运行实际花费约 $0.091（空闲时段价），外推 40 次 ≈ $0.91（若全按高峰价 ≈ $1.82），未超 $2 → 继续 full。
- 18:25 发现并修复：调度员/占位会话被误标成成员角色（只影响按角色拆分，不影响总量）；pilot 4 条记录用 fix_roles.py 依据看板 DB 重新拆分。
