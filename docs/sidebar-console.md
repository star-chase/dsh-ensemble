# 「合奏」会话页签：为什么这样做、怎么工作

## 之前为什么启动失败（根因）
旧的客户端 bundle 按一套不存在的接口写的（solid-js、`cordis-client`、`factory` 的第 4 个参数）。DSH 0.2.1-rc.3 的 web 客户端是 React，插件 bundle 是
`window.__ModuleLoader__.load({ id, factory: (require) => { … exports.apply = (ctx) => …; exports.inject = [...] } })`：
`id` 必须等于包名（`dsh-ensemble`），`factory` 只收到 `require`，平台模块表只有 react、react/jsx-runtime、react-dom、`@deepseek-ai/cordis`、zod、
`@tanstack/react-virtual`、`dsh-client-store`、`dsh-client-ui-slots`、`dsh-client-ui-primitives`、`dsh-client-ui-dockkit`。bundle 抛错 → 整个壳报
「Failed to load plugins」。现在的 `lib/client.js` 按真实契约重写。

## 用到的扩展点
- `package.json` 的 `dsh.client.inject`：`client-locale`、`ui-conversation`、`ui-workspace`（先加载这三个）；`exports.inject = ['slots','locale','uiWorkspace']`。
- `ctx.slots.register({ name: 'conversation.view', id: 'dsh-ensemble', order: 20, label, inject: (sessionId) => props }, Component)`：和「Trajectory」同一个槽，
  所以它是会话页头里 Chat / Trajectory 旁边的页签，点开整块主视图被换掉（页签栏在视图 ≥2 时自动出现）。
- `ctx.uiWorkspace.openSession(id)`：点成员 / 帖子头像 / 线程里的「查看对话 / 轨迹」直接切到那个会话。
- 主题用 DSH 的 CSS 变量；看板自己是暗色。

## 认证（不配对）
`GET /dispatch-board/api/*` 的身份有两条路：脚本用令牌头 / 配对 Cookie；页签用 DSH 自己的 owner 会话——插件在 `inject` 里加了 `connection`，
用 `ctx.connection.admit(req)` 校验（它会重做 Host / Origin / Sec-Fetch 围栏，Cookie 是 HttpOnly + SameSite=Strict，页面脚本和 worker 读不到）。
owner 会话的写请求必须带同源 `Origin`。

## 数据
`GET /api/session-context?sessionId=` 告诉页签这个会话属于哪个调度员（调度员会话 / 成员会话 / 无）；`GET /api/session-board?sessionId=`
返回目标 + 帖子（调度员会话事件 + 交互日志，按任务内容补全）+ 调度员模型。其余沿用 `teams / tasks / approvals / requests / graph` 和 SSE。
没有跨调度员的总览：每个会话只看见自己的小队。

## 前端文件
- `lib/client.js`：React 视图（总览 / 动态 / 成员 / 关系图）。
- `lib/swarm-view.js`：把事件 + 交互日志整形成帖子流（纯函数，有单测）。
- 头像：`/dispatch-board/ui/avatars/:id[.webp|.gif]`（neon 乐器头像，我们自己的素材）。

## 侧边栏入口：rc.3 能做什么、不能做什么（t108u 调研）

目标：在 DSH 左侧栏放一个紧凑的「合奏」入口，显示当前会话的成员状态（小头像 + 运行 / 等待 / 出错数）和待审批数，点击切到该会话的「合奏」页签。
读了 rc.3 的契约（`dsh-client-ui-sidebar` / `dsh-client-ui-workspace` / `dsh-client-ui-conversation` 的 `.d.ts` 与 client bundle）：

- 真实存在的 root 作用域槽：`sidebar.panellist`（面板图标）、`sidebar.panellist.actions`、`sidebar.footer.action`（owner 只带列宽状态）、
  `sidebar.session.row.leading` / `sidebar.session.row.hover`（只带行的 Session 身份）、`sidebar.workspaces.session.menu.item` / `row.action`、`sidebar.right.pane.tab`、`rightbar.session`。
  会话作用域的槽有 `conversation.session.header.actions` / `utilities` / `corner`（owner props 为空 `{}`）。
- 缺的两样东西：1）root 槽拿不到「当前会话是谁」（`uiWorkspace` 的 selection store 是 private）；2）没有任何公开服务能从外部切换某个会话的视图 / 子页签
  （`selectView` 只注入给会话头自己；`uiWorkspace` 只公开 `openSession(id)`，`uiConversation` 只有 views / events 注册表）。
- 结论：用真实契约只能做出「状态展示」（例如按行 `sidebar.session.row.hover` 显示该行会话所属小队的状态），做不出「当前会话 + 点击切到合奏页签」。
  为此去操作 DSH 的 DOM 或写它的私有存储属于绕过契约，没有做。需要 DSH 提供：公开的当前会话读取，以及 `openView(sessionId, viewId)` 一类接口。

Sidebar entry (English summary): on rc.3 there are real sidebar slots, but none gives a registrant the current session id, and no public service can switch a session's view tab from outside the conversation header; only `uiWorkspace.openSession(id)` is public. A "current session + click to open the Ensemble tab" entry therefore cannot be built on the contract, and no DOM or private-storage workaround was added.

## 更新：右侧边栏页面（已实现）

上面的结论只覆盖「左侧栏」。右侧边栏有一个真实的、会话作用域的槽位，可以拿到当前会话：

- `ctx.sidebarRightTabs.register({ id, kind, title, guide })` 注册页面类型（`guide` 让它出现在右侧边栏起始页上）；
- `ctx.slots.register({ name: 'sidebar.right.pane.tab', key: id, inject: (sessionId) => ... }, Body)` 提供页面内容，`sessionId` 就是所在会话。

据此做了「合奏」右侧栏页面：当前会话的成员小头像（带状态圈）、进行中 / 等待 / 出错 / 完成数量、待审批与待确认请求数量，点头像打开成员会话；中英文都有。
仍然做不到的是「点一下切到主区的合奏页签」：没有公开接口能从会话头之外切换页签，所以页面里只写明完整视图在页签里。左侧栏的入口同样做不了（槽位拿不到当前会话）。

English summary: a right-Sidebar page is registered through `ctx.sidebarRightTabs` and the session-scoped `sidebar.right.pane.tab` slot (public rc.3 contract). It shows the current session's member avatars with status rings, running / waiting / error / done counts and pending approvals; clicking an avatar opens that member's session. Switching the main view to the Ensemble tab from there is still impossible (no public API), and a left-sidebar entry is still impossible (no current-session identity).
