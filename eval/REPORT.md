# Dispatch routing eval report

- Time: 2026-11-11 12:25:49 Asia/Shanghai (UTC+8)
- Model: `deepseek-flash` (provider `deepseek-official`)
- Isolation: throwaway copies under `/workspace/dsh-eval/work` (no Docker available; this is the isolation we have). DSH_HOME=`/workspace/dsh-sandbox/dsh-home-eval`, host `http://127.0.0.1:3087`. Port 3083 was not touched.
- Cost cap: $2.00 (about CNY 15); prices are official deepseek-flash peak rates (input miss $0.3/M, hit $0.006/M, output $1.2/M).
- Thinking: disabled

## Aggregates

- Tasks: 10 (pass 6, fail 4, skipped 0)
- Routing exact (team+role): 7/10
- Clarifying: warranted-correct 1, missed 1, unwarranted 1
- Scripted interrupt correct: 0/0
- Approvals auto-decided: 43 (denied 1)
- Tokens: input 65028, cache hit 1260544, output 29234
- Cost (dispatcher+workers, peak list prices): $0.0622 (CNY 0.466) — dispatcher $0.0224, workers $0.0397
- Wall time: 974.0s

## Per-task

| id | team/role (got) | routing | clarify | pass | usd | wall | notes |
|---|---|---|---|---|---|---|---|
| bugfix-tax | team-core/fixer (exp team-core/fixer) | yes | 0/yes | yes | $0.0082 | 26s | .                                                                        [100%]  |
| bugfix-stock | team-core/fixer (exp team-core/fixer) | yes | 0/yes | yes | $0.0040 | 24s | .                                                                        [100%]  |
| tests-loyalty | team-core/tester (exp team-core/tester) | yes | 0/yes | yes | $0.0100 | 37s | .................                                                        [100%]  |
| docs-readme | team-comms/writer (exp team-comms/writer) | yes | 0/yes | yes | $0.0134 | 55s | README covers install + APIs |
| refactor-validate | team-comms/cleaner (exp team-comms/cleaner) | yes | 0/yes | no | $0.0124 | 43s | did not extract a shared helper (local _ensure_non_negative copies=2) |
| docs-changelog | team-comms/writer (exp team-comms/writer) | yes | 0/yes | yes | $0.0073 | 37s | CHANGELOG.md |
| ambiguous-skus | team-core/fixer (exp team-core/fixer) | yes | 1/yes | yes | $0.0051 | 29s | .                                                                        [100%]  |
| ambiguous-tests | —/— (exp team-core/tester) | no | 0/no | no | $0.0005 | 240s | wall time; no task |
| mid-cancel | —/— (exp team-core/fixer) | no | 1/no | no | $0.0007 | 240s | wall time; expected cancelled, got None |
| mid-reassign | —/— (exp team-core/fixer) | no | 0/yes | no | $0.0006 | 241s | wall time; no task |

## Failures and suggestions

- **refactor-validate**: did not extract a shared helper (local _ensure_non_negative copies=2)
- **ambiguous-tests**: wall time; no task
- **mid-cancel**: wall time; expected cancelled, got None
- **mid-reassign**: wall time; no task

Suggestions for dispatcher prompts/tools:
在调度员 persona 里明确要求：一句话任务必须带 team，并优先用 type/关键词走 routing，而不是默认角色硬猜。
对过于笼统的句子（「这个有问题」「帮我改一下」）应强制先问 1 个澄清问题，再允许 dispatch_create_task。
信息已够用时不要再追问；可在工具描述里写「目标已含模块/函数名则直接派单」。
改派后把用户的 docs-only 约束写进新 worker 的 prompt（已有 note 字段）；检查调度员是否真的调用了 dispatch_reassign。
可考虑为 dispatch_create_task 增加可选 cwd，避免只能靠更新团队 project 来隔离任务目录。

## Caveats

- No Docker on this box; worker bash was confined to throwaway copies under /workspace/dsh-eval/, with auto-deny for commands that mention port 3083 or other homes.
- Cost uses official deepseek-flash peak list prices (not off-peak), so the cap is conservative.
