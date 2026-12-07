# dsh-ensemble

**English** · [简体中文](README.zh-CN.md)

## 中文简介

**dsh-ensemble** 是 [DeepSeek Harness（DSH）](https://www.npmjs.com/package/@deepseek-ai/dsh) 的多 Agent 调度插件：你只跟一个**调度员**说一句话，它负责拆任务、派给团队成员（写代码、测试、文档、只读验证等），关键节点向你汇报；你可以随时插话、改派或取消，高风险动作由插件强制拦下来等你审批。研究原型，锁定 `@deepseek-ai/dsh@0.2.2-rc.5`；非 DeepSeek 官方项目。

核心能力：

- **调度员**：一句话派活，目标或范围不清时最多追问一两句；记住你的偏好和项目约定；任务可按依赖关系编排（DAG），上游失败时下游自动停止。
- **风险治理**：审批分三档（`ask` 人工审 / `dispatcher` 调度员代审 / `auto` 全自动），操作权限分三级；高风险派单由基于规则的确定性闸门拦截（正则规则，不调用模型），危险命令进入审批队列；调度侧动作和审批决定写入 SQLite 审计日志；另有单任务预算熔断、成员停滞看门狗、git worktree 隔离。
- **实时看板**：DSH 会话里的「Ensemble」标签页和右侧栏，含任务看板、成员状态、审批队列、审计日志，以及可回放的协作关系图，数据通过 SSE 实时推送。
- **验证**：任务完成后可交给只读验证员，对该任务的改动快照做复查，不通过则退回返工。

![关系图回放（模拟模型录制，约 29 秒：派单 → 验收未通过 → 返修 → 最终通过）](docs/demo-graph-replay.gif)

### 架构

```mermaid
flowchart LR
  user[用户]
  subgraph dsh[宿主 DSH 0.2.2-rc.5]
    front[调度员会话<br/>preset: dispatch-front]
    subgraph plugin[dsh-ensemble 宿主插件]
      gate[风险闸门<br/>规则 + 审批模式]
      approvals[审批队列]
      core[任务 / 团队 / 归属<br/>预算熔断 / 看门狗 / worktree]
      audit[审计日志]
    end
    members[成员会话<br/>preset: dispatch-worker]
    db[(SQLite<br/>$DSH_HOME/dispatch-board)]
    tab[前端 Ensemble 标签页 + 右侧栏<br/>看板 / 成员 / 审批 / 审计 / 关系图]
  end
  user -->|一句话| front
  front -->|dispatch_* 工具| gate
  gate -->|高风险| approvals
  gate -->|放行| core
  core --> audit
  core --> db
  audit --> db
  core --> members
  members -->|member_report / 审批请求| core
  core -->|SSE| tab
  tab -->|审批 / 插话 / 改派 / 取消| gate
  approvals -->|等待用户或调度员决定| user
```

### 评测（小规模、初步）

SWE-bench Lite **20 题子集**，**本地运行官方 harness 判定**（官方 `swebench` 5.0.2，本地 Docker），模型 `deepseek-flash`（关闭 thinking）。**这不是 SWE-bench 分数**，不能与排行榜对比。

| | A 有调度员 | B 单 worker（无调度员） |
|---|---|---|
| resolved | 11 / 20 | 12 / 20 |
| 费用合计（按标准价 / 高峰刊例价，1 USD = 7.0 CNY） | $0.991 | $0.542 |

- 逐题配对：仅 A 解出 3 题，仅 B 解出 4 题；精确 McNemar 检验 p = 1.0，**差异不显著**，20 题样本太小，不能据此判断哪组更强。
- A 的成本约为 B 的 1.8 倍，耗时也更长：**本批数据里调度员没有提升解决率**。它的价值在可控、可观测和风险治理，而不是解决率。
- 实验中发现风险闸门把正常的汇报类派单误判为高风险（影响 A 组 2 题），已修复并补回归测试。
- 完整设置、逐题结果与局限见 [`eval/swebench-lite/REPORT.md`](eval/swebench-lite/REPORT.md)。
- **尚未完成**：易用性指标（对话轮数、介入次数、追问准确率、改派正确率）和小规模用户测试。

### 作者与我的工作

作者：[star-chase](https://github.com/star-chase)（个人研究项目，独立设计与开发）。DSH 本身是 DeepSeek 开源的研究原型，本仓库只是它的插件，不包含、也不修改 DSH 源码。

我做的事：调度员的交互与职责设计、插件架构与扩展点取舍、三档审批和风险闸门、看板与协作关系图、SQLite 迁移与审计、实机验证（含发现并修复命令注册、风险闸门误判等问题）、SWE-bench Lite 对照实验的设计与分析。开发过程中使用了 AI 编程助手辅助实现，设计取舍、验证和评测结论由我负责。

---

The **Ensemble** plugin for [DeepSeek Harness (DSH)](https://www.npmjs.com/package/@deepseek-ai/dsh). A dispatcher agent hands out work from a single sentence, reports at milestones, accepts interjections / reassignments / cancellations and gates high-risk approvals. A team (writers, testers, docs, read-only verifiers, ...) works from one shared task table. DSH sessions gain an "Ensemble" tab that lays the whole collaboration out as a board, a member list and a replayable "orchestra stage" graph.

![Orchestra stage (English UI)](docs/stage-before-after/after-en-2-mid-replay.png)

![Board (English UI)](docs/screenshots/en-board.png)

![18 instrument avatars](docs/avatars-neon-overview.png)

> **Status: research prototype.** Built for **`@deepseek-ai/dsh@0.2.2-rc.5`** and regression-tested with a mock model (`engines.dsh`: `>=0.2.2-rc.5 <0.3.0`); it does not promise to follow later DSH versions.

## How it differs from a typical agent team

The difference is one of emphasis: making dispatch usable, not claiming better speed or accuracy. The comparison below is about common practices, not about any particular framework.

| | Typical agent team | dsh-ensemble |
|---|---|---|
| Entry | You often configure roles yourself and watch each member | You talk only to the dispatcher, in one sentence; it splits the work and assigns it. Per the dispatcher's briefing, it asks at most one or two precise questions, and only when the goal or scope is unclear. You can interject, reassign or cancel in the same conversation at any time. |
| Risk | Approvals are often all-or-nothing: everything is held, or almost nothing is | Three approval modes (`approvalMode`: `ask` / `dispatcher` / `auto`, default `ask`). Risky tools are held by default (`holdRiskTools` defaults to `true`). In `dispatcher` / `auto`, every rule-based pass is reported to the dispatcher in chat as a `[dispatch-pass]` notice (rapid passes are batched). In `dispatcher` mode, a path outside the dispatcher's workspace escalates to you; a write outside a member's own cwd is hard-blocked and never reaches approval. |
| Verification | Often no separate verifier, or the review looks at the whole tree as it stands | At the start of each task the plugin snapshots the working directory. When a team has a verifier, verification is a separate read-only task: the plugin hands it this task's snapshot diff and tells it to judge only those changes, not earlier tasks or changes you already approved. A failure sends the problems back to the writer for a bounded fix-and-re-verify loop. |
| Visibility | Progress is often scattered across each member's chat | The Ensemble tab (Overview, Board, Members, Graph) and the right sidebar show member status, pending approvals and the collaboration live (kept in sync over SSE). |
| Context | The orchestrator often also ingests each member's full transcript or tool outputs | The plugin does not automatically write members' full transcripts or tool outputs into the dispatcher's context. When a task finishes or fails, the dispatcher gets a short `[dispatch-milestone]` summary (the member's report, a clipped final reply, and the snapshot diff). Tool output along the way is not pushed. Details can be fetched with `dispatch_task_result` (the task record and the member's final conclusion). |

Whether this leaner context helps stronger models make better decisions is a design hypothesis: there is no controlled experiment yet. It could be a subject of later evaluation.

In a real-API evaluation (2026-11-29, deepseek-flash, thinking off, weekend off-peak), all 3 planted bugs were fixed, all 13 tests passed, and the cost was about $0.057. The evaluation harness and earlier results are in [`eval/README.md`](eval/README.md) and [`eval/REPORT.md`](eval/REPORT.md).

## Features

### The "Ensemble" session tab

Open the dispatcher session (or any member session of it) in DSH and there is an "Ensemble" tab next to Chat / Trajectory; it replaces the main view with that dispatcher's team board. The tab follows DSH's own sign-in (owner session), so **no separate pairing** is needed. Five sub-tabs:

- **Overview**: goal card, "N / M tasks done", thread list (status, stage badge, dependency wait / upstream handoff summary, k/n progress, jump to the member's session; finished unverified tasks offer "hand to verifier"; worktree-isolated tasks include an interactive **Inspect Diff**, **Merge / Squash**, **Patch / PR**, and **Discard** panel), team avatar filter, pending approvals, and **editable** Tier-3 confirmation cards (edit team name, workspace, verify policy, worktree toggle, member modes/`writeGlobs`/models, or merge strategy before confirming). In non-ensemble sessions, Overview shows a one-click **Start Dispatcher** launcher.
- **Board**: search, filter by tag / sender / recipient, follow, member filter. The feed shows `@sender → @recipient`, a tag (Dispatch, Done, Verify, Passed, Not passed, Handoff, Merged branch, New member, ...) and Markdown content; clicking an avatar jumps to that member's session.
- **Members**: full team & member management UI — search, **+ New team** creation form, inline team settings editor (verify policy, Git worktree isolation, enable/disable), **+ Add member**, and inline per-member editing (`mode`, `writeGlobs`, `provider`/`model`, `lifecycle`, `cwd`, verifier toggle) and removal.
- **Graph**: three sub-views — the **orchestra stage**, the **Workflow DAG** (`Stage 1 → Stage 2 → ...` columns with live dependency & handoff arrows), and the **mentions** graph.
  - The dispatcher stands at a central podium (showing "x / y done") under a warm key light. Members are seated on a half circle, grouped by **section** (one per task / thread, labelled k/n, one accent colour per section; verifiers sit in the "Verification" group, idle members on the "Bench"). Rear seats are smaller and dimmer.
  - Messages are notes flying along curved staves, with a comet trail, a small burst on arrival and staggered departures for several recipients. Whoever is playing gets a beam of light with dust drifting in it, and a highlight occasionally sweeps over each music stand.
  - Status is shown by the **shape and motion** of the ring, not by colour alone: running = open ring, breathing; waiting = dashed, slow pulse; error = red, a gentle shake; done = the ring closes with a sparkle.
  - Hover (or keyboard-focus) a seat: a card shows status, k/n, model and the latest post; that seat's staves stay lit and the rest dim. Clicking still opens the member's session.
  - Under the stage is a score-style timeline: one note tick per post, a bar line every 5 posts with the measure number, and the playhead as a soft column of light; click or drag to seek. The play bar has ⏮ ◀ ▶ ▶|, a scrubber, "● Live", pacing (even / real intervals) and speed (0.5x-8x).
  - People can be dragged (positions are kept in the browser's localStorage). With "reduce motion" on, all animation (rings, dust, trails, parallax) is off and notes are still. 2 to 16 members stay readable.
  - The **Workflow (DAG)** view lays tasks out in topological stage columns with directional Bezier dependency edges (emerald with `+N` file count when handed off, dashed cream while waiting, red on failure); clicking any node opens its session.
  - The mentions graph shows who talks to whom and is draggable too.
- **Audit**: session approval-mode switcher (`ask` / `dispatcher` / `auto`), Tier-2 quiet-report preference toggles, searchable settled approval history (human, dispatcher-supervised, full-auto, timeout), and a persistent SQLite audit log. The audit log records dispatcher-side actions (Tier 2 / 3 operations, dispatcher-supervised or full-auto passes, approval-mode changes, task budget trips, project-overlap warnings) and approval decisions; what you do yourself on the board (merge, discard, delete a team) is not audited and shows only in the feed and the graph.

The design record for the stage (teardown, palette, light, motion, performance and fallbacks) is in [`docs/stage-design.md`](docs/stage-design.md); before/after screenshots and a 14-second recording are in [`docs/stage-before-after/`](docs/stage-before-after/).

### Right-sidebar page (the same view, narrower)

Besides the tab, the plugin registers a page type in DSH's **right sidebar** (open the right sidebar, pick "Ensemble" on its start page). It is **the same component as the tab** (overview / board / members / graph, sub-tabs, approval actions), laid out from the width of its own container: at about 360-480 px it becomes a single column with scrolling sub-tabs, stacked cards and a compact stage (fewer labels, smaller avatars, the timeline still draggable) and a compact mentions graph; wide containers behave like the tab. Both ways of opening it share one data subscription per session, so approving in the sidebar updates the tab at once and the other way round; each keeps its own sub-tab choice. It uses only the public rc.3 contract (`ctx.sidebarRightTabs` + the `sidebar.right.pane.tab` slot) and touches no DSH DOM.

![Right-sidebar page at about 400 px (Chinese UI)](docs/screenshots/sidebar-400-graph-zh.png)

![Right-sidebar page at about 560 px: overview and members (Chinese UI)](docs/screenshots/sidebar-560-overview-zh.png)

![Right-sidebar page at about 560 px: overview and members (Chinese UI)](docs/screenshots/sidebar-560-members-zh.png)

![Right-sidebar page at about 400 px (English UI)](docs/screenshots/sidebar-400-graph-en.png)

![Tab and sidebar side by side](docs/screenshots/tab-and-sidebar-zh.png)

### Dispatcher and team

- The **dispatcher** (`dispatch-front` preset) only hands out work and writes no code. Its tools are `dispatch_*`: dispatch / reassign / cancel / interject / status, team queries, approvals, remembering preferences and project conventions, drafting a team, resuming its own interrupted tasks, handing work to verification. Members (`dispatch-worker` preset) report with `member_report`.
- **Members** have a fixed permission mode that maps to a DSH-native permission preset when the session is created and cannot change while running: `readonly`, `write` (default), `auto`, optionally with `writeGlobs` (only matching files may be written). Lifecycle is either short-lived (a new session per task, archived afterwards) or resident.
- **The dispatcher adds and removes members itself**: `dispatch_member_add` / `dispatch_member_remove`, without asking the user but reporting after the fact (audited, and shown in the board feed). New members are read-only by default; writing requires `writeGlobs`; `auto` is tightened; removing a member first cancels its running tasks; a team has at most 12 members.
- **Drafting a team**: `dispatch_draft_team` only produces a draft; a confirmation card appears at the top of the overview and **the team is created only when the user confirms**.
- **Ownership**: everything belongs to the dispatcher session that created it: a task (and its member's approvals and events) to its `dispatcherId`, else the `sourceSessionId`; a team to the dispatcher the user (or a confirmed draft) assigned it to. A dispatcher only sees, acts on and approves what it owns, across tools, HTTP, SSE, approval responders and event listeners; there is no whitelist and nothing is handed from one dispatcher to another (a rejected call returns `not-owner`). Teams without an owner are managed by the user only. Two dispatchers working under the same project path are not blocked: the later task gets a warning, recorded in the feed and the audit trail.

### Permission tiers, approvals and the high-risk gate

- **Three tiers**, enforced by the plugin rather than by the dispatcher filling in `confirm`: tier 1 is free (dispatch, reassign, cancel); tier 2 is act-then-report with an audit trail (disable a team, add / remove members, a project-path overlap warning is recorded the same way); tier 3 is the user's decision only (create a team, raise privileges, change the verification policy, delete a team, broad-scope tasks).
- **Approvals** (the one place a delete is stopped): a task that deletes files or data is dispatched directly, with no confirmation card. When the member then runs a dangerous command (matched by `riskPatterns`, with `holdRiskTools` on) or asks for elevated rights, the command waits in the approval queue and the dispatcher immediately tells the user in the conversation which member wants to run what, with what effect, and asks for "approve" or "reject". The user can answer in the chat (the dispatcher then calls `dispatch_decide_approval`, and only after an explicit answer) or click the approval card in the Ensemble tab / sidebar; whichever comes first wins and the dispatcher is told "handled, do not ask again". A quiet preference can be remembered. Approvals exist only while `holdRiskTools` is on (the default is on; set it to `false` in the profile to turn holding off).
- **Approval modes** (`approvalMode`, default `ask`; the profile sets the default, one session can be switched at runtime). Member modes (read-only / `writeGlobs`) are role definitions, not approvals, and **stay in force in every mode**: a read-only member or one writing outside its globs is never waved through, and the global floor / outside-cwd checks still apply.
  - `ask` (default): a risky member command waits for the user (card on the board, or answer in the dispatcher chat).
  - `dispatcher` (dispatcher-supervised): the member's rights are capped by the dispatcher's own. A risky command that stays inside what the dispatcher could do itself is reviewed and let through by the plugin, recorded as "Dispatcher-approved" in the Board feed and the audit log, and reported to the dispatcher in the conversation (member, command, why it passed) so the dispatcher can cancel or reassign if the pass was wrong; rapid passes are batched into one notice. Anything beyond goes to the user exactly as in `ask`, with the reason ("outside the dispatcher's workspace ...") in the card and in the chat notice. The pass decision itself is a deterministic plugin-side review (no model call); it never denies on its own: out of reach means asking the user. DSH has no per-session rights object other than the sandbox policy, so "the dispatcher's rights" is: (1) the dispatcher's sandbox mode must allow writing (read-only dispatcher: everything escalates; `danger-full-access`: no path limit); (2) every path the command writes must lie strictly inside the dispatcher's workspace root (its session cwd) or `dispatcherPaths`; (3) the command must not match `dispatcherEscalatePatterns` (default: `git push`, `git reset --hard`, `git clean`, `sudo`, `curl`, `wget`, `ssh`, `scp`, `chmod -R`, `chown`, `mkfs`, `dd`, `DROP TABLE/DATABASE`, `TRUNCATE TABLE`, writes to `/dev/*`) or the plugin's network / install heuristic, i.e. things the dispatcher itself would have to ask about; (4) write targets that cannot be read statically (variables, `~`, no target at all) cannot be verified and escalate. Deleting a whole team still needs the user's confirmation.
  - `auto` (full-auto): every risky-command approval is let through, recorded as "Auto-approved" in the feed and the audit log, and reported to the dispatcher in the conversation the same way (batched) so it can cancel or reassign if something should not have passed; deleting a whole team skips its confirm card too (also recorded).
  - Switching: set the default in the profile config (`approvalMode: auto`), or per session: the dispatcher has a `dispatch_set_approval_mode` tool, but the plugin only accepts it when the user's latest message explicitly asks ("turn on full auto", "let the dispatcher supervise approvals", "restore approvals"); a negated or missing request is refused (`user-request-required`). After a switch the dispatcher reminds the user of the effect in one sentence. The session-level switch lives in memory only, so a restart goes back to the profile value. The Ensemble tab and the right sidebar show an "Auto-approve" or "Dispatcher-supervised" badge next to the live indicator. Modes only matter when `holdRiskTools` is on (the default), since otherwise nothing is held to begin with.
- **Broad-scope gate** (`lib/risk.js`): dispatches that rewrite a whole repository, switch language or framework, or mass-rename / mass-edit are stopped and turned into a request card awaiting the user; they are sent with the original parameters only after confirmation. Deleting files or data is deliberately not gated here (see Approvals). Deleting a whole team still needs the user's confirmation (unless `approvalMode: auto`). This is a keyword heuristic, not a security boundary.

### Default verification (read-only)

When a team has a `kind: verifier` member (always read-only), a writer's finished task **automatically opens a verification by default** (policy `auto`; `off` without a verifier; `suggest` leaves it to the dispatcher). Verification is its own task: it reads the files the writer changed, runs tests and gives a `verdict: pass|fail` through `member_report`; a failure sends the problems back to the writer to fix and re-verify, **at most 2 rounds by default (hard limit 3)**. The dispatcher is not disturbed until verification ends, and is woken once when it passes, runs out of rounds, or errors.

### Git Worktree Isolation & Diff Review (Optional)

To eliminate parallel edit conflicts between writers, enable `worktreeIsolation: true` globally (`cordis.patch.yml`), per team, or per task (`worktree: true` on `dispatch_create_task` / `dispatch_create_workflow`):

- Each writer runs on an isolated branch (`ensemble/<taskId>`) in its own Git worktree (subdirectory-aware, forced ephemeral session) while the main checkout stays completely clean.
- Read-only verifiers run directly inside the writer's isolated worktree to inspect the branch diff and run tests without touching the main tree.
- Full unified diff inspection (including untracked files via temporary `GIT_INDEX_FILE`), in-memory 3-way conflict pre-check (`git merge-tree --write-tree`), dirty-main protection, one-click **Merge / Squash** (with automatic rollback on failure), **Patch / PR export** (`.patch` + `git apply` command), and **Discard** are available both in the Overview UI and via `dispatch_worktree_diff` / `dispatch_worktree_patch` / `dispatch_worktree_merge` / `dispatch_worktree_discard` (dispatcher-triggered merge/discard goes through a Tier-3 confirm card unless requested or in `auto` mode).

### DAG Task Graph & Dependency Orchestration

Move beyond flat tasks to multi-stage workflows (`research → design → parallel impl A/B → integration tests → docs`):

- Pass `dependsOn: [taskId, ...]` (plus optional `stage` / `stepKey`) to `dispatch_create_task`, or define an entire acyclic workflow in one call via `dispatch_create_workflow` (validated with cycle detection and topological wave sorting; inspect with `dispatch_dag_status`, `/ensemble dag`, or `GET /dispatch-board/api/dag`).
- Downstream tasks start as `blocked` and unlock automatically once all upstream tasks finish (including passing auto-verification when enabled).
- **Automatic artifact handoff**: on unlock, each upstream task's `changedFiles`, `report.summary`, test results, and active worktree branch are automatically injected into the downstream worker's prompt and recorded as `handoff` edges on the board and Workflow DAG graph.
- If an upstream dependency fails, fails verification, or is cancelled, blocked downstream tasks cascade-halt cleanly with `depFailure` metadata.

### First-Class Slash Commands

Registered directly through DSH `ctx.commands.register` (never misfiring on natural language):

- `/ensemble` — in a standard session, starts a new `dispatch-front` dispatcher session in one step; in a dispatcher/member session, prints live status. Subcommands: `start [goal]`, `status`, `dag`, `worktrees`, `budget`, `approvals`, `mode`, `help`.
- `/approve [id|all]` / `/reject [id|all]` — approve or reject pending risky-command approvals directly (auto-targets when only 1 is pending, supports unique ID prefix or `all`).
- `/mode [ask|dispatcher|auto]` — inspect or immediately switch the session's approval mode.

### Other

- **SQLite persistence & token budgets**: board state and interaction graph are stored in `board.db` via Node's built-in `node:sqlite` (WAL mode, automatic one-time migration from legacy JSON files); optional `taskTokenBudget` and `dispatcherTokenBudget` circuit breakers halt runaway tasks.
- **Public task brief**: a dispatch may carry `brief: {owns, mustNotTouch, done}`, shown on the board and prepended to the member's first prompt; on completion a Git-aware file snapshot is compared to flag out-of-scope changes in the report, **never blocking writes**.
- **Stall monitor**: an in-plugin timer (no model calls) notices members silent for too long, tasks shown as running whose member is idle, and so on, and sends the dispatcher a short reminder; it never cancels or reassigns by itself.
- **Neon avatars**: 18 instruments (baton, metronome + 16 member instruments), transparent PNG / animated WebP / dark-background GIF. Members are mapped by role name, then by a stable hash of the member id among unused instruments, so a team of up to 16 never repeats; if a file is missing it falls back to the original 8. See "Avatars".
- **Scripting interface**: `/dispatch-board/api/*` and SSE `/dispatch-board/events`; scripts use a token (`X-Board-User-Token`) obtained with a one-time pairing code.

## Install and use

Requires Node 22.19+ or 24, and a DSH in the plugin's compatibility range: `@deepseek-ai/dsh@>=0.2.2-rc.5 <0.3.0` (developed against **0.2.2-rc.5**).

This plugin is **not** published on npm. The package name `dsh-ensemble` on the public registry belongs to a different project; `npm install dsh-ensemble` will not install this one. Get it from GitHub:

```sh
git clone https://github.com/star-chase/dsh-ensemble
cd dsh-ensemble
```

The everyday DSH home is `~/.dsh` unless you set `$DSH_HOME`. The everyday CLI Web profile is `web` (`dsh web` or `dsh --profile web`). `dsh plugin` always needs `--profile <name>`.

### A. Let an agent install it

Paste the following into any coding agent (DSH itself, Claude Code, Cursor, …) that can run commands on your machine. It should install this plugin into your everyday DSH and report back; it must not use sudo or touch profiles you did not name.

```
Install the dsh-ensemble plugin (https://github.com/star-chase/dsh-ensemble) into my everyday DeepSeek Harness (DSH), then tell me what you did.

Constraints:
- No sudo. Do not change any profile other than the one I use for the Web UI (default: `web`). Do not touch the reserved `desktop` profile with the npm `dsh` CLI. Do not start a second DSH on a port I already use, and do not reuse a throwaway/dev DSH_HOME.
- Prerequisites: Node 22.19+ or 24; `dsh --version` must satisfy >=0.2.2-rc.5 <0.3.0. If DSH is missing or out of range, stop and tell me how to install `@deepseek-ai/dsh@0.2.2-rc.5`.
- This plugin is not on npm (the name `dsh-ensemble` there is another project). Clone the repo above if needed (ask me where, default a sensible directory I already use for source). Do not `npm install dsh-ensemble`.
- Everyday home is `$DSH_HOME` if set, otherwise `~/.dsh`. Add the clone with the exact command: `dsh plugin --profile web add "$PWD"` (run it from the clone, or pass the absolute path). If I use a named Web profile instead, ask me the name and use `dsh plugin --profile <name> add <path>`. If that named profile does not exist yet, create it from the official web template first (`dsh --profile <name> --from-default-profile web --dump-config`); never `dsh plugin --profile <newname> add` alone — that initialises dsh-base only, with no Web UI.
- Check it landed: `dsh plugin --profile web list` should show `dsh-ensemble`, and `dsh --profile web --dump-config` should contain the `dsh-ensemble` entry and the 调度员 / 执行工人 presets. Do not overwrite my profile or home `cordis.patch.yml` unless I ask; if I want a default other than `approvalMode: ask` / `holdRiskTools: true`, propose a patch and wait for approval (a patch replaces that entry's whole config, so restate every key I want to keep; copy the `dsh-ensemble` entry from the repo's `cordis.patch.yml`).
- If DSH is already running, tell me to restart my usual `dsh web` (or that profile) so the plugin loads. I should then see 调度员 and 执行工人 in the New Session mode drop-down, and an Ensemble / 合奏 tab. Optional: I can set 调度员 as the default preset in Settings.
- Report: DSH version, clone path, profile and DSH_HOME used, the exact commands you ran, list/dump-config evidence, whether a restart is still needed, and anything you did not change.
```

### B. Install it yourself into everyday DSH

From the clone:

```sh
# default Web profile under the everyday home (~/.dsh, or $DSH_HOME if you set it)
dsh plugin --profile web add "$PWD"
```

Then restart the DSH you already use (`dsh web` or `dsh --profile web`). Adding or removing a plugin package is picked up at startup. If the official Web profile has HMR enabled, later edits to that profile's `cordis.patch.yml` may apply without a restart; if you do not see the change, restart.

**Named profile.** If you already boot a different Web profile:

```sh
dsh plugin --profile <name> add "$PWD"
```

To create a new named profile that still has the Web UI, copy the official `web` template first, then add the plugin (do not skip the template — `dsh plugin` on a fresh name only installs `dsh-base`, which has no Web UI):

```sh
dsh --profile <name> --from-default-profile web --dump-config   # initialises the profile, does not serve
dsh plugin --profile <name> add "$PWD"
```

The Web UI lives on the `web` profile (and on named profiles created from that template). The npm-installed `dsh` will not boot or manage the reserved Electron `desktop` profile; use the Desktop app's bundled command for that.

**Check that it loaded.** After restart, New Session → the mode drop-down (it says "Standard mode") should list **调度员** (`dispatch-front`) and **执行工人** (`dispatch-worker`). Open a 调度员 session and click the **Ensemble** / **合奏** tab (the same view is also in the right sidebar). Optionally, make 调度员 the default for new sessions in Settings (agent presets). From the CLI you can also run `dsh plugin --profile web list` (should show `dsh-ensemble`) and `dsh --profile web --dump-config` (should include the `dsh-ensemble` entry).

**Config.** Defaults ship in the plugin (`approvalMode: ask`, `holdRiskTools: true`, …). To change them for everyday use, edit the profile patch `$DSH_HOME/profiles/web/cordis.patch.yml` (or `$DSH_HOME/profiles/<name>/cordis.patch.yml`; if `$DSH_HOME` is unset, that is `~/.dsh/profiles/web/cordis.patch.yml`). After a first-time init this file is an empty array `[]`. A patch is a YAML array of loader entries; **targeting `id: dsh-ensemble` replaces that entry's whole `config`**, so restate every key you want to keep. The practical way is to copy the `dsh-ensemble` block from this repo's `cordis.patch.yml` and change only the values you need, for example `approvalMode` (`ask` | `dispatcher` | `auto`) or `holdRiskTools`. You can also switch the mode for the current session in the dispatcher chat ("turn on full auto", "let the dispatcher supervise approvals", "restore approvals"); that switch is memory-only and goes back to the profile value after a restart.

**Update.** In the clone, `git pull`. The profile depends on this directory as a path link, so you do not need to run `plugin add` again unless you moved the clone. Restart DSH. If you moved it: `dsh plugin --profile web add /path/to/dsh-ensemble`.

**Remove.**

```sh
dsh plugin --profile web remove dsh-ensemble
```

(or `--profile <name>`). Restart DSH so it unloads. This does not delete the clone or `$DSH_HOME/dispatch-board/` (plugin state).

**State and sandbox.** The plugin writes its board, tasks and memory under `$DSH_HOME/dispatch-board/`. Member sessions use DSH's ordinary sandbox settings (the session workspace and permission preset); the plugin does not replace that boundary.

### C. Run it in Docker

A `docker/Dockerfile` and `docker/docker-compose.yml` in this repo install pinned `@deepseek-ai/dsh@0.2.2-rc.5`, add this plugin to a `web` profile, and serve the UI. **These images have not been built or run in the environment that added them** (that machine had no `docker` command); treat the files as untested until you have built them locally.

From the repo root (do not put API keys in the image or in the compose file; pass the key at run time):

```sh
# host port is loopback-only; the container binds a concrete interface address
# (DSH rejects wildcard binds such as 0.0.0.0)
docker compose -f docker/docker-compose.yml up --build
```

Equivalent `docker run` shape: `--publish 127.0.0.1:3085:3085`, a volume for `DSH_HOME` (`/data/dsh-home`), a workspace mount at `/workspace`, and `-e DEEPSEEK_API_KEY` (or your provider's env) when you want a real model. Open only `http://127.0.0.1:3085`. The one-time pairing code is printed on the container's stdout (`docker compose logs`); treat it like a secret, and use it only for scripts (`POST /dispatch-board/api/pair`). Stop with `docker compose -f docker/docker-compose.yml down`.

### Isolated trial / development

To try the plugin without touching your everyday `~/.dsh`, use a separate `$DSH_HOME` and a named profile created from the web template, or run `./scripts/dev-up.sh` (installs the pinned dsh under `.sandbox/`, profile `dispatch-dev`, `127.0.0.1:3085`). Override with `DSH_SANDBOX`, `DSH_HOME`, and `DSH_PORT`. After startup, open a dispatcher session and click the Ensemble tab. The terminal prints the pairing code for scripts / tests.

### How to use

**Start a dispatcher session.** Three ways to get started:

- **Slash command (fastest):** Type `/ensemble` (or `/ensemble start <goal>`) in any DSH session — registered via `ctx.commands.register` alongside `/approve [id|all]`, `/reject [id|all]`, and `/mode [ask|dispatcher|auto]`.
- **Ensemble tab launcher:** Open the **Ensemble** / **合奏** tab in any session and click **Start Dispatcher** (with an optional one-line goal).
- **Manual New Session:** Click **New Session**, pick a workspace, and open the mode drop-down in the composer (it says "Standard mode"). The plugin adds two entries: **调度员** (the dispatcher, preset `dispatch-front`) and **执行工人** (the members' preset `dispatch-worker`; members are created by the dispatcher, you never start one yourself). Choose **调度员**. You can also make it the default for new sessions in Settings (agent presets).

1. The workspace you pick is the dispatcher's working directory. It matters in `approvalMode: dispatcher` (see below), where it is the boundary of what the dispatcher may let through.
2. Type the task in plain language. The dispatcher uses whatever model the session is configured with in DSH.

![New session: mode drop-down with the dispatcher (English UI)](docs/screenshots/how-new-session-mode-en.png)

**Say it in one sentence.** The dispatcher writes no code itself; it turns what you say into tool calls. Typical sentences (any wording that makes the intent clear works; Chinese or English):

| You want | Example | What the dispatcher does |
|---|---|---|
| Form a team | "Set up a 3-person repo-maintenance team: a fixer who may edit code, a tester who only reads, a writer who may only touch `*.md`" | drafts the team; the draft appears as a **confirm card** in the Ensemble tab's Overview ("Requests awaiting your confirmation" → **Confirm**). Nothing is created until you confirm. |
| Dispatch a task | "Have fixer fix the discount order in add_tax and run the tests" | `dispatch_create_task` to the named member (or the best fit) |
| Interject | "Tell fixer not to touch README, only add a test" | `dispatch_send_note` to the running task |
| Reassign | "Reassign that task to writer" | `dispatch_reassign` |
| Cancel | "Cancel the tester task" | `dispatch_cancel` |
| Approve / reject | "Approve" / "Reject" (answering a pending approval, see below) | `dispatch_decide_approval`, only after your explicit answer |
| Switch approval mode | "Turn on full auto" / "Let the dispatcher supervise approvals" / "Restore approvals" | `dispatch_set_approval_mode`; refused unless your latest message asks for it |

![A team draft waiting for confirmation in the Overview (Chinese UI)](docs/screenshots/how-confirm-team-zh.png)

**Approving a dangerous command.** By default (`holdRiskTools` is on) when a member is about to run a risky command (a delete, for example) the dispatcher tells you in the chat which member wants to run what, with what effect, and asks you to answer "approve" or "reject". Answer in the chat, or click the approval card in the Ensemble tab or sidebar; the first answer wins.

![A pending approval card (Chinese UI)](docs/screenshots/how-approval-card-zh.png)

**Where the board is.**

- **Ensemble tab**: open the dispatcher session (or any member session of it); the tab named **合奏 Ensemble** (just **合奏** in the Chinese UI) sits next to Chat / Trajectory and replaces the main view with the board (Overview with editable confirm cards & worktree Diff review, Board, Members with full team/member create & edit UI, Graph, and Audit with approval history & governance settings).
- **Right sidebar**: open the right sidebar (the "Open right sidebar" button at the top right of the session) and, on its start page, choose the **合奏 Ensemble** entry ("The full Ensemble view of this session, sized for the sidebar"). It is the same view in a narrower layout, kept in sync with the tab.

**The three approval modes** (`approvalMode`; default `ask`):

| Mode | Behaviour | Configure |
|---|---|---|
| `ask` | a risky member command waits for you | default; nothing to set |
| `dispatcher` | inside the dispatcher's own rights (its workspace, not on the escalate list) the plugin lets it through, logs "Dispatcher-approved", and tells the dispatcher in chat (it can cancel or reassign); beyond them it asks you | `approvalMode: dispatcher` in the `dsh-ensemble` entry of the profile's `cordis.patch.yml`; optional `dispatcherPaths` / `dispatcherEscalatePatterns` |
| `auto` | everything is let through, logged "Auto-approved", and told to the dispatcher in chat the same way; deleting a whole team skips its confirm | `approvalMode: auto` in the same place |

Or switch one session while chatting: say "turn on full auto", "let the dispatcher supervise approvals" or "restore approvals" (the session switch is memory-only; a restart returns to the profile value). While `dispatcher` or `auto` is on, the tab and the sidebar show a badge next to the live indicator. Details and what stays enforced in every mode are under "Approval modes" above.

### Configuration

Configuration lives in the `dsh-ensemble` entry of `cordis.patch.yml` (commented). The common keys:

| Key | Default | Meaning |
|---|---|---|
| `holdRiskTools` / `riskTools` / `riskPatterns` / `holdMode` / `holdTimeoutMs` | on | hold matching tool calls for approval (`holdRiskTools` defaults to `true`) |
| `approvalMode` | `ask` | `ask` / `dispatcher` (inside the dispatcher's own rights: let through, logged, and reported to the dispatcher in chat; beyond: ask the user) / `auto` (everything let through, logged, and reported the same way; whole-team delete skips its confirm) |
| `dispatcherPaths` / `dispatcherEscalatePatterns` | `[]` | dispatcher mode: extra writable roots; commands the dispatcher itself would ask about (empty = built-in list) |
| `workspaces` | `[]` | extra allowed workspace roots (team drafts, member cwd checks) |
| `testRoutes` | `false` | `/api/test/*`, for the regression scripts only; keep it off otherwise |
| `monitor` and `monitor*Ms` | on | switch and thresholds of the stall monitor |
| `graphMaxRows` | `5000` | ring capacity of the interaction log behind the graph |
| `worktreeIsolation` | `false` | default Git worktree isolation for writer tasks (can also be toggled per team or per task) |
| `taskTokenBudget` / `dispatcherTokenBudget` | `0` | optional per-task circuit-breaker and dispatcher-wide token budgets (`0` = unlimited) |
| `pairTtlMs` | 15 minutes | lifetime of a pairing code |
| `avatarSet` | `neon` | `neon` / `builtin` / a custom directory |

### Avatars

`avatarSet` (default `neon`) selects the avatar set: `neon` is the 18 neon instruments in `avatars/neon/` (three files each: a 256 px transparent PNG, a 512 px transparent animated WebP, a 256 px GIF on the board's dark colour); `builtin` is 8 hand-drawn line SVGs; or give a directory with same-named `.svg` / `.png` (optionally `.webp` / `.gif`).

- Static views and "reduce motion" use the PNG; busy or hovered members play the WebP; only if that fails does it fall back to the GIF (the GIF is matted on the board colour, so it suits dark UIs only).
- Assignment: members that already have an avatar keep it; the rest are mapped by role name first (fixer -> violin, tester/qa -> xylophone, docs -> flute, verifier -> tuning fork, ...), and if that instrument is taken, a stable hash (FNV-1a) of the member id picks among the unused ones.
- To add or replace avatars: put `<id>.png/.webp/.gif` in a directory (spec in [`docs/avatars-spec.md`](docs/avatars-spec.md)) and run `python3 scripts/ingest-avatars.py --src <dir>` (add `--check --strict` to validate only); it checks size, transparency, frame count, loop and weight, then copies into `avatars/neon/`.

## Architecture

```mermaid
flowchart LR
  user[User] --> front[Dispatcher session<br/>preset: dispatch-front]
  front -->|dispatch_* tools| board[dispatchBoard service]
  board --> owner{Ownership check}
  owner -->|owned by this dispatcher| store[(Tasks / teams / memory<br/>$DSH_HOME/dispatch-board)]
  owner -->|owned by another| deny[not-owner]
  store --> workers[Member sessions<br/>short-lived: new per task, archived after<br/>resident: reuse sessionId]
  workers -->|member_report / approvals / events| board
  board -->|inject + SSE| front
  board --> tab[Ensemble tab<br/>Overview / Board / Members / Graph]
```

| Path | Role |
|---|---|
| `lib/index.js` | Host: session events, SSE, loopback HTTP, approval holds, auth |
| `lib/board.js` · `lib/store.js` | State and rules for tasks, teams, ownership, approvals, audit |
| `lib/dispatcher-tools.js` · `lib/workers.js` | Dispatcher tools; member session creation, reuse, archiving |
| `lib/modes.js` · `lib/risk.js` | Hard member-permission checks; broad-scope gate |
| `lib/verify.js` · `lib/brief.js` · `lib/monitor.js` · `lib/graph.js` | Verification, briefs, stall monitor, interaction graph |
| `lib/swarm-view.js` · `lib/client.js` | Data shaping and front end of the Ensemble tab (React, loaded via `dsh.client`; includes the zh / en dictionaries) |
| `lib/avatars.js` · `avatars/` · `scripts/ingest-avatars.py` | Avatar registry, assignment and assets |
| `cordis.patch.yml` | Plugin configuration and the dispatcher persona |

Data is stored in `$DSH_HOME/dispatch-board/`; teams can also be declared in `declared/teams/*.{json,yml,yaml}` (API changes only write an overlay, never back into the declaration files).

API overview (all need a token or a DSH owner session; only `GET /api/health` and the avatar assets are public): `GET /api/session-context`, `/api/session-board`, `/api/teams`, `/api/tasks`, `/api/approvals`, `/api/requests`, `/api/graph`, `/api/monitor`; `POST /api/tasks/:id/verify`, `/api/approvals/:id/approve|reject`, `/api/requests/:id/confirm|reject`, `/api/teams` (creating / changing a team is for the user only).

## Tests

All tests use a mock model, a separate `DSH_HOME` and loopback ports; none calls a real or paid model.

```sh
node scripts/test-swarm-units.mjs          # pure-module unit tests (avatar assignment, briefs, verification, graph, auth origin, i18n dictionaries)
./scripts/test-dispatch.sh                  # end-to-end regression (about 10 minutes; permission tiers, member modes, approvals, verification, monitor)
python3 scripts/test-sidebar.py out         # browser tests of the Ensemble tab in both languages (Playwright + Chrome; start an isolated instance with scripts/sidebar-up.sh first)
python3 scripts/shoot-stage.py out          # stage screenshots / short recording / frame-rate probe (same isolated instance)
python3 eval/test_supervise_flow.py         # model-free self-check of the evaluation supervisor
```

`SWARM_ONLY=1 ./scripts/test-dispatch.sh` runs only the brief / verification / monitor / graph groups. `eval/` also holds a real-model evaluation harness (bring your own `DEEPSEEK_API_KEY`, run it in an isolated environment, hard budget cap $2); see `eval/README.md` and `eval/REPORT.md`. Those results only describe the model and prompts of the day and are not part of this repository's regression.

## Known limitations

- `writeGlobs` and the bash write-path check are heuristic: one-line interpreter commands (`python -c`, `node -e`, ...) can bypass them. Members must declare out-of-scope changes in `member_report`; the plugin then checks them against a file snapshot and tells the user honestly. The real hard boundary is still DSH's native sandbox.
- The broad-scope gate is a keyword heuristic and can be dodged by rewording; it stops "the dispatcher sends a sweeping task in one click out of convenience", not an adversarial dispatcher. If you turn `holdRiskTools` off, a delete task has no approval step at all; member modes (read-only / `writeGlobs`) still apply.
- Tier 2 "act then report" depends on the dispatcher actually relaying the report to the user; the plugin guarantees an audit trail and includes it in the next push, and the board's audit list is the backstop.
- The pairing code is printed to DSH's stdout: if that output ends up in a log members can read, a member could use it before you pair. A hostile process under the same OS user can also read the token. The token guards against "an agent in a session sending HTTP / reading files itself", not against arbitrary local malware of the same user. The token has no expiry and no revocation (restarting the plugin issues a new one).
- Pairing has no TLS and relies on loopback; if you reverse-proxy DSH to a non-loopback address you need your own TLS and origin control.
- The Ensemble tab appears for every session (the plugin cannot hide it per session); sessions that belong to no team only show an explanation.
- In the English UI the system tags and the fixed sub-headings the plugin wrote into the data are translated, but text written by the dispatcher / members, task titles and goals keep their original language; already stored system notices (such as monitor reminders) stay Chinese.
- A single team can hold at most 12 members via the dispatcher; the avatar pool has only 16 member instruments, so larger teams repeat avatars.
- Verified only on `@deepseek-ai/dsh@0.2.2-rc.5`.

## Roadmap

These are plans and are **not implemented**:

- Follow later DSH versions (currently pinned to 0.2.2-rc.5) and relax `engines.dsh` once a stable release exists.
- Channel integrations (Feishu / GitHub, ...).
- Real-model evaluation of the brief / verification / monitor / graph features (today only mock regression).
- Stronger member isolation beyond Git worktrees: today writers can use per-task Git worktree isolation plus DSH's native sandbox and heuristic hard checks, with no container-level isolation yet.
- Show / hide the tab per session, bigger avatar pools and stage layouts for larger teams.
- Sound effects for the stage graph: each instrument with its own timbre, off by default.

## Acknowledgements

The ideas of the interaction graph and verification were inspired by Google Antigravity's `/swarm` (an orchestrator + sub-agents + review + collaboration visualisation); only ideas were borrowed, no code or assets were copied.

## License

[MIT](LICENSE)
