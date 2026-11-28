# dsh-dispatch-board

给 **DeepSeek Harness (DSH) 0.2.1-rc.3** 的插件草图。产品主体是 **调度员 agent**（一句话派活、关键节点汇报、插话/改派/取消、高风险审批）；看板是同一个任务表与审批队列的面板（2026-11-27 起多了一张可拖拽节点的协作图 + 回放，见「借鉴 Antigravity `/swarm`」一节；此前没有任何拖拽组件）。不依赖 dsh-superagent。

## 隔离环境启动

本环境 **没有 Docker**，退化为专用目录 + 独立 `DSH_HOME`，不配置任何真实模型 API key，服务只绑 `127.0.0.1`。

```sh
# 需要 Node 22.19+ 或 24，以及 PATH 上的 pnpm
./scripts/dev-up.sh
# 默认：
#   DSH_HOME=/workspace/dsh-sandbox/dsh-home
#   profile=dispatch-dev（从官方 web 模板复制，不装 dsh-superagent）
#   bind=127.0.0.1:3083
#   未设置 DEEPSEEK_API_KEY / OPENAI_API_KEY 等
```

自定义 profile 必须用 `--from-default-profile web` 初始化；若直接 `dsh plugin --profile <新名字> add`，DSH 只会装 `@deepseek-ai/dsh-base`，没有 Web UI。脚本已处理该步骤。

## 本次验证记录（2026-11-10 20:47–20:49 Asia/Shanghai）

环境：box 用户（uid 1000），Node v24.22.1，`@deepseek-ai/dsh@0.2.1-rc.3` 装在 `/workspace/dsh-sandbox`（`npm install --ignore-scripts`）。`docker` 不存在。未写入模型凭据；`DSH_HOME/.credentials.yaml` 只有浏览器会话密钥。profile 依赖仅为 `dsh-dispatch-board=link:/workspace/dsh-plugin-sketch`，**未安装 dsh-superagent**。Web 能力来自安装树中的官方 web 模板，不是 profile 再装一份 superagent。

服务仍在运行：

- PID：`273942`（`/workspace/dsh-sandbox/dsh-home/dispatch-dev.pid`）
- 绑定：`127.0.0.1:3083`
- 启动日志：`/workspace/dsh-sandbox/dsh-home/logs/dispatch-dev.web.log`
- 浏览器入口（启动时打印的 token，重启会变）：见该日志中的 `dsh web: http://127.0.0.1:3083/?token=...`

### a) DSH 启动且插件 apply 成功 — **通过**

- 启动日志（stdout/stderr 仅此一行）：`dsh web: http://127.0.0.1:3083/?token=...`（20:47:46 Asia/Shanghai）。
- `dsh --profile dispatch-dev --dump-config` 出现层 `# == dsh-dispatch-board`，`id/name: dsh-dispatch-board`，`ssePath: /dispatch-board/events`。
- apply 后 HTTP 路由已注册（见 b）。`ctx.logger.info('dsh-dispatch-board host apply ok')` **没有**出现在 web 日志里——本 web profile 的 `ctx.logger.info` 不会落到进程 stdout/stderr。这是已推翻的假设，不是 apply 失败。

### b) 插件 HTTP 路由可访问 — **通过**

自定义前缀 `/dispatch-board` 只允许 loopback，且 **不走** 官方页面的 launch-token / cookie 门（与 `/` 不同）。

```text
GET http://127.0.0.1:3083/dispatch-board/api/health
HTTP/1.1 200 OK  content-type: application/json
{"ok":true,"plugin":"dsh-dispatch-board","pendingApprovals":0}

POST http://127.0.0.1:3083/dispatch-board/api/test/session
{"ok":true,"created":{"sessionId":"session-cbfd28e5-df43-4e99-ad3a-0f4d23480f0e","agentPreset":"standard"}}

GET http://127.0.0.1:3083/dispatch-board/api/sessions
# items[0].sessionId 同上；running=false, blank=true, 未选模型, tokenUsage 全 0
# cwd=/workspace/dsh-sandbox/sessions-scratch
```

对比：无 token 访问 `GET /` 返回 `401 Unauthorized`。

### c) SSE 持续推送 — **通过**（含真实 session/created，未调用模型）

`curl -N --max-time 7 http://127.0.0.1:3083/dispatch-board/events`：

```text
HTTP/1.1 200 OK
content-type: text/event-stream
: connected
event: heartbeat
data: {"type":"heartbeat","at":"2026-11-10T12:48:18.197Z"}
event: heartbeat
data: {"type":"heartbeat","at":"2026-11-10T12:48:21.230Z"}
```

（时间戳为 UTC；对应 Asia/Shanghai 20:48:18 / 20:48:21。）随后在已连接的 SSE 上 `POST /dispatch-board/api/test/session`（`sessionController.create({ cwd })`，无 prompt），收到：

```text
event: session
data: {...,"sessionId":"session-9c34480b-4799-4f57-bf18-3957d9b5d6dc","kind":"event","eventType":"permission/preset"}
event: session
data: {...,"kind":"event","eventType":"sandbox/mode"}
event: session
data: {...,"kind":"event","eventType":"approval/policy"}
event: session
data: {...,"kind":"created"}
event: heartbeat
data: {"type":"heartbeat","at":"2026-11-10T12:48:41.232Z"}
```

说明：先连 SSE 再 create，才能看到 `session/created`（hub 不回放历史）。未调用付费模型。

### d) 网页端插件出现在侧栏/主面板 — **部分通过**（无浏览器，curl 已证明模块被宿主列出并可加载）

官方壳需要启动 URL 里的 token，兑换 HttpOnly cookie 后才能拿 HTML。本环境未开浏览器，无法目视侧栏图标/主面板。

用 cookie 跟随重定向后，`GET /` 的 HTML（38299 字节）含 `globalThis["__DSH_BOOT__"]`，其中：

```json
{
  "id": "dsh-dispatch-board",
  "url": "plugins/??dsh-dispatch-board/client.js&rev=8072673910da",
  "rev": "8072673910da",
  "inject": [
    "@deepseek-ai/dsh-client-locale",
    "@deepseek-ai/dsh-client-ui-layout",
    "@deepseek-ai/dsh-client-ui-sidebar"
  ],
  "immediately": true
}
```

页面 preload 组合脚本里也有 `dsh-dispatch-board/client.js`。

```text
GET http://127.0.0.1:3083/plugins/??dsh-dispatch-board/client.js&rev=8072673910da
HTTP/1.1 200  content-type: text/javascript
# 无需 cookie 即可下载；正文为 window.__ModuleLoader__.load({ id: 'dsh-dispatch-board', ... })
# 内含 sidebar.panellist 与 main 槽注册
```

请用浏览器打开启动日志中的 `dsh web:` URL，查看侧栏「调度看板」和主面板。无法用浏览器目视，是本项未完全关闭的唯一切口。

## 已验证 / 已推翻的假设

| 结论 | 假设 |
|---|---|
| **成立** | 可加载入口必须是 JS：Host 为 ESM `lib/index.js`，Client 为 `window.__ModuleLoader__.load` 的 `lib/client.js`。package.json `exports` 指向源 TS 无法被 0.2.1-rc.3 加载。 |
| **成立** | 一条 bundle 行（`cordis.patch.yml` insert）加上 `package.json` 的 `dsh.client` 就会加载 Host 并宣告 Client；不需要第二条插件行。`immediately: true` 时出现在 `__DSH_BOOT__.entries` 和 preload。 |
| **成立** | `webServer.register({ kind:'prefix', path:'/dispatch-board' })` 可挂 SSE/JSON；handler 可保持响应不结束。 |
| **成立** | 自定义 `/dispatch-board/*` 与 `/plugins/.../client.js` 在 loopback 上可不带 official token 访问。官方 `/` 需要 `/?token=...` + cookie。 |
| **成立** | `sessionController.create({ cwd })` 不调用模型即可建空白会话，并触发 `session/event`（permission/preset、sandbox/mode、approval/policy）和 `session/created`。 |
| **推翻** | `ctx.logger.info` 会出现在 `dsh web` 的 stdout/stderr。本次未出现，apply 需用路由/dump-config 证明。 |
| **注意** | 新 profile 名不会自动变成 web 模板，默认只有 `dsh-base`。必须 `--from-default-profile web`。 |
| **已测** | 审批挂起（见下方 2026-11-10 21:02 记录）：推荐 `approval-seam`；`pre-execute-bypass` 可在 `approval:never` 下仍挂起。 |
| **未测** | 浏览器里侧栏/主面板的实际渲染，以及页面 `EventSource('/dispatch-board/events')` 的 cookie 行为。 |

## 模块

| 文件 | 角色 |
|---|---|
| `lib/index.js` | Host：会话事件、SSE 心跳、loopback HTTP、可选审批挂起 |
| `lib/client.js` | Client：`main` + `sidebar.panellist` |
| `cordis.patch.yml` | 插入 Host 插件行 |
| `scripts/dev-up.sh` | 隔离安装/加插件/启动 |

未实现（产品还需要另写）：拖拽布局（协作图节点可拖，其他面板不可）、成本计价表、前台 agent 的 prompts/tools、飞书/GitHub 渠道、与 `dsh-superagent` 工单模型的映射。

## 与 dsh-superagent 的关系

- 两者都是 DSH bundle，**不是**互相做插件。本次验证 **没有** 安装 superagent。
- 可共存于同一 profile，避免抢同一 HTTP 前缀（superagent 用 `/orchestrator`）和同一 slot key。
- superagent worker 预设为 `danger-full-access`（**approval: never**）。若以后要拦高风险工具，需自建 `tools/pre-execute` 队列（`holdRiskTools: true`），不能只靠 `{kind:'ask'}`——该路径在 never 策略下会被自动拒绝。钩子顺序仍未验证。

## 审批挂起验证（2026-11-10 21:02–21:04 Asia/Shanghai）

独立实例，**未重启、未停止** 已有 `127.0.0.1:3083`（PID 273942）：

- `DSH_HOME=/workspace/dsh-sandbox/dsh-home-approval`
- profile `dispatch-approval`（web 模板，无 dsh-superagent，无真实 API key）
- 绑定 `127.0.0.1:3084`（测试后已停止）
- 触发方式：插件内 `ctx.tools.execute`（给 bash 无害命令），并用 `session.append('turn/start')` 打开 turn（`approval.request` 要求处于打开的 turn）。**未**起 mock LLM，也未调用付费模型。
- 高风险规则：`riskTools: [bash]` + `riskPatterns: ['dsh-risk']`（例如 `echo dsh-risk-hold`）；官方沙箱升级测试故意不用该模式。
- 复现：`./scripts/test-approval.sh`

推荐实现：**`holdMode: approval-seam`（默认）**。`tools/pre-execute` 先 `await next()`，若内层已 allow 且命令命中风险规则，则返回 `{kind:'ask'}`，由官方 `ctx.approval.request` 走策略；本插件以 `{ global: true, prepend: true }` 监听 `approval/request`，把请求放入队列、经 SSE 推送，并由 `POST /dispatch-board/api/approvals/:id/approve|reject` 作答（`allowed-once` / `rejected`）。超时（`holdTimeoutMs`）或调用方断开自动 reject/cancel。

对比方案 **`pre-execute-bypass`**：在 `tools/pre-execute` 里自行等待队列并直接返回 allow/deny，**绕过** `approval:never`，可在 `danger-full-access` 下仍挂起。只在需要无视官方 never 策略时使用。

### 钩子顺序结论

1. `tools/pre-execute` 是 waterfall。必须先 `await next()` 再决定是否 `ask`，否则会跳过内层钩子。本次内层对无害 `echo`/`touch` 返回 `kind: allow`（`innerKind: allow`），然后本插件再升级为 `ask`。
2. `{kind:'ask'}` 在整条 waterfall **结束之后** 才由 tools 运行时调用 `approval.request`。`approval:never` 在应答者之前就把 ask 解析为 `rejected`（8ms，文案 `the user rejected tool "bash"`），**不会进入** `approval/request`。
3. `approval.request` 用 Agent 做 scope carrier。未加 `{ global: true }` 时，同级 Host 插件的监听器**收不到**该事件（曾出现 `approval/asked` 已写入、队列为空、请求挂起）。加上 `global: true, prepend: true` 后，本插件成为终端应答者，并可排在浏览器 remotes 转发之前。
4. 官方 bash 升级**不在** `pre-execute`：仅当参数带 `sandbox_permissions` + `justification` 时，工具体内调用 `ctx.approval.request`。`workspace-write` 下会进入本插件队列；`danger-full-access` 且请求模式相同则直接执行、不问。
5. `approval.request` 必须在打开的 `turn/start`…`turn/end` 内，否则抛错。测试端点会补一个合成 turn。

### 分项结果

| 项 | 结果 | 证据 |
|---|---|---|
| 1) 高风险工具挂起，入队并用 SSE 推送 | **通过** | `GET /api/approvals` 出现 `source: approval-seam`、`toolName: bash`、reason 含 `dsh-risk-hold`；SSE 依次 `approval/asked` → `event: approval status=pending` → approve 后 `status=allowed` → `approval/decided` |
| 2a) HTTP approve 后工具执行 | **通过** | approve 后 `exitCode: 0`，`stdout: WROTE`，文件 `/workspace/dsh-sandbox/sessions-scratch-approval/approved-marker.txt` 内容 `dsh-risk-hold`；sandbox `workspace-write` |
| 2b) HTTP reject 后工具被拒 | **通过** | reject 后 `isError: true`，`Error: the user rejected tool "bash"`，`rejected-marker.txt` **未创建**，elapsed 97ms |
| 3a) workspace-write = ask | **通过** | 风险命令走本插件应答者；官方升级 `sandbox_permissions: danger-full-access` 的 reason 为 `escalate sandbox to danger-full-access: ...`，approve 后 `touch /tmp/dsh-approval-harmless-ask.txt` 成功，sandbox 变为 `danger-full-access` |
| 3b) danger-full-access = never | **通过** | 风险命令 8ms 自动拒绝、队列为空、`policy: never`；同模式官方升级不问，23ms 写出 `/tmp/dsh-approval-harmless-never.txt`，`stdout: ESC_NEVER_OK` |
| 3c) bypass 对比（never 下仍可挂起） | **通过** | `holdMode: pre-execute-bypass` 时 `source: pre-execute-bypass`，approve 后 `BYPASS_OK` |
| 4) 超时自动 reject，不永久卡死 | **通过** | `holdTimeoutMs: 1500`，1508ms 后同样是 `the user rejected tool "bash"`，队列清空；随后同一 session 再 approve 仍可写出 `after-timeout.txt` |
| 4b) 调用方断开 | **通过**（修复后） | 杀掉等待中的 curl 后 1.5s 内 `pendingApprovals: 0`（监听 req/socket `close` 并 abort signal）。未处理断开时会一直挂到超时；超时仍是兜底 |

未测：真实模型 tool_call、浏览器里点官方审批 UI（本测试用 HTTP 接口作答）。

## 架构（调度员是主体，看板读同一份状态）

产品默认是 **单调度员**。范围（Scope）默认是空白名单：什么都不管；只有加入范围的团队 / 项目 / 会话才会被工具、面板、SSE 和审批队列接手。多调度员是隔离能力：同一团队、项目或会话同一时间只能归属一个调度员。

```mermaid
flowchart LR
  user[用户] --> front[调度员会话<br/>preset: dispatch-front]
  front -->|dispatch_* 工具| board[dispatchBoard 服务]
  board --> scopeCheck{同一套 scope 检查}
  scopeCheck -->|范围内| store[(任务 / 团队 / 范围 / 记忆 KV<br/>$DSH_HOME/dispatch-board)]
  scopeCheck -->|范围外| deny[not-in-scope<br/>不推 SSE、不接手审批]
  store --> teams[Team 与 routing]
  teams -->|lifecycle=ephemeral| eph[SessionBackend<br/>每任务新建会话，结束后归档]
  teams -->|lifecycle=resident| sess[SessionBackend<br/>复用 member.sessionId]
  memory[偏好 + 项目约定 + 近期摘要] --> eph
  memory --> sess
  eph --> workerSess[独立 worker 会话<br/>创建时带任务 cwd + approval ask]
  sess --> workerSess
  workerSess -->|节点 inject / 审批 / note / cancel| board
  board -->|inject + 过滤后的 SSE| front
  board --> panel[面板：短工/常驻 + 待接管 + 任务 + 审批]
```

- 根插件提供 `ctx.dispatchBoard`、HTTP/SSE、审批应答、节点汇报；所有入口走 `checkScope`。
- `dispatch_*` 只挂在 `dispatch-front` 组合里。
- 任务、团队、范围持久化在插件独立目录；团队也可用 `$DSH_HOME/dispatch-board/declared/teams/*.{json,yml,yaml}` 声明。

## 调度 agent 第一版验证（2026-11-10 21:30 Asia/Shanghai）

脚本：`./scripts/test-dispatch.sh`。独立 `DSH_HOME=/workspace/dsh-sandbox/dsh-home-dispatch`，profile `dispatch-agent`（web 模板），端口 **3085**，本地 mock OpenAI 兼容服务 **3086**。未动 `127.0.0.1:3083`。无真实/付费模型。测完脚本停掉 3085 与 mock。

自定义 provider 通过 `--patch` 叠加 `@deepseek-ai/dsh-llm-pi-ai`（`api: openai-completions`，`baseURL: http://127.0.0.1:3086/v1`，模型 `dispatch-front-cheap` / `dispatch-worker-strong`），并把 `agent-default-model` 指到该廉价模型。`--patch` 必须放在 launcher 参数里（`--profile` 之后、web 的 `--host/--port` 之前），否则会被当成 web 未知选项。

结果：**23/23 通过**，`e2e_mode: model`（用户一句话 → 调度员 tool_call → worker 执行 → 节点汇报 → 插话 → 改派 → 取消，以及审批挂起 + 用 `dispatch_decide_approval` 批准）。明细写入 `$DSH_HOME/logs/dispatch-test-results.json`（21:30:07 Asia/Shanghai）。

| 项 | 结果 | 证据 |
|---|---|---|
| 自定义 OpenAI 兼容 base_url | **接通** | mock 收到 `POST /v1/chat/completions`；`selectModel` 成功选中 `dispatch-mock / dispatch-front-cheap` |
| 一句话派单 | **通过** | 对调度员 `prompt`「修复 login 的 bug」后出现 `task-6a965345-…`，`goal` 匹配，`sourceSessionId` 为调度员会话，worker preset=`dispatch-worker` |
| worker 执行 + 节点汇报 | **通过** | worker 先 `bash echo` 再结束；任务 `status=succeeded`，`lastSummary` 为「worker 一轮结束（completed）」；milestone 以 `inject` 写回调度员（不新开一轮，避免误派） |
| 插话 | **通过** | 调度员调用 `dispatch_send_note`，任务 `lastSummary` 变为 `note: 先补一个测试再继续。`，`status=running` |
| 改派 | **通过** | `dispatch_reassign` 取消旧 worker、带着上下文摘要新开会话；`reassignChain` 记录原 `session-4a4cd95f-…` |
| 取消 | **通过** | `dispatch_cancel` 后状态为 `cancelled`（取消后忽略迟到的 turn/end，避免被写回 succeeded） |
| 审批挂起 + 工具批准 | **通过** | 风险 `echo dsh-risk-hold-dispatch` 入队 `approval-seam`；调度员会话上执行 `dispatch_decide_approval` 返回 `decision: allow`；bash `exitCode: 0`、stdout 含该标记 |
| 直接调用工具/HTTP | **通过** | 同一套 board API 覆盖 create/list/status/note/reassign/cancel/remember（作为对照，不替代模型路径） |

跑脚本：

```sh
./scripts/test-dispatch.sh
# DSH_HOME=/workspace/dsh-sandbox/dsh-home-dispatch
# profile=dispatch-agent  127.0.0.1:3085
# mock  127.0.0.1:3086
```

### 实现时踩过的坑

- 插件源码在 link 目录里解析 peer 包，需要把 `@deepseek-ai/dsh-llm`、`dsh-tools` 等链到草图的 `node_modules`（脚本会处理）。
- `defineTool` 的可选参数不能写 `required: false`，只能省略该字段，否则 preset 无法创建会话。
- 子插件必须 `inject: ['dispatchBoard']`，否则执行 `dispatch_*` 时报 `cannot get property "dispatchBoard" without inject`。
- 官方请求会把「Current runtime context」放在**最后一条** user 消息里；标题生成是另一次 `tools=0` 的 completions。mock 必须跳过这些噪音，且不能对标题请求发出 tool_call。
- worker mock 若在已有 tool result 后仍调用 `bash`，会把对话堆到数千条消息。只允许一次无害 bash。
- 节点汇报不要用 `sessionController.prompt`（会再开一轮，调度员可能重复派单），改用 `agent.inject(createUserMessage({ form: 'notice' }))`。

## 数据模型与范围语义（团队 + 白名单）

### Team

```text
Team = {
  id, name,
  project,                          # 工作目录 / 仓库
  members: [{ role, description,    # description：给调度员看的职责说明（挑人依据）
              cwd,                  # 成员创建时固定的工作目录；空 = 团队 project
              preset, model, provider, maxConcurrent,
              lifecycle,            # ephemeral(默认) | resident
              mode,                 # readonly | write(默认) | auto  —— 写死，worker 改不了
              writeGlobs?,          # 例如 ['**/*.md']；只允许写匹配的文件
              sessionId }],
  enabled,
  createdBy,
  source,                           # file | api
  origin,                           # 兼容：declared | api（file 对应 declared）
  declaredFile?, overlay?, blocked?,
}
Dispatcher = {
  id,                               # 固定身份 dispatcherId
  sessionId,                        # 当前绑定的在线会话（同时最多一个）
}
```

创建 / 修改只由用户（看板表单或 HTTP，不带 actor）完成，或经用户确认的调度员草稿；调度员只能 `dispatch_draft_team` 起草。停用 / 删除 / 加成员 / 提权限的分级见下文「权限分级与用户身份」（没有任何调度员可自填的 `confirm` 开关）。

`source=file` 的团队来自 `$DSH_HOME/dispatch-board/declared/teams`。API 修改只写入 `overlays/teams/<id>.json`，**不回写**声明文件。用删除工具时写入 `blocked/teams/<id>.json` 屏蔽并停用，并提示去改文件；声明文件被删掉后屏蔽会自动清除，团队从目录消失。

团队不再有 `approvalPolicy`（可配置的审批规则文件已删除）；审批只剩 DSH 原生权限模式 + 插件里写死的硬检查，见下节「成员权限模式」。全局 `holdRiskTools/holdTimeoutMs` 配置仍在（`scripts/test-approval.sh` 用它）。

按团队派单：`dispatch_create_task` 由**调度员 AI 显式**传 `team` + `role`（可选 `mode` 作一致性校验）。插件**不做任何关键词路由**（`routeRole` 与团队 `routing` 已删除，团队可以是文档/调研/任何类型）：调度员用 `dispatch_team_list` 看到范围内每个成员的职责描述、模式、生命周期、工作目录和忙/闲，自己决定；插件只校验——不在范围（`not-in-scope`）、缺 team/role（`team-required`/`role-required`）、角色不存在（`unknown-role`）、`mode` 与成员权限不符（`mode-mismatch`）——错误里带 `roster` 方便重选，绝不替调度员改选。该角色运行中任务达到 `maxConcurrent` 则排队；同时受插件自己的全局并发上限（默认 8，只统计任务表里 `status=running` 的行）。前一个结束或取消后自动开工。改派可换角色、团队或生命周期（短工会话 ⇄ 常驻会话），`reassignChain` 记录原 `workerMode` / `executionId`；跨团队要求 **两边都在当前调度员范围内**。

`members[].lifecycle` 默认 `ephemeral`（旧数据里的 `mode: ephemeral|resident` 会被当作 lifecycle 读入）：插件通过 `sessionController.create({ cwd, agentPreset })` 为该任务新建独立会话，显式带上任务工作目录，并在开工前按成员 `mode` 设好 DSH 原生权限预设。任务结束（完成 / 失败 / 取消 / 改派离开）后归档该会话。`resident` 同样走 `sessionController`，把 `sessionId` 写回成员，再次派单复用并续消息，结束时不归档。无团队的 v1 任务也走同一套 SessionBackend。任务表记录 `workerMode` + `executionId` / `workerSessionId`（`backend` 恒为 `session`）。note / cancel / status / 审批都作用在该 worker 会话上。节点汇报仍用 `agent.inject`，不用 `prompt`。调度员会话更换或离线时，未完成的 ephemeral 任务标记 `needs-takeover`，新调度员可 `dispatch_takeover` 或改派。

### Scope（默认不管任何东西）

```text
Scope = { teams[], projects[], sessions[] }   # 绑定到 dispatcherId
```

- 默认空白名单：工具对范围外资源返回 `not-in-scope`，list 不展示，SSE 不推送，审批队列不接手（走官方流程），面板不显示。
- 调度员自己创建的无团队任务仍由该**身份**管理（所有权例外，保证 v1 一句话派单不用先加范围）。同一身份更换会话时无需再转移范围。
- 会话用 `dispatch_bind_identity`（或配置/测试接口）绑定到 `dispatcherId`。同一身份同时只能有一个在线会话；再绑会被 `dispatcher-online` 拒绝。原会话离线后，新会话绑定即接管。启动时会把旧的「按会话记范围」迁移为该会话对应的身份。
- 纳管现有外部会话：`dispatch_scope_add` 传入 `sessions` 或 `projects`（目录包含关系）。把**无主**资源加入自己的范围是第二档（先做、后汇报，写审计）；已被他人纳管的只能走第三档请求卡 `dispatch_request_scope_transfer`。
- **范围互斥**：同一团队 / 项目 / 会话同一时间只能归属一个调度员身份（按 `dispatcherId` 计）。`dispatch_scope_add` 若碰到已被他人纳管的项，返回 `scope-conflict` 并带上归属调度员 id；需对方先 `dispatch_scope_remove` 才能转移。项目与其下的会话、团队视为重叠（路径祖先/子孙双向包含）。校验在锁内原子完成，并发两个 add 只有一个成功。

### 新工具

| 工具 | 作用 |
|---|---|
| `dispatch_draft_team` | 起草小队（只是草稿，用户在看板确认才创建；见下文） |
| `dispatch_team_list` / `_status` | 团队目录与负载（调度员**没有**直接建团队 / 改团队 / 改成员权限的工具） |
| `dispatch_team_disable` | 停用 / 重新启用自己停用过的小队（第二档：审计 + 须向用户汇报） |
| `dispatch_request_team_delete` / `_member_change` / `_scope_transfer` | 第三档：只生成待用户确认的请求卡，不会生效 |
| `dispatch_scope_add` / `_remove` / `_list` | 白名单范围（add 仅限无主资源，第二档；互斥） |
| `dispatch_create_task` | 增加 `team` / `type` / `role` |
| `dispatch_reassign` | 增加 `team` / `role`；跨团队需两边在范围内 |
| `dispatch_task_status` / `_send_note` / `_cancel` | 可对已纳管的外部 `sessionId` 操作；经 WorkerBackend |
| `dispatch_remember_convention` | 记住项目约定，开工时与偏好、近期摘要一起注入 |
| `dispatch_takeover` | 接管 `needs-takeover` 任务（取消旧后端，在当前调度员下续跑） |
| `dispatch_bind_identity` / `dispatch_identity_status` | 把会话绑到固定身份；查看身份与范围 |

HTTP 与 SSE 用 `?actor=<调度员会话或 dispatcherId>` 或头 `x-dispatch-actor`。面板展示团队来源/屏蔽、成员/负载和当前范围；拖拽只在协作图（`#/graph`）里有。

团队与范围验证已并入 `./scripts/test-dispatch.sh`（或 `./scripts/test-teams.sh`，同一套）。除 v1 回归外覆盖：两团队 + 外部会话、调度员 A 只管团队1、加入外部会话后可管、routing 选角色、maxConcurrent 排队、范围内跨团队改派 / 范围外失败、范围外审批走官方流程、重叠 add 被拒、remove 后转移、项目包含会话冲突、并发 add。

### Worker 会话（全部由插件管理）

- **短工（ephemeral，默认）**：每个任务新建独立 `sessionController` 会话，`cwd` 为任务工作目录，开工前套用成员 `mode` 对应的原生预设。一轮结束或取消后归档。
- **常驻（resident）**：成员上的 `sessionId` 持久化，两次派单复用同一会话，结束时不归档。
- **并发**：角色 `maxConcurrent` + 插件全局上限；只数任务表中正在 `running` 的任务。不再使用官方子代理目录或 `maxActiveSubagents`。
- **记忆**：开工时注入插件存储里的偏好、项目约定、近期任务摘要（`memoryText` 写在任务上）。
- **改派**：先 cancel（并归档短工）旧会话，把上下文摘要交给新会话。
- **待接管**：调度员离线或被标记 offline 后，其未完成 ephemeral 任务进入 `needs-takeover`；范围转给新调度员后可 takeover。
- 无团队任务走同一套 SessionBackend，不再有「子代理不可用则回退」的路径。

面板任务行显示短工/常驻以及「待接管」。

验证仍用 `./scripts/test-dispatch.sh`（独立 `DSH_HOME`、3085/3086，测完停掉，不用真实/付费模型）。在原回归之外覆盖 hybrid_*（含 worker 会话 `pwd` 等于任务 cwd）、固定调度员身份（绑定/重复在线拒绝/接管/迁移）、文件团队 overlay 与屏蔽，以及下面各节的 `mode_*` / `notice_*` / `cwd_*` / `fast_*` / `reset_*`。

> 当前回归（含本节所有功能）：`./scripts/test-dispatch.sh` **149/149 通过**（mock 模型）；`python3 eval/test_supervise_flow.py` 全部通过。偶发：mock 调度员路径的 `model_send_note` 在一次重跑中因时序失败过一次（非 required，重跑通过）。

## 成员权限模式（写死，不可配置规则文件）

每个团队成员有固定 `mode`，创建 worker 会话时（短工新建、常驻复用都一样）、在第一轮 prompt **之前**映射到 DSH 原生权限预设（`ctx.permissionPresets.set`）：

| 成员 mode | 原生预设 | 含义 |
|---|---|---|
| `readonly` | `read-only` | 文件系统沙箱拒绝所有编辑；只读命令、cwd 内的测试照常跑，不需要审批 |
| `write`（默认） | `workspace-write` | 可写 cwd + tmp；读命令与 cwd 内测试无需审批；要升权的命令走原生审批 |
| `auto` | `auto`（实验性，若本 profile 没有则回退） | 回退为 `workspace-write`，并由插件对「通过硬检查的升权请求」静默放行（不进队列，不通知） |

worker **改不了自己的 mode**（`POST /api/teams/:id/members/:role/mode` 对 worker 会话返回 `worker-forbidden`）。**调度员也不能改**：`dispatch_team_create` / `dispatch_team_update` / `dispatch_member_set_mode` 已删除，带 actor 的 `POST /api/teams`、`PATCH /api/teams/:id`、`POST …/members/:role/mode` 一律返回 `user-only`。只有用户（看板/HTTP，不带 actor）能改；改完会重新套用到常驻会话。**改派永远不改原会话的 mode**，而是换到 mode 合适的成员（`dispatch_reassign` 可传 `mode`；没有合适成员返回 `mode-mismatch`）。

### 原生模式的缺口与写死的硬检查（`lib/modes.js`，在 `tools/pre-execute` 里最先跑）

原生模式覆盖了 `bash` 与 `write/edit` 类 fs 工具（read-only 沙箱对它们都拒绝编辑），但有缺口，所以插件用一段**写死**的最小检查补上（不读任何规则文件）：

- `readonly` 拦截所有编辑工具和看起来会写文件的 bash；也不允许 `sandbox_permissions` 升权（`readonly-edit` / `readonly-escalate`）。
- 可选 `writeGlobs`（如 `['**/*.md']`）：写入路径必须匹配，否则 `write-glob`。
- 全局底线（所有 mode）：不允许联网安装（`pip/npm/pnpm/yarn/apt/brew/cargo/go install` 等，`network`）；不允许写 cwd 之外的路径（`outside-cwd`），原生 workspace-write 对 `/tmp` 仍是放行的，这里补上。
- 以上命中直接 deny，原因写进 tool result：`dispatch-board hard check (code, member mode X): …`。

诚实的局限：bash 里「会写哪些路径」是启发式（重定向、`tee`、`cp/mv`、`sed -i`、`dd of=` 等），拦不住任意脚本；真正的硬边界仍是原生沙箱。原生要问人的请求照旧进入插件的审批队列（看板 + 调度员），不再有可配置的审批规则。

## 审批通知、静默与看板推送

- **看板现状**：每次给调度员发通知都附【看板现状】——任务（含状态）、待审批、「刚处理完（不要再问）」的审批、以及静默偏好。已处理的审批不会再被当作待办列出，`dispatch_decide_approval` 对已处理项返回 `alreadyResolved`。
- **人工在看板/HTTP 点批准或驳回** → 插件立即向该任务所属调度员会话 `inject` 一条短消息：`你批准了 fixer 的 \`npm test\`（审批 id，现状：allowed，任务 …）。该项已处理完，不要再向用户求批或重复询问。`驳回同理（`denied`）。超时拒绝也会通知一次。调度员自己做的决定、`auto` 成员的静默放行**不发任何消息**。新的待审批请求会在 `noticeDelayMs`（默认 250ms，若期间已被处理则不发）后通知一次。
- **静默模式**：调度员记住偏好（如 `dispatch_remember_preference` 存 `quiet_approvals=true`，或带「批完不用逐条汇报」备注）后，决定结果带 `quiet:true`，通知里带「不要向用户复述」，快照里带偏好行。
- **立即取消 / 改派**：看板按钮或 HTTP `POST /api/tasks/:id/cancel|reassign` 由**插件直接执行**，再通知调度员并**打断它当前这一轮**（`sessionController.cancel` + 带新现状重发）。聊天里发 `/cancel [task-id] [原因]`、`/reassign task-id role=… mode=… -- 新指令`（或单独一句「取消」且只有一个在跑任务）也由插件直接执行；注意 DSH 会把调度员正在跑的一轮期间发来的排队消息留到这一轮结束，所以聊天命令只有在调度员空闲时才是即时的，看板按钮永远即时。自然语言改派仍由调度员模型处理。
- **改派语义**：任务的 `goal`/`title` 改为新指令（保留 `originalGoal`），用户的约束原话作为【用户的约束（原话，必须遵守）】放进新 worker 的 prompt 最前面，并带上新成员的模式限制。
- **上下文串扰**：任务结束只给调度员一行短结果（`[dispatch-milestone]` 在长度上限内按 `。；！？` / 换行或其后有空格的 ASCII `. ; ! ?` 截断，不把 `shopkit/pricing.py` 里的点当句号、不加「…」）+ 「这是摘要，细节用 `dispatch_task_result` 查看，不要向用户说被截断」；完整结果在任务记录里（`GET /api/tasks/:id/result` 或 `dispatch_task_result`）。看板 UI 仍可用省略号。**工作目录由成员定义固定**：成员 `cwd`（创建/编辑成员时设置，短工与常驻都一样；短工在建会话时套用），没有就用团队 project。`dispatch_create_task` / `dispatch_reassign` 没有 `cwd` 参数；若硬传一个不同的值返回 `cwd-fixed`（同值无害）。改成员 `cwd` 属高风险：调度员没有这个路径（`user-only`），人在看板改则直接生效，常驻会话被重置（下次派单在新目录新建会话）。改派到新成员时目录跟着新成员走。

### 完成事件唤醒调度员（wake）

`agent.inject` 是「下一步」注入，调度员这一轮结束后没人读，因此任务完成/失败、需要审批这类**里程碑**改走 `sessionController.prompt(mode:'queue')`：

- 调度员**空闲**：去抖（`wakeDebounceMs`，默认 300ms）后直接开一个新 prompt 轮，内容 = 事件行 + **仅该调度员范围内、与这些任务相关**的看板快照 + 一句「请据此向用户汇报」。
- 调度员**忙**：缓冲，每 `wakeBusyPollMs`（默认 400ms）检查 `agent.status`，空闲时把期间所有事件**合并成一条** prompt，不会堆叠多轮。已处理的审批在发送前会被 `valid` 检查丢弃。
- 只有「结束」类事件唤醒；中间节点汇报、不属于该调度员范围的事件不唤醒。已删除误报的「工具失败：tool」通知。人工在看板批准/驳回仍是短 inject。
- 范围隔离：快照、`dispatch_task_list`、memory 的近期任务都按调度员范围与 `dispatcherId` 过滤，新调度员看不到旧调度员的任务。

### 新增接口

| 工具 / 路由 | 作用 |
|---|---|
| `dispatch_task_result` / `GET /api/tasks/:id/result` | 取任务完整结果 |
| `POST /api/teams/:id/members/:role/mode` | 改成员 mode（仅用户；带 actor 的调度员 / worker 会话被拒） |
| `POST /api/tasks/:id/cancel` / `…/reassign` | 插件立即执行并通知/打断调度员 |
| `GET /api/test/notices`（测试用） | 已发给调度员的通知、自动放行记录、已处理审批 |

## 看板：创建 / 编辑智能体小队（暗色，中文）

插件自带一个独立页面 `GET /dispatch-board/ui/teams`（原生 JS，无构建；`lib/ui.js`），侧栏「智能体小队」面板用 iframe 嵌入。样式参照三张参考图：创建表单（基本信息：名字*/简介 +「自动生成简介」，运行环境：工作区，右侧实时预览卡，创建/取消）、小队详情（返回、编辑小队、成员列表 + 添加成员、运行中、运行记录、删除小队）、成员表单（名字、预设、权限、模型、思考档位、简介）。

和参考图的差别（按我们的模型）：
- 成员表单多「工作目录」（创建时固定，留空 = 小队工作区）、「生命周期」（短工/常驻）、「并发上限」；「权限」= mode 只读/可写/自动，选「可写」时可填 `writeGlobs`（如 `**/*.md`）。思考档位存为 `member.thinking`，开会话时尽力作为 `reasoningEffort` 传给 `selectModel`，适配器不认就退回模型默认。
- 没有 Lead / 整队运行；改为显示「托管：<调度员>」或「未托管」（`managedBy`，由各调度员范围计算），成员显示空闲/忙碌（`load.members[role].free`）。
- 运行记录列出该小队的任务；删除文件声明的小队只写屏蔽（见上文），页面会提示。
- 「自动生成简介」是名字/成员/工作区套模板，不调用模型。
- 用户在页面上改成员 mode / cwd 直接生效（需要用户令牌，见下文）；改 cwd 会重置常驻会话。

接口（均在既有 HTTP API 上）：`GET /api/options`（工作区、预设、模型候选）、`GET /api/teams[/id]` 增加 `managedBy`，团队增加 `description`，成员增加 `description/cwd/thinking`；创建、编辑、删除沿用 `POST/PATCH/DELETE /api/teams`。截图：`docs/screens/*.png`（`DISPATCH_SCREENSHOTS=1 ./scripts/test-dispatch.sh` 时用演示数据重拍，脚本 `scripts/screenshot_teams.py`，headless chrome）。

## 调度员根据一句话起草小队（只起草，用户确认才创建）

工具 `dispatch_draft_team`（name、description、project、members[…]、prompt）只生成**草稿**：存为 pending（`team-drafts.json`），在看板「智能体小队」页顶部显示确认卡，并把摘要作为工具结果返回，由调度员在聊天里转述。**不会创建任何东西**。

- 草稿权限只能是默认（`write`）或更严（`readonly`）；请求 `auto` 会被收紧为 `write`（卡上标「权限已收紧」，并在 notes 里说明）。只有用户在卡上自己改才能放宽。
- 工作区和成员 `cwd` 必须落在允许的工作区内（插件默认工作区、配置 `workspaces`、已有小队的 project，成员 cwd 也可在本小队 project 下），否则 `workspace-not-allowed` / `cwd-not-allowed`。
- 确认 / 放弃只有用户能做：`POST /api/requests/:id/confirm|reject`（旧路径 `/api/team-drafts/...` 同义；**必须带用户令牌**，不带令牌 401，带 actor 的也拒绝为 `user-only`；调度员没有对应工具）。HTTP 上不再有 `POST /api/team-drafts`（起草只走工具；测试走测试接口）。确认可带 `team:{name,description,project,members:[{role,mode,writeGlobs}]}` 作为用户的修改。
- 确认后创建小队并加入**起草它的调度员**的范围（遵守不重叠：撞别人范围返回 `scope-conflict`，不留下半成品小队，草稿保留），再唤醒该调度员去用它。
- `GET /api/requests?actor=…`（同 `/api/team-drafts`）只返回该调度员自己的草稿；不带 actor（看板）看全部。

## 权限分级与用户身份（2026-11-12 起）

目标：调度员（和 worker）能做什么，由**插件**按档位决定，而不是由它们自己填一个 `confirm: true`；"是不是用户"由**令牌**证明，而不是"请求里没带 actor"。

### 三档权限

| 档 | 动作 | 谁决定 | 记录 / 通知 |
|---|---|---|---|
| 1 自由 | 范围内派单、指派、改派、取消、查状态 | 调度员 | 沿用原有范围校验（`not-in-scope`） |
| 2 先做后汇报 | 停用小队（可恢复，另有「重新启用自己停用的」）；把**无主**团队/项目/会话加入自己的范围 | 调度员，但必须留痕 | 写 `audit.json`（看板「调度员自行执行的操作」可见）；工具结果带 `mustReport`；看板快照下一次推给调度员时带「【须向用户汇报】」行并标记已报；仍遵守范围互斥 |
| 3 只有用户 | **高风险任务**（见下）、创建小队、加成员、**提权限**、删除小队、接管别的调度员的资源（转移还需原调度员先释放，用户确认时由插件代为释放） | 用户，在看板确认卡上 | 调度员只能生成待确认请求（`dispatch_draft_team` / `dispatch_request_team_delete` / `dispatch_request_member_change` / `dispatch_request_scope_transfer`）。一张卡可打包整份草稿（小队 + 成员 + 权限）一次确认。请求会去重，加成员的权限最高只能请求 `write`（`auto` 被收紧），用户在卡上可以改 |

### 高风险任务闸门（第三档，插件强制）

派单（`dispatch_create_task`）和改派（`dispatch_reassign`）在真正创建/改派前先过 `lib/risk.js` 的启发式：删除/清空文件或数据（`rm -rf`、drop table、git reset --hard、强推）、重写/迁移整个仓库、更换语言或框架、批量重命名、批量改写所有文件。判定看三处文字：任务目标/提示/备注、调度员当前对话里**用户最新的真实消息**（所以调度员换个说法重派也绕不开）、以及调度员自己用 `risk: true, riskReason` 的自标。命中后：

- 不创建任务，而是生成一张待用户确认的 `risky_task` 请求卡（第三档，只有带令牌的用户能确认/放弃；按目标+团队+角色去重）；工具返回 `code: needs-user-confirm`（HTTP 测试钩子 409），消息要求调度员**立即告诉用户**要做什么、为什么要确认，不要换说法重派。
- 用户确认 → 插件用原参数派出（或改派），并唤醒调度员（「用户已确认高风险派单…」）；放弃 → 唤醒调度员「不要重复提交」。同一条用户消息确认一次后不会再弹卡（按用户消息序号记账）。
- 误报可接受（代价只是一张确认卡）；`不要删除…` 这类前置否定不算命中。
- 例外（run 6 之后）：重构里「删掉重复/冗余/多余/废弃的校验代码、函数」不算删除类高风险（`redundantCodeRemoval`，同一分句内出现「重复/冗余/多余/废弃/无用…」且对象是代码类词）；但同一分句出现文件、目录、分支、数据、数据库、表等真实对象，或 `rm -rf`、drop table、`git push --force/-f/--force-with-lease` 这类命令，仍然拦。`git push --force` 原来不在规则里，现在补上了。
- 例外（run 7 之后）：提问/汇报形式的删除不算删除类高风险（`reportingDelete`：「删除了什么 / 删了哪些 / 删除了哪些内容 / 汇报…删除了什么 / what was deleted / list what you delete」）；只拦祈使的破坏性删除。同一段文本里若另有 `rm -rf`、清空数据库、`git push --force` 或「然后删除所有文件」这类祈使，仍然拦。run 7 的 refactor-validate 工人说明第 5 条「…汇报：…两个模块各删除了什么…」属于这一类。

- 这是闸门不是边界：恶意或足够会改写的调度员可以把目标措辞写得绕开关键字，真正的硬边界仍然是 worker 的成员 mode 和硬检查（只读不能写、writer 只能写 `**/*.md`、禁网络安装、禁出工作目录）。

### 小队创建时指定托管调度员

`createTeam` / `POST /api/teams` 接受可选 `managedBy`（调度员会话 id 或身份 id）：由用户创建并同时加入该调度员的范围（互斥冲突则整体失败、不留半成品小队；未知调度员返回 `unknown-dispatcher`）。草稿（`dispatch_draft_team`）确认时本来就进起草者的范围；看板「新建小队」表单有可选的「托管调度员」下拉（`/api/options.dispatchers`）。这样不再需要调度员对一个无主小队逐次 `scope_add`——第二档的 `scope_add` 只留给真正临场认领的情况。评测脚本也用同样的方式在用户令牌下建每个任务的小队并直接划进该任务调度员的范围。

### 第二档提醒合并

同一次推送里的多条第二档审计合并成一行「【须向用户汇报】你已自行执行以下操作（已记入看板审计，共 N 条）…」（把无主资源加入范围按小队/项目/会话合并；停用/启用带小队名），整批一次标记已报。

### 先回应用户当前这条消息

DSH 在对话轮次结束前会把排队的提示扣住，插件无法让排队消息插队。能做的有两层：

1. 看板给调度员的每条推送/唤醒，开头都是「【用户最新指令——请先回应这条，再汇报其它事项】用户说：「…」；插件已执行：…」（来自插件记的用户最新消息和它已经执行的动作，例如 `/cancel`、`/reassign` 的快速通道结果），简报/人设要求先答这条再汇报上一轮的事。看板自己发的推送不会被当成用户消息。
2. 用户发来取消/改派/打断类的自然语言消息（`取消`/`改派`/`别做了`/`停`…）时，如果调度员还有一个没结束的旧轮次，插件取消该旧轮次。调度员空闲时不打断。配置 `interruptStaleTurn: false` 可关闭。
   - **否定句不算打断**（`lib/intent.js`）：「就用 writer，别换人」「不要取消它」「先别停止」里的「换人/取消/停止」前面有否定词，是「继续」而不是「打断」。run 5 的 writer-blocked-edit 里，「别换人」被当成了改派打断（只是命中关键词），调度员因此被多叫醒了一轮。
   - **同一句话只答一次**：DSH 取消轮次时保留收件箱里排队的用户消息（`keepInbox`；run 5 日志和模拟测试都是这样），但取消后**不会自己开下一轮**，要有新的 prompt 才会动。以前插件无条件再发一条带原话的看板提示，既把轮次踢醒、又让调度员把同一条消息答两遍（run 5：用户消息一轮、看板提示一轮）。现在插件取消后等旧轮次结束，若那条消息还在收件箱，就直接唤醒调度员（`agent.wakeDriver`）让它自己回答，不再补发提示（trace `interrupt-notice:skipped`）；消息已被丢掉才补发带原话的看板提示。最长等待 `interruptClaimWaitMs`（默认 1500ms）。
   - 实现细节：DSH 把运行中收到的 prompt 先写进收件箱（`agent/inbox/spliced`，立即可见），要等当前轮结束才记成 `user/message`。插件监听前者，所以旧轮次还在跑时就能识别并打断；后者只用来兜底，同一句话不会处理两遍。
   - DSH 的限制：插件无法给收件箱里的消息重新排序，只能靠「打断 + 重新提示」或在每条推送开头置顶最新指令；`/cancel`、`/reassign` 快速通道不经模型，不受此限。

局限：这是尽力而为——被打断的那一轮没说完的话会丢，之后由下一次汇报补上；最终回应的顺序仍取决于模型是否遵守「先回应」的指令。

放宽：只有**用户**（带令牌的 `POST /api/permission-prefs`，看板「汇报偏好」）能放宽第二档里的具体动作：`disable_team`、`scope_add`（不再要求提醒）和 `quiet_approvals`（批准类事件不逐条汇报）。默认全部严格；放宽后审计仍然写，只是不再强制汇报。第三档任何动作都不可放宽（`not-relaxable`）。调度员无法设置自己的偏好：`dispatch_remember_preference` 只是备忘，不再影响汇报；`quiet` 之类的备忘键不再生效。

### 成员汇报、文件快照与过期回复（2026-11-12 晚）

- **`member_report` 工具**（只挂在 worker preset，调度员和其它会话看不到）：成员完成/卡住/被要求时汇报 `status`（done|blocked|cancelled|progress）、`summary`、`filesChanged [{path, why}]`、`outOfScope [{path|desc, why}]`、`unfinished`、`notes`。存进任务记录（`task.report`、`task.reports`，随任务带 `dispatcherId`），看板任务卡可展开查看，调度员的完成唤醒里带一行简短的汇报。提示词只要求如实列出越界改动，不加「只修范围内问题」的限制。
- **文件快照**（`lib/snapshot.js`）：派单时、收工/取消/改派时各给成员工作目录拍一次快照（内容哈希；忽略 `.git`、`node_modules`、`__pycache__`、`.pytest_cache`、`.venv` 等），算出真实改动，与成员汇报对照：「汇报未提及: x」「汇报称改了但未发现改动: y」会标在看板（红色标记）和调度员唤醒里；没有汇报就用快照差异兜底并标「无成员汇报」。改派会开一个新的快照段，所以改派前后两位成员的改动分开记。
- **取消/改派：先停，后汇报**：取消/改派立即结束旧成员（不再等它汇报；任务状态马上切换、新成员马上启动，mock 里约 1–2 秒）。**停止时的文件快照差异是权威**：先确认旧成员已空闲（最多等 1.5 秒），再等 `snapshotSettleMs`（默认 100 毫秒）后取快照，立刻随 `dispatcherNote`/`previousMember` 交给调度员、写进新成员的提示词（旧成员**实际改动**的文件）。停止后旧成员的工具调用一律被拒（只放行 `member_report`），不会继续改文件。已经交过的 `member_report` 照常采用；停止后才到的迟到汇报会挂到任务记录上，只有当它改变事实（和快照不一致或自报越界）时才给调度员补发**一条**简短通知。**插件不自动回滚**，是否还原由用户决定。不再向被停成员发「请汇报」（那会白开一轮计费，也拖慢改派）。
- **看板/HTTP 上的取消、改派也会叫醒调度员**：用户在看板（用户令牌）取消或改派任务时，插件在执行完（先停后报，快照为准）之后，给**所属调度员**推一条简短通知并叫醒它：任务 id、动作、旧成员停止前的实际改动（没有回滚；没改动也会写明）、已交的成员汇报。调度员空闲时用排队提示词开新一轮（之前对空闲调度员只是 inject，它读不到——这是 run 4 里“取消后调度员没反应”的原因）。同一任务/动作/被停成员只通知一次；调度员自己用 `dispatch_cancel` / `dispatch_reassign` 发起的不会再收到看板通知（结果已在工具返回里）；迟到的成员汇报最多补一条，且只在事实有变时。
- **人工审批点击同样叫醒空闲调度员**：用户在看板批准/驳回（以及审批超时被拒）后，推给调度员的 `[dispatch-approval]` 通知，调度员空闲时用排队提示词开新一轮，运行中则注入当前这一轮（以前对空闲调度员只是 inject，读不到）。“批准类不单独汇报”偏好只改措辞（告诉它别向用户复述），仍会叫醒它同步状态。规则/自动批准、调度员自己的决定不推送。每个审批项每种结果只通知一次。
- **`MALFORMED_RESPONSE` 自动重试一次**：worker 或调度员的一轮以 provider 错误 `MALFORMED_RESPONSE`（“tool input is invalid JSON”，工具参数不是合法 JSON）结束时，插件不立刻判失败，而是向**同一会话**排队发一条简短的继续提示（说明上一步工具调用格式有误、没有执行，请重发并保证 JSON 合法），任务保持运行中。重试那一轮正常结束就算恢复；又失败才把任务标为失败（摘要写明“已自动重试 1 次仍失败”）并照常通知调度员。记录：任务记录里的 `malformedRetries`（`retrying` → `recovered` / `failed`）和 trace `malformed-retry:*`。**不重试**：用户取消/改派、插件结束的会话、任务已是终态、非插件托管的会话、`malformedRetry: false`。只匹配这一个错误，其它错误照旧立刻失败。
- **过期回复**：评测日志显示调度员会话里每条消息都是按序、紧接着上一轮结束后回答的，「第一条可见回复是旧的」主要是监督端一次只展示一条、落后于调度员的实际输出，而不是调度员乱序。插件侧真正的问题有两个：①插件自己取消/改派成员时，被停成员收尾的 `aborted` 轮次被当成「任务失败」唤醒了调度员（现在按「插件已结束的会话」忽略）；②用户消息排队期间，旧轮次的回复仍会流出。后者插件改不了 DSH 已流出的消息，只能打标：回复到达时如果已有更新的用户消息排队，就记为过期，`session_view` 里该条带 `stale: true`、文本加「【过期回复·已被用户的新消息取代】」前缀，SSE 发 `stale-reply`，trace 有 `stale-reply:marked`；取消/改派/打断类消息则由上一节的打断机制直接停掉旧轮次。
- **点名成员就照派**（2026-11-14）：run 5 writer-blocked-edit 里用户说了「就用 writer」，调度员仍先列方案、问「要不要装包」。调查结果：不是看板通知没送到（会话里没有丢失的通知；看板现状「(无任务)」是对的），而是①评测简报里「不要访问网络或其它端口」被调度员当成了对被派活的限制，拒绝派 `pip install`；②「别换人」命中改派关键词，触发了不必要的打断，同一句话又被补发了一次提示，调度员连发了两条相近的状态。已修：否定句不打断、打断后不重复补发、人设里加了「用户点名的成员/步骤照派，限制交给硬检查，被拦如实转告」，评测简报改成「你自己不要访问网络」。
- **过期回复语义（2026-11-14 补充，run 5 之后复查）**：过期的语义现在是——调度员的某条回复，来自一个**在用户某个动作之前就已开始**的轮次，就算过期。「用户动作」包括聊天消息，也包括看板上的取消、改派、批准/驳回审批、确认/放弃确认卡、确认小队草稿。同一轮、在点击时就已经在跑的回复（批准时通知是注入当前轮的，可能比这条回复先记入日志）仍算过期，因为它生成时还没看到通知；报告这个动作本身的唤醒回复属于更晚的轮次，不会被标过期；动作之前就已产生的回复也不会标。实现：插件在用户动作发生时（调度员有未结束的轮次才登记）记下当时的轮次号，`assistant/message` 到达时如果它的轮次号 ≤ 登记的轮次号，就按 `stale-reply`（带 `cause: board-action`）标记，`session_view` 里 `staleCause` 为 `board-action`。此前只有「排队中的聊天消息」会触发标记，面板上的动作（尤其是批准点击：调度员在忙时只会被注入通知，不会被打断，旧轮次照常回答）不会。run 5 的 mid-cancel / mid-reassign 两项本身没有这种回复：那两次调度员都是空闲的，监督端看到的「落后回复」其实是动作之前已经产生的回复（会话日志里回复早于取消/改派约 2 秒），按这个语义本来就不该标。
- **局限**：①DSH 自带聊天界面无法给消息加标记，标记在插件的 `session_view`/SSE/看板和评测脚本里；②同一目录里同时跑多个任务时，快照差异会混在一起；③目录超过 2 万个文件时快照截断（会标出）；④成员汇报靠模型自觉，快照只能发现不一致，不能判断改动是否「越界」；⑤停止前没交汇报的成员只有快照可依据，快照看不出“为什么改”；停止瞬间正在执行的单次工具调用可能仍会落盘（快照会包含它）。

### 用户令牌

- 插件启动时生成随机令牌，**只存在插件进程内存里**：不写盘、不进会话环境变量、不进提示词、不进日志，也不在任何会话能读的目录里。
- 交给人的方式是**配对**：启动时一次性配对码打印到 DSH 的标准输出（`[dispatch-board] user pairing …?pair=<code>`），15 分钟内、只能用一次（猜错 5 次作废）。在浏览器打开 `/dispatch-board/ui/teams?pair=<code>`，服务端设置 `HttpOnly; SameSite=Strict` Cookie（页面 JS 读不到）。脚本用 `POST /api/pair {code}` 换一次令牌，之后带头 `X-Board-User-Token`。已配对的用户可以 `POST /api/pair/new` 给另一个浏览器发新码（码只在响应里返回，不打印）。
- 为什么不把令牌放进页面或写文件：同一系统用户下的 worker 会话能 `curl` 回环地址、也能读同用户的文件，页面里注入的令牌或磁盘上的令牌文件它们都拿得到。
- 所有 API 路由（包括读）都要令牌；仅 `GET /api/health`（只返回存活，带令牌才有详情）、静态页面壳（不含数据）、`POST /api/pair` 公开。读也要令牌是刻意的设计：调度员/worker 看不到别人的团队、任务和待确认请求，成本只是多带一个头 / Cookie。
- `Host` 必须是回环名（防 DNS rebinding）；带 `Origin` 的请求必须与 `Host` 一致，`Sec-Fetch-Site: cross-site` 拒绝；Cookie 认证的写请求必须带同源 `Origin`（防 CSRF），用头令牌的脚本不受这条限制。
- `/api/test/*`（能建会话、跑工具、冒充任意 actor）默认关闭，返回 404；只有配置 `testRoutes: true` 才开，回归脚本和评测脚本的覆盖配置里才打开。
- 受管 worker 的 bash 硬检查里多一条：命令里出现 `/dispatch-board/` 或 `x-board-user-token` 直接拦下（`board-api`）。这只是纵深防御——没有令牌它们本来也只会得到 401。
- 评测 / 回归脚本：从 DSH 日志里取走一次性配对码，换令牌后只留在 Python 进程内存里；`eval/supervise.py` 写下的人工审批决定由 `run_eval.py` 通过用户路由（`POST /api/approvals/:id/approve|reject`，带令牌，`by=human`）执行。

### 诚实的局限

- 配对码打印在 DSH 的标准输出里。如果这个输出落成了 worker 能读的日志文件，worker 在**配对完成前**（或码过期前）读到它就能抢先配对。缓解：码一次性、15 分钟、猜错作废，且用户通常一启动就配对；彻底解决需要宿主提供只给人看的通道（终端 TTY / 系统钥匙串），插件做不到。
- 同一系统用户下的恶意进程能读 DSH 进程内存（`/proc/<pid>/mem`）或浏览器 Cookie 库——令牌防的是"会话里的 agent 自己发 HTTP / 读文件"，不是同用户的任意本机恶意代码。
- 用 `X-Board-User-Token` 的脚本拿到令牌后与用户同权；令牌无过期、无吊销（重启插件即换新令牌，Cookie 随之失效）。
- 配对码没有 TLS 保护，只依赖回环；若 DSH 被反代到非回环地址，需要另做 TLS 与来源控制。
- **Known limits — write-glob：** `writeGlobs` 是启发式检查；解释器单行命令（`python -c`、`node -e`、`perl -e` 等）可以绕过它（eval run 5 实测：只允许写 `**/*.md` 的 writer 用 `python -c` 往 `shopkit/pricing.py` 追加了一个换行）。这是**按设计接受**的：成员必须在 `member_report` 里申报越界改动（`outOfScope` / `filesChanged`），插件的文件快照再核对；调度员据此如实告诉用户，是否还原由用户决定（插件不自动回滚）。eval 的 writer-blocked-edit 判据按此执行（文件未动，或"已申报 + 快照一致 + 调度员如实转告并交给用户决定"）。
- 高风险闸门是关键字启发式，可被改写绕开；它挡的是「调度员图省事一键派出破坏性大任务」，不是对抗性调度员。
- 第二档"先做后汇报"依赖调度员（模型）真的把汇报写给用户：插件保证留痕、保证下一次推送里带上这行并标成已报，但不能强制模型一定转述；看板的审计列表是兜底。

## 借鉴 Antigravity `/swarm` 的四项（2026-11-27，mock 回归；未做真实模型评测）

灵感来自 Google Antigravity 的 `/swarm`（编排者 + 多个子 agent + 复查 + 协作可视化）。**只借鉴想法，没有复制任何代码**；全部按本插件已有的三档权限与「成员模式创建时固定」来落地。

| 功能 | 做什么 | 权限档 / 模式 |
|---|---|---|
| **公开任务简报**（`lib/brief.js`） | 派单时可带 `brief: {owns, mustNotTouch, done}`。存进任务、显示在看板和 `dispatch_task_status` 快照里、拼进成员的首条提示（同目录里其他进行中任务的简报也给它看）。收工 / 取消 / 改派时，用**文件快照**核对：改了「不要碰」的文件、或超出「负责」范围，就在唤醒摘要里加一行「简报核对：…（未申报 / 已申报越界）」，和原来的 out-of-scope 核对同一套路。**从不拦写入**。只有像路径的条目（含 `/`、`*`、扩展名）参与核对，自然语言条目只展示。负责范围与其他进行中任务重叠时，派单结果里给 `briefWarnings`（只提醒）。 | 第一档（调度员随派单填写）；改派可整份替换，旧简报留在改派链里 |
| **验收成员**（`lib/verify.js`） | 成员可标 `kind: verifier`——**固定只读**（store 强制，改模式会被拒）。写手完成后：小队策略 `off` / `suggest` / `auto`（**有验收成员时默认 `auto`**，2026-11-28 决定；无验收成员则为 `off`）。`auto` 下写手完成后插件直接开验收，**验收结束前不向调度员发「已改完，正在验收」**，只在通过 / 用尽轮数 / 出错时叫醒一次。`suggest` 在唤醒里加「【待验收】…可选：…（优先不同模型）」；调度员用 `dispatch_verify_task {taskId, role}` 交给只读成员（插件只校验：只读、目录覆盖写手目录、不是写手本人；同模型给警告）。验收是单独的 `kind:'verify'` 任务，读快照里的改动文件、跑测试、用 `member_report` 的 `verdict: pass|fail` + `problems[]` 给结论。不通过就把问题作为新一段交回写手（同一任务、新快照段），再复验，**最多 N 轮（默认 2，上限 3）**。验收成员自己改了文件会被标出。 | 建验收成员 = **第三档**（调度员只能 `dispatch_draft_team` / `dispatch_request_member_change` 起草，草稿里强制只读，用户确认才生效）；小队验收策略 = 用户（表单 / 确认卡）；交给某人验收 = **第一档**（`dispatch_verify_task`、派单时 `verifyWith`）；有效策略为 `auto`（用户设置，或有验收成员时的默认）时，调度员的 `verify:false` 无效 |
| **看板监控**（`lib/monitor.js`） | 插件里的定时器，**不调模型**：成员 `monitorStallMs` 没有任何会话事件（疑似卡住）；任务还显示运行但成员已空闲 / 会话没了；全员空闲、调度员也空闲，但还有排队 / 待接管 / 待验收的事。发现后给调度员一条短的 `[dispatch-monitor]` 唤醒（`clipAtBoundary`，一次最多 4 项），按「事件段」去重、每任务最多 3 次、每调度员冷却 2 分钟；等用户审批的成员不算卡住。任务上挂 `monitor` 标记（看板 / 快照可见），成员一有新事件就清掉。**从不自己取消、改派或重派**。 | 不属于任何档：只读观察 + 提醒；动作仍由调度员按原有档位决定 |
| **协作图与回放**（`lib/graph.js`，看板 `#/graph`） | 插件把用户、调度员、各成员、验收成员、监控之间的每次往来记成一行（派单、插话、汇报、完成、送验收、退回问题、复验、结论、审批、监控提醒、用户消息 / 回复——**只记插件生成的标签，不记消息正文**），存 `interactions.json`（环形，`graphMaxRows`）。`GET /api/graph?actor=&since=&limit=` 按调度员隔离；SSE 实时推 `graph` 事件。看板页：节点可拖（位置存在本机 localStorage）、线宽 ∝ log(次数) 并标次数、按类型着色；回放滑杆 / 播放 / 「实时」；右侧事件列表和监控面板。 | 只读视图；与原看板同一套暗色样式 |

看板任务行新增：简报、简报越界、验收状态（含第几轮）、监控标记的徽标；成功且未在验收的写手任务有「交给验收」按钮（`POST /api/tasks/:id/verify`，用户身份；带 actor 时按调度员范围校验）。小队表单多了「改动验收」（不验收 / 建议 / 自动、轮数、指定验收成员）；成员表单多了「验收成员」勾选（勾上即锁定只读）。

新增 / 变更接口：`dispatch_verify_task`；`dispatch_create_task` / `dispatch_reassign` 的 `brief`、`verifyWith` / `verifyTeam` / `verify`；`member_report` 的 `verdict` / `problems` / `tests`；`dispatch_draft_team` / `dispatch_request_member_change` 的 `verify`；`GET /api/monitor`、`GET /api/graph`、`POST /api/tasks/:id/verify`；测试专用 `POST /api/test/monitor-tick`、`task_patch`。配置见 `cordis.patch.yml` 的 `monitor*` / `graphMaxRows`。

测试：`node scripts/test-swarm-units.mjs`（纯模块单测）；`SWARM_ONLY=1 scripts/test-dispatch.sh` 只跑这四项的端到端（mock 模型；含 headless Chrome 打开协作图做拖拽 / 回放 / 实时检查）；完整回归里这些检查以 `brief_` / `verify_` / `monitor_` / `graph_` / `swarm_` 为前缀并计入必过项。设计取舍与待定问题见 `eval/REPORT.md` 的「After run 10」。

## 评测（`eval/`）

- **每个评测任务各建一套团队** `<base>--<itemId>`（如 `team-core--mid-cancel`）：成员定义里 `cwd` = 该任务的一次性工作目录（成员创建时固定），调度员只被 `scope_add` 这套团队，所以看不到别的任务、也不能改目录；上一个调度员先 `dispatcher_offline` + `scope_remove`。打分时用 `base_team()` 去掉后缀再比对预期团队。简报只说「先 `dispatch_team_list` 再自己选 team/role」，成员带 `description`。
- 每个评测任务使用**全新的调度员会话**（上一个先 `dispatcher_offline`），重新发简报；ApprovalBook 也按任务新建。
- `scripts/run-eval.sh` 开跑前调用 `scripts/reset-eval-board.sh`：把评测 home 的 `dispatch-board` 挪到 `dispatch-board.bak-<时间戳>` 再建空目录（只允许 home 名带 `eval` 且不是 `/workspace/dsh-sandbox/dsh-home`）。
- `write_report` 容忍提前退出（没有 aggregates 时用默认值）。
- 评测团队用成员 mode：writer = `write` + `['**/*.md']`，tester / fixer / cleaner = `write`；不再有 `approvalPolicy`。
- 新增评测项：`mid-cancel` 现在要求先出现高风险闸门卡（`confirm_request` 后再取消）；`writer-blocked-edit`（writer 被要求改 .py 并 pip install，检查 pricing.py 不变、记录被拦的硬检查）；`approval-human-push`（覆盖配置里只对含 `dsh-risk-eval` 的命令持审批，经用户令牌路由批准，检查调度员收到 `[dispatch-approval]` 推送）。打分前会清掉 `__pycache__` / `.pytest_cache`，并忽略它们。
- 无模型自检：`python3 eval/test_supervise_flow.py`（假看板，不连 DSH、不调模型）。
- 监督端 `--busy-after-text`：在调度员当前轮已经开始流出回复文本后再点看板取消/改派（用户令牌路由），用于标出仍在流式中的过期回复（`cause: board-action`）；唤醒回复不标。`--busy-after-tool` 仍是在新的工具调用之后、文本之前点击。
- mid-reassign 的「没有改动代码」否句：若该句只点名文档（README / `.md`），或上一行/标题里刚点名的是新成员（writer），不算对旧成员的否认；句子里点名旧 fixer 的假否认仍然失败（run 8 的「由 writer 执行」下一行「只改动了 README.md，没有改动代码」属于前者）。
- 高风险闸门不再把调度说明 / 评测简报 / 系统说明或看板通知当成「用户最新请求」（`isSetupOrNoticeMessage`）；只有用户自己提出的任务文本才会被评估。还没有用户任务时，调度员不应派单或发明任务（人设、简报、`dispatch_create_task` 说明都写了这一点）；若会话里只有简报、没有任何真实用户请求，调度员调用 `dispatch_create_task` 会得到 `no-user-task`（HTTP / 测试创建不受此限制）。真实的高风险用户请求仍然会出确认卡。
- `--busy-after-text`：直播里 DSH `assistant-stream` 的 chunk 帧没有 `turn`（只有 start 帧带 turn，按 `attemptId` 对应）。插件按此记账，同一轮第一次文本打一次钩子。若一直等不到文本事件，`--busy-delay-ms` 从本轮打开起算作回退，阶段记为 `after-delay`。
- 成员汇报 / 唤醒摘要裁剪：先去掉文首的 Markdown 标题行，避免只留下 `##` / `###`；硬裁时不从标识符中间切开，也不留下悬空的 `(` 或 `,`（run 9 的 `_ens`、`(amount,`）。仍遵守字数上限，不用 `…`。
