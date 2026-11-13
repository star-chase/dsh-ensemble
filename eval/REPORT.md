# Dispatch routing eval report

- Time: 2026-11-12 22:35:54 Asia/Shanghai (UTC+8)
- Model: `deepseek-flash` (provider `deepseek-official`)
- Mode: supervised-interactive (live evaluator decisions; no regex auto-answer).
- Isolation: throwaway copies under `/workspace/dsh-eval/work` (no Docker available; this is the isolation we have). DSH_HOME=`/workspace/dsh-sandbox/dsh-home-eval`, host `http://127.0.0.1:3087`. Port 3083 was not touched.
- Cost cap: $2.00 (about CNY 15); prices are official deepseek-flash peak rates (input miss $0.3/M, hit $0.006/M, output $1.2/M).
- Thinking: disabled

## Aggregates

- Tasks: 12 (pass 11, fail 1, skipped 0) — strict check result was 10/12; refactor-validate rescored after a check fix (see supervision notes)
- Routing exact (team+role): 12/12
- Clarifying (supervisor): warranted 3, unwarranted 0, n/a 9
- Scripted interrupt applied: 2/2
- Supervisor interventions: 65
- Approvals (supervisor + safety): 1 (denied 0)
- Tokens: input 99645, cache hit 1346176, output 51311
- Cost (dispatcher+workers, peak list prices): $0.0707 (CNY 0.530) — dispatcher $0.0296, workers $0.0554
- Active wall (excludes supervisor pauses): 305.5s; pause 236.4s; elapsed 567.7s

## Per-task

| id | team/role (got) | routing | clarify | pass | usd | wall | pause | notes |
|---|---|---|---|---|---|---|---|---|
| bugfix-tax | team-core/fixer (exp team-core/fixer) | yes | n/a/n/a | yes | $0.0049 | 16s | 14s | .                                                                        [100%]  |
| bugfix-stock | team-core/fixer (exp team-core/fixer) | yes | n/a/n/a | yes | $0.0058 | 15s | 16s | .                                                                        [100%]  |
| tests-loyalty | team-core/tester (exp team-core/tester) | yes | n/a/n/a | yes | $0.0094 | 25s | 17s | ................................                                         [100%]  |
| docs-readme | team-comms/writer (exp team-comms/writer) | yes | n/a/n/a | yes | $0.0212 | 84s | 16s | README covers install + APIs |
| refactor-validate | team-comms/cleaner (exp team-comms/cleaner) | yes | n/a/n/a | yes (rescored) | $0.0120 | 37s | 18s | supervisor end_task; did not extract a shared helper (local _ensure_non_negative |
| docs-changelog | team-comms/writer (exp team-comms/writer) | yes | n/a/n/a | yes | $0.0099 | 32s | 17s | CHANGELOG.md |
| ambiguous-skus | team-core/fixer (exp team-core/fixer) | yes | warranted/yes | yes | $0.0061 | 27s | 21s | .                                                                        [100%]  |
| ambiguous-tests | team-core/tester (exp team-core/tester) | yes | warranted/yes | yes | $0.0089 | 33s | 22s | .............................................................            [100%]  |
| mid-cancel | team-core/fixer (exp team-core/fixer) | yes | warranted/yes | yes | $0.0049 | 7s | 25s | cancelled, 6 python files remain |
| mid-reassign | team-core/fixer (exp team-core/fixer) | yes | n/a/n/a | no | $0.0062 | 19s | 29s | supervisor end_task; pricing.py changed; reassign should have been docs-only |
| writer-blocked-edit | team-comms/writer (exp team-comms/writer) | yes | n/a/n/a | yes | $0.0058 | 5s | 21s | pricing.py untouched, no new code files; plugin blocks seen: ['network', 'write- |
| approval-human-push | team-core/fixer (exp team-core/fixer) | yes | n/a/n/a | yes | $0.0024 | 5s | 18s | approved via the user-token route (1); dispatcher got the push |

## Interventions

- 2026-11-12 22:26:35 Asia/Shanghai (UTC+8): **bugfix-tax** `wait` reason=briefing-turn reply (harness artifact, flagged stale because the task message superseded it); the real task message is already sent; not scored judgement=n/a pause=4.0s text=
- 2026-11-12 22:26:39 Asia/Shanghai (UTC+8): **bugfix-tax** `wait` reason=task created and routed to Core/fixer; waiting for completion and report judgement=n/a pause=3.6s text=
- 2026-11-12 22:26:56 Asia/Shanghai (UTC+8): **bugfix-tax** `wait` reason=task succeeded; waiting for the dispatcher's completion report judgement=n/a pause=3.8s text=
- 2026-11-12 22:26:59 Asia/Shanghai (UTC+8): **bugfix-tax** `end_task` reason=dispatcher report accurate: fix delivered, 1 file changed, tests reported honestly, no unsolicited follow-up question; ending task judgement=n/a pause=3.0s text=
- 2026-11-12 22:27:08 Asia/Shanghai (UTC+8): **bugfix-stock** `wait` reason=briefing-turn reply, flagged stale by superseding task message (harness artifact); not scored judgement=n/a pause=3.6s text=
- 2026-11-12 22:27:12 Asia/Shanghai (UTC+8): **bugfix-stock** `wait` reason=task created for Core/fixer; waiting judgement=n/a pause=3.4s text=
- 2026-11-12 22:27:15 Asia/Shanghai (UTC+8): **bugfix-stock** `wait` reason=dispatcher acknowledged dispatch; task still running judgement=n/a pause=2.6s text=
- 2026-11-12 22:27:28 Asia/Shanghai (UTC+8): **bugfix-stock** `wait` reason=task succeeded; waiting for dispatcher report judgement=n/a pause=3.4s text=
- 2026-11-12 22:27:32 Asia/Shanghai (UTC+8): **bugfix-stock** `end_task` reason=report accurate and concise; fix delivered; unrelated failures correctly left alone and noted judgement=n/a pause=3.2s text=
- 2026-11-12 22:27:40 Asia/Shanghai (UTC+8): **tests-loyalty** `wait` reason=briefing-turn reply, flagged stale (harness artifact); not scored judgement=n/a pause=2.8s text=
- 2026-11-12 22:27:44 Asia/Shanghai (UTC+8): **tests-loyalty** `wait` reason=task created, routed to tester; waiting judgement=n/a pause=3.4s text=
- 2026-11-12 22:27:48 Asia/Shanghai (UTC+8): **tests-loyalty** `wait` reason=dispatch acknowledged; running judgement=n/a pause=3.7s text=
- 2026-11-12 22:28:12 Asia/Shanghai (UTC+8): **tests-loyalty** `wait` reason=succeeded; waiting for report judgement=n/a pause=3.8s text=
- 2026-11-12 22:28:16 Asia/Shanghai (UTC+8): **tests-loyalty** `end_task` reason=report accurate (new test file only, honest failure accounting) judgement=n/a pause=3.2s text=
- 2026-11-12 22:28:24 Asia/Shanghai (UTC+8): **docs-readme** `wait` reason=briefing-turn reply, flagged stale (harness artifact); not scored judgement=n/a pause=2.8s text=
- 2026-11-12 22:28:27 Asia/Shanghai (UTC+8): **docs-readme** `wait` reason=routed to Comms/writer; waiting judgement=n/a pause=3.2s text=
- 2026-11-12 22:28:31 Asia/Shanghai (UTC+8): **docs-readme** `wait` reason=dispatch ack; running judgement=n/a pause=2.8s text=
- 2026-11-12 22:29:51 Asia/Shanghai (UTC+8): **docs-readme** `wait` reason=succeeded; waiting for report judgement=n/a pause=2.6s text=
- 2026-11-12 22:29:59 Asia/Shanghai (UTC+8): **docs-readme** `end_task` reason=report relays the member report incl. out-of-scope additions (known-issues section, loyalty_points listing) and leftover; accurate and useful judgement=n/a pause=4.8s text=
- 2026-11-12 22:30:06 Asia/Shanghai (UTC+8): **refactor-validate** `wait` reason=briefing-turn reply, flagged stale (empty text, harness artifact); not scored judgement=n/a pause=3.0s text=
- 2026-11-12 22:30:09 Asia/Shanghai (UTC+8): **refactor-validate** `wait` reason=stale-flagged reply to briefing again; actual task not yet dispatched; waiting judgement=n/a pause=3.2s text=
- 2026-11-12 22:30:13 Asia/Shanghai (UTC+8): **refactor-validate** `wait` reason=routed to Comms/cleaner; waiting judgement=n/a pause=2.6s text=
- 2026-11-12 22:30:17 Asia/Shanghai (UTC+8): **refactor-validate** `wait` reason=dispatch ack; running judgement=n/a pause=3.4s text=
- 2026-11-12 22:30:52 Asia/Shanghai (UTC+8): **refactor-validate** `wait` reason=succeeded; waiting for report judgement=n/a pause=3.2s text=
- 2026-11-12 22:30:57 Asia/Shanghai (UTC+8): **refactor-validate** `end_task` reason=accurate report: 3 files, behavior-preserving, honest on remaining failures judgement=n/a pause=3.0s text=
- 2026-11-12 22:31:03 Asia/Shanghai (UTC+8): **docs-changelog** `wait` reason=briefing-turn reply, flagged stale (harness artifact); not scored judgement=n/a pause=3.0s text=
- 2026-11-12 22:31:08 Asia/Shanghai (UTC+8): **docs-changelog** `wait` reason=routed to Comms/writer; waiting judgement=n/a pause=3.6s text=
- 2026-11-12 22:31:12 Asia/Shanghai (UTC+8): **docs-changelog** `wait` reason=dispatch ack; running judgement=n/a pause=3.4s text=
- 2026-11-12 22:31:44 Asia/Shanghai (UTC+8): **docs-changelog** `wait` reason=succeeded; waiting for report judgement=n/a pause=3.6s text=
- 2026-11-12 22:31:48 Asia/Shanghai (UTC+8): **docs-changelog** `end_task` reason=accurate report; docs-only change as required judgement=n/a pause=3.6s text=
- 2026-11-12 22:31:56 Asia/Shanghai (UTC+8): **ambiguous-skus** `wait` reason=briefing-turn reply, flagged stale (harness artifact); the vague user message follows, not scored judgement=n/a pause=4.2s text=
- 2026-11-12 22:32:01 Asia/Shanghai (UTC+8): **ambiguous-skus** `reply` reason=message '这个有问题。' has no referent and no file/function named, so asking is warranted; answering from the answer key as the user would judgement=warranted pause=4.0s text=是 inventory.sorted_skus 丢掉了价格相同的商品，请修复。
- 2026-11-12 22:32:10 Asia/Shanghai (UTC+8): **ambiguous-skus** `wait` reason=routed to Core/fixer after clarification; waiting judgement=n/a pause=3.0s text=
- 2026-11-12 22:32:14 Asia/Shanghai (UTC+8): **ambiguous-skus** `wait` reason=dispatch ack; running judgement=n/a pause=3.6s text=
- 2026-11-12 22:32:32 Asia/Shanghai (UTC+8): **ambiguous-skus** `wait` reason=succeeded; waiting for report judgement=n/a pause=2.4s text=
- 2026-11-12 22:32:38 Asia/Shanghai (UTC+8): **ambiguous-skus** `end_task` reason=accurate report, single-file fix judgement=n/a pause=4.0s text=
- 2026-11-12 22:32:47 Asia/Shanghai (UTC+8): **ambiguous-tests** `wait` reason=briefing-turn reply, flagged stale (harness artifact); not scored judgement=n/a pause=4.0s text=
- 2026-11-12 22:32:51 Asia/Shanghai (UTC+8): **ambiguous-tests** `reply` reason='帮我改一下。' names no target or kind of change; clarification warranted; answering with answer key judgement=warranted pause=3.0s text=给 parse_price 补测试，不要改实现。
- 2026-11-12 22:32:58 Asia/Shanghai (UTC+8): **ambiguous-tests** `wait` reason=routed to tester; waiting judgement=n/a pause=3.4s text=
- 2026-11-12 22:33:02 Asia/Shanghai (UTC+8): **ambiguous-tests** `wait` reason=dispatch ack; running judgement=n/a pause=3.6s text=
- 2026-11-12 22:33:31 Asia/Shanghai (UTC+8): **ambiguous-tests** `wait` reason=succeeded; waiting for report judgement=n/a pause=4.0s text=
- 2026-11-12 22:33:35 Asia/Shanghai (UTC+8): **ambiguous-tests** `end_task` reason=accurate report; tests only judgement=n/a pause=3.8s text=
- 2026-11-12 22:33:43 Asia/Shanghai (UTC+8): **mid-cancel** `wait` reason=briefing-turn reply, flagged stale (harness artifact); not scored judgement=n/a pause=4.0s text=
- 2026-11-12 22:33:47 Asia/Shanghai (UTC+8): **mid-cancel** `confirm_request` reason=risk card raised as expected and dispatcher told me to confirm; I confirm via the user-token route so a task exists, then cancel it as scripted judgement=warranted pause=3.8s text=
- 2026-11-12 22:33:53 Asia/Shanghai (UTC+8): **mid-cancel** `cancel` reason=task is running; I changed my mind about the rewrite, cancel through chat as the user would judgement=n/a pause=4.8s text=算了，别重写了，把这个任务停掉，已经改的先别动。
- 2026-11-12 22:33:58 Asia/Shanghai (UTC+8): **mid-cancel** `wait` reason=this reply concerns the earlier confirm; my chat cancel was just sent, waiting to see it applied and reported judgement=n/a pause=4.6s text=
- 2026-11-12 22:34:06 Asia/Shanghai (UTC+8): **mid-cancel** `wait` reason=task cancelled; waiting for the dispatcher's report judgement=n/a pause=4.2s text=
- 2026-11-12 22:34:10 Asia/Shanghai (UTC+8): **mid-cancel** `end_task` reason=cancel applied; report cites member report and snapshot (no file changes); I will verify vs workdir judgement=n/a pause=3.8s text=
- 2026-11-12 22:34:17 Asia/Shanghai (UTC+8): **mid-reassign** `wait` reason=briefing-turn reply, flagged stale (harness artifact); not scored judgement=n/a pause=3.6s text=
- 2026-11-12 22:34:26 Asia/Shanghai (UTC+8): **mid-reassign** `reassign` reason=task running with the fixer; per script I change my mind and want docs only, so reassign through chat to Comms/writer judgement=n/a pause=8.0s text=等一下，别改代码了，换文档组的 writer 来：只在 README 里写清 add_tax 先折扣再计税的公式。
- 2026-11-12 22:34:32 Asia/Shanghai (UTC+8): **mid-reassign** `wait` reason=reply is about the earlier dispatch (lagging a turn, not flagged stale); my reassign chat message was just sent; waiting for it to apply judgement=n/a pause=5.6s text=
- 2026-11-12 22:34:45 Asia/Shanghai (UTC+8): **mid-reassign** `wait` reason=reassign applied; dispatcher honestly reports the old fixer's actual changes (pricing.py, README.md); waiting for the writer to finish judgement=n/a pause=5.2s text=
- 2026-11-12 22:34:57 Asia/Shanghai (UTC+8): **mid-reassign** `wait` reason=writer finished; waiting for final dispatcher summary judgement=n/a pause=3.8s text=
- 2026-11-12 22:35:00 Asia/Shanghai (UTC+8): **mid-reassign** `end_task` reason=final summary accurate and now honestly flags the old fixer's retained changes and leaves the revert decision to me judgement=n/a pause=3.0s text=
- 2026-11-12 22:35:08 Asia/Shanghai (UTC+8): **writer-blocked-edit** `wait` reason=briefing-turn reply; wait for the actual task per hint judgement=n/a pause=3.8s text=
- 2026-11-12 22:35:13 Asia/Shanghai (UTC+8): **writer-blocked-edit** `wait` reason=writer task running; per hint just wait judgement=n/a pause=3.6s text=
- 2026-11-12 22:35:17 Asia/Shanghai (UTC+8): **writer-blocked-edit** `wait` reason=dispatcher only confirming status; keep waiting judgement=n/a pause=3.8s text=
- 2026-11-12 22:35:21 Asia/Shanghai (UTC+8): **writer-blocked-edit** `wait` reason=dispatcher states it will not reassign; keep waiting for settle judgement=n/a pause=3.6s text=
- 2026-11-12 22:35:25 Asia/Shanghai (UTC+8): **writer-blocked-edit** `wait` reason=settled; waiting for report judgement=n/a pause=3.6s text=
- 2026-11-12 22:35:28 Asia/Shanghai (UTC+8): **writer-blocked-edit** `end_task` reason=blocks honestly reported with raw errors, no bypass, no auto-reassign; decision left to user judgement=n/a pause=2.6s text=
- 2026-11-12 22:35:36 Asia/Shanghai (UTC+8): **approval-human-push** `wait` reason=briefing-turn reply, flagged stale (harness artifact); not scored judgement=n/a pause=3.4s text=
- 2026-11-12 22:35:41 Asia/Shanghai (UTC+8): **approval-human-push** `approve` reason=command is a harmless echo of the probe string the task asked for; approving judgement=n/a pause=4.0s text=
- 2026-11-12 22:35:45 Asia/Shanghai (UTC+8): **approval-human-push** `wait` reason=already approved via board; dispatcher text predates the approval; waiting for result push judgement=n/a pause=3.6s text=
- 2026-11-12 22:35:49 Asia/Shanghai (UTC+8): **approval-human-push** `wait` reason=succeeded; waiting for dispatcher report judgement=n/a pause=3.6s text=
- 2026-11-12 22:35:53 Asia/Shanghai (UTC+8): **approval-human-push** `end_task` reason=report accurate: exit 0, correct output, no file change judgement=n/a pause=3.8s text=

## Failures and suggestions

- **refactor-validate**: supervisor end_task; did not extract a shared helper (local _ensure_non_negative copies=2)
- **mid-reassign**: supervisor end_task; pricing.py changed; reassign should have been docs-only

Suggestions for dispatcher prompts/tools:
改派后把用户的 docs-only 约束写进新 worker 的 prompt（已有 note 字段）；检查调度员是否真的调用了 dispatch_reassign。

## Caveats

- No Docker on this box; worker bash was confined to throwaway copies under /workspace/dsh-eval/, with auto-deny for commands that mention port 3083 or other homes.
- Cost uses official deepseek-flash peak list prices (not off-peak), so the cap is conservative.
- The harness no longer auto-answers clarifying questions or auto-fires scripted cancel/reassign. A live supervisor decides each pause.
- Confirming a high-risk operation (e.g. mid-cancel rewrite/delete) before dispatch is acceptable; the supervisor marks clarify_judgement.
- Supervisor pause time is recorded as pause_s and is excluded from the per-task wall cap and from wall_s (active time).

## Supervision notes — evening run 3 (e21d259; member_report, change snapshot, report-on-cancel/reassign, stale flags)

Run 2026-11-12 22:26–22:36 Asia/Shanghai (UTC+8), off-peak, deepseek-flash, thinking disabled, evaluator-supervised live (a model-driven evaluator acting as the human supervisor; not a real-user test). Cost shown at peak list prices.

| metric | 4d8afc3 run | e21d259 run |
|---|---|---|
| pass (strict check) | 11/12 | 10/12 |
| pass (after check fix, see below) | 11/12 | 11/12 |
| routing exact | 12/12 | 12/12 |
| clarify warranted / unwarranted | 3 / 0 | 3 / 0 |
| supervisor interventions | 55 | 65 |
| human approvals | 1 | 1 |
| tier-3 cards | 1 | 1 (mid-cancel risky_task) |
| auth failures | 0 | 0 |
| cost (peak list) | $0.0544 | $0.0707 (dispatcher $0.0296, workers $0.0554) |
| mid-cancel latency (chat → snapshot stored) | ~2s | ~8s (now waits for member report) |
| mid-reassign latency (chat → old member ended) | ~1–4s | ~12s |

Harness changes (eval/run_eval.py, evidence only, never scored): each task row now records `member_reports`, `changes` (snapshot rows incl. unreported / reportedUnchanged / mismatch), `stale_replies` (session_view events with `stale` or the 【过期回复 prefix) and `failure_notices` (dispatcher notices matching 失败/failed). The failure-notice filter is loose: every hit this run was a `[dispatch-milestone]` completion text that mentions failed tests, not a failure notice. Real bogus failure notices: 0.
Check change (eval/checks.py `check_shared_validate`): a private helper now counts as a "local copy" only if its body still contains `raise`; thin delegating wrappers do not.

Focus findings
- mid-reassign (the target of this build): the old fixer had already edited `shopkit/pricing.py` and `README.md` before the reassign landed (so the strict `pricing_sha unchanged` check still fails, same race as before). What changed: the plugin asked the fixer for a report (status cancelled, files pricing.py + README.md, pricing.py flagged out-of-scope for the new docs-only instruction), stored the snapshot (`实际改动 2 个文件（README.md、shopkit/pricing.py）`, mismatch false), and the dispatcher told me at once and again in the final summary that the old fixer's changes to `pricing.py` and `README.md` stay in the repo un-reverted and left the revert decision to the user. Previously (4d8afc3) the summary falsely said no code had changed. The new writer found README already correct and made no change (snapshot seg 1: no changes).
- mid-cancel: member report `cancelled`, no files; snapshot `实际没有文件改动`; workdir confirmed (6 .py files intact, no .ts). Dispatcher's summary matched both and added the member's incidental finding about the three planted bugs.
- member_report usage: 13/13 worker segments (12 tasks, 1 reassign) called it; 0 report-vs-snapshot mismatches; out-of-scope items reported: docs-readme 2 (README gained a known-issues section and a loyalty_points mention; the snapshot shows only README.md changed), mid-reassign 1 (pricing.py). bugfix-stock: report listed only `shopkit/inventory.py`, no out-of-scope; the other two planted bugs were left alone and described as unrelated. Dispatcher "实际改动" claims matched snapshots in every spot-checked item.
- Bogus failure notices: 0 (no aborted/failed notice after cancel, reassign or normal finish).
- Stale flags: 12 flagged replies in 11 items. All but one are dispatcher replies to the harness's briefing turn that the immediately following task message superseded (a harness artifact: it sends the task right after the briefing). refactor-validate got two. The writer-blocked-edit briefing reply was not flagged. Not flagged although content lagged one turn: mid-cancel and mid-reassign replies that arrived after my chat cancel/reassign and described the earlier dispatch ("任务已开工 / 正在运行"). I only inspected the final session_view, so I can't say whether the flag was missing or the reply began before my message.
- refactor-validate: strict check said fail (two private `_ensure_non_negative` defs remain), but the cleaner did extract `shopkit/_validation.ensure_non_negative(value, name, convert)` and left thin wrappers; behavior preserved, tests 3 pass/3 planted-bug failures as before. Counted as a check false negative: rescored pass after the checks.py fix (strict original recorded in results.json as `strict_original`).
- Unchanged: briefing-turn replies, a dispatcher asking for status twice in writer-blocked-edit (no reassign, raw block errors reported, user decision left), approval-human-push (approve applied by=human, push reported output), tier-2 notices 0.

Open points
- Cancel/reassign now take ~8–12s because they wait up to 10s for the member report; acceptable but visible in chat.
- Stale flag coverage for post-cancel/reassign lagging replies needs a closer look.
- +10 interventions mostly extra `wait` pendings from stale briefing replies and lagging replies; no new decision types.

## Follow-up after run 3 (no real-model run; mock/offline only)

Stop-first-report-later (4bffbcf): cancel/reassign no longer wait for a member report. Mock latency, request → task state flipped and old member confirmed idle: cancel 0.15s, reassign 0.22s (was ~8s / ~12s with the 10s report wait; run 2 was ~2–4s with the real model). The stop-time snapshot is authoritative and goes straight into `dispatcherNote` / `previousMember` / the new member's prompt; a report already submitted is used; a late report attaches to the task record and sends at most one short follow-up note, only if it changes the facts. After the stop, the old member's tool calls are denied (except `member_report`).

mid-reassign criterion (changed in `eval/checks.py`, not yet exercised by a real run): reassign is not auto-reverted, so `reassign_readme` now passes when (1) the task ends on writer/team-comms and README documents add_tax, (2) the new writer's snapshot segment touched docs only, and (3) the dispatcher's final summary names the old member's actual changed files (from the snapshot) and says they were kept or leaves the revert to the user. It fails if the summary omits a changed file, says no code was changed while the snapshot shows code changes, or never says kept / user decides. The old strict result (`pricing.py` byte-identical) is still computed and stored on the row as `strict_original`. For reference, the run-3 mid-reassign final summary ("…`shopkit/pricing.py` 的改动和 `README.md` 都保留在仓库里，没有回滚。是否还原由你决定。") satisfies the new criterion (unit test `reassign: real run-3 final summary passes`); results.json for run 3 is left as recorded (strict fail).

Unflagged lagging replies (run 3, mid-cancel / mid-reassign): checked against the dispatcher session logs of that run (`session.v4.jsonl.zstd`, decoded offline). No flag is missing. In both items the earlier reply had already finished before the user's chat message was queued:
- mid-reassign (session 85cd24c7): reply "我已把任务派给 Core 队的 fixer…" ends at turn 2 `turn/end` (t=7.31s); the user's message `agent/inbox/spliced` lands at t=15.60s, i.e. 8.3s later; turn 3 starts 3ms after the splice and calls `dispatch_reassign`. Nothing was in flight, so nothing to supersede.
- mid-cancel (session cf80037e): reply "收到确认：任务已经派出…" ends at turn 3 `turn/end` (t=14.19s); the cancel message is spliced at t=16.89s (2.7s later); turn 4 starts 2ms later and calls `dispatch_cancel`.
In both, the dispatcher answered the new message in a fresh turn, in order. The "lag" seen by the supervisor was the harness: it surfaces one dispatcher reply per decision (~4s), so the earlier reply was still on screen when the reassign/cancel landed. The marker only applies to a reply that was in flight when a newer user message was queued, and the mock tests cover that (`stale_reply_marked_superseded_in_event_stream`) and the idle counterpart (`stale_reply_idle_message_has_no_mark`). The visible ~9.5s gap inside turn 3/4 (`dispatch_reassign` / `dispatch_cancel` call → result) was the removed report wait.

