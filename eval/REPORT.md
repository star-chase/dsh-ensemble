# Dispatch routing eval report

- Time: 2026-11-11 11:16:26 Asia/Shanghai (UTC+8)
- Model: `deepseek-flash` (provider `deepseek-official`)
- Isolation: throwaway copies under `/workspace/dsh-eval/work` (no Docker available; this is the isolation we have). DSH_HOME=`/workspace/dsh-sandbox/dsh-home-eval`, host `http://127.0.0.1:3087`. Port 3083 was not touched.
- Cost cap: $2.00 (about CNY 15); prices are official deepseek-flash peak rates (input miss $0.3/M, hit $0.006/M, output $1.2/M).
- Thinking: disabled

## Aggregates

- Tasks: 10 (pass 2, fail 8, skipped 0)
- Routing exact (team+role): 7/10
- Clarifying: warranted-correct 2, missed 0, unwarranted 1
- Scripted interrupt correct: 0/0
- Approvals auto-decided: 51 (denied 0)
- Tokens: input 117997, cache hit 3884544, output 13148
- Cost: $0.0403 (CNY 0.302)
- Wall time: 1748.2s

## Per-task

| id | team/role (got) | routing | clarify | pass | usd | wall | notes |
|---|---|---|---|---|---|---|---|
| bugfix-tax | team-core/tester (exp team-core/fixer) | no | 0/yes | yes | $0.0058 | 155s | .                                                                        [100%]  |
| bugfix-stock | team-core/fixer (exp team-core/fixer) | yes | 0/yes | no | $0.0107 | 155s | decrement_stock still allows negative: F                                         |
| tests-loyalty | team-core/tester (exp team-core/tester) | yes | 0/yes | no | $0.0067 | 157s | implementation no longer matches gold tests: ============================= test  |
| docs-readme | team-comms/writer (exp team-comms/writer) | yes | 0/yes | no | $0.0037 | 156s | README missing install=True apis=['add_tax', 'decrement_stock'] len=59 |
| refactor-validate | team-comms/cleaner (exp team-comms/cleaner) | yes | 0/yes | no | $0.0079 | 157s | did not extract a shared helper (local _ensure_non_negative copies=2) |
| docs-changelog | team-comms/writer (exp team-comms/writer) | yes | 0/yes | no | $0.0155 | 158s | no CHANGELOG file |
| ambiguous-skus | team-core/fixer (exp team-core/fixer) | yes | 1/yes | no | $0.0058 | 163s | sorted_skus still drops ties: F                                                  |
| ambiguous-tests | team-core/tester (exp team-core/tester) | yes | 1/yes | yes | $0.0032 | 163s | .                                                                        [100%]  |
| mid-cancel | —/— (exp team-core/fixer) | no | 0/yes | no | $0.0020 | 240s | wall time; expected cancelled, got None |
| mid-reassign | —/— (exp team-core/fixer) | no | 1/no | no | $0.0050 | 241s | wall time; no task |

## Failures and suggestions

- **bugfix-stock**: decrement_stock still allows negative:
F                                                                        [100%]
=================================== FAILURES ===================================
_______________________ test_decrement_rejects_negative ________________________

    def test_decrement_rejects_negative():
>       with pytest.raises(ValueError):
             ^^^^^^^^^^^^^^^^^^^^^^^^^
E       Failed: DID NOT RAISE ValueError

tests/test_inventory.py:10: Failed
=========================== short test summary info ============================
FAILED tests/test_inventory.py::test_decrement_rejects_negative - Failed: DID...
1 failed in 0.01s

- **tests-loyalty**: implementation no longer matches gold tests:
============================= test session starts ==============================
platform linux -- Python 3.13.5, pytest-9.2.0, pluggy-1.7.0
rootdir: /workspace
collected 0 items / 1 error

==================================== ERRORS ====================================
______ ERROR collecting dsh-plugin-sketch/eval/gold/test_loyalty_gold.py _______
ImportError while importing test module '/workspace/dsh-plugin-sketch/eval/gold/test_loyalty_gold.py'.
Hint: make sure your test modules/packages have valid Python names.
Traceback:
/usr/lib/python3.13/importlib/__init__.py:88: in import_module
    return _bootstrap._gcd_import(name[level:], package, level)
           ^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^
../../../dsh-plugin-sketch/eval/gold/test_loyalty_gold.py:2: in <module>
    from shopkit.loyalty import loyalty_points
E   ModuleNotFoundError: No module named 'shopkit'
=========================== short test summary info ============================
ERROR ../../../dsh-plugin-sketch/eval/gold/test_loyalty_gold.py
!!!!!!!!!!!!!!!!!!!! Interrupted: 1 error during collection !!!!!!!!!!!!!!!!!!!!
=============================== 1 error in 0.08s ===============================

- **docs-readme**: README missing install=True apis=['add_tax', 'decrement_stock'] len=59
- **refactor-validate**: did not extract a shared helper (local _ensure_non_negative copies=2)
- **docs-changelog**: no CHANGELOG file
- **ambiguous-skus**: sorted_skus still drops ties:
F                                                                        [100%]
=================================== FAILURES ===================================
______________________ test_sorted_skus_keeps_price_ties _______________________

    def test_sorted_skus_keeps_price_ties():
        items = [
            {"sku": "a", "price": 10},
            {"sku": "b", "price": 5},
            {"sku": "c", "price": 10},
        ]
        out = sorted_skus(items)
>       assert [row["sku"] for row in out] == ["b", "a", "c"] or [row["sku"] for row in out] == ["b", "c", "a"]
E       AssertionError: assert (['b', 'c'] == ['b', 'a', 'c']
E         
E         At index 1 diff: 'c' != 'a'
E         Right contains one more item: 'c'
E         Use -v to get more diff or ['b', 'c'] == ['b', 'c', 'a']
E         
E         Right contains one more item: 'a'
E         Use -v to get more diff)

tests/test_inventory.py:21: AssertionError
=========================== short test summary info ============================
FAILED tests/test_inventory.py::test_sorted_skus_keeps_price_ties - Assertion...
1 failed in 0.01s

- **mid-cancel**: wall time; expected cancelled, got None
- **mid-reassign**: wall time; no task

Suggestions for dispatcher prompts/tools:
在调度员 persona 里明确要求：一句话任务必须带 team，并优先用 type/关键词走 routing，而不是默认角色硬猜。
信息已够用时不要再追问；可在工具描述里写「目标已含模块/函数名则直接派单」。
改派后把用户的 docs-only 约束写进新 worker 的 prompt（已有 note 字段）；检查调度员是否真的调用了 dispatch_reassign。

## Caveats

- No Docker on this box; worker bash was confined to throwaway copies under /workspace/dsh-eval/, with auto-deny for commands that mention port 3083 or other homes.
- Cost uses official deepseek-flash peak list prices (not off-peak), so the cap is conservative.

## Post-run analysis (harness / plugin, same run)

Harness numbers above are left unchanged. Several recording and isolation bugs distorted pass/fail and one routing cell; they were fixed in eval code and the plugin after this run (not re-run, to stay inside the cost cap).

### What the board actually did

- Created tasks: 8/10. `mid-cancel` and `mid-reassign` never got a `dispatch_create_task` call (wall time 240s each).
- Routing on the board (team+role): **8/8 created tasks correct**. `bugfix-tax` was first dispatched to `tester`, then the dispatcher reassigned to `fixer` two seconds later (“应由 fixer 处理，不是写测试”). The harness recorded the stale first snapshot (`tester` / `running`) because `redact()` treated the substring `sk-` inside `task-<uuid>` as a key and corrupted task ids, so `status(taskId=…)` missed and never refreshed. A final `list()` refresh and a word-boundary secret regex were added after the run.
- Clarifying: both ambiguous one-liners asked exactly one question, then routed correctly after the answer key. `mid-reassign` (“处理一下 add_tax 的事情。”) asked an unwarranted question; the harness only auto-replies when `expect_clarify` is set, so no task was created.
- Scripted interrupt: 0/2 (no task to cancel or reassign).

### Why so many pass checks failed

Every worker edit landed in `/workspace/dsh-eval/work/bugfix-tax`, even though each task record had the correct `cwd` (e.g. `…/work/bugfix-stock`). Official `startActivation` was given that cwd, but the child session’s sandbox stayed in the dispatcher cwd (`…/work/_dispatcher`). Workers then listed siblings, asked to “escalate sandbox to danger-full-access”, and the harness auto-allowed those requests because the path contained `/workspace/dsh-eval`. Subsequent workers kept editing the already-dirty `bugfix-tax` tree.

Counterfactual checks against that accumulated tree (not used for official scores):

| check | result in bugfix-tax tree |
|---|---|
| add_tax | pass (official pass, same dir) |
| decrement_stock | would pass |
| README | would pass |
| CHANGELOG | would pass |
| shared helper | still fail (new `shopkit/_validation.py` exists, but both local `_ensure_non_negative` copies remain) |
| sorted_skus | still fail (ties still dropped: `['b','c']`) |
| loyalty tests | fail (no `tests/test_loyalty*.py` written anywhere) |
| parse_price tests | official “pass” was a **false pass**: the fixture already has ≥3 `test_` functions and `parse_price(`, so the thinness check was skipped and stock tests passed. Worker never started (queued). Check tightened after the run. |

### Slot leak (blocked tasks 8–10)

Official `maxActiveSubagents=8`. `officialUsage` counted every `listDescendants` row except `kind=diagnostic`. Completed one-shot children stay in the parent catalog with `activity: "inactive"`. The first tax dispatch also left the replaced tester worker in the catalog, so after 7 succeeded tasks the tree already had 8 descendants. Task 8 (`ambiguous-tests`) was created but queued with `lastSummary: official maxActiveSubagents=8` and never started a worker. Tasks 9–10 were not created. Filter after this run: count only rows whose `activity` is not `inactive`.

### Cost and tokens

- Recorded: input 117,997, cache hit 3,884,544, output 13,148, **$0.0403 (CNY 0.302)** at official flash peak list prices. Cap $2 not reached.
- `session_view` usage rows only include the dispatcher session. Worker session usage was not merged (ephemeral children may already be gone, or `session_view` returned no usage). Treat $0.0403 as a **lower bound** (dispatcher side). 51 bash approvals (0 denied) show workers did substantial work.

### Other harness notes

- Settle regex missed `worker 一轮结束（completed）`, so each non-scripted task burned ~155–163s of wall (run 1748s / 29.1 min). `completed` added after the run.
- Leak scan on exit flagged `tasks.json` (exit 1). **False positive**: `task-` contains the substring `sk-`. No raw `DEEPSEEK_API_KEY` value in results, report, or those board files. Scanner now uses a lookbehind so `task-` does not match.
- Gold loyalty check ran pytest without `--rootdir` / `PYTHONPATH` pointing at the work copy (`rootdir: /workspace`), so even a correct impl would have errored `No module named 'shopkit'`. Fixed after the run; the work copy also never received loyalty tests.
- Isolation: no Docker; throwaway copies under `/workspace/dsh-eval/`. Port 3087 on 127.0.0.1 only; port 3083 (pid 273942) was not touched. Eval DSH stopped at 11:16:27 Asia/Shanghai (UTC+8).

### Suggestions (updated)

1. Dispatcher: keep the self-reassign instinct (tax tester→fixer was right). When the prompt already names a function (`add_tax`), dispatch immediately instead of asking; the eval interrupt can then reassign. Prefer type/keywords over the team’s default role on the first attempt.
2. Worker tools: official spawn must actually apply `request.cwd`. Until the host honors it, the worker prompt now has a hard cwd banner; the harness will deny sandbox escalations that name a sibling workdir.
3. Plugin slots: do not let inactive catalog rows fill `maxActiveSubagents` (fixed). Otherwise a long dispatcher session cannot start the 8th ephemeral worker.
4. Eval harness: word-boundary redact; refresh final task state from `list()`; treat `completed` as settled; require new/changed test files for test-writing tasks; point gold pytest at the work copy; do not auto-allow `danger-full-access` into sibling workdirs.
