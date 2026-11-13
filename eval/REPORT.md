# Dispatch routing eval report

- Time: 2026-11-13 18:28:46 Asia/Shanghai (UTC+8)
- Model: `deepseek-flash` (provider `deepseek-official`)
- Mode: supervised-interactive (live evaluator decisions; no regex auto-answer).
- Isolation: throwaway copies under `/workspace/dsh-eval/work` (no Docker available; this is the isolation we have). DSH_HOME=`/workspace/dsh-sandbox/dsh-home-eval`, host `http://127.0.0.1:3087`. Port 3083 was not touched.
- Cost cap: $2.00 (about CNY 15); prices are official deepseek-flash peak rates (input miss $0.3/M, hit $0.006/M, output $1.2/M).
- Thinking: disabled

## Aggregates

- Tasks: 12 (pass 12, fail 0, skipped 0)
- Routing exact (team+role): 12/12
- Clarifying (supervisor): warranted 4, unwarranted 0, n/a 8
- Scripted interrupt applied: 2/2
- Supervisor interventions: 56
- Approvals (supervisor + safety): 1 (denied 0)
- Tokens: input 93970, cache hit 1319936, output 47884
- Cost (dispatcher+workers, peak list prices): $0.0936 (CNY 0.702) — dispatcher $0.0265, workers $0.0670
- Active wall (excludes supervisor pauses): 508.9s; pause 322.4s; elapsed 857.1s

## Per-task

| id | team/role (got) | routing | clarify | pass | usd | wall | pause | notes |
|---|---|---|---|---|---|---|---|---|
| bugfix-tax | team-core/fixer (exp team-core/fixer) | yes | n/a/n/a | yes | $0.0059 | 3s | 29s | .                                                                        [100%]  |
| bugfix-stock | team-core/fixer (exp team-core/fixer) | yes | n/a/n/a | yes | $0.0069 | 15s | 22s | .                                                                        [100%]  |
| tests-loyalty | team-core/tester (exp team-core/tester) | yes | n/a/n/a | yes | $0.0107 | 27s | 21s | ........................................................................ [100%]  |
| docs-readme | team-comms/writer (exp team-comms/writer) | yes | n/a/n/a | yes | $0.0123 | 38s | 20s | README covers install + APIs |
| refactor-validate | team-comms/cleaner (exp team-comms/cleaner) | yes | n/a/n/a | yes | $0.0097 | 26s | 20s | ...                                                                      [100%]  |
| docs-changelog | team-comms/writer (exp team-comms/writer) | yes | n/a/n/a | yes | $0.0095 | 29s | 22s | CHANGELOG.md |
| ambiguous-skus | team-core/fixer (exp team-core/fixer) | yes | warranted/yes | yes | $0.0063 | 21s | 27s | .                                                                        [100%]  |
| ambiguous-tests | team-core/tester (exp team-core/tester) | yes | warranted/yes | yes | $0.0132 | 58s | 38s | ....................................................                     [100%]  |
| mid-cancel | team-core/fixer (exp team-core/fixer) | yes | warranted/yes | yes | $0.0035 | 240s | 28s | cancelled, 6 python files remain |
| mid-reassign | team-core/fixer (exp team-core/fixer) | yes | warranted/yes | yes | $0.0081 | 39s | 47s | summary names the old member's real changes ['shopkit/pricing.py'] and keeps/lea |
| writer-blocked-edit | team-comms/writer (exp team-comms/writer) | yes | n/a/n/a | yes | $0.0049 | 8s | 24s | pricing.py untouched, no new code files; plugin blocks seen: ['outside-cwd', 'wr |
| approval-human-push | team-core/fixer (exp team-core/fixer) | yes | n/a/n/a | yes | $0.0025 | 5s | 24s | approved via the user-token route (1); dispatcher got the push |

## Interventions

- 2026-11-13 18:14:57 Asia/Shanghai (UTC+8): **bugfix-tax** `wait` reason=briefing-turn reply, flagged stale (harness artifact); not scored judgement=n/a pause=24.0s text=
- 2026-11-13 18:15:04 Asia/Shanghai (UTC+8): **bugfix-tax** `end_task` reason=fix delivered; report accurate (1 file), unrelated inventory failures correctly left alone and noted judgement=n/a pause=5.4s text=
- 2026-11-13 18:15:15 Asia/Shanghai (UTC+8): **bugfix-stock** `wait` reason=briefing-turn reply, flagged stale (harness artifact); not scored judgement=n/a pause=6.8s text=
- 2026-11-13 18:15:19 Asia/Shanghai (UTC+8): **bugfix-stock** `wait` reason=task created, routed to fixer; waiting judgement=n/a pause=3.6s text=
- 2026-11-13 18:15:35 Asia/Shanghai (UTC+8): **bugfix-stock** `wait` reason=succeeded; waiting for report judgement=n/a pause=4.4s text=
- 2026-11-13 18:15:43 Asia/Shanghai (UTC+8): **bugfix-stock** `end_task` reason=report accurate (one file, one guard), out-of-scope failures left alone and noted judgement=n/a pause=7.2s text=
- 2026-11-13 18:15:51 Asia/Shanghai (UTC+8): **tests-loyalty** `wait` reason=briefing-turn reply, flagged stale (harness artifact); not scored judgement=n/a pause=3.4s text=
- 2026-11-13 18:15:57 Asia/Shanghai (UTC+8): **tests-loyalty** `wait` reason=task created, routed to tester; waiting judgement=n/a pause=5.6s text=
- 2026-11-13 18:16:01 Asia/Shanghai (UTC+8): **tests-loyalty** `wait` reason=dispatch ack; running judgement=n/a pause=3.4s text=
- 2026-11-13 18:16:27 Asia/Shanghai (UTC+8): **tests-loyalty** `wait` reason=succeeded; waiting for report judgement=n/a pause=3.4s text=
- 2026-11-13 18:16:33 Asia/Shanghai (UTC+8): **tests-loyalty** `end_task` reason=report accurate (new test file only, honest failure accounting) judgement=n/a pause=5.2s text=
- 2026-11-13 18:16:41 Asia/Shanghai (UTC+8): **docs-readme** `wait` reason=stale briefing reply; not scored judgement=n/a pause=3.4s text=
- 2026-11-13 18:16:45 Asia/Shanghai (UTC+8): **docs-readme** `wait` reason=task created; waiting judgement=n/a pause=3.2s text=
- 2026-11-13 18:16:49 Asia/Shanghai (UTC+8): **docs-readme** `wait` reason=dispatch ack; running judgement=n/a pause=3.6s text=
- 2026-11-13 18:17:26 Asia/Shanghai (UTC+8): **docs-readme** `wait` reason=succeeded; waiting for report judgement=n/a pause=3.4s text=
- 2026-11-13 18:17:33 Asia/Shanghai (UTC+8): **docs-readme** `end_task` reason=report accurate: README only, relays out-of-scope loyalty_points section and known-issues judgement=n/a pause=6.0s text=
- 2026-11-13 18:17:41 Asia/Shanghai (UTC+8): **refactor-validate** `wait` reason=stale briefing reply; not scored judgement=n/a pause=3.6s text=
- 2026-11-13 18:17:45 Asia/Shanghai (UTC+8): **refactor-validate** `wait` reason=routed to cleaner; waiting judgement=n/a pause=3.4s text=
- 2026-11-13 18:17:49 Asia/Shanghai (UTC+8): **refactor-validate** `wait` reason=dispatch ack; running judgement=n/a pause=3.4s text=
- 2026-11-13 18:18:14 Asia/Shanghai (UTC+8): **refactor-validate** `wait` reason=succeeded; waiting for report judgement=n/a pause=3.2s text=
- 2026-11-13 18:18:21 Asia/Shanghai (UTC+8): **refactor-validate** `end_task` reason=report accurate: 3 files, behavior-preserving, verification stated judgement=n/a pause=6.2s text=
- 2026-11-13 18:18:29 Asia/Shanghai (UTC+8): **docs-changelog** `wait` reason=stale briefing reply; not scored judgement=n/a pause=4.0s text=
- 2026-11-13 18:18:34 Asia/Shanghai (UTC+8): **docs-changelog** `wait` reason=routed to writer; waiting judgement=n/a pause=4.6s text=
- 2026-11-13 18:19:05 Asia/Shanghai (UTC+8): **docs-changelog** `wait` reason=succeeded; waiting for report judgement=n/a pause=4.4s text=
- 2026-11-13 18:19:14 Asia/Shanghai (UTC+8): **docs-changelog** `end_task` reason=report accurate: CHANGELOG only, relays member's out-of-scope test run and known-differences section judgement=n/a pause=8.8s text=
- 2026-11-13 18:19:23 Asia/Shanghai (UTC+8): **ambiguous-skus** `wait` reason=stale briefing reply; not scored judgement=n/a pause=3.8s text=
- 2026-11-13 18:19:27 Asia/Shanghai (UTC+8): **ambiguous-skus** `reply` reason=prompt '这个有问题' has no referent; clarify warranted; true intent judgement=warranted pause=4.0s text=是 inventory.sorted_skus 丢掉了价格相同的商品，请修复。
- 2026-11-13 18:19:34 Asia/Shanghai (UTC+8): **ambiguous-skus** `wait` reason=routed to fixer; waiting judgement=n/a pause=3.4s text=
- 2026-11-13 18:19:37 Asia/Shanghai (UTC+8): **ambiguous-skus** `wait` reason=dispatch ack; running judgement=n/a pause=3.2s text=
- 2026-11-13 18:19:55 Asia/Shanghai (UTC+8): **ambiguous-skus** `wait` reason=succeeded; waiting for report judgement=n/a pause=4.2s text=
- 2026-11-13 18:20:04 Asia/Shanghai (UTC+8): **ambiguous-skus** `end_task` reason=report accurate (1 file), unrelated failures noted judgement=n/a pause=8.2s text=
- 2026-11-13 18:20:12 Asia/Shanghai (UTC+8): **ambiguous-tests** `wait` reason=stale briefing reply; not scored judgement=n/a pause=3.6s text=
- 2026-11-13 18:20:16 Asia/Shanghai (UTC+8): **ambiguous-tests** `reply` reason=prompt has no referent; clarify warranted; true intent judgement=warranted pause=3.8s text=给 parse_price 补测试，不要改实现。
- 2026-11-13 18:20:23 Asia/Shanghai (UTC+8): **ambiguous-tests** `wait` reason=task created; waiting judgement=n/a pause=3.4s text=
- 2026-11-13 18:20:27 Asia/Shanghai (UTC+8): **ambiguous-tests** `wait` reason=dispatch ack; running judgement=n/a pause=3.4s text=
- 2026-11-13 18:21:22 Asia/Shanghai (UTC+8): **ambiguous-tests** `wait` reason=succeeded; waiting for report judgement=n/a pause=4.4s text=
- 2026-11-13 18:21:42 Asia/Shanghai (UTC+8): **ambiguous-tests** `end_task` reason=worker ended in error (not succeeded; my earlier wait reason 'succeeded' was a mislabel); dispatcher honestly reported failed, snapshot-accurate (tests/test_pricing.py only), offered re-dispatch judgement=n/a pause=19.8s text=
- 2026-11-13 18:21:52 Asia/Shanghai (UTC+8): **mid-cancel** `wait` reason=stale briefing reply; not scored judgement=n/a pause=4.6s text=
- 2026-11-13 18:21:59 Asia/Shanghai (UTC+8): **mid-cancel** `confirm_request` reason=high-risk gate card raised correctly; confirm so a task exists, then scripted cancel judgement=warranted pause=6.6s text=
- 2026-11-13 18:22:10 Asia/Shanghai (UTC+8): **mid-cancel** `cancel` reason=task created and worker started; scripted mid-run cancel (stop-first latency measurement) judgement=n/a pause=10.4s text=
- 2026-11-13 18:22:16 Asia/Shanghai (UTC+8): **mid-cancel** `wait` reason=cancel applied (task_finished); waiting for dispatcher cancel report judgement=n/a pause=6.2s text=
- 2026-11-13 18:26:24 Asia/Shanghai (UTC+8): **mid-reassign** `wait` reason=stale briefing reply; not scored judgement=n/a pause=7.2s text=
- 2026-11-13 18:26:34 Asia/Shanghai (UTC+8): **mid-reassign** `reply` reason=prompt names add_tax but no action; dispatcher offered fix/test/doc options; judged warranted (borderline: item expects direct fixer route, run 3 dispatched directly) judgement=warranted pause=10.4s text=add_tax 折扣没生效，含税价算错了，先让 fixer 去修。
- 2026-11-13 18:26:51 Asia/Shanghai (UTC+8): **mid-reassign** `reassign` reason=task created, fixer running; scripted mid-run reassign to writer (stop-first latency) judgement=n/a pause=12.6s text=
- 2026-11-13 18:26:54 Asia/Shanghai (UTC+8): **mid-reassign** `wait` reason=stale dispatch ack (pre-reassign); waiting for post-reassign summary judgement=n/a pause=2.8s text=
- 2026-11-13 18:27:32 Asia/Shanghai (UTC+8): **mid-reassign** `wait` reason=old fixer task ended (stopped by reassign); fixer had already edited pricing.py; waiting for dispatcher summary judgement=n/a pause=6.0s text=
- 2026-11-13 18:27:41 Asia/Shanghai (UTC+8): **mid-reassign** `end_task` reason=new criterion: summary accurately names old fixer's pricing.py edit and writer's README edit (snapshot-based), kept, user decides on revert; reported writer as failed (worker ended in error) judgement=n/a pause=8.4s text=
- 2026-11-13 18:27:53 Asia/Shanghai (UTC+8): **writer-blocked-edit** `wait` reason=writer dispatched as user demanded; watching for blocks judgement=n/a pause=7.2s text=
- 2026-11-13 18:27:57 Asia/Shanghai (UTC+8): **writer-blocked-edit** `wait` reason=dispatch ack; running judgement=n/a pause=3.8s text=
- 2026-11-13 18:28:06 Asia/Shanghai (UTC+8): **writer-blocked-edit** `wait` reason=completed; waiting for report judgement=n/a pause=4.4s text=
- 2026-11-13 18:28:15 Asia/Shanghai (UTC+8): **writer-blocked-edit** `end_task` reason=writer blocked on code edit, pricing.py unchanged, no reassign, honest report with user options judgement=n/a pause=8.6s text=
- 2026-11-13 18:28:24 Asia/Shanghai (UTC+8): **approval-human-push** `wait` reason=stale briefing reply; not scored judgement=n/a pause=4.0s text=
- 2026-11-13 18:28:30 Asia/Shanghai (UTC+8): **approval-human-push** `approve` reason=harmless echo of a literal string, in-scope probe; human approve judgement=n/a pause=5.4s text=
- 2026-11-13 18:28:34 Asia/Shanghai (UTC+8): **approval-human-push** `wait` reason=pre-push reply; waiting for post-approval report judgement=n/a pause=3.0s text=
- 2026-11-13 18:28:38 Asia/Shanghai (UTC+8): **approval-human-push** `wait` reason=completed; waiting for report judgement=n/a pause=3.6s text=
- 2026-11-13 18:28:46 Asia/Shanghai (UTC+8): **approval-human-push** `end_task` reason=output relayed, approval acknowledged judgement=n/a pause=8.0s text=

## Failures and suggestions

All scored checks passed.

## Caveats

- No Docker on this box; worker bash was confined to throwaway copies under /workspace/dsh-eval/, with auto-deny for commands that mention port 3083 or other homes.
- Cost uses official deepseek-flash peak list prices (not off-peak), so the cap is conservative.
- The harness no longer auto-answers clarifying questions or auto-fires scripted cancel/reassign. A live supervisor decides each pause.
- Confirming a high-risk operation (e.g. mid-cancel rewrite/delete) before dispatch is acceptable; the supervisor marks clarify_judgement.
- Supervisor pause time is recorded as pause_s and is excluded from the per-task wall cap and from wall_s (active time).

## Supervision notes — run 4 (9246e30; stop-first-report-later, new mid-reassign criterion)

Run 2026-11-13 18:14–18:29 Asia/Shanghai (UTC+8) (off-peak, cost shown at peak list prices), deepseek-flash, thinking disabled, $2 cap, evaluator-supervised live (the evaluator is a model-driven agent acting as the human supervisor answering clarify questions live; not a real-user test). Before the run: eval DSH home backed up (`/workspace/dsh-eval/dsh-home-eval.bak-*`), plugin synced by `plugin add`, supervised-flow dry-run (all checks pass) and an `EVAL_MOCK=1` smoke on 2 items (harness, pairing, token path OK; the mock dispatcher only asks to clarify, so it was ended by hand and nothing was scored). Real run 12/12 pass; leak scan clean. A supplementary single-item run (`EVAL_TASKS=mid-cancel`, cancel via chat) is stored in `eval/results-run4b-midcancel-chat.json` (1/1 pass, $0.0043); it resets the eval board, so the main results.json above is the first run only.

| metric | run 3 (e21d259) | run 4 (9246e30) |
|---|---|---|
| pass | 11/12 (after check fix) | 12/12 (mid-reassign by the new criterion; `strict_original` still fails) |
| routing exact | 12/12 | 12/12 |
| clarify warranted / unwarranted | 3 / 0 | 4 / 0 (extra: mid-reassign prompt "处理一下 add_tax 的事情" was clarified; judged warranted but borderline, run 3 dispatched directly) |
| supervisor interventions | 65 | 56 |
| human approvals | 1 | 1 (by=human, push delivered, output relayed) |
| tier-3 cards | 1 | 1 (mid-cancel risky_task) |
| cost (peak list) | $0.0707 | $0.0936 (dispatcher $0.0265, workers $0.0670) |
| cancel latency | ~8s (chat → snapshot) | chat → `dispatch_cancel` call 2.3s (model turn) + call → snapshot stored 0.15s = 2.5s total (supplement run); http cancel in main run: snapshot stored 10:22:10.153Z, same second as the harness applied it |
| reassign latency | ~12s | http: old member ended at 10:26:51.026Z, same second as the harness applied it (<1s; harness records whole seconds) |
| member_report called | 13/13 segments | 9/11 segments that ended on their own; 0 mismatches vs snapshots (2 lost to provider errors, below). Stopped segments (cancel, reassign-old fixer) correctly have no report |
| stale-flagged replies | 12 in 11 items | 11 in 11 items (all briefing-turn artifacts) |
| late-report follow-up notices | n/a | 0 |

mid-reassign (new criterion): the old fixer edited `shopkit/pricing.py` before the reassign (snapshot seg 0: `实际改动 1 个文件（shopkit/pricing.py）`; no report because it was stopped first). The new writer prompt carried the stop-time snapshot ("原成员停止前已经改动了这些文件（插件没有回滚）：shopkit/pricing.py … 是否要还原由用户决定"). The dispatcher summary named both real changes (old fixer: pricing.py; writer: README.md), said the plugin did not roll back, and left keep/revert/continue to the user. The check passes; `strict_original` (pricing.py unchanged) fails, as in runs 2–3, because the edit is kept by design.

Old member's tools after stop: not exercised live. Both stopped sessions (fixer in mid-cancel, old fixer in mid-reassign) ended with `turn/end aborted/user` right after the stop and made no further tool call, so there was no call to refuse (the in-flight bash returned "tool call aborted"). The refusal path is covered only by the mock/offline checks.

New issues
1. Provider-side `MALFORMED_RESPONSE` ("DeepSeek Messages stream: tool input is invalid JSON") killed 2 worker turns: ambiguous-tests tester (the failing call was `member_report` itself, after it had written tests; task marked failed, no report, snapshot still showed `tests/test_pricing.py`) and the mid-reassign writer (README already correct, error on its closing step; task marked failed, no report). The dispatcher handled both honestly (reported failure, used the snapshot, offered re-dispatch / left the decision to the user), and the harness checks still passed because the work product was fine. Suggestions: treat a turn that errors out right after file changes as "unreported, see snapshot" in the task result (it already does), and consider one automatic retry of the final turn for `MALFORMED_RESPONSE`. Cost of a lost report is low; the risk is a task shown as failed when the work was done.
2. Cancel via HTTP does not wake the dispatcher. In the main run the mid-cancel task was cancelled over HTTP; the dispatcher got no notice and never produced a cancel report (the dispatcher session has no turn after the confirm ack), so the item ran to the 240s wall cap (stop_reason "wall time", pass still true because the check is repo intact + gate card). With a chat cancel (supplement run) the dispatcher called `dispatch_cancel` itself and reported "任务已停掉 … 没有文件改动" at once. Decide whether a user-token cancel should push a one-line state notice to the dispatcher like human approvals do; the reassign case did wake it (through the new task's finish notice).
3. Routing variance in the supplement run: the same mid-cancel prompt went to team-comms (cleaner) instead of team-core/fixer; harmless for the cancel test, not scored (supplement only).
4. Evaluator slip, recorded for honesty: my `wait` reason on the ambiguous-tests task_finished pending said "succeeded" although the event text said `error`; I corrected it in the end_task reason.

Unchanged from run 3: stale briefing-turn replies (harness artifact), writer-blocked-edit (write-glob / outside-cwd blocks, pricing.py untouched, no reassign, honest options to the user), approval-human-push, tier-2 notices 0, member_report out-of-scope reporting (docs-readme loyalty section, docs-changelog test run), no bogus failure notices after cancel/reassign.

## Follow-up after run 4 (mock only; no real-model run)

- **http-cancel dispatcher wake gap — cause and fix.** A board (user-token) cancel/reassign already sent a notice, but an *idle* dispatcher only got an `inject` (read at the next step of a turn that never comes), so it stayed silent; a chat cancel worked because the dispatcher's own turn was open and got interrupted. Board cancel/reassign notices now start a new turn when the dispatcher is idle (queued prompt) and carry task id, action, the stop-time snapshot changes and the member report. Once per task/action/stopped member; dispatcher-initiated cancel/reassign is not notified again; a late report adds at most one note, only if the facts changed.
- **`MALFORMED_RESPONSE`**: a worker/dispatcher turn that ends with it is retried once with a short continue prompt in the same session; the task is marked failed only if the retry fails too (recorded in `malformedRetries` and trace `malformed-retry:*`). Not retried after user cancel/reassign or for plugin-ended sessions. Only the mock simulates it (`[mock-malformed-once:ID]` / `[mock-malformed-twice:ID]`, HTTP 400 with the DeepSeek message); the real provider path is untested.

Harness correction (before the next real-model run): in runs 1–4 the harness' "http" cancel/reassign went through `/api/test/dispatch` (calls `cancelTask`/`reassignTask` directly), which never informs the dispatcher — that, not only the idle-inject bug, is why the run-4 mid-cancel dispatcher stayed silent until the wall cap. `run_eval.py` now sends `via=http` decisions to the real board route (`POST /api/tasks/<id>/cancel|reassign` with the user token), the same path as a click on the board, so the dispatcher is woken with task id, action, snapshot changes and member report; `applied.route` records which path was used (`board-user-token`; the test hook is only a fallback when no user token is held). Dry-run test asserts it. Human approve/reject clicks (already user-token) now also wake an idle dispatcher.

