# dsh-ensemble

[English](README.md) · **简体中文**

[DeepSeek Harness（DSH）](https://www.npmjs.com/package/@deepseek-ai/dsh)的**合奏**插件：一个调度员 agent 负责一句话派活、关键节点汇报、插话 / 改派 / 取消和高风险审批；一支小队（写手、测试、文档、只读验收……）在同一张任务表上干活；DSH 会话里多出一个「合奏」页签，用看板、成员列表和一幅可回放的“乐团舞台”图把整个协作过程摊开给你看。

![乐团舞台（中文界面）](docs/stage-before-after/after-2-mid-replay.png)

![成员动态（中文界面）](docs/screenshots/zh-board.png)

![18 种乐器头像](docs/avatars-neon-overview.png)

> **状态：研究原型。** 针对 **`@deepseek-ai/dsh@0.2.1-rc.3`** 开发，并用 mock 模型做回归（`engines.dsh`: `>=0.2.1-rc.3 <0.3.0`），不保证跟随后续 DSH 版本。

## 功能

### 「合奏」会话页签

在 DSH 里打开调度员会话（或它名下任何成员会话），Chat / Trajectory 旁边有一个「合奏」页签，点开后整块主视图换成该调度员的小队看板。页签跟随 DSH 自己的登录（owner 会话），**不需要另外配对**。有四个子页签：

- **总览**：目标卡、「N / M 个任务完成」、线程列表（状态、k/n 进度、可跳到该成员会话；写手完成但未验收的任务有「交给验收」按钮）、团队（调度员 + 成员头像筛选）、待审批与待确认的小队草稿。线程较多时只显示前 3 个，可「展开全部」。
- **动态**：搜索、按标签 / 发送者 / 接收者过滤、跟随、成员筛选；帖子流里是 `@发送者 → @接收者`、标签（派单、完成、交验收、通过、未通过、新成员……）和 Markdown 内容，点头像跳到该成员的会话。
- **成员**：调度员在最上，然后是各成员（角色、模型、最新动态）。
- **关系图**：默认是**乐团舞台**，也可以切到**提及图**。
  - 调度员站在中央指挥台（显示「x / y 完成」），头顶一束暖色主光；成员沿半圆就座，按**声部**分组（每个任务 / 线程一个声部，标 k/n，每个声部一种强调色；验收人在「验收组」，空闲成员在「待命」）。后排的座位更小、更暗。
  - 消息是沿弯曲五线谱飞行的音符：带拖尾，到达时迸出微粒，多个接收者错开出发；正在演奏的成员头顶亮起一束光，光里有缓缓飘动的尘埃，乐谱架上偶尔掠过一道高光。
  - 状态用光环的**形状与动效**表示（不只靠颜色）：进行中＝开口的环、呼吸；等待＝虚线、慢脉动；出错＝红色、轻微抖动；完成＝环合拢并闪一下。
  - 鼠标悬停（或键盘聚焦）一个座位：显示名片（状态、k/n、模型、最近发言），与其相关的五线谱保持高亮、其余变暗；点击仍然打开该成员的会话。
  - 舞台下方是一条乐谱式时间轴：每条动态一个音符刻度，每 5 条一条小节线并标小节号，播放头是一道柔光，点击或拖动即可跳转。回放条有 ⏮ ◀ ▶ ▶| 、拖动条、「● 实时」、节奏（匀速 / 按真实间隔）与速度（0.5×–8×）。
  - 人物可以拖动（位置记在浏览器 localStorage）；系统开启「减少动态效果」时所有动画（光环、尘埃、拖尾、视差）都关闭，音符静止；2～16 名成员都保持可读。
  - 提及图是成员之间的交互图，同样可拖动。

### 右侧边栏页面（同一个视图，更窄的排版）

除了页签，插件还在 DSH 的**右侧边栏**注册了一个页面类型（打开右侧边栏，在它的起始页选「合奏」）。它和页签是**同一个组件**（总览 / 动态 / 成员 / 关系图、子页签、审批操作都在），按自己容器的宽度排版：约 360～480 px 时变成单列，子页签可横向滚动、卡片上下堆叠，舞台图缩成紧凑版（标签更少、头像更小、时间轴仍可拖动），提及图也同样适配；宽容器的表现和页签一致。两种打开方式对同一个会话共用一份数据订阅，所以在侧栏里批准，页签立刻更新，反过来也一样；子页签的选择各记各的。它只用 rc.3 的公开契约（`ctx.sidebarRightTabs` 加 `sidebar.right.pane.tab` 槽位），没有碰 DSH 的 DOM。

![右侧边栏页面，约 400 px（中文界面）](docs/screenshots/sidebar-400-graph-zh.png)

![右侧边栏页面约 560 px：总览与成员](docs/screenshots/sidebar-560-overview-zh.png)

![右侧边栏页面约 560 px：总览与成员](docs/screenshots/sidebar-560-members-zh.png)

![右侧边栏页面约 400 px（英文界面）](docs/screenshots/sidebar-400-graph-en.png)

![页签与侧栏并排](docs/screenshots/tab-and-sidebar-zh.png)

### 调度员与小队

- **调度员**（`dispatch-front` preset）只派活、不写代码；工具集是 `dispatch_*`：派单 / 改派 / 取消 / 插话 / 查状态、小队查询、审批、记住偏好与项目约定、起草小队、续接自己中断的任务、交给验收等。成员（`dispatch-worker` preset）用 `member_report` 汇报。
- **成员**有固定的权限模式，创建会话时映射到 DSH 原生权限预设，运行中不可改：`readonly`、`write`（默认）、`auto`，可附 `writeGlobs`（只允许写匹配的文件）。生命周期可选短工（每个任务新建会话、结束归档）或常驻。
- **调度员自己增删成员**：`dispatch_member_add` / `dispatch_member_remove`，不用问用户，但先做后汇报（写审计、写进动态流）。新成员默认只读；要写必须带 `writeGlobs`；`auto` 会被收紧；删除成员会先取消它在跑的任务；一个小队最多 12 个成员。
- **起草小队**：`dispatch_draft_team` 只生成草稿，在总览顶部出现确认卡，**由用户确认才创建**。
- **归属**：一切归创建它的调度员会话：任务（及其成员的审批与事件）归 `dispatcherId`，没有则归 `sourceSessionId`；小队归用户（或经确认的草稿）指定的调度员。调度员只能查看、操作、批准自己名下的东西，工具、HTTP、SSE、审批响应和事件监听都按这一条；没有白名单，也不存在把东西从一个调度员转给另一个（被拒绝的调用返回 `not-owner`）。没有主人的小队只由用户管理。两个调度员在同一项目路径下干活不会被拦：后到的任务会收到一条警告，记入动态流和审计。

### 权限分级、审批与大范围任务闸门

- **三档权限**由插件强制，而不是靠调度员自己填 `confirm`：第一档自由（派单、改派、取消）；第二档先做后汇报并留痕（停用小队、增删成员；项目路径重叠警告也这样留痕）；第三档只有用户能决定（创建小队、提权、改验收策略、删除小队、大范围任务）。
- **审批**（删除类操作唯一的拦截点）：删除文件 / 数据的任务直接派出，不再有确认卡。成员执行危险命令（命中 `riskPatterns`，需打开 `holdRiskTools`）或申请升权时，命令进入审批队列，调度员会马上在对话里告诉用户：哪个成员要执行什么、会有什么影响，并请用户回复「批准」或「拒绝」。用户可以直接在对话里答复（调度员随后调用 `dispatch_decide_approval`，且只在用户明确表态后），也可以点「合奏」页签 / 右侧栏里的审批卡，谁先到谁生效；处理完会通知调度员「该项已处理，别再问」。可记住「批完不用逐条汇报」的静默偏好。只有打开 `holdRiskTools` 才有审批（默认打开；要关掉就在 profile 里设为 `false`）。
- **审批模式**（`approvalMode`，默认 `ask`；默认值写在 profile 里，也可以在一个会话里临时切换）。成员权限（只读 / `writeGlobs`）是角色定义，不是审批，**在任何模式下都照常生效**：只读成员、写到 globs 之外的成员绝不会被放行，全局底线 / cwd 之外写入的限制也都在。
  - `ask`（默认）：成员的高风险命令等用户决定（看板上的卡，或在调度员对话里答复）。
  - `dispatcher`（调度员监管）：成员的权限以调度员自己的权限为上限。没超出调度员自己能做的范围的高风险命令，由插件按规则审核后放行，在「动态」和审计日志里记「调度员放行」，并在调度员对话里通知（成员、命令、放行原因），调度员若觉得放错了可以用现有工具取消或改派；短时间内多条放行会合并成一条通知。超出的照 `ask` 交给用户，卡片和对话通知里会写明原因（「在调度员工作目录之外…」）。放行决定本身是插件侧的确定性审核（不调模型），自己从不拒绝：够不着就问用户。DSH 里除了沙箱策略没有别的「会话权限」对象，所以「调度员权限」按这样判定：（1）调度员的沙箱模式必须允许写（只读调度员：一律升级；`danger-full-access`：不限路径）；（2）命令要写的每个路径都必须严格落在调度员的工作目录（它会话的 cwd）或 `dispatcherPaths` 之内；（3）命令不能命中 `dispatcherEscalatePatterns`（默认：`git push`、`git reset --hard`、`git clean`、`sudo`、`curl`、`wget`、`ssh`、`scp`、`chmod -R`、`chown`、`mkfs`、`dd`、`DROP TABLE/DATABASE`、`TRUNCATE TABLE`、写 `/dev/*`）或插件的联网 / 安装启发式，也就是调度员自己也得先问的事；（4）写入目标无法静态读出（变量、`~`、没有目标）就无法核实，也升级。删除整个小队仍需用户确认。
  - `auto`（全自动）：所有高风险命令审批自动放行，在动态和审计日志里记「自动放行」，并用同样方式在调度员对话里通知（也会合并），调度员若觉得不该放行可以取消或改派；删除整个小队也不再出确认卡（同样留痕）。
  - 切换方式：profile 配置里写 `approvalMode: auto`；或在会话里临时切：调度员有 `dispatch_set_approval_mode` 工具，但插件只在用户最新一条消息明确提出（「开启全自动」「让调度员监管审批」「恢复审批」）时才接受，没有请求或带否定会被拒绝（`user-request-required`）。切换后调度员会用一句话提醒影响。会话级切换只存在内存里，重启后回到 profile 的值。「合奏」页签和右侧栏会在「实时」旁显示「全自动」或「调度员监管」标记。模式只在打开 `holdRiskTools` 时有意义（默认打开），否则本来就没有东西被挂起。
- **大范围任务闸门**（`lib/risk.js`）：重写整个仓库、换语言或框架、批量改名 / 批量改写等派单，会被拦下并生成一张待用户确认的请求卡，确认后才按原参数派出。删除文件 / 数据的派单不在这里拦（见上面的审批）；删除整个小队仍需用户确认（`approvalMode: auto` 除外）。这是关键字启发式的闸门，不是安全边界。

### 默认校验（只读验收）

小队里有 `kind: verifier` 的成员（固定只读）时，写手完成任务后**默认自动开验收**（策略 `auto`；无验收成员为 `off`；也可设 `suggest` 由调度员决定）。验收是单独的任务：读写手改动的文件、跑测试，用 `member_report` 的 `verdict: pass|fail` 给结论；不通过则把问题退回写手修复，复验，**默认最多 2 轮（上限 3 轮）**。验收结束前不会打扰调度员，只在通过 / 用尽轮数 / 出错时叫醒一次。

### 其他

- **公开任务简报**：派单可带 `brief: {owns, mustNotTouch, done}`，显示在看板上并拼进成员的首条提示；收工时用文件快照核对越界并在汇报里提示，**从不拦写入**。
- **停滞监控**：插件内的定时器（不调用模型）发现成员久无事件、任务显示运行但成员已空闲等情况，给调度员发一条简短提醒；从不自己取消或重派。
- **霓虹头像**：18 种乐器（指挥棒、节拍器 + 16 种成员乐器），透明底 PNG / 动态 WebP / 深色底 GIF。成员按角色名映射、再按成员 id 的稳定哈希在未用乐器中分配，一个小队最多 16 人不重复；缺文件时回退到最初的 8 张。见「头像」。
- **脚本接口**：`/dispatch-board/api/*` 与 SSE `/dispatch-board/events`；脚本用一次性配对码换来的令牌（`X-Board-User-Token`）。

## 安装与使用

需要 Node 22.19+ 或 24，以及 `@deepseek-ai/dsh@0.2.1-rc.3`。

```sh
# 在隔离目录里准备 DSH（不要复用日常的 DSH_HOME）
export DSH_HOME="$PWD/dsh-home"
# 用官方 web 模板初始化 profile（直接 plugin add 一个新名字只会装 dsh-base，没有 Web UI），
# 然后把本插件加进去：
dsh plugin --profile dispatch add "$PWD"

# 只绑定回环地址启动
dsh --profile dispatch --no-open --host 127.0.0.1 --port 3085
```

更省事的隔离脚本是 `./scripts/dev-up.sh`：安装锁定版本的 dsh、用 web 模板建 profile、把本目录加进插件、在 `127.0.0.1:3085` 启动。用环境变量覆盖目录：

- `DSH_SANDBOX`：安装与数据的根目录（默认仓库下的 `.sandbox/`，已 gitignore）
- `DSH_HOME`：DSH 数据目录（必须与日常实例分开）
- `DSH_PORT`：端口（默认 3085）

启动后在 DSH 里打开调度员会话，点「合奏」页签即可。终端会打印一次性配对码，只给脚本 / 测试用（`POST /dispatch-board/api/pair`）。

### 怎么用

**怎么开始。** 本插件没有斜杠命令（DSH 0.2.1-rc.3 允许插件用 `ctx.commands.register` 注册 `/` 命令，但本插件还没做）；用法是新开一个调度员会话。

1. 在 DSH 网页里点**新会话**，选好工作区，打开输入框上方的模式下拉（默认显示「标准模式」）。插件会加两项：**调度员**（预设 `dispatch-front`）和**执行工人**（成员用的预设 `dispatch-worker`，成员由调度员创建，你不用自己开）。选**调度员**。也可以在设置的 Agent 预设里把它设成新会话的默认。
2. 你选的工作区就是调度员的工作目录。在 `approvalMode: dispatcher`（见下）下它是调度员能放行的范围边界。
3. 直接用自然语言写任务。调度员用的是该会话在 DSH 里配置的模型。

![新会话：模式下拉里的调度员](docs/screenshots/how-new-session-mode-zh.png)

**一句话派活。** 调度员自己不写代码，把你的话转成工具调用。常见说法（只要意思清楚，怎么说都行，中英文都可以）：

| 想做的事 | 示例 | 调度员的动作 |
|---|---|---|
| 组队 | 「帮我组一支 3 人的仓库维护小队：fixer 能改代码，tester 只读，writer 只能改 `*.md`」 | 起草小队；草稿会作为**确认卡**出现在「合奏」页签的总览里（「待你确认的请求」→ **确认创建**），确认前不会创建任何东西 |
| 派单 | 「让 fixer 修一下 add_tax 的折扣顺序，并跑测试」 | `dispatch_create_task` 派给点名的成员（或最合适的成员） |
| 插话 | 「告诉 fixer 别动 README，只补一个测试」 | `dispatch_send_note` 发给正在跑的任务 |
| 改派 | 「把那个任务改派给 writer」 | `dispatch_reassign` |
| 取消 | 「取消 tester 的任务」 | `dispatch_cancel` |
| 批准 / 拒绝 | 「批准」/「拒绝」（回答待审批的命令，见下） | `dispatch_decide_approval`，只在你明确表态之后 |
| 切换审批模式 | 「开启全自动」/「让调度员监管审批」/「恢复审批」 | `dispatch_set_approval_mode`；你最新一条消息没提出就会被拒绝 |

![小队草稿在总览里等你确认](docs/screenshots/how-confirm-team-zh.png)

**批准危险命令。** 默认已打开 `holdRiskTools`，成员要执行高风险命令（比如删除）时，调度员会在对话里告诉你哪个成员要执行什么、有什么影响，请你回复「批准」或「拒绝」。可以直接在对话里答，也可以点「合奏」页签 / 右侧栏里的审批卡，先到先得。

![待审批卡片](docs/screenshots/how-approval-card-zh.png)

**看板在哪。**

- **「合奏」页签**：打开调度员会话（或它的任一成员会话），在「对话 / 轨迹」旁边就是名为**合奏**的页签，点开后主视图换成看板（总览、动态、成员、关系图）。
- **右侧栏**：打开右侧栏（会话右上角的「打开右侧边栏」按钮），在它的起始页选**「合奏」**这一项（说明文字是「这个会话的完整合奏视图，按侧栏宽度排版」）。内容和页签是同一个视图，排版更窄，两边实时同步。

**三种审批模式**（`approvalMode`，默认 `ask`）：

| 模式 | 行为 | 配置 |
|---|---|---|
| `ask` | 成员的高风险命令等你决定 | 默认，不用设 |
| `dispatcher` | 在调度员自己的权限之内（它的工作目录、不在升级清单里）由插件放行，记「调度员放行」，并在对话里通知调度员（可取消或改派）；越出就来问你 | profile 里 `cordis.patch.yml` 的 `dsh-ensemble` 条目写 `approvalMode: dispatcher`；可选 `dispatcherPaths` / `dispatcherEscalatePatterns` |
| `auto` | 全部放行，记「自动放行」，并用同样方式通知调度员；删除整个小队也不再确认 | 同一位置写 `approvalMode: auto` |

也可以聊天时临时切一个会话：说「开启全自动」「让调度员监管审批」「恢复审批」（会话级切换只存在内存里，重启后回到 profile 的值）。开启 `dispatcher` 或 `auto` 时，页签和右侧栏会在「实时」旁显示标记。细节以及哪些检查在所有模式下都不变，见上面的「审批模式」。

### 配置

配置写在 `cordis.patch.yml` 的 `dsh-ensemble` 插件项里（带注释），常用的有：

| 键 | 默认 | 说明 |
|---|---|---|
| `holdRiskTools` / `riskTools` / `riskPatterns` / `holdMode` / `holdTimeoutMs` | 开 | 把命中的工具调用挂起等审批（`holdRiskTools` 默认 `true`） |
| `approvalMode` | `ask` | `ask` / `dispatcher`（没超出调度员自己权限的放行、留痕，并在对话里通知调度员；越权的问用户）/ `auto`（全部放行、留痕，并用同样方式通知；删除整个小队也不再确认） |
| `dispatcherPaths` / `dispatcherEscalatePatterns` | `[]` | dispatcher 模式：额外可写根目录；调度员自己也要先问的命令（空 = 内置清单） |
| `workspaces` | `[]` | 额外允许的工作区根目录（小队草稿、成员 cwd 校验） |
| `testRoutes` | `false` | `/api/test/*`，只给回归脚本用，其余场合保持关闭 |
| `monitor` 及 `monitor*Ms` | 开 | 停滞监控的开关与阈值 |
| `graphMaxRows` | `5000` | 协作图交互日志的环形容量 |
| `pairTtlMs` | 15 分钟 | 配对码有效期 |
| `avatarSet` | `neon` | `neon` / `builtin` / 自定义目录 |

### 头像

`avatarSet`（默认 `neon`）选择头像套件：`neon` 是仓库内 `avatars/neon/` 的 18 种霓虹乐器（每种三个文件：256px 透明 PNG、512px 透明动态 WebP、256px 的深色底 GIF）；`builtin` 是 8 张手绘线稿 SVG；也可以填一个目录路径，放同名的 `.svg` / `.png`（可选 `.webp` / `.gif`）。

- 静态与「减少动态效果」用 PNG；成员忙碌或悬停时播放 WebP；WebP 失败才退到 GIF（GIF 垫了看板底色，只适合深色界面）。
- 分配：已存头像的成员保持不变；其余先按角色名映射（fixer→小提琴、tester/qa→木琴、docs→长笛、验收人→音叉……），该乐器已被用则对成员 id 做稳定哈希（FNV-1a），在未使用的乐器里挑。
- 新增或替换头像：把 `<id>.png/.webp/.gif` 放进一个目录（规格见 [`docs/avatars-spec.md`](docs/avatars-spec.md)），然后运行 `python3 scripts/ingest-avatars.py --src <目录>`（先加 `--check --strict` 只校验）；脚本校验尺寸、透明度、帧数、循环、体积后复制进 `avatars/neon/`。

## 架构

```mermaid
flowchart LR
  user[用户] --> front[调度员会话<br/>preset: dispatch-front]
  front -->|dispatch_* 工具| board[dispatchBoard 服务]
  board --> owner{归属检查}
  owner -->|归当前调度员| store[(任务 / 小队 / 记忆<br/>$DSH_HOME/dispatch-board)]
  owner -->|归别的调度员| deny[not-owner]
  store --> workers[成员会话<br/>短工：每任务新建，结束归档<br/>常驻：复用 sessionId]
  workers -->|member_report / 审批 / 事件| board
  board -->|inject + SSE| front
  board --> tab[「合奏」页签<br/>总览 / 动态 / 成员 / 关系图]
```

| 路径 | 角色 |
|---|---|
| `lib/index.js` | Host：会话事件、SSE、回环 HTTP、审批挂起、认证 |
| `lib/board.js` · `lib/store.js` | 任务、小队、归属、审批、审计的状态与规则 |
| `lib/dispatcher-tools.js` · `lib/workers.js` | 调度员工具；成员会话的创建、复用、归档 |
| `lib/modes.js` · `lib/risk.js` | 成员权限硬检查；大范围任务闸门 |
| `lib/verify.js` · `lib/brief.js` · `lib/monitor.js` · `lib/graph.js` | 验收、简报、停滞监控、协作图 |
| `lib/swarm-view.js` · `lib/client.js` | 「合奏」页签的数据整形与前端（React，随 `dsh.client` 加载；含中英文词典） |
| `lib/avatars.js` · `avatars/` · `scripts/ingest-avatars.py` | 头像注册表、分配与素材 |
| `cordis.patch.yml` | 插件配置与调度员 persona |

数据保存在 `$DSH_HOME/dispatch-board/`；小队也可以用 `declared/teams/*.{json,yml,yaml}` 声明（API 的修改只写入 overlay，不回写声明文件）。

接口概览（都需要令牌或 DSH owner 会话，仅 `GET /api/health` 与头像资源公开）：`GET /api/session-context`、`/api/session-board`、`/api/teams`、`/api/tasks`、`/api/approvals`、`/api/requests`、`/api/graph`、`/api/monitor`；`POST /api/tasks/:id/verify`、`/api/approvals/:id/approve|reject`、`/api/requests/:id/confirm|reject`、`/api/teams`（创建 / 修改小队只能由用户做）。

## 测试

所有测试都使用 mock 模型、独立的 `DSH_HOME` 和回环端口，不调用真实或付费模型。

```sh
node scripts/test-swarm-units.mjs          # 纯模块单测（头像分配、简报、验收、协作图、认证来源等）
./scripts/test-dispatch.sh                  # 端到端回归（约 10 分钟；含权限分级、成员模式、审批、验收、监控）
python3 scripts/test-sidebar.py out         # 「合奏」页签的浏览器测试，中英文都测（Playwright + Chrome，需要先用 scripts/sidebar-up.sh 起隔离实例）
python3 scripts/shoot-stage.py out          # 舞台截图 / 短录屏 / 帧率探针（同一个隔离实例）
python3 eval/test_supervise_flow.py         # 评测监督端的无模型自检
```

`SWARM_ONLY=1 ./scripts/test-dispatch.sh` 只跑简报 / 验收 / 监控 / 协作图四项。`eval/` 里还有一套真实模型评测框架（需要自备 `DEEPSEEK_API_KEY`，在隔离环境中运行，硬性预算上限 $2），结果与说明见 `eval/README.md`、`eval/REPORT.md`；那些结果只代表当时的模型与提示，不是本仓库回归的一部分。

## 已知局限

- 英文界面里，插件写进数据的系统标签和正文里的固定小标题会翻译，但调度员 / 成员自己写的内容、任务标题、目标保持原语言；已存的系统提示（如监控提醒）仍是中文。
- `writeGlobs` 与 bash 写路径检查是启发式的：解释器单行命令（`python -c`、`node -e` 等）可以绕过。成员须在 `member_report` 里申报越界改动，插件再用文件快照核对并如实告诉用户；真正的硬边界仍是 DSH 原生沙箱。
- 大范围任务闸门是关键字启发式，可被换说法绕开；它挡的是“调度员图省事一键派出大范围任务”，不是对抗性的调度员。如果关掉 `holdRiskTools`，删除类任务就没有任何审批步骤；成员的只读 / `writeGlobs` 权限检查照旧生效。
- 第二档“先做后汇报”依赖调度员真的把汇报转述给用户；插件保证留痕并在下次推送里带上，看板的审计列表是兜底。
- 配对码打印在 DSH 的标准输出里：若该输出落成了成员能读的日志，成员可能在你配对前抢先使用。同一系统用户下的恶意进程也能读到令牌。令牌防的是“会话里的 agent 自己发 HTTP / 读文件”，不是同用户的任意本机恶意代码。令牌无过期、无吊销（重启插件即换新令牌）。
- 配对没有 TLS，只靠回环；若把 DSH 反代到非回环地址，需要另做 TLS 与来源控制。
- 「合奏」页签对每个会话都会出现（插件无法按会话隐藏），不属于任何小队的会话里只显示一段说明。
- 单个小队经调度员添加最多 12 个成员；头像池只有 16 种成员乐器，更大的小队里头像会重复。
- 只在 `@deepseek-ai/dsh@0.2.1-rc.3` 上验证过。

## Roadmap

以下是计划，**尚未实现**：

- 跟进后续 DSH 版本（目前锁定 rc.3），并在稳定版发布后放宽 `engines.dsh`。
- 渠道集成（飞书 / GitHub 等）。
- 对简报 / 验收 / 监控 / 协作图做真实模型评测（目前只有 mock 回归）。
- 更强的成员隔离：目前依赖 DSH 原生沙箱 + 启发式硬检查，没有容器级隔离。
- 页签按会话显示 / 隐藏、更大小队的头像池和舞台布局。
- 用一条斜杠命令（例如 `/ensemble`）一步打开调度员会话。DSH 0.2.1-rc.3 已允许插件通过 `ctx.commands.register` 注册 `/` 命令，本插件还没做。
- 舞台协作图的音效：每件乐器有自己的音色，默认关闭。

## 设计记录

舞台的视觉设计（现状拆解、调色、光效、动效、性能与降级）写在 [`docs/stage-design.md`](docs/stage-design.md)；改版前后的对比截图和一段 14 秒录屏在 [`docs/stage-before-after/`](docs/stage-before-after/)。

## 致谢

协作图与验收等想法受 Google Antigravity 的 `/swarm`（编排者 + 子 agent + 复查 + 协作可视化）启发；只借鉴想法，没有复制任何代码或素材。

## License

[MIT](LICENSE)
