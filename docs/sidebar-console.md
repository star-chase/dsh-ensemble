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

## 右侧边栏页面（已实现）：同一个视图，两种打开方式

「合奏」既是会话页签（`conversation.view`），也是右侧边栏里的一个页面。两处渲染的是**同一个组件**（`SwarmView`，`host` 参数只区分 `tab` / `sidebar`），不维护两份；排版按容器自身宽度（`ResizeObserver`）切换：
`< 720 px` 用紧凑舞台 / 时间轴 / 提及图几何（viewBox 480 宽），`< 520 px` 再加单列样式（子页签横向滚动、卡片堆叠）。宽容器和页签一致。

- 注册：`ctx.sidebarRightTabs.register({ id, kind, title, guide })`（`guide` 让它出现在右侧边栏起始页上），页面内容通过会话作用域的槽位
  `sidebar.right.pane.tab`（`ctx.slots.register({ name, key: id, inject: (sessionId) => … }, Body)`）提供，`sessionId` 就是所在会话。
- 同步：同一个会话只有一份数据订阅（模块级的按会话 store：一个轮询、一个事件流，引用计数）。在任一处批准 / 确认，`refresh()` 会通知所有订阅者，
  页签和侧栏同时更新。子页签、回放位置各自独立。
- 语言：只跟随 DSH 的语言设置（`ctx.locale`，实时），没有自己的语言开关，也不存任何语言选择。

**不做左侧栏入口**：合奏是会话级的，而左侧栏的槽位（`sidebar.footer.action`、`sidebar.panellist`、`sidebar.session.row.*`）拿不到当前会话是谁，
也没有公开接口能从会话头之外切换会话的页签（只有 `uiWorkspace.openSession`）。因为合奏本来就是会话级的，所以不计划做左侧栏。

English summary: Ensemble is both a session tab (`conversation.view`) and a right-Sidebar page (`ctx.sidebarRightTabs` + the session-scoped `sidebar.right.pane.tab` slot); both render the same `SwarmView` component, laid out from the width of its own container (ResizeObserver; compact stage / timeline / mentions below 720 px, single column below 520 px). One shared per-session data store keeps them in sync (an approval in either shows in both at once); sub-tab choice is per view. The language follows DSH's own setting live, with no switch of its own. No left-sidebar entry is planned: Ensemble is session-scoped, and left-sidebar slots know nothing about the current session.

Full-auto status / 全自动状态：`/api/session-board` now returns `approvalMode` (`ask` | `dispatcher` | `auto`). For `auto` / `dispatcher`, both the tab and the right sidebar show an "Auto-approve" / 「全自动」 or "Dispatcher-supervised" / 「调度员监管」 badge beside the live indicator (the tooltip explains that member-mode checks still apply), and the Board feed carries "Auto-approved" / 「自动放行」 or "Dispatcher-approved" / 「调度员放行」 rows for each command let through.
