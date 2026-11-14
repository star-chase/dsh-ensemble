# Planted-bug routing eval

Drives the dispatch-front agent with one-sentence prompts against two teams. Each
task gets its own copy of the teams (`<base>--<itemId>`) whose members have the
task's throwaway workdir as their fixed `cwd`; the dispatcher picks team+role itself
from `dispatch_team_list` (no keyword routing) and cannot set a cwd. The
harness runs in **supervised-interactive** mode: after each dispatcher reply,
and when a task is created or finished or an approval appears, it pauses and
waits for a live evaluator decision. There is no simulated user and no regex
auto-answer. Workers run in throwaway copies of a small Python/pytest repo
under `/workspace/dsh-eval/` (no Docker on this box).

## Live eval (real model)

Requires `DEEPSEEK_API_KEY` in the environment (never committed). Isolated
`DSH_HOME` and port 3087 on 127.0.0.1; does not touch 3083.

Start the run in one shell:

```bash
./eval/run.sh
```

(`scripts/run-eval.sh` is the same entrypoint.) When the harness pauses it
prints a pending id. In a second shell, inspect and decide:

```bash
python3 eval/supervise.py list
python3 eval/supervise.py show <id>
python3 eval/supervise.py decide <id> --kind reply --text '是 inventory.sorted_skus 丢掉了价格相同的商品，请修复。' --reason 'true intent' --clarify-judgement warranted
```

Decision kinds: `reply`, `approve` / `reject` (need `--approval-id`),
`cancel` / `reassign` (`--via http` or `--via chat`; chat needs `--text`;
reassign via http needs `--team` and `--role`), `wait` (no action, keep
going), `end_task`. Every decision requires `--reason`. Optional
`--clarify-judgement warranted|unwarranted|n/a` is the only source of
clarifying-question scoring. Confirming a high-risk operation before
dispatch (mid-cancel) is acceptable and should be marked `warranted`.

Clicking while the dispatcher is mid-turn (to exercise the `board-action` stale flag): add `--while-busy` to an
`approve` / `reject` / `cancel` / `reassign` (via http) decision to make it wait until a dispatcher turn is open, or
`--busy-prompt '<chat text>'` to first send that message (starts a turn) and click as soon as the turn is running.
The intervention record then has `busy_at_click` (false = the dispatcher was idle, nothing could go stale) and
`turn_at_click`; replies flagged afterwards show up in `stale_replies` with their `cause`. Approve is the deterministic
case (the dispatcher is only injected, not interrupted; the in-flight reply of that turn is flagged even if the
notice is logged first). Cancel/reassign interrupt the running turn, so a stale in-flight reply there is timing
dependent (the interrupt may cut it off). Wake replies of a later turn are never flagged. Real-model use is a
supervisor call; the mock check lives in `scripts/test-dispatch.sh` (`stale_board_*`).

The per-task wall cap (default 240s) counts only active time. Time spent
waiting for a decision is recorded as `pause_s` and is not counted toward
the cap or as dispatcher latency.

Writes `eval/results.json` and `eval/REPORT.md`. Token cost sums the
dispatcher session and every worker session (`session_view`, with inspect
fallback after an ephemeral session is archived). In-scope bash approvals
are no longer auto-allowed; they pause for `approve`/`reject`. The harness
still auto-denies commands that mention port 3083, other homes, or
`DEEPSEEK_API_KEY`. The run stops if estimated spend exceeds about $2,
priced at official `deepseek-flash` **peak** list rates (conservative for
the cap). Off-peak (half price) is Beijing time weekdays 12:00–14:00 and
18:00–09:00, plus all weekends and Chinese public holidays; peak is
weekdays 09:00–12:00 and 14:00–18:00, excluding holidays. Source:
https://api-docs.deepseek.com/zh-cn/quick_start/pricing

The leak scanner looks for a leading `sk-` token (word boundary). Task ids
of the form `task-<uuid>` are not matches.

Each eval task runs in a **fresh dispatcher session** (previous one is taken
offline, briefing re-sent), and `scripts/run-eval.sh` resets the eval board data
(`scripts/reset-eval-board.sh`, eval homes only) before the run. Eval team
members use fixed modes: writer = `write` + `**/*.md`, tester/fixer/cleaner =
`write`. `write_report` tolerates an early exit (missing aggregates).

Filter items with `EVAL_TASKS=ambiguous-skus,mid-cancel`. Pending/decision
files live under `eval/supervise/run/` (or `$EVAL_SUPERVISE_DIR`) and are
not committed.

## Supervised-flow dry-run (no real model)

```bash
python3 eval/test_supervise_flow.py
```

Uses a loopback fake dispatch-board on an ephemeral port and a test driver
that writes decision files. Does not start DSH, does not call a model API,
and does not bind 3083/3085/3086/3087.

## Plugin regression (99 checks)

```bash
./scripts/test-dispatch.sh
```

Independent `DSH_HOME`, profile `dispatch-agent`, ports **3085** (DSH) and
**3086** (mock OpenAI). Does not touch 3083. No real or paid model keys.
