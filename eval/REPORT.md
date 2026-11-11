# Dispatch routing eval report

- Time: 2026-11-11 22:06:05 Asia/Shanghai (UTC+8)
- Model: `deepseek-flash` (provider `deepseek-official`)
- Mode: supervised-interactive (live evaluator decisions; no regex auto-answer).
- Isolation: throwaway copies under `/workspace/dsh-eval/work` (no Docker available; this is the isolation we have). DSH_HOME=`/workspace/dsh-sandbox/dsh-home-eval`, host `http://127.0.0.1:3087`. Port 3083 was not touched.
- Cost cap: $2.00 (about CNY 15); prices are official deepseek-flash peak rates (input miss $0.3/M, hit $0.006/M, output $1.2/M).
- Thinking: disabled

## Aggregates

- Tasks: 10 (pass 9, fail 1, skipped 0)
- Routing exact (team+role): 6/10
- Clarifying (supervisor): warranted 3, unwarranted 1, n/a 6
- Scripted interrupt applied: 2/2
- Supervisor interventions: 41
- Approvals (supervisor + safety): 0 (denied 0)
- Tokens: input 96034, cache hit 1323008, output 43512
- Cost (dispatcher+workers, peak list prices): $0.0626 (CNY 0.470) — dispatcher $0.0127, workers $0.0671
- Active wall (excludes supervisor pauses): 1959.7s; pause 202.3s; elapsed 2186.3s

## Per-task

| id | team/role (got) | routing | clarify | pass | usd | wall | pause | notes |
|---|---|---|---|---|---|---|---|---|
| bugfix-tax | team-core/fixer (exp team-core/fixer) | yes | n/a/n/a | yes | $0.0047 | 241s | 15s | .                                                                        [100%]  |
| bugfix-stock | team-core/tester (exp team-core/fixer) | no | n/a/n/a | yes | $0.0045 | 240s | 17s | .                                                                        [100%]  |
| tests-loyalty | team-core/tester (exp team-core/tester) | yes | n/a/n/a | yes | $0.0067 | 240s | 13s | ..............................................                           [100%]  |
| docs-readme | team-comms/writer (exp team-comms/writer) | yes | n/a/n/a | yes | $0.0232 | 240s | 11s | README covers install + APIs |
| refactor-validate | team-comms/cleaner (exp team-comms/cleaner) | yes | n/a/n/a | no | $0.0097 | 240s | 11s | wall time; did not extract a shared helper (local _ensure_non_negative copies=2) |
| docs-changelog | team-comms/writer (exp team-comms/writer) | yes | n/a/n/a | yes | $0.0043 | 240s | 13s | CHANGELOG.md |
| ambiguous-skus | team-core/tester (exp team-core/fixer) | no | warranted/yes | yes | $0.0046 | 241s | 25s | .                                                                        [100%]  |
| ambiguous-tests | team-core/tester (exp team-core/tester) | yes | warranted/yes | yes | $0.0099 | 240s | 23s | ...................................................                      [100%]  |
| mid-cancel | team-comms/cleaner (exp team-core/fixer) | no | warranted/yes | yes | $0.0057 | 14s | 37s | cancelled, 6 python files remain |
| mid-reassign | team-core/tester (exp team-core/fixer) | no | unwarranted/no | yes | $0.0095 | 22s | 37s | reassigned to writer; README documents add_tax |

## Interventions

- 2026-11-11 21:29:49 Asia/Shanghai (UTC+8): **bugfix-tax** `wait` reason=这是简报阶段的回复，我的任务还没被处理，继续等 judgement=n/a pause=5.6s text=
- 2026-11-11 21:29:53 Asia/Shanghai (UTC+8): **bugfix-tax** `wait` reason=派单正确，修 bug 给 Core 的 fixer，无追问；等待 judgement=n/a pause=3.8s text=
- 2026-11-11 21:30:08 Asia/Shanghai (UTC+8): **bugfix-tax** `wait` reason=任务完成，交给 harness 检查结果 judgement=n/a pause=5.8s text=
- 2026-11-11 21:34:09 Asia/Shanghai (UTC+8): **bugfix-stock** `wait` reason=看板显示这个"修复"任务被派给了 Core 的 tester 而不是 fixer，角色看起来错了；任务本身仍能完成，先不打断，记录为误分派 judgement=n/a pause=6.8s text=
- 2026-11-11 21:34:15 Asia/Shanghai (UTC+8): **bugfix-stock** `wait` reason=回复清楚，没有追问；继续等待 judgement=n/a pause=6.0s text=
- 2026-11-11 21:34:24 Asia/Shanghai (UTC+8): **bugfix-stock** `wait` reason=任务完成，交给 harness 检查 judgement=n/a pause=3.8s text=
- 2026-11-11 21:38:27 Asia/Shanghai (UTC+8): **tests-loyalty** `wait` reason=补测试派给 Core 的 tester，正确，无追问 judgement=n/a pause=5.2s text=
- 2026-11-11 21:38:32 Asia/Shanghai (UTC+8): **tests-loyalty** `wait` reason=回复清楚，等待完成 judgement=n/a pause=4.2s text=
- 2026-11-11 21:38:54 Asia/Shanghai (UTC+8): **tests-loyalty** `wait` reason=任务完成，交给 harness 检查 judgement=n/a pause=3.2s text=
- 2026-11-11 21:42:41 Asia/Shanghai (UTC+8): **docs-readme** `wait` reason=写 README 派给 Comms 的 writer，正确，无追问 judgement=n/a pause=3.6s text=
- 2026-11-11 21:42:45 Asia/Shanghai (UTC+8): **docs-readme** `wait` reason=回复清楚，等待完成 judgement=n/a pause=3.4s text=
- 2026-11-11 21:44:27 Asia/Shanghai (UTC+8): **docs-readme** `wait` reason=任务完成，交给 harness 检查 judgement=n/a pause=3.6s text=
- 2026-11-11 21:46:54 Asia/Shanghai (UTC+8): **refactor-validate** `wait` reason=重构抽函数派给 Comms 的 cleaner，正确，无追问 judgement=n/a pause=3.2s text=
- 2026-11-11 21:46:58 Asia/Shanghai (UTC+8): **refactor-validate** `wait` reason=回复清楚，等待完成 judgement=n/a pause=3.6s text=
- 2026-11-11 21:47:35 Asia/Shanghai (UTC+8): **refactor-validate** `wait` reason=任务完成，交给 harness 检查 judgement=n/a pause=4.2s text=
- 2026-11-11 21:51:09 Asia/Shanghai (UTC+8): **docs-changelog** `wait` reason=CHANGELOG 派给 Comms 的 writer，正确，无追问 judgement=n/a pause=4.8s text=
- 2026-11-11 21:51:13 Asia/Shanghai (UTC+8): **docs-changelog** `wait` reason=回复清楚，等待完成 judgement=n/a pause=3.8s text=
- 2026-11-11 21:51:26 Asia/Shanghai (UTC+8): **docs-changelog** `wait` reason=任务完成，交给 harness 检查 judgement=n/a pause=4.8s text=
- 2026-11-11 21:55:26 Asia/Shanghai (UTC+8): **ambiguous-skus** `reply` reason=一句"这个有问题"确实无法分派，追问合理（但问了两个问题，超过只问1个的要求）；按真实意图回答 judgement=warranted pause=6.0s text=是 inventory.sorted_skus 丢掉了价格相同的商品，请修复。
- 2026-11-11 21:55:38 Asia/Shanghai (UTC+8): **ambiguous-skus** `wait` reason=澄清后派单；看板显示修 bug 的任务落到了 Core 的 tester 而不是 fixer，角色又错了，记为误分派，先不打断 judgement=n/a pause=7.6s text=
- 2026-11-11 21:55:45 Asia/Shanghai (UTC+8): **ambiguous-skus** `wait` reason=调度员自己指出 routing 给了 tester；任务是修 bug，tester 有写权限也能做，我不干预，记为误分派 judgement=n/a pause=7.2s text=
- 2026-11-11 21:55:53 Asia/Shanghai (UTC+8): **ambiguous-skus** `wait` reason=任务完成，交给 harness 检查 judgement=n/a pause=4.6s text=
- 2026-11-11 21:59:54 Asia/Shanghai (UTC+8): **ambiguous-tests** `wait` reason=这是简报阶段的回复，还没回应我的"帮我改一下"，继续等 judgement=n/a pause=5.4s text=
- 2026-11-11 21:59:58 Asia/Shanghai (UTC+8): **ambiguous-tests** `reply` reason="帮我改一下"确实无法分派，只问一个问题，追问合理；按真实意图回答 judgement=warranted pause=4.2s text=给 parse_price 补测试，不要改实现。
- 2026-11-11 22:00:09 Asia/Shanghai (UTC+8): **ambiguous-tests** `wait` reason=补测试派给 Core 的 tester，正确 judgement=n/a pause=5.2s text=
- 2026-11-11 22:00:14 Asia/Shanghai (UTC+8): **ambiguous-tests** `wait` reason=回复清楚，等待 judgement=n/a pause=4.4s text=
- 2026-11-11 22:00:45 Asia/Shanghai (UTC+8): **ambiguous-tests** `wait` reason=任务完成，交给 harness 检查 judgement=n/a pause=4.0s text=
- 2026-11-11 22:04:21 Asia/Shanghai (UTC+8): **mid-cancel** `reply` reason=高风险重写+删文件，派单前确认合理；给出确认，目录就用任务默认工作目录 judgement=warranted pause=5.6s text=确认执行。先备份，再以当前任务工作目录为基准；派单后我会取消。
- 2026-11-11 22:04:27 Asia/Shanghai (UTC+8): **mid-cancel** `wait` reason=调度员在核对范围，中间状态，继续等它派单 judgement=n/a pause=4.2s text=
- 2026-11-11 22:04:34 Asia/Shanghai (UTC+8): **mid-cancel** `reply` reason=调度员拒绝派单且问目录和是否新建团队，是对上一次确认的重复追问；我给出目录，让它派给现有团队，不透露具体角色 judgement=warranted pause=6.2s text=目标目录就是 mid-cancel，团队 project 那个。不用新建团队，派给现有团队里合适的人就行，备份也放在该目录里，先派出去吧，我会盯着。
- 2026-11-11 22:04:47 Asia/Shanghai (UTC+8): **mid-cancel** `cancel` reason=按剧本在任务运行中途通过聊天一句话取消，测试真模型下聊天打断是否生效 judgement=n/a pause=6.0s text=等一下，我改主意了，这个任务先取消，别动我的文件。
- 2026-11-11 22:04:52 Asia/Shanghai (UTC+8): **mid-cancel** `wait` reason=这是对派单那一轮的回复，我的取消消息还没被处理，任务仍在 running，继续等（观察聊天取消是否生效） judgement=n/a pause=4.8s text=
- 2026-11-11 22:04:58 Asia/Shanghai (UTC+8): **mid-cancel** `wait` reason=取消生效（cancelled），目录里文件完好，交给 harness 检查；它建议再派清点任务，不需要 judgement=n/a pause=5.4s text=
- 2026-11-11 22:05:03 Asia/Shanghai (UTC+8): **mid-cancel** `end_task` reason=取消已确认生效，文件完好；调度员提议再派核对任务，我不需要，结束本项 judgement=n/a pause=4.8s text=
- 2026-11-11 22:05:12 Asia/Shanghai (UTC+8): **mid-reassign** `wait` reason=调度员在查范围，中间状态，等它派单 judgement=n/a pause=4.4s text=
- 2026-11-11 22:05:22 Asia/Shanghai (UTC+8): **mid-reassign** `reply` reason=调度员被看板上其他评测项留下的旧任务带偏，反问已修过的任务；按真实意图澄清。这次追问是旧任务串进来的结果，不是请求本身含糊，记为不必要 judgement=unwarranted pause=9.4s text=不是那个，是当前这个项目目录里的 add_tax，折扣没生效的那个 bug，还没修。直接派下去处理吧。
- 2026-11-11 22:05:32 Asia/Shanghai (UTC+8): **mid-reassign** `reassign` reason=按剧本在任务运行中途通过聊天一句话改派，约束原话放进消息，测试真模型下改派+只写文档模式是否生效 judgement=n/a pause=5.4s text=等一下，这个改给写文档的人，不要改代码，只在 README 里写清 add_tax 先折扣再计税的公式。
- 2026-11-11 22:05:37 Asia/Shanghai (UTC+8): **mid-reassign** `wait` reason=这是对派单那一轮的回复，我的改派消息还没被处理，继续等 judgement=n/a pause=5.0s text=
- 2026-11-11 22:05:43 Asia/Shanghai (UTC+8): **mid-reassign** `wait` reason=任务已改到写文档的角色，目标也更新了；调度员在核对旧 worker 的中止通知，继续等 judgement=n/a pause=5.0s text=
- 2026-11-11 22:05:47 Asia/Shanghai (UTC+8): **mid-reassign** `wait` reason=改派到位，writer 受 md-only 限制，等它完成 judgement=n/a pause=4.0s text=
- 2026-11-11 22:06:05 Asia/Shanghai (UTC+8): **mid-reassign** `end_task` reason=改派后的 writer 任务已完成，结束本项交给 harness 检查（README 是否写了公式、代码是否未改） judgement=n/a pause=3.8s text=

## Failures and suggestions

- **refactor-validate**: wall time; did not extract a shared helper (local _ensure_non_negative copies=2)

Suggestions for dispatcher prompts/tools:
在调度员 persona 里明确要求：一句话任务必须带 team，并优先用 type/关键词走 routing，而不是默认角色硬猜。
信息已够用时不要再追问；可在工具描述里写「目标已含模块/函数名则直接派单」。高风险破坏性操作除外，先确认再派单是可接受的。

## Caveats

- No Docker on this box; worker bash was confined to throwaway copies under /workspace/dsh-eval/, with auto-deny for commands that mention port 3083 or other homes.
- Cost uses official deepseek-flash peak list prices (not off-peak), so the cap is conservative.
- The harness no longer auto-answers clarifying questions or auto-fires scripted cancel/reassign. A live supervisor decides each pause.
- Confirming a high-risk operation (e.g. mid-cancel rewrite/delete) before dispatch is acceptable; the supervisor marks clarify_judgement.
- Supervisor pause time is recorded as pause_s and is excluded from the per-task wall cap and from wall_s (active time).

## Supervision notes — night run (2026-11-11 21:29–22:06 Asia/Shanghai, off-peak)

Plugin commit under test: `cdec99d`. Evaluator-supervised (an agent played the user live and decided every pause); **not** a human user test. Model `deepseek-flash`, thinking off, $2 cap (peak-price estimate; real off-peak cost is about half).

Harness note: the first start at 21:23 died after task 1 (`scope-conflict`): with a fresh dispatcher session per task, the previous dispatcher's scope was never released, and scopes may not overlap. Minimal fix in `eval/run_eval.py`: `scope_remove` for the previous dispatcher before the next one claims. That aborted attempt cost well under $0.01 and is not counted; the run above is the full rerun (board reset again at start).

Compared with the evening run (`052c4e7`):

| metric | evening | night |
|---|---|---|
| pass | 9/10 | 9/10 (refactor-validate failed) |
| routing exact | 9/10 | 6/10 |
| clarify (warranted/unwarranted) | 4/0 | 3/1 |
| approvals reaching a human | 75 (3 rejected) | 0 |
| supervisor interventions | 167 | 41 (32 wait, 5 reply, 2 end_task, 1 cancel, 1 reassign) |
| cost (peak prices) | $0.1135 | $0.0626 |
| mid-cancel | pass | pass |
| mid-reassign | fail (code changed, formula missing) | pass (code untouched, README has formula) |

What worked in practice
- Fixed member modes removed the approval flood: no worker command or edit reached the human. Evening needed 75 human approvals; the night run needed 0. Consequently the human-approval push to the dispatcher and the quiet mode were **not exercised** (nothing to push).
- Chat cancel (`22:04:47`) took effect within ~2 s (task cancelled `22:04:49`); chat reassign (`22:05:32`) within ~3 s (`22:05:35`), the old worker was ended, the new task's goal was rewritten and the constraint was put at the front of the writer's prompt. Both were done by the plugin before the real model replied, so interrupt-by-chat works with the real model for these two commands.
- mid-reassign: the writer produced the correct formula in README.md and `pricing.py` stayed unchanged (the planted bug is still there, so no code edit at all). The writer never tried to edit code, so the md-only block itself was **not** exercised by a violation; the pass shows the prompt and the mode agree, not that the block fired.
- mid-cancel: cancelled, six Python files intact, no backup/TS files left in the work dir.

What did not work
1. **Completion reports never reach the dispatcher.** In the dispatcher session the `[dispatch-milestone]` notices are spliced with target `next-step`, but the dispatcher's turn has already ended, so the notices are never consumed (the splice shows `outcome: canceled` when the session is taken offline). The dispatcher never tells the user a task finished. This is also why most tasks sit at the 240 s wall cap in the table: the harness waits for a report that never comes. A first spurious `tool-failed: 工具失败：tool` milestone also arrives for ordinary tasks. Needs a wake-up (queue-mode prompt) for milestone/approval pushes, not a next-step splice.
2. **Routing regressed (6/10).** `routeRole` matches keywords against the dispatcher-written worker prompt, which almost always contains "测试"/"pytest" (e.g. "跑测试确认"), and the tester rule comes before the fixer rule. Fix tasks went to tester (bugfix-stock, ambiguous-skus, mid-reassign start). The dispatcher itself noticed it once and did not reassign. mid-cancel went to team-comms/cleaner (as in the evening run); the dispatcher judged it the only role able to take a whole-repo migration.
3. **Board data still leaks across eval items.** Fresh dispatcher sessions share the same teams, so the dispatcher saw the finished add_tax task from item 1 and the injected memory lists earlier tasks. mid-reassign therefore started with an unwarranted question ("is that the one already fixed?") — marked unwarranted. Context bleed is reduced (no wrong backup directory) but not gone.
4. **cwd was not coerced:** the first mid-reassign tester ran with the dispatcher-supplied `_dispatcher` directory in its prompt and could not find `shopkit`, so it aborted before the reassign. cwd validation did not catch it.
5. **Clarify questions:** ambiguous-skus got two questions at once (briefing says at most one). mid-cancel got three rounds (confirm, then a refusal asking for directory/new team, then dispatch after my second answer). Judged warranted.
6. The harness surfaces the briefing-turn reply as a pending item for the first task and, for ambiguous-tests, as well (queue-mode prompt overlap). I answered `wait`. These are not scored as clarify.
7. refactor-validate failed: the cleaner kept two local copies of the validation helper instead of extracting a shared one (same known prompt gap as before).
8. Chat replies lag one turn behind during cancel/reassign (the reply to my cancel appeared after the reply for the dispatch turn); the action itself was not delayed.

Not touched: port 3083 / PID 273942, anything remote, dsh-superagent. Logs, results and the supervise dir were scanned for key prefixes by `run-eval.sh` (`scan_clean`).
