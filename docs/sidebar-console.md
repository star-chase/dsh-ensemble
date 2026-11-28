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
