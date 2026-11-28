# dsh-ensemble

**English** · [简体中文](README.zh-CN.md)

The **Ensemble** plugin for [DeepSeek Harness (DSH)](https://www.npmjs.com/package/@deepseek-ai/dsh). A dispatcher agent hands out work from a single sentence, reports at milestones, accepts interjections / reassignments / cancellations and gates high-risk approvals. A team (writers, testers, docs, read-only verifiers, ...) works from one shared task table. DSH sessions gain an "Ensemble" tab that lays the whole collaboration out as a board, a member list and a replayable "orchestra stage" graph.

![Orchestra stage (English UI)](docs/stage-before-after/after-en-2-mid-replay.png)

![Board (English UI)](docs/screenshots/en-board.png)

![18 instrument avatars](docs/avatars-neon-overview.png)

> **Status: research prototype.** Built for **`@deepseek-ai/dsh@0.2.1-rc.3`** and regression-tested with a mock model (`engines.dsh`: `>=0.2.1-rc.3 <0.3.0`); it does not promise to follow later DSH versions.

## Safety notice

**DSH has no security boundary**: the dispatcher and the members can run commands and edit files. Do **not** run this plugin on a machine you use every day, or anywhere with real keys or production data. Put it in Docker / a VM, use a **separate `DSH_HOME`**, bind to `127.0.0.1` only, and never expose the DSH port to the internet.

The plugin holds high-risk operations for your confirmation and hard-checks member permissions (read-only / write scope / no networked installs / no leaving the working directory), but these are **not a sandbox** and do not stop deliberate circumvention. See "Known limitations".

## Features

### Interface language (English / Chinese)

The whole UI (tab and right-sidebar page) ships Chinese and English copy and **follows DSH's own language setting** (Settings > Language), live: change it in DSH and open views switch at once. There is no language switch of its own and nothing is stored by the plugin. If DSH reports no language, the browser language is used (`zh*` is Chinese, anything else English). The tab label reads "合奏" in Chinese and "合奏 Ensemble" in English. User data (members, tasks, goals) is shown as written; the fixed tags the plugin stores in Chinese (派单, 完成, ...) are displayed as Dispatch, Done, ... in the English UI.

### The "Ensemble" session tab

Open the dispatcher session (or any member session of it) in DSH and there is an "Ensemble" tab next to Chat / Trajectory; it replaces the main view with that dispatcher's team board. The tab follows DSH's own sign-in (owner session), so **no separate pairing** is needed. Four sub-tabs:

- **Overview**: goal card, "N / M tasks done", thread list (status, k/n progress, jump to the member's session; a finished but unverified task has a "hand to verifier" button), the team (dispatcher + member avatar filter), pending approvals and pending team drafts. Only the first 3 threads show by default; "show all" expands.
- **Board**: search, filter by tag / sender / recipient, follow, member filter. The feed shows `@sender → @recipient`, a tag (Dispatch, Done, Verify, Passed, Not passed, New member, ...) and Markdown content; clicking an avatar jumps to that member's session.
- **Members**: the dispatcher on top, then each member (role, model, latest post).
- **Graph**: the **orchestra stage** by default, or the **mentions** graph.
  - The dispatcher stands at a central podium (showing "x / y done") under a warm key light. Members are seated on a half circle, grouped by **section** (one per task / thread, labelled k/n, one accent colour per section; verifiers sit in the "Verification" group, idle members on the "Bench"). Rear seats are smaller and dimmer.
  - Messages are notes flying along curved staves, with a comet trail, a small burst on arrival and staggered departures for several recipients. Whoever is playing gets a beam of light with dust drifting in it, and a highlight occasionally sweeps over each music stand.
  - Status is shown by the **shape and motion** of the ring, not by colour alone: running = open ring, breathing; waiting = dashed, slow pulse; error = red, a gentle shake; done = the ring closes with a sparkle.
  - Hover (or keyboard-focus) a seat: a card shows status, k/n, model and the latest post; that seat's staves stay lit and the rest dim. Clicking still opens the member's session.
  - Under the stage is a score-style timeline: one note tick per post, a bar line every 5 posts with the measure number, and the playhead as a soft column of light; click or drag to seek. The play bar has ⏮ ◀ ▶ ▶|, a scrubber, "● Live", pacing (even / real intervals) and speed (0.5x-8x).
  - People can be dragged (positions are kept in the browser's localStorage). With "reduce motion" on, all animation (rings, dust, trails, parallax) is off and notes are still. 2 to 16 members stay readable.
  - The mentions graph shows who talks to whom and is draggable too.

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

- **Three tiers**, enforced by the plugin rather than by the dispatcher filling in `confirm`: tier 1 is free (dispatch, reassign, cancel); tier 2 is act-then-report with an audit trail (disable a team, add / remove members, a project-path overlap warning is recorded the same way); tier 3 is the user's decision only (create a team, raise privileges, change the verification policy, delete a team, high-risk tasks).
- **Approvals**: commands where a member wants elevated rights enter an approval queue; the user can approve / reject them in the Ensemble tab, and the dispatcher may decide on the user's behalf. After a human decision the dispatcher is told "handled, do not ask again". A quiet preference can be remembered.
- **High-risk gate** (`lib/risk.js`): dispatches that delete / wipe data, rewrite a whole repository, switch language or framework, or mass-rename are stopped and turned into a request card awaiting the user; they are sent with the original parameters only after confirmation. This is a keyword heuristic, not a security boundary.

### Default verification (read-only)

When a team has a `kind: verifier` member (always read-only), a writer's finished task **automatically opens a verification by default** (policy `auto`; `off` without a verifier; `suggest` leaves it to the dispatcher). Verification is its own task: it reads the files the writer changed, runs tests and gives a `verdict: pass|fail` through `member_report`; a failure sends the problems back to the writer to fix and re-verify, **at most 2 rounds by default (hard limit 3)**. The dispatcher is not disturbed until verification ends, and is woken once when it passes, runs out of rounds, or errors.

### Other

- **Public task brief**: a dispatch may carry `brief: {owns, mustNotTouch, done}`, shown on the board and prepended to the member's first prompt; on completion a file snapshot is compared to flag out-of-scope changes in the report, **never blocking writes**.
- **Stall monitor**: an in-plugin timer (no model calls) notices members silent for too long, tasks shown as running whose member is idle, and so on, and sends the dispatcher a short reminder; it never cancels or reassigns by itself.
- **Neon avatars**: 18 instruments (baton, metronome + 16 member instruments), transparent PNG / animated WebP / dark-background GIF. Members are mapped by role name, then by a stable hash of the member id among unused instruments, so a team of up to 16 never repeats; if a file is missing it falls back to the original 8. See "Avatars".
- **Scripting interface**: `/dispatch-board/api/*` and SSE `/dispatch-board/events`; scripts use a token (`X-Board-User-Token`) obtained with a one-time pairing code.

## Install and use

Requires Node 22.19+ or 24, and `@deepseek-ai/dsh@0.2.1-rc.3`.

```sh
# prepare DSH in an isolated directory (do not reuse your everyday DSH_HOME)
export DSH_HOME="$PWD/dsh-home"
# initialise the profile from the official web template (adding a new name with plugin add
# only installs dsh-base, which has no Web UI), then add this plugin:
dsh plugin --profile dispatch add "$PWD"

# start bound to loopback only
dsh --profile dispatch --no-open --host 127.0.0.1 --port 3085
```

The easier isolated route is `./scripts/dev-up.sh`: it installs the pinned dsh, creates a profile from the web template, adds this directory as a plugin and starts on `127.0.0.1:3085`. Override locations with environment variables:

- `DSH_SANDBOX`: root for installs and data (default `.sandbox/` in the repo, git-ignored)
- `DSH_HOME`: DSH data directory (must differ from your everyday instance)
- `DSH_PORT`: port (default 3085)

After startup open a dispatcher session in DSH and click the "Ensemble" tab. The terminal prints a one-time pairing code, for scripts / tests only (`POST /dispatch-board/api/pair`).

### Configuration

Configuration lives in the `dsh-ensemble` entry of `cordis.patch.yml` (commented). The common keys:

| Key | Default | Meaning |
|---|---|---|
| `holdRiskTools` / `riskTools` / `riskPatterns` / `holdMode` / `holdTimeoutMs` | off | hold matching tool calls for approval |
| `workspaces` | `[]` | extra allowed workspace roots (team drafts, member cwd checks) |
| `testRoutes` | `false` | `/api/test/*`, for the regression scripts only; keep it off otherwise |
| `monitor` and `monitor*Ms` | on | switch and thresholds of the stall monitor |
| `graphMaxRows` | `5000` | ring capacity of the interaction log behind the graph |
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
| `lib/modes.js` · `lib/risk.js` | Hard member-permission checks; high-risk gate |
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
- The high-risk gate is a keyword heuristic and can be dodged by rewording; it stops "the dispatcher sends a destructive task in one click out of convenience", not an adversarial dispatcher.
- Tier 2 "act then report" depends on the dispatcher actually relaying the report to the user; the plugin guarantees an audit trail and includes it in the next push, and the board's audit list is the backstop.
- The pairing code is printed to DSH's stdout: if that output ends up in a log members can read, a member could use it before you pair. A hostile process under the same OS user can also read the token. The token guards against "an agent in a session sending HTTP / reading files itself", not against arbitrary local malware of the same user. The token has no expiry and no revocation (restarting the plugin issues a new one).
- Pairing has no TLS and relies on loopback; if you reverse-proxy DSH to a non-loopback address you need your own TLS and origin control.
- The Ensemble tab appears for every session (the plugin cannot hide it per session); sessions that belong to no team only show an explanation.
- In the English UI the system tags and the fixed sub-headings the plugin wrote into the data are translated, but text written by the dispatcher / members, task titles and goals keep their original language; already stored system notices (such as monitor reminders) stay Chinese.
- A single team can hold at most 12 members via the dispatcher; the avatar pool has only 16 member instruments, so larger teams repeat avatars.
- Verified only on `@deepseek-ai/dsh@0.2.1-rc.3`.

## Roadmap

These are plans and are **not implemented**:

- Follow later DSH versions (currently pinned to rc.3) and relax `engines.dsh` once a stable release exists.
- Channel integrations (Feishu / GitHub, ...).
- Real-model evaluation of the brief / verification / monitor / graph features (today only mock regression).
- Stronger member isolation: today it relies on DSH's native sandbox plus heuristic hard checks, with no container-level isolation.
- Show / hide the tab per session, bigger avatar pools and stage layouts for larger teams.
- Sound effects for the stage graph: each instrument with its own timbre, off by default.

## Acknowledgements

The ideas of the interaction graph and verification were inspired by Google Antigravity's `/swarm` (an orchestrator + sub-agents + review + collaboration visualisation); only ideas were borrowed, no code or assets were copied.

## License

[MIT](LICENSE)
