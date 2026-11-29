/*
 * dsh-ensemble web client for @deepseek-ai/dsh@0.2.2-rc.5: the per-session 「合奏」 tab (swarm-style team view).
 *
 * Contract this file follows (read from the installed DSH client packages, see docs/sidebar-console.md):
 *  - a client bundle is `window.__ModuleLoader__.load({ id, factory })`; the factory receives ONLY `require`
 *    and returns `{ apply(ctx), inject: [service names] }` (what ui-schedule / ui-trajectory ship);
 *  - the shell's shared module table is react, react/jsx-runtime, react-dom, @deepseek-ai/cordis, zod, ...
 *    (no solid-js / cordis-client: the previous version of this file required them and never booted);
 *  - slots used: `conversation.view` (session tab next to Chat / Trajectory, scope: session) and, in the right Sidebar,
 *    `ctx.sidebarRightTabs` + `sidebar.right.pane.tab` (compact status page). Both always show the team of THE session
 *    they are opened in (no all-dispatchers view, no left-sidebar row).
 *
 * Four sub-tabs: 总览 (goal, threads, the team), 动态 (feed of posts), 成员, 关系图 (replay + orchestra stage / mentions).
 * Auth: the board API trusts the DSH owner session (the HttpOnly signed cookie DSH issues to the web shell,
 * verified server-side by `connection.admit`). This file never sees or stores a token; there is no pairing here.
 */
window.__ModuleLoader__.load({
  id: 'dsh-ensemble',
  factory: (require) => {
    var module = { exports: {} }
    var exports = module.exports
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useRef, useMemo, useCallback, useLayoutEffect, useContext, createContext } = React
    const CompactCtx = createContext(false) // true when the view is drawn in a narrow container (right sidebar): compact stage / timeline / mentions geometry

    const NS = 'dsh-ensemble'
    const VIEW_ID = 'dsh-ensemble'
    const B = '/dispatch-board'

    // ---------------------------------------------------------------- i18n (zh-CN / en)
    // Language = DSH's active locale (live), else the browser's language. No switch of our own, nothing stored.
    // Anything starting with "zh" is Chinese, everything else English. Tags the plugin stores in Chinese (派单, 完成, ...) are
    // identifiers in the data; they are translated for display only (see TAG_EN / srv()).
    const DICT = {
      zh: {
        'tab.title': '合奏', 'you': '你', 'dispatcher': '调度员', 'monitor': '监控',
        'role.user': '用户', 'role.dispatcher': '一句话派活 · 汇报里程碑', 'role.monitor': '看板监控（不调用模型）',
        'verify.title': '验收 · {role} 第 {n} 轮', 'done.criteria': '完成标准：{x}',
        'dur.ms': '{m}分{s}秒', 'dur.s': '{s}秒', 'more': '展开', 'less': '收起',
        'st.running': '进行中', 'st.queued': '排队', 'st.succeeded': '已完成', 'st.failed': '失败', 'st.cancelled': '已取消', 'st.needs-takeover': '待接管',
        'vst.suggested': '待验收', 'vst.verifying': '验收中', 'vst.fixing': '验收未通过·修复中', 'vst.passed': '验收通过', 'vst.failed': '验收未通过', 'vst.unknown': '验收无结论', 'vst.error': '验收出错', 'vst.skipped': '无改动·未验收', 'vst.cancelled': '验收已取消', 'vst.unavailable': '没有可用的验收成员',
        'mode.readonly': '只读', 'mode.write': '可写', 'mode.auto': '自动',
        'ov.approvals': '待审批 {n}', 'ov.approve': '批准', 'ov.reject': '拒绝', 'ov.ap.member': '成员 @{role}', 'ov.ap.cmd': '命令',
        'ov.drafts': '待你确认的请求 {n}', 'ov.newteam': '新建小队：{name}', 'ov.delteam': '删除小队：{name}', 'ov.riskytask': '高风险任务：{name}', 'ov.memberchg': '成员 / 权限变更：{name}', 'ov.req.other': '待确认请求：{name}', 'ov.clamped': '，已收紧', 'ov.confirm': '确认创建', 'ov.confirm.delete': '确认删除', 'ov.confirm.risky': '确认执行', 'ov.confirm.change': '确认变更', 'ov.confirm.generic': '确认', 'ov.discard': '放弃',
        'ov.req.reason': '原因：{x}', 'ov.req.reasons': '风险项：{x}', 'ov.req.target': '目标：{x}', 'ov.req.add': '新增：{x}', 'ov.req.modes': '权限调整：{x}', 'ov.req.verify': '验收策略：{x}',
        'ov.goal': '目标', 'ov.nogoal': '还没有目标：对调度员说一句话，它会派活。', 'ov.tasksdone': '{a} / {b} 个任务完成',
        'ov.threads': '线程 {n}', 'ov.nothreads.member': '这位成员还没有线程。', 'ov.nothreads': '还没有线程：调度员派第一个任务后会出现。',
        'ov.notpassed': '未通过', 'ov.done': '已完成', 'ov.current': '当前会话', 'ov.open': '查看对话 / 轨迹 →', 'ov.unverified': '还没验收', 'ov.verifyby': '交给 @{role} 验收',
        'ov.showall': '展开全部 {n} 个线程', 'ov.team': '团队', 'ov.dispatching': '在调度', 'ov.standby': '待命', 'ov.silent': '还没有发言', 'ov.all': '全部',
        'bd.search': '搜索动态…', 'bd.filter': '过滤 ▾', 'bd.notags': '暂无标签', 'bd.anysender': '任何发送者', 'bd.anyrecipient': '任何接收者', 'bd.follow': '跟随', 'bd.nomatch': '没有符合筛选的动态。', 'bd.empty': '还没有动态。',
        'mb.here': '本会话', 'mb.verifier': '验收', 'mb.resident': '常驻', 'mb.temp': '短工', 'mb.load': '运行 {r} · 排队 {q}', 'mb.chat': '对话 →', 'mb.search': '搜索成员…', 'mb.dispatcher': '调度员 · {role}', 'mb.team': '团队 {n}',
        'g.start': '回到开头', 'g.prev': '上一条', 'g.pause': '暂停', 'g.play': '播放', 'g.next': '下一条', 'g.progress': '回放进度',
        'g.summary': '{cur}/{total} · {total} 条动态，历时 {dur}', 'g.live': '实时', 'g.stage': '舞台', 'g.mentions': '提及',
        'g.pacing': '节奏', 'g.even': '节奏：匀速', 'g.real': '节奏：按真实间隔', 'g.speed': '速度',
        'lg.done': '完成', 'lg.running': '进行中', 'lg.waiting': '等待', 'lg.error': '出错', 'lg.msg': '♪ 消息', 'lg.idle': '待命', 'tip.open': '点击打开该成员的会话', 'tip.last': '最近：', 'lg.drag': '拖动人物可调整位置',
        'stage.aria': '乐团舞台图', 'stage.verify': '验收组', 'stage.bench': '待命', 'stage.more': '{label} 等{n}项',
        'stage.podium': '@调度员 · {a} / {b} 完成', 'staff.aria': '谱线时间轴', 'mentions.aria': '提及图',
        'err.open': '打开会话失败：{e}', 'err.confirm': '确认失败：{e}', 'err.op': '操作失败：{e}', 'ok.verify': '已交给 {role} 验收', 'err.verify': '验收没有派出：{e}',
        'live.on': '实时', 'live.idle': '空闲', 'auto.on': '全自动', 'auto.dispatcher': '调度员监管', 'auto.dispatcher.tip': '调度员监管：成员的高风险命令只要没超出调度员自己的权限（调度员工作目录之内、调度员能执行的操作）就由调度员放行并记录；越权的仍交给你批准或拒绝。成员的只读 / 可写范围检查照常生效。对调度员说「恢复审批」即可关闭。', 'auto.tip': '全自动审批：成员的高风险命令不再等你批准，直接放行，每次放行都记在动态和审计里；只读 / 可写范围检查仍然有效。对调度员说「恢复审批」即可关闭。', 'tab.overview': '总览', 'tab.board': '动态', 'tab.members': '成员', 'tab.graph': '关系图',
        'loading': '连接中…', 'unauth': '没有读取权限：请从 DSH 启动时打印的链接（带 ?token=）打开这个页面。合奏跟随 DSH 的登录状态，不需要另外配对。', 'err.read': '读取失败：{m}',
        'none.1': '这个会话不属于任何调度员的小队，所以这里没有看板。', 'none.2': '想用合奏：新建会话，智能体选「调度员」，一句话交代任务。之后调度员和它派出的成员会话，都会在各自的「合奏」标签里显示这支小队。',
      },
      en: {
        'tab.title': 'Ensemble', 'you': 'You', 'dispatcher': 'Dispatcher', 'monitor': 'Monitor',
        'role.user': 'User', 'role.dispatcher': 'One-line tasking · reports milestones', 'role.monitor': 'Board monitor (makes no model calls)',
        'verify.title': 'Verify · {role} round {n}', 'done.criteria': 'Done when: {x}',
        'dur.ms': '{m}m {s}s', 'dur.s': '{s}s', 'more': 'Show more', 'less': 'Show less',
        'st.running': 'Running', 'st.queued': 'Queued', 'st.succeeded': 'Done', 'st.failed': 'Failed', 'st.cancelled': 'Cancelled', 'st.needs-takeover': 'Needs takeover',
        'vst.suggested': 'Awaiting verification', 'vst.verifying': 'Verifying', 'vst.fixing': 'Verification failed · fixing', 'vst.passed': 'Verification passed', 'vst.failed': 'Verification failed', 'vst.unknown': 'No verdict', 'vst.error': 'Verification error', 'vst.skipped': 'No changes · not verified', 'vst.cancelled': 'Verification cancelled', 'vst.unavailable': 'No verifier available',
        'mode.readonly': 'Read-only', 'mode.write': 'Writable', 'mode.auto': 'Auto',
        'ov.approvals': 'Pending approvals {n}', 'ov.approve': 'Approve', 'ov.reject': 'Reject', 'ov.ap.member': 'Member @{role}', 'ov.ap.cmd': 'Command',
        'ov.drafts': 'Requests awaiting your confirmation {n}', 'ov.newteam': 'New team: {name}', 'ov.delteam': 'Delete team: {name}', 'ov.riskytask': 'High-risk task: {name}', 'ov.memberchg': 'Member / permission change: {name}', 'ov.req.other': 'Pending request: {name}', 'ov.clamped': ', tightened', 'ov.confirm': 'Confirm', 'ov.confirm.delete': 'Confirm delete', 'ov.confirm.risky': 'Confirm run', 'ov.confirm.change': 'Confirm change', 'ov.confirm.generic': 'Confirm', 'ov.discard': 'Discard',
        'ov.req.reason': 'Reason: {x}', 'ov.req.reasons': 'Risk triggers: {x}', 'ov.req.target': 'Target: {x}', 'ov.req.add': 'Add: {x}', 'ov.req.modes': 'Mode changes: {x}', 'ov.req.verify': 'Verification: {x}',
        'ov.goal': 'Goal', 'ov.nogoal': 'No goal yet: tell the dispatcher what you want and it will assign work.', 'ov.tasksdone': '{a} / {b} tasks done',
        'ov.threads': 'Threads {n}', 'ov.nothreads.member': 'This member has no threads yet.', 'ov.nothreads': 'No threads yet: they appear once the dispatcher assigns the first task.',
        'ov.notpassed': 'Not passed', 'ov.done': 'Done', 'ov.current': 'Current session', 'ov.open': 'Open chat / trajectory →', 'ov.unverified': 'Not verified yet', 'ov.verifyby': 'Hand to @{role} to verify',
        'ov.showall': 'Show all {n} threads', 'ov.team': 'Team', 'ov.dispatching': 'Dispatching', 'ov.standby': 'Standing by', 'ov.silent': 'Nothing said yet', 'ov.all': 'All',
        'bd.search': 'Search posts…', 'bd.filter': 'Filter ▾', 'bd.notags': 'No tags yet', 'bd.anysender': 'Any sender', 'bd.anyrecipient': 'Any recipient', 'bd.follow': 'Follow', 'bd.nomatch': 'No posts match the filters.', 'bd.empty': 'No posts yet.',
        'mb.here': 'This session', 'mb.verifier': 'Verifier', 'mb.resident': 'Resident', 'mb.temp': 'Temporary', 'mb.load': 'running {r} · queued {q}', 'mb.chat': 'Chat →', 'mb.search': 'Search members…', 'mb.dispatcher': 'Dispatcher · {role}', 'mb.team': 'Team {n}',
        'g.start': 'Back to start', 'g.prev': 'Previous', 'g.pause': 'Pause', 'g.play': 'Play', 'g.next': 'Next', 'g.progress': 'Replay progress',
        'g.summary': '{cur}/{total} · {total} posts over {dur}', 'g.live': 'Live', 'g.stage': 'Stage', 'g.mentions': 'Mentions',
        'g.pacing': 'Pacing', 'g.even': 'Pacing: even', 'g.real': 'Pacing: real intervals', 'g.speed': 'Speed',
        'lg.done': 'Done', 'lg.running': 'Running', 'lg.waiting': 'Waiting', 'lg.error': 'Error', 'lg.msg': '♪ Message', 'lg.idle': 'Idle', 'tip.open': "Click to open this member's session", 'tip.last': 'Latest: ', 'lg.drag': 'Drag people to rearrange',
        'stage.aria': 'Orchestra stage graph', 'stage.verify': 'Verification', 'stage.bench': 'Bench', 'stage.more': '{label} +{n} more',
        'stage.podium': '@Dispatcher · {a} / {b} done', 'staff.aria': 'Score timeline', 'mentions.aria': 'Mention graph',
        'err.open': 'Could not open the session: {e}', 'err.confirm': 'Confirmation failed: {e}', 'err.op': 'Action failed: {e}', 'ok.verify': 'Handed to {role} for verification', 'err.verify': 'Verification was not dispatched: {e}',
        'live.on': 'Live', 'live.idle': 'Idle', 'auto.on': 'Auto-approve', 'auto.dispatcher': 'Dispatcher-supervised', 'auto.dispatcher.tip': 'Dispatcher-supervised: a risky member command that stays within the dispatcher\'s own rights (inside its working directory, something the dispatcher could run itself) is let through by the dispatcher and recorded; anything beyond goes to you to approve or reject. Read-only / write-scope checks still apply. Tell the dispatcher "restore approvals" to turn it off.', 'auto.tip': 'Full-auto approvals: risky member commands are let through without asking you, and every pass is recorded in the feed and the audit log. Read-only / write-scope checks still apply. Tell the dispatcher "restore approvals" to turn it off.', 'tab.overview': 'Overview', 'tab.board': 'Board', 'tab.members': 'Members', 'tab.graph': 'Graph',
        'loading': 'Connecting…', 'unauth': 'No read access: open this page from the link DSH printed at startup (the one with ?token=). Ensemble follows DSH sign-in; there is no separate pairing.', 'err.read': 'Read failed: {m}',
        'none.1': "This session is not part of any dispatcher's team, so there is no board here.", 'none.2': 'To use Ensemble: start a new session, pick the "Dispatcher" agent and describe the task in one sentence. The dispatcher and the member sessions it spawns will each show the team in their own Ensemble tab.',
      },
    }
    // stored tags (Chinese identifiers) -> English display
    const TAG_EN = { 自动放行: 'Auto-approved', 调度员放行: 'Dispatcher-approved', 派单: 'Dispatch', 插话: 'Note', 取消: 'Cancel', 改派: 'Reassign', 交验收: 'Verify', 复验: 'Re-verify', 验收问题: 'Issues', 完成: 'Done', 失败: 'Failed', 监控: 'Monitor', 路径重叠: 'Path overlap', 请求审批: 'Approval request', 审批决定: 'Approval decision', 新成员: 'New member', 移除成员: 'Member removed', 受阻: 'Blocked', 部分完成: 'Partial', 通过: 'Passed', 未通过: 'Not passed', 无结论: 'No verdict', 汇报: 'Report', 验收: 'Verification' }
    // plugin-written labels inside post bodies (Chinese in storage) -> English display
    const SRV_EN = [[/^负责：/, 'Owns: '], [/^不要碰：/, 'Must not touch: '], [/^完成标准：/, 'Done when: '], [/^改了：/, 'Changed:'], [/^没做完：/, 'Unfinished: '], [/^超出范围：/, 'Out of scope: '], [/^问题：/, 'Problems:'], [/^测试：/, 'Tests: '], [/^新增成员 /, 'Member added '], [/^移除成员 /, 'Member removed '], [/^用户消息$/, 'User message'], [/^回复$/, 'Reply']]
    const langStore = { dsh: null, subs: new Set() }
    const hostLang = () => {
      const id = langStore.dsh && langStore.dsh.active
      const n = id || (typeof navigator !== 'undefined' && ((navigator.languages && navigator.languages[0]) || navigator.language)) || ''
      return /^zh/i.test(n) ? 'zh' : 'en'
    }
    const curLang = hostLang // DSH's language (Settings > Language), live; the browser language until DSH reports one
    function useLang() {
      const [, force] = useState(0)
      useEffect(() => { const f = () => force((n) => n + 1); langStore.subs.add(f); return () => { langStore.subs.delete(f) } }, [])
      return curLang()
    }
    const T = (key, p) => {
      const d = DICT[curLang()]
      const s = d[key] != null ? d[key] : (DICT.en[key] != null ? DICT.en[key] : key)
      return p ? s.replace(/\{(\w+)\}/g, (m, k) => (p[k] != null ? p[k] : '')) : s
    }
    const tagLabel = (tag) => (curLang() === 'en' && TAG_EN[tag]) || tag
    const srvText = (text) => (curLang() === 'zh' ? text : String(text || '').split('\n').map((ln) => { for (const [re, to] of SRV_EN) if (re.test(ln)) return ln.replace(re, to).replace(/、/g, ', '); return ln }).join('\n'))

    const VST = new Proxy({}, { get: (_, k) => (typeof k === 'string' ? T('vst.' + k) : undefined) })
    const MODE = new Proxy({}, { get: (_, k) => (typeof k === 'string' ? T('mode.' + k) : undefined) })
    const TAG_COLOR = { 完成: 'ok', 通过: 'ok', 未通过: 'bad', 失败: 'bad', 受阻: 'bad', 验收问题: 'bad', 派单: 'acc', 交验收: 'acc', 复验: 'acc', 监控: 'warn', 路径重叠: 'warn', 请求审批: 'warn', 取消: 'bad', 改派: 'warn', 插话: 'acc', 新成员: 'ok', 移除成员: 'warn' }

    // ---------------------------------------------------------------- styles (own dark surface; DSH light/dark independent)
    function ensureStyle() {
      if (typeof document === 'undefined' || document.querySelector('style[data-plugin-css="dsh-ensemble"]')) return
      const tag = document.createElement('style')
      tag.setAttribute('data-plugin-css', 'dsh-ensemble')
      tag.textContent = `
.sw-root{--bg:#12141c;--pn:#181b25;--pn2:#1f2330;--ln:#2a2e3b;--tx:#ece8de;--mu:#9097a6;--acc:#d9a95a;--ok:#86c79f;--warn:#e8894a;--bad:#ee5d4a;
  box-sizing:border-box;min-height:100%;overflow:visible;background:var(--bg);color:var(--tx);font-size:13px;line-height:19px;padding:0 0 200px}
.sw-root *{box-sizing:border-box}
.sw-top{position:sticky;top:0;z-index:5;background:var(--bg);border-bottom:1px solid var(--ln);padding:14px 28px 0}
.sw-title{display:flex;align-items:center;gap:12px;margin-bottom:10px}
.sw-title h1{font-size:18px;line-height:26px;margin:0;font-weight:600}
.sw-live{display:inline-flex;align-items:center;gap:6px;font-size:12px;color:var(--ok)}
.sw-live.idle{color:var(--mu)}
.sw-automode.dispatcher{color:#0b5a7a;background:#e1f3fa;border-color:#8ccbe3}
.sw-automode{display:inline-flex;align-items:center;font-size:12px;line-height:18px;padding:0 8px;border-radius:9px;color:#8a5a00;background:#fff1d6;border:1px solid #f0c978;white-space:nowrap}
.sw-live i{width:8px;height:8px;border-radius:50%;background:currentColor;display:inline-block}
.sw-live:not(.idle) i{animation:sw-pulse 1.4s ease-in-out infinite}
@keyframes sw-pulse{50%{opacity:.3}}
@media (prefers-reduced-motion:reduce){.sw-live i,.sw-dot.run{animation:none!important}}
.sw-links{margin-left:auto;display:flex;gap:14px;font-size:12px}
.sw-cmd{display:inline-block;margin-top:3px;font-family:ui-monospace,Menlo,monospace;font-size:12px;background:var(--pn2);border:1px solid var(--ln);border-radius:6px;padding:2px 6px;word-break:break-all;white-space:pre-wrap;color:var(--tx)}
.sw-btn.danger{border-color:var(--bad);color:var(--bad)}
.sw-links a{color:var(--mu);text-decoration:none}.sw-links a:hover{color:var(--tx);text-decoration:underline}
.sw-tabs{display:flex;gap:4px}
.sw-tab{font:inherit;background:none;border:0;color:var(--mu);padding:8px 14px;cursor:pointer;border-bottom:2px solid transparent;display:inline-flex;gap:6px;align-items:center}
.sw-tab:hover{color:var(--tx)}.sw-tab[aria-selected=true]{color:var(--tx);border-bottom-color:var(--acc)}
.sw-tab .n{font-size:11px;padding:0 6px;border-radius:9px;background:var(--pn2);color:var(--mu)}
.sw-body{padding:14px 28px;max-width:1180px}
.sw-h{font-size:11px;letter-spacing:.08em;color:var(--mu);margin:14px 0 6px;font-weight:600;text-transform:uppercase}
.sw-card{background:var(--pn);border:1px solid var(--ln);border-radius:12px;padding:10px 14px}
.sw-card.here{border-color:var(--acc);box-shadow:0 0 0 1px var(--acc) inset}
.sw-goal h2{margin:0 0 2px;font-size:15px;line-height:22px}.sw-goal p{margin:0;color:var(--mu)}
.sw-row{display:flex;align-items:center;gap:10px;min-width:0}.sw-grow{flex:1;min-width:0}
.sw-sub{color:var(--mu);font-size:12px;line-height:17px}
.sw-btn{font:inherit;font-size:12px;cursor:pointer;border-radius:8px;border:1px solid var(--ln);background:var(--pn2);color:var(--tx);padding:4px 10px}
.sw-btn:hover:not(:disabled){border-color:var(--acc)}.sw-btn:disabled{opacity:.4;cursor:default}
.sw-btn.on{border-color:var(--acc);color:var(--acc)}.sw-btn.go{color:var(--acc)}.sw-btn.rej{color:var(--bad)}
.sw-dot{width:9px;height:9px;border-radius:50%;flex:none;background:var(--mu)}
.sw-dot.run{background:var(--ok);animation:sw-pulse 1.4s ease-in-out infinite}.sw-dot.ok{background:var(--ok)}.sw-dot.bad{background:var(--bad)}.sw-dot.wait{background:var(--warn)}
.sw-bar{height:5px;border-radius:3px;background:var(--pn2);overflow:hidden;width:120px;flex:none}.sw-bar b{display:block;height:100%;background:var(--ok)}
.sw-thread{cursor:pointer;margin-bottom:6px;padding:7px 12px}.sw-thread.compact .sw-row{min-height:22px}.sw-thread:hover{border-color:#4a4332}
.sw-chev{color:var(--mu);transition:transform .15s}.sw-chev.open{transform:rotate(90deg)}
.sw-av{width:34px;height:34px;object-fit:contain;border-radius:9px;background:var(--pn2);border:1px solid var(--ln);padding:2px;flex:none}
.sw-av.lg{width:52px;height:52px;border-radius:13px;padding:4px}.sw-av.sm{width:24px;height:24px;border-radius:7px;padding:1px}
.sw-av.click{cursor:pointer}.sw-av.click:hover{border-color:var(--acc)}
.sw-chips{display:flex;flex-wrap:wrap;gap:8px;margin-top:8px}
.sw-chip{display:inline-flex;align-items:center;gap:6px;font:inherit;font-size:12px;border-radius:999px;border:1px solid var(--ln);background:var(--pn);color:var(--mu);padding:3px 10px 3px 4px;cursor:pointer}
.sw-chip:hover{border-color:#4a4332;color:var(--tx)}.sw-chip.on{border-color:var(--acc);color:var(--tx);background:#2a2519}
.sw-chip .sw-av{width:22px;height:22px;border-radius:50%;padding:1px}.sw-chip .c{font-size:11px;color:var(--mu)}
.sw-tools{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:10px}
.sw-tools input,.sw-tools select{font:inherit;font-size:12px;background:var(--pn);color:var(--tx);border:1px solid var(--ln);border-radius:8px;padding:5px 9px}
.sw-tools input[type=search]{min-width:200px}
.sw-pop{position:absolute;z-index:6;background:var(--pn2);border:1px solid var(--ln);border-radius:10px;padding:10px;margin-top:4px;display:flex;flex-direction:column;gap:6px;min-width:160px}
.sw-pop label{display:flex;gap:8px;align-items:center;font-size:12px;cursor:pointer}
.sw-post{display:flex;gap:10px;padding:10px 0;border-bottom:1px solid #1f222d}
.sw-post .hd{display:flex;gap:8px;align-items:baseline;flex-wrap:wrap}
.sw-post .who{font-weight:600}.sw-post .meta{color:var(--mu);font-size:11px}
.sw-tag{font-size:11px;padding:0 7px;border-radius:6px;background:var(--pn2);color:var(--mu)}
.sw-tag.ok{color:var(--ok)}.sw-tag.bad{color:var(--bad)}.sw-tag.acc{color:var(--acc)}.sw-tag.warn{color:var(--warn)}
.sw-md{margin-top:3px;overflow-wrap:anywhere}.sw-md p{margin:0 0 6px}.sw-md ul{margin:0 0 6px;padding-left:18px}
.sw-md code{font-family:ui-monospace,Menlo,monospace;font-size:12px;background:var(--pn2);border:1px solid var(--ln);border-radius:5px;padding:0 5px}
.sw-md.clamp{max-height:7.4em;overflow:hidden;-webkit-mask-image:linear-gradient(#000 60%,transparent);mask-image:linear-gradient(#000 60%,transparent)}
.sw-more{font:inherit;font-size:11px;background:none;border:0;color:var(--acc);cursor:pointer;padding:0}
.sw-empty{color:var(--mu);font-size:12px;padding:10px 0}
.sw-warn{color:var(--warn);font-size:12px}
.sw-play{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:12px}
.sw-play input[type=range]{flex:1;min-width:160px;accent-color:var(--acc)}
.sw-play select{font:inherit;font-size:12px;background:var(--pn);color:var(--tx);border:1px solid var(--ln);border-radius:8px;padding:4px 8px}
.sw-seg{display:inline-flex;border:1px solid var(--ln);border-radius:8px;overflow:hidden}.sw-seg button{font:inherit;font-size:12px;background:var(--pn);color:var(--mu);border:0;padding:4px 12px;cursor:pointer}.sw-seg button.on{background:#2a2519;color:var(--tx)}
.sw-gsvg{width:100%;height:auto;background:var(--pn);border:1px solid var(--ln);border-radius:12px}
.sw-gsvg{max-height:70vh;display:block;margin:0 auto}
.sw-staff{width:100%;height:auto;margin-top:6px;background:var(--pn);border:1px solid var(--ln);border-radius:12px;display:block}
.sw-gsvg{background:#12141c}
.sw-stagewrap{position:relative}
.sw-par1{transform:translate(calc(var(--px,0)*-3px),calc(var(--py,0)*-2px));transition:transform .3s ease-out}
.sw-par2{transform:translate(calc(var(--px,0)*-6px),calc(var(--py,0)*-4px));transition:transform .3s ease-out}
.sw-par3{transform:translate(calc(var(--px,0)*1.5px),calc(var(--py,0)*1px));transition:transform .3s ease-out}
.sw-prog{transition:stroke-dashoffset .7s cubic-bezier(.22,.8,.3,1),stroke .3s}
.sw-ring-run{animation:sw-breathe 2.4s ease-in-out infinite;transform-box:fill-box;transform-origin:center}
@keyframes sw-breathe{0%,100%{opacity:.75;transform:rotate(-90deg) scale(1)}50%{opacity:1;transform:rotate(-90deg) scale(1.06)}}
.sw-ring-wait{animation:sw-waitpulse 3.6s ease-in-out infinite}
@keyframes sw-waitpulse{0%,100%{opacity:.45}50%{opacity:1}}
g.sw-ring-err{animation:sw-shake 3s ease-in-out infinite}
@keyframes sw-shake{0%,22%,100%{transform:translateX(0)}3%{transform:translateX(-1.6px)}7%{transform:translateX(1.6px)}11%{transform:translateX(-1.2px)}15%{transform:translateX(1.2px)}19%{transform:translateX(-.6px)}}
.sw-spark{transform-box:fill-box;transform-origin:center;animation:sw-sparkle .9s ease-out both}
@keyframes sw-sparkle{0%{opacity:0}25%{opacity:1}100%{opacity:0}}
.sw-flash{transform-box:fill-box;transform-origin:center;animation:sw-flash .7s ease-out both}
@keyframes sw-flash{0%{opacity:0;transform:scale(1)}18%{opacity:.8}100%{opacity:0;transform:scale(1.6)}}
.sw-beam{transition:opacity .5s ease}
.sw-dust{opacity:0;animation:sw-dust var(--dur,8s) linear var(--del,0s) infinite}
@keyframes sw-dust{0%{opacity:0;transform:translate(0,0)}15%{opacity:.55}85%{opacity:.35}100%{opacity:0;transform:translate(var(--dx,6px),-70px)}}
.sw-keylight{animation:sw-keyb 7s ease-in-out infinite}
@keyframes sw-keyb{0%,100%{opacity:.85}50%{opacity:1}}
.sw-sweep{animation:sw-sweep 9s ease-in-out var(--del,0s) infinite;opacity:0}
@keyframes sw-sweep{0%,70%{transform:translateX(-14px) rotate(0);opacity:0}78%{opacity:.7}90%{opacity:0}100%{transform:translateX(16px);opacity:0}}
.sw-paused *{animation-play-state:paused!important}
.sw-seat{outline:none}.sw-focus{opacity:0}.sw-seat:focus-visible .sw-focus{opacity:1}
.sw-tip{position:absolute;z-index:4;pointer-events:none;width:230px;background:#1b1e29;border:1px solid #3a3f4f;border-radius:10px;padding:9px 11px;box-shadow:0 8px 22px rgba(0,0,0,.45);transform:translate(-50%,-100%) translateY(-6px);font-size:12px;line-height:17px;animation:sw-tipin .16s ease-out}
.sw-tip.below{transform:translate(-50%,0) translateY(28px)}
.sw-tip .nm{font-weight:600;color:var(--tx)}.sw-tip .rl{color:var(--mu)}
@keyframes sw-tipin{from{opacity:0}to{opacity:1}}
@media (prefers-reduced-motion:reduce){.sw-par1,.sw-par2,.sw-par3,.sw-prog,.sw-beam{transition:none!important}.sw-ring-run,.sw-ring-wait,g.sw-ring-err,.sw-keylight,.sw-sweep,.sw-tip{animation:none!important}.sw-dust,.sw-flash,.sw-spark{display:none}}
.sw-legend{display:flex;gap:16px;flex-wrap:wrap;margin-top:8px;font-size:12px;color:var(--mu)}
.sw-legend span{display:inline-flex;align-items:center;gap:6px}
.sw-legend i{width:14px;height:14px;border-radius:50%;display:inline-block;border:2px solid}
.sw-side-scroll{box-sizing:border-box;height:100%;overflow:auto;background:#12141c}
.sw-root.sw-host-side{padding-bottom:28px;min-height:100%}
.sw-compact .sw-body{max-width:none}
.sw-compact .sw-gsvg{max-width:560px}
.sw-compact .sw-staff{max-width:560px}
.sw-compact .sw-play input[type=range]{min-width:120px;flex-basis:100%;order:9}
.sw-narrow .sw-top{padding:10px 12px 0}
.sw-narrow .sw-body{padding:10px 12px}
.sw-narrow .sw-title{flex-wrap:wrap;gap:6px 10px}
.sw-narrow .sw-title h1{font-size:15px;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sw-narrow .sw-tabs{overflow-x:auto;scrollbar-width:none;gap:0;margin:0 -12px;padding:0 6px}
.sw-narrow .sw-tabs::-webkit-scrollbar{display:none}
.sw-narrow .sw-tab{padding:7px 9px;flex:none;white-space:nowrap}
.sw-narrow .sw-card{padding:9px 11px}
.sw-narrow .sw-row{flex-wrap:wrap}
.sw-narrow .sw-bar{width:56px}
.sw-narrow .sw-tools{gap:6px}
.sw-narrow .sw-tools input[type=search]{min-width:0;flex:1 1 120px}
.sw-narrow .sw-tools select{max-width:100%}
.sw-narrow .sw-play{gap:6px}
.sw-narrow .sw-play .sw-sub{flex-basis:100%}
.sw-narrow .sw-legend{gap:6px 12px}
.sw-narrow .sw-post{gap:8px}
.sw-narrow .sw-md{overflow-wrap:anywhere}
.sw-narrow .sw-tip{width:200px}

`
      document.head.appendChild(tag)
    }

    // ---------------------------------------------------------------- data
    class Unauthorized extends Error {}
    async function api(path, init) {
      const r = await fetch(B + path, { credentials: 'same-origin', ...(init || {}) })
      if (r.status === 401 || r.status === 403) throw new Unauthorized(String(r.status))
      return r.json()
    }
    const q = (actor) => '?actor=' + encodeURIComponent(actor)

    // One store per session: the tab and the right-sidebar page showing the same session share ONE fetch loop and ONE
    // event stream, so an approval made in either is visible in both at once (refresh() notifies every subscriber).
    const stores = new Map()
    const POLL_FALLBACK_MS = 30000
    const SSE_DEBOUNCE_MS = 150
    const SSE_EVENTS = ['task', 'milestone', 'approval', 'team', 'identity', 'monitor', 'graph']
    function swarmStore(sessionId) {
      let st = stores.get(sessionId)
      if (st) return st
      st = { state: { phase: 'loading' }, subs: new Set(), stopped: true, timer: 0, es: null, esActor: null, esTimer: 0, seq: 0, inFlight: false, pending: false }
      st.set = (state) => { st.state = state; st.subs.forEach((f) => f()) }
      st.closeEs = () => {
        clearTimeout(st.esTimer); st.esTimer = 0
        if (st.es) { try { st.es.close() } catch { /* ignore */ } st.es = null }
        st.esActor = null
      }
      st.scheduleRefresh = () => {
        if (st.stopped || st.esTimer) return
        st.esTimer = setTimeout(() => { st.esTimer = 0; if (!st.stopped) st.refresh() }, SSE_DEBOUNCE_MS)
      }
      st.connectEs = (actor) => {
        if (st.stopped || !actor || st.esActor === actor) return
        st.closeEs()
        st.esActor = actor
        try {
          st.es = new EventSource(B + '/events' + q(actor))
          for (const k of SSE_EVENTS) st.es.addEventListener(k, st.scheduleRefresh)
        } catch {
          st.es = null; st.esActor = null
        }
      }
      st.refresh = async () => {
        if (st.stopped) return
        if (st.inFlight) { st.pending = true; return }
        st.inFlight = true
        const seq = ++st.seq
        try {
          const sb = await api('/api/session-board?sessionId=' + encodeURIComponent(sessionId))
          if (st.stopped || seq !== st.seq) return
          if (sb.kind === 'none') { st.closeEs(); st.set({ phase: 'none' }); return }
          const actor = sb.actor
          st.connectEs(actor)
          let teams = sb.teams
          let tasks = sb.tasks
          let approvals = sb.approvals
          let drafts = sb.drafts
          if (!Array.isArray(teams) || !Array.isArray(tasks) || !Array.isArray(approvals) || !Array.isArray(drafts)) {
            const [t1, t2, a1, d1] = await Promise.all([api('/api/teams' + q(actor)), api('/api/tasks' + q(actor)), api('/api/approvals' + q(actor)), api('/api/requests' + q(actor))])
            if (st.stopped || seq !== st.seq) return
            teams = t1.items || []; tasks = t2.items || []; approvals = a1.items || []; drafts = d1.items || []
          }
          st.set({ phase: 'ready', sb, actor, sessionId, teams, tasks, approvals, drafts })
        } catch (error) {
          if (!st.stopped && seq === st.seq) st.set(error instanceof Unauthorized ? { phase: 'unauth' } : { phase: 'error', message: String(error) })
        } finally {
          st.inFlight = false
          if (st.pending && !st.stopped) { st.pending = false; st.refresh() }
        }
      }
      st.start = () => {
        st.stopped = false; st.refresh()
        st.timer = setInterval(st.refresh, POLL_FALLBACK_MS)
      }
      st.stop = () => { st.stopped = true; clearInterval(st.timer); st.closeEs(); stores.delete(sessionId) }
      stores.set(sessionId, st)
      return st
    }
    function useSwarm(sessionId) {
      const [, force] = useState(0)
      const st = swarmStore(sessionId)
      useEffect(() => {
        const cur = swarmStore(sessionId)
        const f = () => force((n) => n + 1)
        cur.subs.add(f)
        if (cur.subs.size === 1) cur.start(); else f()
        return () => { cur.subs.delete(f); if (!cur.subs.size) cur.stop() }
      }, [sessionId])
      return { state: st.state, refresh: st.refresh }
    }

    // ---------------------------------------------------------------- derived model
    const avUrl = (id) => B + '/ui/avatars/' + encodeURIComponent(id || 'violin')
    const clip = (s, n) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s }
    const hhmmss = (iso) => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleTimeString(curLang() === 'zh' ? 'zh-CN' : 'en-GB', { hour12: false }) }
    const dur = (ms) => { const s = Math.max(0, Math.round(ms / 1000)); return s >= 60 ? T('dur.ms', { m: Math.floor(s / 60), s: s % 60 }) : T('dur.s', { s }) }
    const mkey = (team, role) => 'm:' + team + '/' + role

    function derive(state) {
      const { sb, teams, tasks, sessionId } = state
      const posts = sb.posts || []
      const people = new Map()
      people.set('user', { key: 'user', name: T('you'), role: T('role.user'), avatar: null })
      people.set('dispatcher', { key: 'dispatcher', name: T('dispatcher'), role: T('role.dispatcher'), avatar: 'baton', model: sb.dispatcherModel || '', session: sb.dispatcherSessionId, dispatcher: true })
      people.set('monitor', { key: 'monitor', name: T('monitor'), role: T('role.monitor'), avatar: null })
      const latestTask = (team, role) => {
        const mine = tasks.filter((t) => t.teamId === team.id && t.role === role && t.workerSessionId)
        mine.sort((a, b) => String(b.startedAt || b.updatedAt || '').localeCompare(String(a.startedAt || a.updatedAt || '')))
        return mine.find((t) => t.status === 'running') || mine[0] || null
      }
      const members = []
      for (const team of teams) for (const m of team.members || []) {
        const lm = team.load?.members?.[m.role] || {}
        const lt = latestTask(team, m.role)
        const p = { key: mkey(team.id, m.role), name: m.role, role: m.description || '', avatar: m.avatar || (m.kind === 'verifier' ? 'tuning-fork' : 'violin'), model: (m.provider ? m.provider + '/' : '') + (m.model || ''), mode: m.mode, writeGlobs: m.writeGlobs, lifecycle: m.lifecycle, verifier: m.kind === 'verifier', team: team.id, running: lm.running || 0, queued: lm.queued || 0, session: lm.sessionId || lt?.workerSessionId || null }
        members.push(p); people.set(p.key, p)
      }
      const latestBy = new Map()
      const counts = new Map()
      for (const p of posts) { latestBy.set(p.from, p); counts.set(p.from, (counts.get(p.from) || 0) + 1) }
      const byId = new Map(tasks.map((t) => [t.id, t]))
      const verifyOf = new Map() // writer task id -> verify tasks
      for (const t of tasks) if (t.kind === 'verify' && t.verifiesTaskId) { const l = verifyOf.get(t.verifiesTaskId) || []; l.push(t); verifyOf.set(t.verifiesTaskId, l) }
      const sorted = tasks.slice().sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')))
      const keyOf = (t) => mkey(t.teamId, t.role)
      const threads = []
      for (const t of sorted) {
        const isV = t.kind === 'verify'
        const writer = isV ? byId.get(t.verifiesTaskId) : null
        const vts = isV ? [] : (verifyOf.get(t.id) || [])
        threads.push({
          id: t.id, kind: isV ? 'verify' : 'work', task: t,
          title: isV ? T('verify.title', { role: writer?.role || '?', n: t.round || 1 }) : clip(t.goal || t.id, 56),
          desc: isV ? clip(writer?.goal || '', 80) : clip(t.brief?.done ? T('done.criteria', { x: t.brief.done }) : (t.prompt || ''), 90),
          members: isV ? [keyOf(t), writer ? keyOf(writer) : null].filter(Boolean) : [keyOf(t), ...new Set(vts.map(keyOf))],
          writerId: writer?.id || null, hasVerify: !isV && (vts.length > 0 || (t.verification && t.verification.status && t.verification.status !== 'skipped')),
          session: t.workerSessionId || null,
        })
      }
      const hereKey = state.sb.kind === 'member' ? mkey(state.sb.teamId || state.sb.task?.teamId || '', state.sb.role || '') : null
      return { people, members, posts, threads, latestBy, counts, byId, hereKey, sessionId }
    }

    // thread progress at a cursor (number of posts shown): steps = 派单 / 汇报 / 验收
    function replay(model, cursor) {
      const { posts, threads, byId } = model
      const st = new Map(threads.map((t) => [t.id, { dispatched: false, reported: false, verified: false, vDone: false, fail: false }]))
      const waiting = new Map() // member key -> thread id it is working on / being waited on
      let last = null
      for (let i = 0; i < Math.min(cursor, posts.length); i += 1) {
        const p = posts[i]; last = p
        const s = p.thread ? st.get(p.thread) : null
        const t = p.thread ? byId.get(p.thread) : null
        if (p.kind === 'dispatch' && s) { s.dispatched = true; waiting.set(p.to[0], p.thread) }
        else if (p.kind === 'report' && s && t) {
          if (t.kind === 'verify') {
            s.dispatched = true; s.reported = true; s.vDone = true; waiting.delete(p.from)
            const w = st.get(t.verifiesTaskId)
            if (w) { if (p.tag === '通过') { w.verified = true; w.fail = false } else if (p.tag === '未通过') w.fail = true }
          } else { s.reported = true; if (/失败|受阻/.test(p.tag)) s.fail = true; waiting.delete(p.from) }
        } else if ((p.kind === 'verify' || p.kind === 'resubmit') && s) { waiting.set(p.to[0], p.thread) }
        else if (p.kind === 'failed' && s) { s.fail = true }
      }
      const prog = new Map()
      for (const th of threads) {
        const s = st.get(th.id)
        if (th.kind === 'verify') prog.set(th.id, { k: s.vDone ? 1 : 0, n: 1 })
        else { const n = th.hasVerify ? 3 : 2; prog.set(th.id, { k: (s.dispatched ? 1 : 0) + (s.reported ? 1 : 0) + (th.hasVerify ? (s.verified ? 1 : 0) : 0) + (!th.hasVerify && s.reported ? 0 : 0), n }) }
      }
      return { st, prog, waiting, last }
    }

    // ---------------------------------------------------------------- small views
    function Avatar({ person, busy, size, onClick }) {
      const id = person && person.avatar
      const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
      const [hover, setHover] = useState(false)
      const [fails, setFails] = useState(0) // 0: animated webp is fine, 1: webp failed -> gif (dark board only), 2: static png only
      const cls = 'sw-av' + (size ? ' ' + size : '') + (onClick ? ' click' : '')
      if (!id) {
        return h('span', { className: cls, onClick, style: { display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: size === 'lg' ? 22 : 14, color: 'var(--mu)' } }, person && person.key === 'user' ? T('you') : '◎')
      }
      const base = avUrl(id)
      const play = !reduce && fails < 2 && (busy || hover)
      return h('img', { className: cls, alt: '', src: play ? base + (fails === 0 ? '.webp' : '.gif') : base, onError: () => setFails((n) => n + 1), onClick, onMouseEnter: () => setHover(true), onMouseLeave: () => setHover(false) })
    }

    function inlineMd(s, k) {
      const out = []
      s.split(/(`[^`]+`|\*\*[^*]+\*\*)/).forEach((part, i) => {
        if (!part) return
        if (part.startsWith('`') && part.endsWith('`') && part.length > 2) out.push(h('code', { key: k + '-' + i }, part.slice(1, -1)))
        else if (part.startsWith('**') && part.endsWith('**') && part.length > 4) out.push(h('strong', { key: k + '-' + i }, part.slice(2, -2)))
        else out.push(part)
      })
      return out
    }
    function Md({ text, clampAt }) {
      const [open, setOpen] = useState(false)
      const lines = String(text || '').split('\n')
      const blocks = []
      let list = null
      lines.forEach((ln, i) => {
        if (/^\s*[-*] /.test(ln)) { if (!list) { list = []; blocks.push({ ul: list }) } list.push(ln.replace(/^\s*[-*] /, '')); return }
        list = null
        if (ln.trim() === '') return
        blocks.push({ p: ln })
      })
      const long = String(text || '').length > (clampAt || 280) || lines.length > 6
      const body = blocks.map((b, i) => b.ul ? h('ul', { key: i }, b.ul.map((x, j) => h('li', { key: j }, inlineMd(x, i + '-' + j)))) : h('p', { key: i }, inlineMd(b.p, i)))
      return h('div', null, h('div', { className: 'sw-md' + (long && !open ? ' clamp' : '') }, body), long && h('button', { type: 'button', className: 'sw-more', onClick: () => setOpen(!open) }, open ? T('less') : T('more')))
    }

    const statusText = (t) => (DICT.zh['st.' + t] ? T('st.' + t) : t)
    const dotOf = (t) => (t === 'running' || t === 'verifying' ? 'run' : t === 'succeeded' ? 'ok' : t === 'failed' || t === 'needs-takeover' ? 'bad' : t === 'queued' ? 'wait' : '')

    // ---------------------------------------------------------------- 总览
    function Overview({ model, state, go, filter, setFilter, live }) {
      const { threads, members, people, latestBy } = model
      const [openThreads, setOpenThreads] = useState({})
      const [tasksOpen, setTasksOpen] = useState(false)
      const [allThreads, setAllThreads] = useState(false)
      const goal = state.sb.goal
      const work = threads.filter((t) => t.kind === 'work')
      const rp = live
      const doneWork = work.filter((t) => { const p = rp.prog.get(t.id); return p && p.k >= p.n && !rp.st.get(t.id).fail })
      const shown = threads.filter((t) => !filter || t.members.includes(filter))
      const disp = people.get('dispatcher')
      const lastDisp = latestBy.get('dispatcher')
      const running = threads.some((t) => ['running', 'queued', 'verifying'].includes(t.task.status))
      return h('div', null,
        state.approvals.length > 0 && h('div', { className: 'sw-card', 'data-sw': 'approvals', style: { borderColor: 'var(--warn)', marginBottom: 12 } },
          h('div', { className: 'sw-h', style: { margin: '0 0 6px' } }, T('ov.approvals', { n: state.approvals.length })),
          state.approvals.map((a) => h('div', { key: a.id, className: 'sw-row', 'data-approval': a.id, style: { marginBottom: 8, alignItems: 'flex-start' } },
            h('div', { className: 'sw-grow' },
              h('div', { className: 'sw-row', style: { gap: 6, flexWrap: 'wrap' } },
                h('b', null, a.toolName || 'tool'),
                a.role && h('span', { className: 'sw-tag warn' }, T('ov.ap.member', { role: a.role })),
                a.taskId && h('span', { className: 'sw-tag' }, a.taskId)),
              a.command && h('div', null, h('code', { className: 'sw-cmd', 'data-approval-cmd': a.id }, a.command)),
              a.reason && a.reason !== a.command && h('div', { className: 'sw-sub', style: { marginTop: 2 } }, clip(a.reason, 220))),
            h('button', { type: 'button', className: 'sw-btn go', onClick: () => go.decide(a.id, true) }, T('ov.approve')),
            h('button', { type: 'button', className: 'sw-btn rej', onClick: () => go.decide(a.id, false) }, T('ov.reject'))))),
        (state.drafts || []).length > 0 && h('div', { className: 'sw-card', 'data-sw': 'drafts', style: { borderColor: 'var(--warn)', marginBottom: 12 } },
          h('div', { className: 'sw-h', style: { margin: '0 0 6px' } }, T('ov.drafts', { n: state.drafts.length })),
          state.drafts.map((d) => {
            const sep = curLang() === 'zh' ? '、' : ', '
            const kind = d.kind || 'team'
            let title = T('ov.req.other', { name: d.summary || d.id })
            let confirmLabel = T('ov.confirm.generic')
            let confirmCls = 'sw-btn go'
            const details = []
            if (kind === 'team') {
              title = T('ov.newteam', { name: d.team?.name || d.id })
              confirmLabel = T('ov.confirm')
              const ms = ((d.team?.members) || []).map((m) => m.role + ' (' + (MODE[m.mode] || m.mode) + (m.clamped ? T('ov.clamped') : '') + ')').join(sep)
              if (ms) details.push({ inline: ms })
              if (d.team?.description) details.push({ line: clip(d.team.description, 160) })
              if (d.notes && d.notes.length) details.push({ line: clip(d.notes.join(' · '), 180) })
            } else if (kind === 'delete_team') {
              title = T('ov.delteam', { name: d.teamName || d.teamId || d.id })
              confirmLabel = T('ov.confirm.delete')
              confirmCls = 'sw-btn danger'
              if (d.reason) details.push({ line: T('ov.req.reason', { x: clip(d.reason, 180) }) })
            } else if (kind === 'risky_task') {
              title = T('ov.riskytask', { name: clip(d.input?.goal || d.summary || d.id, 90) })
              confirmLabel = T('ov.confirm.risky')
              confirmCls = 'sw-btn danger'
              const tgt = [d.input?.team, d.input?.role ? '@' + d.input.role : ''].filter(Boolean).join(' / ')
              if (tgt) details.push({ line: T('ov.req.target', { x: tgt }) })
              const rs = (d.reasons || []).map((r) => (typeof r === 'string' ? r : (r.label || r.id || '') + (r.match ? ' (' + r.match + ')' : ''))).filter(Boolean).join(sep)
              if (rs) details.push({ line: T('ov.req.reasons', { x: clip(rs, 200) }) })
            } else if (kind === 'member_change') {
              title = T('ov.memberchg', { name: d.teamName || d.teamId || d.id })
              confirmLabel = T('ov.confirm.change')
              const adds = (d.add || []).map((m) => m.role + ' (' + (MODE[m.mode] || m.mode) + (m.clamped ? T('ov.clamped') : '') + ')').join(sep)
              if (adds) details.push({ line: T('ov.req.add', { x: adds }) })
              const mds = (d.modes || []).map((m) => m.role + ': ' + (MODE[m.from] || m.from) + ' → ' + (MODE[m.mode] || m.mode) + (m.writeGlobs && m.writeGlobs.length ? ' [' + m.writeGlobs.join(', ') + ']' : '')).join(sep)
              if (mds) details.push({ line: T('ov.req.modes', { x: mds }) })
              if (d.verify) details.push({ line: T('ov.req.verify', { x: d.verify.policy + (d.verify.role ? ' (@' + d.verify.role + ')' : '') + (d.verify.maxRounds ? ' ×' + d.verify.maxRounds : '') }) })
              if (d.reason) details.push({ line: T('ov.req.reason', { x: clip(d.reason, 180) }) })
            } else if (d.reason) {
              details.push({ line: T('ov.req.reason', { x: clip(d.reason, 180) }) })
            }
            const inlineInfo = details.find((x) => x.inline)
            const lines = details.filter((x) => x.line)
            return h('div', { key: d.id, className: 'sw-row', 'data-draft': d.id, 'data-draft-kind': kind, style: { marginBottom: 8, alignItems: 'flex-start' } },
              h('span', { className: 'sw-grow' },
                h('b', null, title),
                inlineInfo && ' ',
                inlineInfo && h('span', { className: 'sw-sub' }, inlineInfo.inline),
                lines.map((it, idx) => h('div', { key: idx, className: 'sw-sub' }, it.line))),
              h('button', { type: 'button', className: confirmCls, 'data-confirm-draft': d.id, onClick: () => go.draft(d.id, true) }, confirmLabel),
              h('button', { type: 'button', className: 'sw-btn rej', onClick: () => go.draft(d.id, false) }, T('ov.discard')))
          })),
        h('div', { className: 'sw-h', style: { marginTop: 0 } }, T('ov.goal')),
        h('div', { className: 'sw-card sw-goal', 'data-sw': 'goal' },
          goal ? h('div', null, h('h2', null, goal.title), goal.text && goal.text !== goal.title && h('p', null, goal.text)) : h('p', { className: 'sw-sub' }, T('ov.nogoal'))),
        work.length > 0 && h('div', { className: 'sw-card', style: { marginTop: 8, cursor: 'pointer' }, onClick: () => setTasksOpen(!tasksOpen), 'data-sw': 'done-row' },
          h('div', { className: 'sw-row' }, h('span', { className: 'sw-chev' + (tasksOpen ? ' open' : '') }, '▸'), h('b', null, T('ov.tasksdone', { a: doneWork.length, b: work.length })),
            h('span', { className: 'sw-bar' }, h('b', { style: { width: (work.length ? 100 * doneWork.length / work.length : 0) + '%' } }))),
          tasksOpen && h('div', { style: { marginTop: 8 } }, work.map((t) => { const p = rp.prog.get(t.id); const done = p.k >= p.n; return h('div', { key: t.id, className: 'sw-row sw-sub', style: { padding: '2px 0' } }, h('span', { className: 'sw-dot ' + (done ? 'ok' : dotOf(t.task.status)) }), t.title, ' · ', people.get(t.members[0])?.name || '') }))),
        h('div', { className: 'sw-h' }, T('ov.threads', { n: shown.length })),
        shown.length === 0 && h('div', { className: 'sw-empty' }, filter ? T('ov.nothreads.member') : T('ov.nothreads')),
        (allThreads || shown.length <= 4 ? shown : shown.slice(0, 3)).map((t) => {
          const p = rp.prog.get(t.id) || { k: 0, n: 1 }
          const done = p.k >= p.n && !rp.st.get(t.id).fail
          const open = !!openThreads[t.id]
          const st = rp.st.get(t.id)
          const label = st.fail ? T('ov.notpassed') : done ? T('ov.done') : statusText(t.task.status)
          const owner = people.get(t.members[0])
          return h('div', { key: t.id, className: 'sw-card sw-thread' + (open ? '' : ' compact'), 'data-thread': t.id, onClick: () => setOpenThreads({ ...openThreads, [t.id]: !open }) },
            h('div', { className: 'sw-row' },
              h('span', { className: 'sw-dot ' + (st.fail ? 'bad' : done ? 'ok' : dotOf(t.task.status)) }),
              h('b', { className: 'sw-grow' }, t.title),
              h('span', { className: 'sw-sub' }, label),
              h('span', { className: 'sw-bar' }, h('b', { style: { width: (100 * p.k / p.n) + '%' } })),
              h('span', { className: 'sw-sub' }, p.k + '/' + p.n),
              h('span', { className: 'sw-chev' + (open ? ' open' : '') }, '▸')),
            open && h('div', { className: 'sw-sub', style: { marginTop: 3 } }, t.desc),
            open && h('div', { style: { marginTop: 8 } },
              h('div', { className: 'sw-row' }, h(Avatar, { person: owner, size: 'sm' }), h('span', null, '@' + (owner?.name || '')), t.members.slice(1).map((k) => h('span', { key: k, className: 'sw-sub' }, '· @' + (people.get(k)?.name || ''))),
                h('span', { className: 'sw-grow' }),
                h('button', { type: 'button', className: 'sw-btn go', disabled: !t.session || t.session === state.sessionId, onClick: (e) => { e.stopPropagation(); go.open(t.session) } }, t.session === state.sessionId ? T('ov.current') : T('ov.open'))),
              t.task.lastSummary && h('div', { className: 'sw-sub', style: { marginTop: 6 } }, t.task.lastSummary),
              t.task.verification?.status && h('div', { className: 'sw-sub' }, VST[t.task.verification.status] || t.task.verification.status),
              (() => {
                const tk = t.task
                if (tk.kind === 'verify' || tk.status !== 'succeeded' || ['verifying', 'fixing', 'passed'].includes(tk.verification?.status)) return null
                const team = state.teams.find((x) => x.id === tk.teamId)
                const cands = ((tk.verification?.candidates || []).length ? tk.verification.candidates.map((c) => ({ teamId: c.teamId, role: c.role, kind: c.kind })) : ((team?.members) || []).filter((m) => m.mode === 'readonly' && m.role !== tk.role).map((m) => ({ teamId: team.id, role: m.role, kind: m.kind })))
                if (!cands.length) return null
                const pick = cands.find((c) => c.kind === 'verifier') || cands[0]
                return h('div', { className: 'sw-row', style: { marginTop: 6 } }, h('span', { className: 'sw-sub' }, T('ov.unverified')), h('button', { type: 'button', className: 'sw-btn go', 'data-verify': tk.id, onClick: (e) => { e.stopPropagation(); go.verify(tk.id, pick.teamId, pick.role) } }, T('ov.verifyby', { role: pick.role })))
              })()))
        }),
        shown.length > 4 && h('button', { type: 'button', className: 'sw-btn', 'data-sw': 'threads-toggle', style: { marginBottom: 2 }, onClick: () => setAllThreads(!allThreads) }, allThreads ? T('less') : T('ov.showall', { n: shown.length })),
        h('div', { className: 'sw-h' }, T('ov.team')),
        h('div', { className: 'sw-card', 'data-sw': 'dispatcher-card' },
          h('div', { className: 'sw-row', style: { alignItems: 'flex-start' } },
            h(Avatar, { person: disp, size: 'lg', busy: running, onClick: disp.session ? () => go.open(disp.session) : undefined }),
            h('div', { className: 'sw-grow' },
              h('div', { className: 'sw-row' }, h('b', { style: { fontSize: 15 } }, '@' + T('dispatcher')), h('span', { className: 'sw-dot ' + (running ? 'run' : 'ok') }), h('span', { className: 'sw-sub' }, running ? T('ov.dispatching') : T('ov.standby')), disp.model && h('span', { className: 'sw-tag' }, disp.model)),
              h('div', { className: 'sw-sub', style: { marginTop: 4 } }, lastDisp ? '#' + lastDisp.n + ' · ' + clip(lastDisp.text.replace(/[*`]/g, ''), 160) : T('ov.silent')))),
          h('div', { className: 'sw-chips' },
            h('button', { type: 'button', className: 'sw-chip' + (!filter ? ' on' : ''), style: { paddingLeft: 10 }, onClick: () => setFilter('') }, T('ov.all')),
            members.map((m) => h('button', { key: m.key, type: 'button', 'data-chip': m.name, className: 'sw-chip' + (filter === m.key ? ' on' : ''), onClick: () => setFilter(filter === m.key ? '' : m.key) }, h(Avatar, { person: m, busy: m.running > 0 }), '@' + m.name)))))
    }

    // ---------------------------------------------------------------- 动态
    function Board({ model, state, go }) {
      const { posts, people, counts } = model
      const [qs, setQs] = useState('')
      const [from, setFrom] = useState('')
      const [to, setTo] = useState('')
      const [follow, setFollow] = useState(true)
      const [pop, setPop] = useState(false)
      const [tags, setTags] = useState({})
      const endRef = useRef(null)
      const allTags = useMemo(() => [...new Set(posts.map((p) => p.tag).filter(Boolean))], [posts])
      const off = (t) => tags[t] === false
      const view = posts.filter((p) => (!from || p.from === from) && (!to || p.to.includes(to)) && !off(p.tag || '') && (!qs || (p.text + ' ' + p.tag + ' ' + (people.get(p.from)?.name || '')).toLowerCase().includes(qs.toLowerCase())))
      useEffect(() => { if (follow && endRef.current && endRef.current.scrollIntoView) endRef.current.scrollIntoView({ block: 'end' }) }, [posts.length, follow])
      const sessionOf = (p) => { const t = p.taskId && model.byId.get(p.taskId); return p.from === 'dispatcher' || p.from === 'user' ? people.get('dispatcher').session : (t?.workerSessionId || people.get(p.from)?.session) }
      const keys = [...new Set(posts.flatMap((p) => [p.from, ...p.to]))]
      const sel = (val, set, label) => h('select', { value: val, onChange: (e) => set(e.target.value), 'aria-label': label }, h('option', { value: '' }, label), keys.map((k) => h('option', { key: k, value: k }, '@' + (people.get(k)?.name || k))))
      return h('div', null,
        h('div', { className: 'sw-tools' },
          h('input', { type: 'search', placeholder: T('bd.search'), value: qs, onChange: (e) => setQs(e.target.value) }),
          h('span', { style: { position: 'relative' } },
            h('button', { type: 'button', className: 'sw-btn' + (Object.values(tags).some((v) => v === false) ? ' on' : ''), onClick: () => setPop(!pop) }, T('bd.filter')),
            pop && h('div', { className: 'sw-pop' }, allTags.length === 0 ? h('span', { className: 'sw-sub' }, T('bd.notags')) : allTags.map((t) => h('label', { key: t }, h('input', { type: 'checkbox', checked: !off(t), onChange: () => setTags({ ...tags, [t]: off(t) }) }), '[' + tagLabel(t) + ']')))),
          sel(from, setFrom, T('bd.anysender')), sel(to, setTo, T('bd.anyrecipient')),
          h('button', { type: 'button', className: 'sw-btn' + (follow ? ' on' : ''), onClick: () => setFollow(!follow), 'aria-pressed': follow }, (follow ? '● ' : '○ ') + T('bd.follow'))),
        h('div', { className: 'sw-chips', style: { marginTop: 0, marginBottom: 6 } }, [...counts.entries()].map(([k, c]) => h('button', { key: k, type: 'button', className: 'sw-chip' + (from === k ? ' on' : ''), onClick: () => setFrom(from === k ? '' : k) }, h(Avatar, { person: people.get(k) }), '@' + (people.get(k)?.name || k), ' ', h('span', { className: 'c' }, c)))),
        view.length === 0 && h('div', { className: 'sw-empty' }, posts.length ? T('bd.nomatch') : T('bd.empty')),
        view.map((p) => { const sid = sessionOf(p); const who = people.get(p.from); return h('div', { key: p.n, className: 'sw-post', 'data-post': p.n },
          h(Avatar, { person: who, size: undefined, onClick: sid ? () => go.open(sid) : undefined }),
          h('div', { className: 'sw-grow' },
            h('div', { className: 'hd' }, h('span', { className: 'who' }, '@' + (who?.name || p.from)), h('span', { className: 'meta' }, '→ ' + p.to.map((k) => '@' + (people.get(k)?.name || k)).join(', ')), h('span', { className: 'meta' }, '#' + p.n + ' · ' + hhmmss(p.at)), p.tag && h('span', { className: 'sw-tag ' + (TAG_COLOR[p.tag] || '') }, '[' + tagLabel(p.tag) + ']')),
            h(Md, { text: srvText(p.text) }))) }),
        h('div', { ref: endRef }))
    }

    // ---------------------------------------------------------------- 成员
    function Members({ model, state, go }) {
      const { members, people, latestBy } = model
      const [qs, setQs] = useState('')
      const hit = (m) => !qs || (m.name + ' ' + m.role + ' ' + m.model).toLowerCase().includes(qs.toLowerCase())
      const disp = people.get('dispatcher')
      const line = (k) => { const p = latestBy.get(k); return p ? '#' + p.n + ' · ' + clip(p.text.replace(/[*`]/g, ''), 140) : T('ov.silent') }
      const card = (m, extra) => h('div', { key: m.key, className: 'sw-card' + (model.hereKey === m.key ? ' here' : ''), style: { marginBottom: 8 }, 'data-member': m.name },
        h('div', { className: 'sw-row', style: { alignItems: 'flex-start' } },
          h(Avatar, { person: m, busy: (m.running || 0) > 0, onClick: m.session ? () => go.open(m.session) : undefined }),
          h('div', { className: 'sw-grow' },
            h('div', { className: 'sw-row' }, h('b', null, '@' + m.name), model.hereKey === m.key && h('span', { className: 'sw-tag acc' }, T('mb.here')), m.verifier && h('span', { className: 'sw-tag' }, T('mb.verifier')), m.model && h('span', { className: 'sw-tag' }, m.model), extra),
            h('div', { className: 'sw-sub' }, m.role),
            m.mode && h('div', { className: 'sw-sub' }, (MODE[m.mode] || m.mode) + (m.writeGlobs && m.writeGlobs.length ? '(' + m.writeGlobs.join(',') + ')' : '') + ' · ' + (m.lifecycle === 'resident' ? T('mb.resident') : T('mb.temp')) + ' · ' + T('mb.load', { r: m.running, q: m.queued })),
            h('div', { className: 'sw-sub', style: { marginTop: 4 } }, line(m.key))),
          h('button', { type: 'button', className: 'sw-btn go', disabled: !m.session || m.session === state.sessionId, onClick: () => go.open(m.session) }, m.session === state.sessionId ? T('ov.current') : T('mb.chat'))))
      return h('div', null,
        h('div', { className: 'sw-tools' }, h('input', { type: 'search', placeholder: T('mb.search'), value: qs, onChange: (e) => setQs(e.target.value) })),
        hit(disp) && card({ ...disp, role: T('mb.dispatcher', { role: disp.role }), running: 0, queued: 0, mode: null }, null),
        h('div', { className: 'sw-h' }, T('mb.team', { n: members.filter(hit).length })),
        members.filter(hit).map((m) => card(m)))
    }

    // ---------------------------------------------------------------- 关系图
    function Graph({ model, state, go, cursor, setCursor, live, setLive }) {
      const { posts, threads, people } = model
      const [view, setView] = useState('stage')
      const [playing, setPlaying] = useState(false)
      const [pacing, setPacing] = useState('even')
      const [speed, setSpeed] = useState(1)
      const total = posts.length
      const cur = live ? total : Math.min(cursor, total)
      const rp = useMemo(() => replay(model, cur), [model, cur])
      useEffect(() => {
        if (!playing) return undefined
        if (cur >= total) { setPlaying(false); return undefined }
        const next = posts[cur]
        const gap = pacing === 'real' && next && posts[cur - 1] ? Math.min(2600, Math.max(250, (new Date(next.at) - new Date(posts[cur - 1].at)))) : 900
        const timer = setTimeout(() => { setLive(false); setCursor(cur + 1) }, gap / speed)
        return () => clearTimeout(timer)
      }, [playing, cur, total, pacing, speed])
      const span = total > 1 ? new Date(posts[total - 1].at) - new Date(posts[0].at) : 0
      const set = (n) => { setLive(false); setCursor(Math.max(0, Math.min(total, n))) }
      const bar = h('div', { className: 'sw-play', 'data-sw': 'playbar' },
        h('button', { type: 'button', className: 'sw-btn', title: T('g.start'), onClick: () => { setPlaying(false); set(0) } }, '⏮'),
        h('button', { type: 'button', className: 'sw-btn', title: T('g.prev'), onClick: () => { setPlaying(false); set(cur - 1) } }, '◀'),
        h('button', { type: 'button', className: 'sw-btn on', title: playing ? T('g.pause') : T('g.play'), onClick: () => { if (!playing && cur >= total) set(0); setPlaying(!playing) } }, playing ? '⏸' : '▶'),
        h('button', { type: 'button', className: 'sw-btn', title: T('g.next'), onClick: () => { setPlaying(false); set(cur + 1) } }, '▶|'),
        h('input', { type: 'range', min: 0, max: total, value: cur, onChange: (e) => { setPlaying(false); set(Number(e.target.value)) }, 'aria-label': T('g.progress') }),
        h('span', { className: 'sw-sub' }, T('g.summary', { cur, total, dur: dur(span) })),
        h('button', { type: 'button', className: 'sw-btn' + (live ? ' on' : ''), onClick: () => { setPlaying(false); setLive(true) } }, '● ' + T('g.live')),
        h('span', { className: 'sw-seg' }, h('button', { type: 'button', className: view === 'stage' ? 'on' : '', onClick: () => setView('stage') }, T('g.stage')), h('button', { type: 'button', className: view === 'mentions' ? 'on' : '', onClick: () => setView('mentions') }, T('g.mentions'))),
        h('select', { value: pacing, onChange: (e) => setPacing(e.target.value), 'aria-label': T('g.pacing') }, h('option', { value: 'even' }, T('g.even')), h('option', { value: 'real' }, T('g.real'))),
        h('select', { value: speed, onChange: (e) => setSpeed(Number(e.target.value)), 'aria-label': T('g.speed') }, [0.5, 1, 2, 4, 8].map((s) => h('option', { key: s, value: s }, s + '×'))))
      const lastPost = cur > 0 ? posts[cur - 1] : null
      const svg = view === 'stage' ? h(Stage, { model, rp, cur, lastPost, go, speed, sessionId: state.sessionId }) : h(Mentions, { model, cur, lastPost, go, sessionId: state.sessionId })
      return h('div', null, bar, svg,
        view === 'stage' && h(Staff, { posts, cur, total, onSeek: (n) => { setPlaying(false); set(n) }, real: pacing === 'real', people }),
        view === 'stage' && h('div', { className: 'sw-legend', 'data-sw': 'legend' },
          h('span', null, h('i', { style: { borderColor: 'var(--ok)' } }), T('lg.done')), h('span', null, h('i', { style: { borderColor: '#d98a5b', borderTopColor: 'transparent' } }), T('lg.running')), h('span', null, h('i', { style: { borderColor: '#d6cdb5', borderStyle: 'dashed' } }), T('lg.waiting')), h('span', null, h('i', { style: { borderColor: 'var(--bad)' } }), T('lg.error')), h('span', null, T('lg.msg')), h('span', null, T('lg.drag'))),
        lastPost && h('div', { className: 'sw-sub', style: { marginTop: 8 } }, '#' + lastPost.n + ' @' + (people.get(lastPost.from)?.name || lastPost.from) + ' → ' + lastPost.to.map((k) => '@' + (people.get(k)?.name || k)).join(', ') + (lastPost.tag ? ' [' + tagLabel(lastPost.tag) + ']' : '') + ' ' + clip(srvText(lastPost.text).replace(/[*`]/g, ''), 120)))
    }

    const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

    // drag any person around (positions are remembered per session + view in localStorage)
    function useDrag(storeKey) {
      const [off, setOff] = useState(() => { try { return JSON.parse(localStorage.getItem(storeKey) || '{}') || {} } catch { return {} } })
      const svgRef = useRef(null)
      const drag = useRef(null)
      const toSvg = (e) => {
        const svg = svgRef.current; if (!svg || !svg.getScreenCTM) return [e.clientX, e.clientY]
        const pt = svg.createSVGPoint(); pt.x = e.clientX; pt.y = e.clientY
        const p = pt.matrixTransform(svg.getScreenCTM().inverse()); return [p.x, p.y]
      }
      const save = (o) => { try { localStorage.setItem(storeKey, JSON.stringify(o)) } catch { /* ignore */ } }
      const bind = (key, onClick) => ({
        onPointerDown: (e) => { e.stopPropagation(); const [x, y] = toSvg(e); drag.current = { key, x, y, base: off[key] || [0, 0], moved: false }; try { e.currentTarget.setPointerCapture(e.pointerId) } catch { /* ignore */ } },
        onPointerMove: (e) => {
          const d = drag.current; if (!d || d.key !== key) return
          const [x, y] = toSvg(e); const dx = x - d.x; const dy = y - d.y
          if (!d.moved && Math.hypot(dx, dy) < 4) return
          d.moved = true; setOff((o) => ({ ...o, [key]: [d.base[0] + dx, d.base[1] + dy] }))
        },
        onPointerUp: (e) => {
          const d = drag.current; drag.current = null; try { e.currentTarget.releasePointerCapture(e.pointerId) } catch { /* ignore */ }
          if (!d) return
          if (d.moved) setOff((o) => { save(o); return o }); else if (onClick) onClick()
        },
      })
      return { off, svgRef, bind, reset: () => { setOff({}); save({}) } }
    }

    // glowing notes that fly along the curve between two people
    const curveOf = (a, b, lift) => {
      const mx = (a[0] + b[0]) / 2; const my = (a[1] + b[1]) / 2
      const cx = mx + (480 - mx) * 0.25; const cy = my - lift - Math.hypot(a[0] - b[0], a[1] - b[1]) * 0.12
      return [cx, cy]
    }
    const quad = (a, c, b, t) => [(1 - t) * (1 - t) * a[0] + 2 * (1 - t) * t * c[0] + t * t * b[0], (1 - t) * (1 - t) * a[1] + 2 * (1 - t) * t * c[1] + t * t * b[1]]

    // ---------------------------------------------------------------- stage palette (see docs/stage-design.md)
    const STG = { base: '#12141c', ink: '#ece8de', mu: '#9097a6', key: '#f1d9a0', ver: '#a8c8d8', bench: '#6b7183', done: '#86c79f', wait: '#d6cdb5', err: '#ee5d4a', idle: '#343848' }
    const ACCENTS = ['#d98a5b', '#8fbf9f', '#69aeb2', '#c7798a', '#b3b768']
    const TONES = [...ACCENTS, STG.ver, STG.bench, STG.err, STG.key] // gradient ids sw-b<i> (beam) / sw-p<i> (floor pool)
    const TONE_VER = 5; const TONE_BENCH = 6; const TONE_ERR = 7; const TONE_KEY = 8
    const TICK_COLOR = { ok: STG.done, bad: STG.err, acc: '#d9a95a', warn: '#e8894a' }
    const easeIO = (t) => 0.5 - 0.5 * Math.cos(Math.PI * t)
    const easeOut = (t) => 1 - Math.pow(1 - t, 3)
    const seeded = (n) => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x) }
    const hashStr = (s) => { let x = 0; for (let i = 0; i < s.length; i += 1) x = (x * 31 + s.charCodeAt(i)) | 0; return Math.abs(x) }

    const statusWord = (st) => T(st === 'running' ? 'lg.running' : st === 'waiting' ? 'lg.waiting' : st === 'done' ? 'lg.done' : st === 'error' ? 'lg.error' : 'lg.idle')

    // a note flying along the curve between two people: eased path, comet trail, arrival burst (staggered by `delay`)
    const TRAIL = 7
    function FlyingNote({ from, to, ctl, ms, color, still, delay }) {
      const head = useRef(null); const trail = useRef([]); const burst = useRef([])
      useEffect(() => {
        const el = head.current; if (!el) return undefined
        if (still) { const [x, y] = quad(from, ctl, to, 0.5); el.setAttribute('transform', 'translate(' + x + ',' + y + ')'); return undefined }
        let raf = 0; const t0 = performance.now() + (delay || 0); const BURST = 420
        const tick = (now) => {
          const lapse = now - t0
          if (lapse < 0) { raf = requestAnimationFrame(tick); return }
          const t = Math.min(1, lapse / ms); const [x, y] = quad(from, ctl, to, easeIO(t))
          const fade = t < 0.88 ? 1 : Math.max(0, (1 - t) / 0.12)
          el.setAttribute('transform', 'translate(' + x.toFixed(1) + ',' + y.toFixed(1) + ') rotate(' + (Math.sin(t * 9) * 12).toFixed(0) + ')')
          el.setAttribute('opacity', String(fade))
          for (let i = 0; i < TRAIL; i += 1) {
            const c = trail.current[i]; if (!c) continue
            const [tx, ty] = quad(from, ctl, to, easeIO(Math.max(0, t - (i + 1) * 0.045)))
            c.setAttribute('cx', tx.toFixed(1)); c.setAttribute('cy', ty.toFixed(1)); c.setAttribute('opacity', String(fade * (1 - i / TRAIL) * 0.55))
          }
          if (t < 1) { raf = requestAnimationFrame(tick); return }
          const p = Math.min(1, (lapse - ms) / BURST)
          burst.current.forEach((c, i) => { if (!c) return; const a = (i / 6) * Math.PI * 2 + 0.4; const rr = easeOut(p) * 17; c.setAttribute('cx', (to[0] + Math.cos(a) * rr).toFixed(1)); c.setAttribute('cy', (to[1] + Math.sin(a) * rr).toFixed(1)); c.setAttribute('r', (2.2 - p * 1.4).toFixed(2)); c.setAttribute('opacity', String((1 - p) * 0.9)) })
          for (const c of trail.current) if (c) c.setAttribute('opacity', '0')
          el.setAttribute('opacity', '0')
          if (p < 1) raf = requestAnimationFrame(tick)
        }
        raf = requestAnimationFrame(tick)
        return () => cancelAnimationFrame(raf)
      }, [from[0], from[1], to[0], to[1], ms, still, delay])
      return h('g', { 'data-note-group': '1', style: { pointerEvents: 'none' } },
        !still && Array.from({ length: TRAIL }, (_, i) => h('circle', { key: 't' + i, ref: (n) => { trail.current[i] = n }, r: 3.6 - i * 0.35, fill: color, opacity: 0, cx: from[0], cy: from[1] })),
        !still && Array.from({ length: 6 }, (_, i) => h('circle', { key: 'b' + i, ref: (n) => { burst.current[i] = n }, r: 2, fill: color, opacity: 0, cx: to[0], cy: to[1] })),
        h('text', { ref: head, 'data-note': '1', fontSize: 22, fill: color, textAnchor: 'middle', style: { filter: 'url(#sw-glow)' }, opacity: still ? 0.9 : 0 }, '♪'))
    }

    // one person on the stage: avatar disc, status ring (shape + motion + colour), music stand, name; hover/focus reports to the stage
    function Seat({ k, seatId, x, y, rad, labelOn, compact, status, label, avatar, tone, dim, just, arrive, bind, reduce, ariaStatus, onTip, onLeave, tipAt }) {
      const prev = useRef(status); const [spark, setSpark] = useState(0)
      useEffect(() => { if (prev.current !== 'done' && status === 'done' && !reduce) setSpark((n) => n + 1); prev.current = status }, [status])
      const rr = rad + 4; const circ = 2 * Math.PI * rr
      const col = status === 'running' ? tone : status === 'done' ? STG.done : status === 'waiting' ? STG.wait : status === 'error' ? STG.err : STG.idle
      const ringCls = 'sw-prog' + (!reduce && status === 'running' ? ' sw-ring-run' : !reduce && status === 'waiting' ? ' sw-ring-wait' : '')
      const clipId = 'sw-clip-' + k.replace(/[^a-z0-9]/gi, '_')
      const sx = x + rad * 0.66; const sy = y + rad * 0.52
      return h('g', { key: k, className: 'sw-seat', 'data-seat': seatId || k, 'data-status': status, tabIndex: 0, role: 'button', 'aria-label': label + ', ' + ariaStatus, style: { cursor: 'grab', touchAction: 'none', opacity: dim },
        onPointerEnter: () => onTip(k, tipAt[0], tipAt[1]), onPointerLeave: onLeave, onFocus: () => onTip(k, tipAt[0], tipAt[1]), onBlur: onLeave,
        ...bind, onPointerDown: (e) => { onLeave(); bind.onPointerDown(e) } },
        avatar && h('g', { style: { pointerEvents: 'none' }, opacity: 0.6 },
          h('path', { d: 'M' + sx + ',' + (sy + 8) + ' L' + sx + ',' + (sy + 17), stroke: '#4a4f60', strokeWidth: 1.2 }),
          h('rect', { x: sx - 8, y: sy - 4, width: 16, height: 11, rx: 1.5, fill: '#1d202b', stroke: '#444a5c', strokeWidth: 0.8, transform: 'rotate(-10 ' + sx + ' ' + sy + ')' }),
          [0, 1, 2].map((i) => h('line', { key: i, x1: sx - 6, x2: sx + 6, y1: sy - 1.2 + i * 2.6, y2: sy - 1.2 + i * 2.6, stroke: '#4b5164', strokeWidth: 0.5, transform: 'rotate(-10 ' + sx + ' ' + sy + ')' })),
          !reduce && h('rect', { className: 'sw-sweep', x: sx - 1.5, y: sy - 4, width: 3, height: 11, fill: STG.key, style: { '--del': -(hashStr(k) % 9) + 's' }, transform: 'rotate(-10 ' + sx + ' ' + sy + ')' })),
        h('g', { className: status === 'error' && !reduce ? 'sw-ring-err' : undefined },
          (status === 'running' || just) && h('circle', { cx: x, cy: y, r: rr + 12, fill: col, opacity: 0.05, style: { pointerEvents: 'none' } }),
          (status === 'running' || just) && h('circle', { cx: x, cy: y, r: rr + 6, fill: col, opacity: 0.09, style: { pointerEvents: 'none' } }),
          h('circle', { cx: x, cy: y, r: rr, fill: 'none', stroke: STG.idle, strokeWidth: 2, opacity: 0.9 }),
          h('circle', { cx: x, cy: y, r: rr, fill: 'none', stroke: col, strokeWidth: 2.6, strokeLinecap: 'round', transform: 'rotate(-90 ' + x + ' ' + y + ')', className: ringCls,
            strokeDasharray: status === 'waiting' ? '5 4' : String(circ.toFixed(1)), strokeDashoffset: status === 'done' || status === 'error' || status === 'waiting' ? 0 : status === 'running' ? (circ * 0.16).toFixed(1) : circ.toFixed(1) }),
          h('circle', { 'data-seat-body': '1', cx: x, cy: y, r: rad, fill: '#0d0f15', stroke: '#232634', strokeWidth: 1 }),
          avatar ? h('g', { style: { pointerEvents: 'none' } }, h('clipPath', { id: clipId }, h('circle', { cx: x, cy: y, r: rad - 2 })), h('image', { href: avUrl(avatar) + (status === 'running' && !reduce ? '.webp' : ''), x: x - rad + 2, y: y - rad + 2, width: (rad - 2) * 2, height: (rad - 2) * 2, clipPath: 'url(#' + clipId + ')' }))
            : h('text', { x, y: y + 5, textAnchor: 'middle', fill: STG.mu, fontSize: 14, style: { pointerEvents: 'none' } }, k === 'user' ? T('you') : '◎'),
          just && h('circle', { cx: x, cy: y, r: rr + 3, fill: 'none', stroke: STG.key, strokeWidth: 1.4, opacity: 0.85, style: { pointerEvents: 'none' } }),
          arrive != null && !reduce && h('circle', { key: 'f' + arrive, className: 'sw-flash', cx: x, cy: y, r: rr, fill: 'none', stroke: STG.key, strokeWidth: 2, style: { animationDelay: arrive + 'ms', pointerEvents: 'none' } }),
          spark > 0 && !reduce && h('g', { key: 's' + spark, style: { pointerEvents: 'none' } }, [[0, -rr - 2, 1], [rr * 0.8, -rr * 0.7, 0.7], [-rr * 0.8, -rr * 0.7, 0.6]].map(([dx, dy, s], i) => h('path', { key: i, className: 'sw-spark', d: 'M0,-5 L1.3,-1.3 L5,0 L1.3,1.3 L0,5 L-1.3,1.3 L-5,0 L-1.3,-1.3 Z', fill: STG.key, transform: 'translate(' + (x + dx) + ',' + (y + dy) + ') scale(' + s + ')', style: { animationDelay: i * 90 + 'ms' } })))),
        labelOn !== false && h('text', { x, y: y + rad + (compact ? 13 : 15), textAnchor: 'middle', fill: STG.ink, fontSize: compact ? 11.5 : 11, style: { pointerEvents: 'none', paintOrder: 'stroke', stroke: STG.base, strokeWidth: 3, strokeLinejoin: 'round' } }, label),
        h('circle', { className: 'sw-focus', cx: x, cy: y, r: rr + 6, fill: 'none', stroke: 'var(--acc)', strokeWidth: 1.6, strokeDasharray: '2 3', style: { pointerEvents: 'none' } }))
    }

    // ---------------------------------------------------------------- 舞台 (orchestra stage)
    function Stage({ model, rp, cur, lastPost, go, speed, sessionId }) {
      const { threads, people, members } = model
      const compact = useContext(CompactCtx)
      const W = compact ? 480 : 960; const H = compact ? 560 : 548; const cx = W / 2; const cyB = compact ? 450 : 424; const Rx = compact ? 170 : 372; const Ry = compact ? 330 : 292
      const reduce = reducedMotion()
      const dg = useDrag('dsh-ensemble:stage:' + sessionId + (compact ? ':c' : ''))
      const [tip, setTip] = useState(null)
      const wrapRef = useRef(null); const parRaf = useRef(0)
      useEffect(() => {
        const el = wrapRef.current; if (!el || typeof IntersectionObserver === 'undefined') return undefined
        const io = new IntersectionObserver(([en]) => { el.classList.toggle('sw-paused', !en.isIntersecting) })
        io.observe(el); return () => io.disconnect()
      }, [])
      const keyset = new Set(members.map((m) => m.key))
      const verifyThreads = threads.filter((t) => t.kind === 'verify')
      const verifierKeys = new Set(verifyThreads.map((t) => t.members[0]).filter((k) => keyset.has(k)))
      // sections: one per work thread (a person is seated once, in the first section that names them), then the verifiers, then the idle bench
      const seated = new Set(); const sections = []
      for (const t of threads.filter((x) => x.kind === 'work')) {
        const w = t.members[0]
        if (!keyset.has(w)) continue
        const own = sections.find((s) => s.seats.includes(w))
        if (own) { own.tids.push(t.id); continue }
        seated.add(w); sections.push({ id: t.id, label: t.title, tids: [t.id], seats: [w], kind: 'work' })
      }
      const vseats = [...verifierKeys].filter((k) => !seated.has(k))
      vseats.forEach((k) => seated.add(k))
      if (vseats.length) sections.push({ id: 'verify', label: T('stage.verify'), tids: verifyThreads.map((t) => t.id), seats: vseats, kind: 'verify' })
      const bench = members.filter((m) => !seated.has(m.key)).map((m) => m.key)
      if (bench.length) sections.push({ id: 'bench', label: T('stage.bench'), tids: [], seats: bench, kind: 'bench' })
      let wi = 0
      sections.forEach((s) => { s.tone = s.kind === 'verify' ? TONE_VER : s.kind === 'bench' ? TONE_BENCH : (wi++) % ACCENTS.length })
      const nSeats = sections.reduce((n, s) => n + s.seats.length, 0)
      const GAP = 0.8
      const units = Math.max(1, nSeats + Math.max(0, sections.length - 1) * GAP)
      const a0 = Math.PI * 1.045; const span = Math.PI * 0.91
      const per = span / units
      const dense = nSeats > 7; const r0 = (nSeats > 9 ? 19 : nSeats > 5 ? 22 : 25) * (compact ? 0.74 : 1)
      let u = 0; const pos = {}; const seatInfo = []
      sections.forEach((s, si) => {
        const start = u
        s.seats.forEach((k) => {
          const a = a0 + (u + 0.5) * per; const inner = dense && (seatInfo.length % 2 === 1) ? 0.84 : 1
          const x = cx + Rx * inner * Math.cos(a); const y = cyB + Ry * inner * Math.sin(a)
          pos[k] = [x, y]; seatInfo.push({ k, x, y, a, s }); u += 1
        })
        s.a1 = a0 + start * per; s.a2 = a0 + u * per; s.mid = (s.a1 + s.a2) / 2
        if (si < sections.length - 1) u += GAP
      })
      pos.dispatcher = [cx, cyB + 6]; pos.user = [62, H - 44]; pos.monitor = [W - 62, H - 44]
      const at = (k) => { const p = pos[k]; if (!p) return null; const o = dg.off[k] || [0, 0]; return [p[0] + o[0], p[1] + o[1]] }
      // status of a seat from the replayed state
      const prog = (tids) => tids.reduce((a, id) => { const p = rp.prog.get(id) || { k: 0, n: 1 }; return [a[0] + p.k, a[1] + p.n] }, [0, 0])
      const failing = (tids) => tids.some((id) => { const t = threads.find((x) => x.id === id); const s = rp.st.get(t && t.kind === 'verify' ? t.writerId : id); return s && s.fail })
      const statusOf = (k, s) => {
        if (!s || s.kind === 'bench') return rp.waiting.has(k) ? 'running' : 'idle'
        const [kk, nn] = prog(s.tids)
        if (s.kind === 'verify') {
          if (failing(s.tids)) return 'error'
          if (rp.waiting.has(k)) return 'running'
          return nn > 0 && kk >= nn ? 'done' : 'idle'
        }
        if (failing(s.tids)) return 'error'
        if (rp.waiting.has(k)) return 'running'
        const t = threads.find((x) => x.id === s.tids[0]); const st = rp.st.get(s.tids[0])
        if (st && st.reported && t && t.hasVerify && !st.verified) return 'waiting'
        return kk >= nn && nn > 0 ? 'done' : 'idle'
      }
      const sectionStatus = (s) => {
        const sts = s.seats.map((k) => statusOf(k, s))
        if (sts.includes('error')) return 'error'
        if (sts.includes('running')) return 'running'
        if (sts.includes('waiting')) return 'waiting'
        if (s.kind === 'bench') return 'idle'
        return sts.every((x) => x === 'done') ? 'done' : 'idle'
      }
      const work = threads.filter((t) => t.kind === 'work')
      const doneN = work.filter((t) => { const p = rp.prog.get(t.id); return p && p.k >= p.n && !rp.st.get(t.id).fail }).length
      const dStatus = [...rp.waiting.keys()].length ? 'running' : (work.length && doneN === work.length ? 'done' : 'idle')
      const just = new Set(lastPost ? [lastPost.from, ...lastPost.to] : [])
      const recipients = new Set(lastPost ? lastPost.to : [])
      // staff lines between people that have talked so far
      const edges = new Map()
      model.posts.slice(0, cur).forEach((p) => p.to.forEach((t) => { const k = p.from + '>' + t; edges.set(k, (edges.get(k) || 0) + 1) }))
      const lastKeys = lastPost ? lastPost.to.map((t) => lastPost.from + '>' + t) : []
      const hov = tip && tip.k
      const arc = (rad, s) => { const pts = []; for (let a = s.a1 + per * 0.06; a <= s.a2 - per * 0.06 + 1e-6; a += 0.03) pts.push((cx + Rx * rad * Math.cos(a)).toFixed(1) + ',' + (cyB + Ry * rad * Math.sin(a)).toFixed(1)); return pts.length > 1 ? 'M' + pts.join('L') : '' }
      const used = (k) => k === 'user' || (k === 'monitor' && model.posts.slice(0, cur).some((p) => p.from === 'monitor'))
      const flights = lastPost ? lastPost.to.map((t) => ({ a: at(lastPost.from), b: at(t), k: lastPost.from + '>' + t })).filter((f) => f.a && f.b) : []
      const ms = Math.max(350, Math.min(1000, 850 / speed))
      const stag = Math.min(90, 260 / Math.max(1, speed))
      const tagTone = lastPost && (lastPost.tag === '未通过' || lastPost.tag === '验收问题') ? '#ff9a8a' : lastPost && (lastPost.tag === '通过' || lastPost.tag === '完成') ? '#b6f0cc' : STG.key
      // seats, far (top of the stage) first, so rows overlap the way a hall does
      const stageY0 = cyB - Ry
      const depthOf = (y) => Math.max(0, Math.min(1, (y - stageY0) / (Ry + 40)))
      const seatNodes = seatInfo.map((x) => ({ ...x, st: statusOf(x.k, x.s), p: at(x.k) })).sort((p, q) => p.p[1] - q.p[1])
      const beamOf = (n) => (n.st === 'running' ? 1 : n.st === 'error' ? 1 : recipients.has(n.k) ? 0.85 : n.st === 'waiting' ? 0.4 : 0)
      const showTip = (k, x, y) => {
        const svg = dg.svgRef.current; const wrap = wrapRef.current; if (!svg || !wrap || !svg.getScreenCTM) return
        const m = svg.getScreenCTM(); const wr = wrap.getBoundingClientRect()
        setTip({ k, px: x * m.a + m.e - wr.left, py: y * m.d + m.f - wr.top, w: wr.width })
      }
      const onMove = (e) => {
        if (reduce || e.buttons) return
        const svg = dg.svgRef.current; if (!svg) return
        const rc = svg.getBoundingClientRect(); const nx = ((e.clientX - rc.left) / rc.width - 0.5) * 2; const ny = ((e.clientY - rc.top) / rc.height - 0.5) * 2
        cancelAnimationFrame(parRaf.current)
        parRaf.current = requestAnimationFrame(() => { svg.style.setProperty('--px', nx.toFixed(3)); svg.style.setProperty('--py', ny.toFixed(3)) })
      }
      const onOut = () => { const svg = dg.svgRef.current; cancelAnimationFrame(parRaf.current); if (svg) { svg.style.setProperty('--px', '0'); svg.style.setProperty('--py', '0') } }
      const seatFor = (k, x, y, rad, status, label, avatar, tone, depth) => {
        const m = people.get(k); const sid = m && m.session
        const related = !hov || hov === k || edges.has(hov + '>' + k) || edges.has(k + '>' + hov)
        return h(Seat, { key: k, k, seatId: k.startsWith('m:') && m ? m.name : k, x, y, rad, status, label, avatar, tone, dim: related ? 0.78 + 0.22 * (depth == null ? 1 : depth) : 0.45, labelOn: !compact || status === 'running' || status === 'error' || just.has(k) || hov === k || k === 'dispatcher' || k === 'user', compact, just: just.has(k), arrive: recipients.has(k) ? Math.round(ms * 0.9 + Math.max(0, lastPost.to.indexOf(k)) * stag) : null, reduce, ariaStatus: statusWord(status),
          bind: dg.bind(k, () => sid && go.open(sid)), onTip: showTip, onLeave: () => setTip(null), tipAt: [x, y - rad - 6] })
      }
      const keyBoost = dStatus === 'running' ? 1 : 0.72
      // dust: deterministic specks inside the podium beam and the beams of running seats
      const dust = []
      if (!reduce) {
        for (let i = 0; i < 14; i += 1) dust.push({ x: cx - 70 + seeded(i + 1) * 140, y: 70 + seeded(i + 40) * (cyB - 20), c: STG.key, d: seeded(i + 80) * 14 - 7, dur: 7 + seeded(i + 120) * 5, del: -seeded(i + 160) * 10, r: 0.8 + seeded(i + 200) * 0.9 })
        seatNodes.filter((n) => n.st === 'running').slice(0, 7).forEach((n, j) => { for (let i = 0; i < 3; i += 1) dust.push({ x: n.p[0] - 18 + seeded(j * 7 + i + 300) * 36, y: n.p[1] - 70 + seeded(j * 7 + i + 340) * 90, c: TONES[n.s.tone], d: seeded(j * 7 + i + 380) * 10 - 5, dur: 6 + seeded(j * 7 + i + 420) * 4, del: -seeded(j * 7 + i + 460) * 8, r: 0.8 + seeded(j * 7 + i + 500) * 0.8 }) })
      }
      const svg = h('svg', { ref: dg.svgRef, className: 'sw-gsvg', viewBox: '0 0 ' + W + ' ' + H, 'data-sw': 'stage', role: 'img', 'aria-label': T('stage.aria'), style: { touchAction: 'none' }, onPointerMove: onMove, onPointerLeave: onOut },
        h('defs', null,
          h('filter', { id: 'sw-glow', x: '-50%', y: '-50%', width: '200%', height: '200%' }, h('feGaussianBlur', { stdDeviation: 3, result: 'b' }), h('feMerge', null, h('feMergeNode', { in: 'b' }), h('feMergeNode', { in: 'SourceGraphic' }))),
          h('radialGradient', { id: 'sw-floor', cx: '50%', cy: '55%', r: '55%' }, h('stop', { offset: '0%', stopColor: '#2b2619', stopOpacity: 0.95 }), h('stop', { offset: '55%', stopColor: '#1a1c25', stopOpacity: 0.9 }), h('stop', { offset: '100%', stopColor: STG.base, stopOpacity: 0 })),
          h('radialGradient', { id: 'sw-vig', cx: '50%', cy: '58%', r: '75%' }, h('stop', { offset: '60%', stopColor: STG.base, stopOpacity: 0 }), h('stop', { offset: '100%', stopColor: '#0a0b10', stopOpacity: 0.85 })),
          TONES.map((c, i) => h('linearGradient', { key: 'b' + i, id: 'sw-b' + i, x1: 0, y1: 0, x2: 0, y2: 1 }, h('stop', { offset: '0%', stopColor: c, stopOpacity: 0 }), h('stop', { offset: '100%', stopColor: c, stopOpacity: i === TONE_KEY ? 0.2 : 0.2 }))),
          TONES.map((c, i) => h('radialGradient', { key: 'p' + i, id: 'sw-p' + i }, h('stop', { offset: '0%', stopColor: c, stopOpacity: 0.34 }), h('stop', { offset: '100%', stopColor: c, stopOpacity: 0 })))),
        // hall + floor
        h('g', { className: 'sw-par1' },
          h('rect', { x: -20, y: -20, width: W + 40, height: H + 40, fill: STG.base }),
          h('ellipse', { cx, cy: cyB + 24, rx: Rx + 90, ry: Ry + 50, fill: 'url(#sw-floor)' }),
          h('ellipse', { cx, cy: cyB + 20, rx: Rx + 70, ry: Ry + 36, fill: 'none', stroke: '#262a37', strokeWidth: 1.2, strokeDasharray: '2 7' })),
        h('rect', { x: 0, y: 0, width: W, height: H, fill: 'url(#sw-vig)', style: { pointerEvents: 'none' } }),
        // curved staff lines (3 lines per conversation, 5 for the one being played or hovered)
        [...edges.entries()].map(([k, c]) => {
          const [fa, fb] = k.split('>'); const a = at(fa); const b = at(fb); if (!a || !b) return null
          const ctl = curveOf(a, b, 36); const hot = lastKeys.includes(k); const rel = hov && (fa === hov || fb === hov)
          const dx = b[0] - a[0]; const dy = b[1] - a[1]; const len = Math.hypot(dx, dy) || 1; const nx = -dy / len; const ny = dx / len
          const lines = hot || rel ? [-2, -1, 0, 1, 2] : [-1, 0, 1]
          return h('g', { key: k, 'data-staff': k, opacity: hot || rel ? 1 : hov ? 0.1 : Math.min(0.55, 0.16 + c * 0.05) },
            lines.map((i) => h('path', { key: i, d: 'M' + (a[0] + nx * i * 2.6).toFixed(1) + ',' + (a[1] + ny * i * 2.6).toFixed(1) + ' Q' + (ctl[0] + nx * i * 2.6).toFixed(1) + ',' + (ctl[1] + ny * i * 2.6).toFixed(1) + ' ' + (b[0] + nx * i * 2.6).toFixed(1) + ',' + (b[1] + ny * i * 2.6).toFixed(1), fill: 'none', stroke: hot || rel ? STG.key : '#5b6075', strokeWidth: hot || rel ? 1.1 : 0.8 })))
        }),
        // light: podium key light, beams over whoever is playing, dust
        h('g', { className: 'sw-par2', style: { pointerEvents: 'none' } },
          h('g', { style: { opacity: keyBoost, transition: 'opacity .6s' } }, h('g', { className: reduce ? undefined : 'sw-keylight' },
            h('path', { d: 'M' + (cx - 16) + ',-10 L' + (cx + 16) + ',-10 L' + (cx + 128) + ',' + (cyB + 70) + ' L' + (cx - 128) + ',' + (cyB + 70) + ' Z', fill: 'url(#sw-b' + TONE_KEY + ')' }),
            h('ellipse', { cx, cy: cyB + 78, rx: 160, ry: 26, fill: 'url(#sw-p' + TONE_KEY + ')' }))),
          seatNodes.map((n) => { const bo = beamOf(n); const rad = r0 * (0.88 + 0.12 * depthOf(n.p[1])); const wdt = rad * 1.9; const ti = n.st === 'error' ? TONE_ERR : n.s.tone
            return h('g', { key: n.k, className: 'sw-beam', 'data-beam': n.k, style: { opacity: bo } },
              h('path', { d: 'M' + (n.p[0] - 4) + ',' + (n.p[1] - rad - 175) + ' L' + (n.p[0] + 4) + ',' + (n.p[1] - rad - 175) + ' L' + (n.p[0] + wdt) + ',' + (n.p[1] + rad + 10) + ' L' + (n.p[0] - wdt) + ',' + (n.p[1] + rad + 10) + ' Z', fill: 'url(#sw-b' + ti + ')' }),
              h('ellipse', { cx: n.p[0], cy: n.p[1] + rad + 10, rx: wdt * 0.95, ry: 7, fill: 'url(#sw-p' + ti + ')' })) }),
          dust.map((p, i) => h('circle', { key: 'd' + i, className: 'sw-dust', cx: p.x.toFixed(1), cy: p.y.toFixed(1), r: p.r.toFixed(2), fill: p.c, style: { '--dx': p.d.toFixed(1) + 'px', '--dur': p.dur.toFixed(1) + 's', '--del': p.del.toFixed(1) + 's' } }))),
        // sections
        sections.map((s) => {
          const [kk, nn] = prog(s.tids); const st = sectionStatus(s); const tone = TONES[s.tone]
          const lp = [cx + Rx * 1.19 * Math.cos(s.mid), cyB + Ry * 1.19 * Math.sin(s.mid)]
          const below = Math.sin(s.mid) > -0.35
          const lab = s.kind === 'verify' ? T('stage.verify') : s.kind === 'bench' ? T('stage.bench') : (s.tids.length > 1 ? T('stage.more', { label: clip(s.label, compact ? 9 : 11), n: s.tids.length }) : clip(s.label, compact ? 9 : 11))
          const arcCol = st === 'done' ? STG.done : st === 'error' ? STG.err : st === 'waiting' ? STG.wait : tone
          const halo = { paintOrder: 'stroke', stroke: STG.base, strokeWidth: 3, strokeLinejoin: 'round' }
          return h('g', { key: s.id, 'data-section': s.id, 'data-status': st, className: 'sw-sec' },
            h('path', { d: arc(1.13, s), fill: 'none', stroke: arcCol, strokeWidth: 3, strokeLinecap: 'round', opacity: st === 'idle' ? 0.4 : 0.9, strokeDasharray: st === 'waiting' ? '7 6' : undefined }),
            h('text', { x: lp[0], y: lp[1] + (below ? 12 : 0), textAnchor: 'middle', fill: STG.ink, fontSize: compact ? 12 : 11.5, fontWeight: 600, style: halo }, lab),
            s.kind !== 'bench' && h('line', { x1: lp[0] - 8, x2: lp[0] + 8, y1: lp[1] + (below ? 17 : 5), y2: lp[1] + (below ? 17 : 5), stroke: tone, strokeWidth: 1.5, strokeLinecap: 'round', opacity: 0.8 }),
            s.kind !== 'bench' && h('text', { x: lp[0], y: lp[1] + (below ? 29 : 17), textAnchor: 'middle', fill: st === 'done' ? STG.done : STG.mu, fontSize: 11, style: { ...halo, fontVariantNumeric: 'tabular-nums' } }, kk + '/' + nn))
        }),
        // seats (far row first)
        h('g', { className: 'sw-par3' },
          seatNodes.map((n) => { const m = people.get(n.k); const dp = depthOf(n.p[1]); return seatFor(n.k, n.p[0], n.p[1], r0 * (0.88 + 0.12 * dp), n.st, '@' + (m ? m.name : n.k), m && m.avatar, TONES[n.s.tone], dp) }),
          // audience (you) and the monitor
          seatFor('user', at('user')[0], at('user')[1], 18, 'idle', T('you'), null, STG.bench),
          used('monitor') && seatFor('monitor', at('monitor')[0], at('monitor')[1], 16, 'idle', T('monitor'), null, STG.bench)),
        // podium + conductor
        h('g', { 'data-podium': 'dispatcher', 'data-status': dStatus },
          h('rect', { x: cx - 74, y: cyB + 52 + (dg.off.dispatcher ? dg.off.dispatcher[1] : 0), width: 148, height: 34, rx: 6, fill: '#1c1a17', stroke: '#6a5a38', transform: dg.off.dispatcher ? 'translate(' + dg.off.dispatcher[0] + ',0)' : undefined }),
          h('line', { x1: cx - 66, x2: cx + 66, y1: cyB + 53.5 + (dg.off.dispatcher ? dg.off.dispatcher[1] : 0), y2: cyB + 53.5 + (dg.off.dispatcher ? dg.off.dispatcher[1] : 0), stroke: STG.key, strokeWidth: 1, opacity: 0.55, transform: dg.off.dispatcher ? 'translate(' + dg.off.dispatcher[0] + ',0)' : undefined }),
          h('text', { x: cx + (dg.off.dispatcher ? dg.off.dispatcher[0] : 0), y: cyB + 74 + (dg.off.dispatcher ? dg.off.dispatcher[1] : 0), textAnchor: 'middle', fill: dStatus === 'done' ? STG.done : STG.ink, fontSize: 12, style: { fontVariantNumeric: 'tabular-nums' } }, T('stage.podium', { a: doneN, b: work.length }))),
        seatFor('dispatcher', at('dispatcher')[0], at('dispatcher')[1], 33, dStatus, '', 'baton', STG.key),
        // notes in flight
        flights.map((f, i) => h(FlyingNote, { key: 'n' + cur + '-' + i, from: f.a, to: f.b, ctl: curveOf(f.a, f.b, 36), ms: Math.round(ms * (1 + (seeded(cur * 3 + i) - 0.5) * 0.16)), delay: i * stag, color: tagTone, still: reduce })))
      // hover card
      const tm = tip && people.get(tip.k)
      const tseat = tip && seatNodes.find((n) => n.k === tip.k)
      const tstat = tip ? (tip.k === 'dispatcher' ? dStatus : tseat ? tseat.st : 'idle') : 'idle'
      const tprog = tseat && tseat.s.kind !== 'bench' ? prog(tseat.s.tids) : null
      const tlast = tip && model.latestBy.get(tip.k)
      const card = tip && tm && h('div', { className: 'sw-tip' + (tip.py < 190 ? ' below' : ''), role: 'tooltip', 'data-sw': 'tip', style: { left: Math.max(120, Math.min(tip.w - 120, tip.px)), top: tip.py } },
        h('div', { className: 'sw-row' }, h(Avatar, { person: tm, size: 'sm' }), h('div', { className: 'sw-grow' }, h('div', { className: 'nm' }, '@' + tm.name), h('div', { className: 'rl' }, clip(tm.role, 52)))),
        h('div', { className: 'sw-sub', style: { marginTop: 5 } }, statusWord(tstat) + (tprog ? ' · ' + tprog[0] + '/' + tprog[1] : '') + (tm.model ? ' · ' + tm.model : '')),
        h('div', { className: 'sw-sub' }, T('tip.last') + (tlast ? '#' + tlast.n + ' ' + clip(srvText(tlast.text).replace(/[*`]/g, ''), 84) : T('ov.silent'))),
        tm.session && h('div', { className: 'sw-sub', style: { color: 'var(--acc)' } }, T('tip.open')))
      return h('div', { ref: wrapRef, className: 'sw-stagewrap', 'data-sw': 'stagewrap' }, svg, card)
    }

    // ---------------------------------------------------------------- 谱线时间轴 (score timeline under the stage)
    function Staff({ posts, cur, total, onSeek, real, people }) {
      const compact = useContext(CompactCtx)
      const W = compact ? 480 : 960; const x0 = compact ? 30 : 40; const x1 = compact ? 452 : 920; const y0 = 26; const gap = 9
      const t0 = total ? new Date(posts[0].at).getTime() : 0; const tN = total ? new Date(posts[total - 1].at).getTime() : 0
      const xOf = (i) => (real && tN > t0 ? x0 + (new Date(posts[i].at).getTime() - t0) / (tN - t0) * (x1 - x0) : x0 + (total <= 1 ? 0 : i / (total - 1)) * (x1 - x0))
      const px = cur <= 0 ? x0 - 14 : cur >= total ? x1 + 14 : (xOf(cur - 1) + xOf(Math.min(total - 1, cur))) / 2
      const lane = (p) => { const m = people.get(p.from); if (p.from === 'dispatcher') return 2; if (p.from === 'user') return 0; if (p.from === 'monitor') return 4; const n = m ? m.name.length + m.name.charCodeAt(0) : 1; return 1 + (n % 4) }
      const svgRef = useRef(null); const down = useRef(false)
      const seek = (e) => {
        const svg = svgRef.current; if (!svg) return
        const r = svg.getBoundingClientRect(); const x = (e.clientX - r.left) / r.width * W
        if (real && tN > t0) { const target = t0 + (x - x0) / (x1 - x0) * (tN - t0); let n = 0; while (n < total && new Date(posts[n].at).getTime() <= target) n += 1; onSeek(n) }
        else onSeek(Math.round(Math.max(0, Math.min(1, (x - x0) / (x1 - x0))) * (total <= 1 ? 0 : total - 1)) + (total ? 1 : 0))
      }
      const bars = []; for (let i = 5; i < total; i += 5) bars.push(i)
      return h('svg', { ref: svgRef, className: 'sw-staff', viewBox: '0 0 ' + W + ' 92', 'data-sw': 'staff', role: 'slider', 'aria-label': T('staff.aria'), 'aria-valuemin': 0, 'aria-valuemax': total, 'aria-valuenow': cur,
        style: { touchAction: 'none', cursor: 'ew-resize' },
        onPointerDown: (e) => { down.current = true; try { e.currentTarget.setPointerCapture(e.pointerId) } catch { /* ignore */ } seek(e) },
        onPointerMove: (e) => { if (down.current) seek(e) },
        onPointerUp: () => { down.current = false } },
        h('defs', null, h('linearGradient', { id: 'sw-phg', x1: 0, y1: 0, x2: 1, y2: 0 }, h('stop', { offset: '0%', stopColor: STG.key, stopOpacity: 0 }), h('stop', { offset: '50%', stopColor: STG.key, stopOpacity: 0.3 }), h('stop', { offset: '100%', stopColor: STG.key, stopOpacity: 0 }))),
        h('text', { x: compact ? 2 : 6, y: 52, fontSize: compact ? 28 : 34, fill: '#4b5164' }, '𝄞'),
        [0, 1, 2, 3, 4].map((i) => h('line', { key: i, x1: x0, x2: x1, y1: y0 + i * gap, y2: y0 + i * gap, stroke: '#2e3240', strokeWidth: 1 })),
        h('line', { x1: x0, x2: x0, y1: y0, y2: y0 + 4 * gap, stroke: '#4b5164', strokeWidth: 1.4 }),
        bars.map((i) => { const x = (xOf(i - 1) + xOf(i)) / 2; return h('g', { key: 'bar' + i, 'data-bar': i / 5 + 1 }, h('line', { x1: x, x2: x, y1: y0, y2: y0 + 4 * gap, stroke: '#454a5c', strokeWidth: 1 }), h('text', { x: x + 3, y: y0 - 6, fontSize: 8.5, fill: STG.mu, style: { fontVariantNumeric: 'tabular-nums' } }, i / 5 + 1)) }),
        h('line', { x1: x1 + 2, x2: x1 + 2, y1: y0, y2: y0 + 4 * gap, stroke: '#4b5164', strokeWidth: 1 }), h('line', { x1: x1 + 6, x2: x1 + 6, y1: y0, y2: y0 + 4 * gap, stroke: '#4b5164', strokeWidth: 2.6 }),
        posts.map((p, i) => { const x = xOf(i); const y = y0 + lane(p) * gap; const on = i < cur; const c = TICK_COLOR[(p.tag === '未通过' || p.tag === '验收问题') ? 'bad' : (p.tag === '通过' || p.tag === '完成') ? 'ok' : p.tag === '派单' || p.tag === '交验收' || p.tag === '复验' ? 'acc' : p.tag === '新成员' || p.tag === '移除成员' ? 'warn' : 'acc'] || '#d9a95a'
          return h('g', { key: i, 'data-tick': i + 1, opacity: on ? 1 : 0.26 }, h('line', { x1: x + 3.4, x2: x + 3.4, y1: y, y2: y - 20, stroke: c, strokeWidth: 1.2 }), h('ellipse', { cx: x, cy: y, rx: 4.2, ry: 3.2, fill: c, transform: 'rotate(-18 ' + x + ' ' + y + ')' })) }),
        h('g', { 'data-playhead': cur, style: { pointerEvents: 'none' } },
          h('rect', { x: px - 10, y: 4, width: 20, height: 80, fill: 'url(#sw-phg)' }),
          h('line', { x1: px, x2: px, y1: 6, y2: 84, stroke: STG.key, strokeWidth: 1.6 }), h('path', { d: 'M' + (px - 5) + ',3 L' + (px + 5) + ',3 L' + px + ',11 Z', fill: STG.key })),
        total > 0 && h('text', { x: x0, y: 88, fontSize: 10, fill: STG.mu }, hhmmss(posts[0].at)),
        total > 1 && h('text', { x: x1, y: 88, fontSize: 10, fill: STG.mu, textAnchor: 'end' }, hhmmss(posts[total - 1].at)))
    }

    // ---------------------------------------------------------------- 提及 (who talks to whom)
    function Mentions({ model, cur, lastPost, go, sessionId }) {
      const { posts, people } = model
      const compact = useContext(CompactCtx)
      const dg = useDrag('dsh-ensemble:mentions:' + sessionId + (compact ? ':c' : ''))
      const used = new Set(['user', 'dispatcher'])
      const edges = new Map()
      posts.slice(0, cur).forEach((p) => { used.add(p.from); p.to.forEach((t) => { used.add(t); const k = p.from + '>' + t; edges.set(k, (edges.get(k) || 0) + 1) }) })
      const keys = [...used].filter((k) => people.has(k))
      const W = compact ? 480 : 960; const H = compact ? 520 : 560; const cx = W / 2; const cy = H / 2; const NR = compact ? 21 : 27
      const base = {}
      const others = keys.filter((k) => k !== 'dispatcher')
      base.dispatcher = [cx, cy]
      others.forEach((k, i) => { const a = -Math.PI / 2 + (2 * Math.PI * i) / Math.max(1, others.length); base[k] = [cx + (compact ? 165 : 300) * Math.cos(a), cy + (compact ? 205 : 200) * Math.sin(a)] })
      const pos = (k) => { const b = base[k]; const o = dg.off[k] || [0, 0]; return b ? [b[0] + o[0], b[1] + o[1]] : null }
      const lastKey = lastPost ? lastPost.from + '>' + lastPost.to[0] : ''
      return h('svg', { ref: dg.svgRef, className: 'sw-gsvg', viewBox: '0 0 ' + W + ' ' + H, 'data-sw': 'mentions', role: 'img', 'aria-label': T('mentions.aria'), style: { touchAction: 'none' } },
        h('defs', null, h('marker', { id: 'sw-arr', viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 6, markerHeight: 6, orient: 'auto' }, h('path', { d: 'M0,0L10,5L0,10z', fill: '#5b6075' }))),
        [...edges.entries()].map(([k, c]) => {
          const [a, b] = k.split('>'); const pa = pos(a); const pb = pos(b); if (!pa || !pb) return null
          const [x1, y1] = pa; const [x2, y2] = pb
          const dx = x2 - x1; const dy = y2 - y1; const len = Math.hypot(dx, dy) || 1
          const sx = x1 + dx / len * (NR + 1); const sy = y1 + dy / len * (NR + 1); const ex = x2 - dx / len * (NR + 5); const ey = y2 - dy / len * (NR + 5)
          const hot = k === lastKey
          return h('g', { key: k }, h('line', { x1: sx, y1: sy, x2: ex, y2: ey, stroke: hot ? 'var(--acc)' : '#5b6075', strokeWidth: 1 + Math.min(6, c * 0.8), markerEnd: 'url(#sw-arr)', opacity: hot ? 1 : 0.8 }),
            h('text', { x: (sx + ex) / 2, y: (sy + ey) / 2 - 4, fill: '#9097a6', fontSize: 10, textAnchor: 'middle' }, c))
        }),
        keys.map((k) => { const m = people.get(k); const [x, y] = pos(k); const sid = m.session
          return h('g', { key: k, 'data-node': k.startsWith('m:') ? m.name : k, style: { cursor: 'grab', touchAction: 'none' }, ...dg.bind(k, () => sid && go.open(sid)) },
            h('circle', { cx: x, cy: y, r: NR, fill: '#181b25', stroke: lastPost && (lastPost.from === k || lastPost.to.includes(k)) ? 'var(--acc)' : '#4a4332', strokeWidth: 2 }),
            m.avatar ? h('image', { href: avUrl(m.avatar), x: x - NR * 0.7, y: y - NR * 0.7, width: NR * 1.4, height: NR * 1.4, style: { pointerEvents: 'none' } }) : h('text', { x, y: y + 5, textAnchor: 'middle', fill: '#9097a6', fontSize: 14 }, k === 'user' ? T('you') : '◎'),
            h('text', { x, y: y + NR + 17, textAnchor: 'middle', fill: '#ece8de', fontSize: compact ? 12 : 11 }, '@' + m.name)) }))
    }

    // ---------------------------------------------------------------- the tab
    // The same component is the 「合奏」 tab (host 'tab') and the right-Sidebar page (host 'sidebar'); only the layout differs,
    // chosen from the width of its own container (ResizeObserver), not from the window.
    const NARROW_PX = 520; const COMPACT_PX = 720
    function SwarmView({ sessionId, openSession, host }) {
      ensureStyle()
      const lang = useLang()
      const rootRef = useRef(null)
      const [width, setWidth] = useState(0)
      useLayoutEffect(() => {
        const el = rootRef.current; if (!el) return undefined
        setWidth(el.getBoundingClientRect().width)
        if (typeof ResizeObserver === 'undefined') return undefined
        const ro = new ResizeObserver(([en]) => { const w = Math.round(en.contentRect.width); setWidth((o) => (Math.abs(o - w) >= 2 ? w : o)) })
        ro.observe(el); return () => ro.disconnect()
      }, [])
      const { state, refresh } = useSwarm(sessionId)
      const [tab, setTab] = useState('overview')
      const [filter, setFilter] = useState('')
      const [cursor, setCursor] = useState(0)
      const [live, setLive] = useState(true)
      const [note, setNote] = useState('')
      const go = useMemo(() => ({
        open: (sid) => { if (!sid) return; try { openSession(sid) } catch (e) { setNote(T('err.open', { e: String(e && e.message || e) })) } },
        draft: async (id, ok) => {
          // User-only: confirmDraft/rejectDraft refuse any request that carries an actor
          // (query, header, or body). The DSH owner cookie already authenticates the user.
          const r = await fetch(B + '/api/requests/' + encodeURIComponent(id) + '/' + (ok ? 'confirm' : 'reject'), { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(ok ? { team: {} } : {}) }).then((x) => x.json()).catch(() => ({}))
          if (!r.ok) setNote(T(ok ? 'err.confirm' : 'err.op', { e: r.error || '' }))
          refresh()
        },
        verify: async (taskId, teamId, role) => {
          const actor = state.actor
          const r = await fetch(B + '/api/tasks/' + encodeURIComponent(taskId) + '/verify' + q(actor), { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ team: teamId, role, actor }) }).then((x) => x.json()).catch(() => ({}))
          setNote(r.ok ? T('ok.verify', { role }) : T('err.verify', { e: r.error || '' }))
          refresh()
        },
        decide: async (id, allow) => {
          const actor = state.actor
          await fetch(B + '/api/approvals/' + id + '/' + (allow ? 'approve' : 'reject') + q(actor), { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ actor }) })
          refresh()
        },
      }), [openSession, state.actor, refresh])
      const narrow = width > 0 && width < NARROW_PX; const compact = width > 0 && width < COMPACT_PX
      const shell = (kids, top) => h(CompactCtx.Provider, { value: compact },
        h('div', { ref: rootRef, className: 'sw-root' + (narrow ? ' sw-narrow' : '') + (compact ? ' sw-compact' : '') + (host === 'sidebar' ? ' sw-host-side' : ''), 'data-ensemble-view': host === 'sidebar' ? 'sidebar' : 'session', 'data-width': Math.round(width) }, top, h('div', { className: 'sw-body' }, kids)))
      const titleBar = (teamTitle, liveOn, counts, autoMode) => h('div', { className: 'sw-top' },
        h('div', { className: 'sw-title' }, h('h1', null, teamTitle || T('tab.title')),
          h('span', { className: 'sw-live' + (liveOn ? '' : ' idle'), 'data-sw': 'live' }, h('i'), liveOn ? T('live.on') : T('live.idle')),
          autoMode && h('span', { className: 'sw-automode' + (autoMode === 'dispatcher' ? ' dispatcher' : ''), 'data-sw': 'auto-mode', 'data-mode': autoMode, title: T(autoMode === 'dispatcher' ? 'auto.dispatcher.tip' : 'auto.tip') }, T(autoMode === 'dispatcher' ? 'auto.dispatcher' : 'auto.on'))),
        h('div', { className: 'sw-tabs', role: 'tablist' }, [['overview', T('tab.overview')], ['board', T('tab.board'), counts && counts.posts], ['members', T('tab.members'), counts && counts.members], ['graph', T('tab.graph')]].map(([id, label, n]) =>
          h('button', { key: id, type: 'button', role: 'tab', 'aria-selected': tab === id, 'data-sw-tab': id, className: 'sw-tab', onClick: () => setTab(id) }, label, n != null && h('span', { className: 'n' }, n)))))
      if (state.phase === 'loading') return shell(h('p', { className: 'sw-sub' }, T('loading')), titleBar('', false))
      if (state.phase === 'unauth') return shell(h('p', { className: 'sw-warn' }, T('unauth')), titleBar('', false))
      if (state.phase === 'error') return shell(h('p', { className: 'sw-warn' }, T('err.read', { m: state.message })), titleBar('', false))
      if (state.phase === 'none') return shell([h('p', { key: 1, className: 'sw-sub' }, T('none.1')), h('p', { key: 2, className: 'sw-sub' }, T('none.2'))], titleBar('', false))
      const model = derive(state)
      const liveOn = state.tasks.some((t) => ['running', 'queued', 'verifying'].includes(t.status))
      const teamTitle = state.teams.map((t) => t.name || t.id).join(' · ')
      const overviewReplay = replay(model, model.posts.length)
      const body = tab === 'overview' ? h(Overview, { model, state, go, filter, setFilter, live: overviewReplay })
        : tab === 'board' ? h(Board, { model, state, go })
        : tab === 'members' ? h(Members, { model, state, go })
        : h(Graph, { model, state, go, cursor, setCursor, live, setLive })
      return shell([note && h('p', { key: 'n', className: 'sw-warn' }, note), h('div', { key: 'b' }, body)], titleBar(teamTitle, liveOn, { posts: model.posts.length, members: model.members.length + 1 }, state.sb && (state.sb.approvalMode === 'auto' || state.sb.approvalMode === 'dispatcher') ? state.sb.approvalMode : ''))
    }


    // ---------------------------------------------------------------- plugin body
    exports.inject = ['slots', 'locale', 'uiWorkspace', 'sidebarRightTabs']
    exports.apply = function apply(ctx) {
      ctx.effect(() => ctx.locale.register(NS, {
        zh: { 'view.ensemble': '合奏', 'side.title': '合奏', 'side.desc': '这个会话的完整合奏视图，按侧栏宽度排版' },
        en: { 'view.ensemble': '合奏 Ensemble', 'side.title': '合奏 Ensemble', 'side.desc': 'The full Ensemble view of this session, sized for the sidebar' }, // the Chinese name stays in the English label so the tab is findable in both
      }), 'dsh-ensemble: dictionaries')
      // follow DSH's own language (Settings > Language) until the user picks one in the tab
      ctx.effect(() => {
        langStore.dsh = ctx.locale.getLocale()
        langStore.subs.forEach((f) => f())
        return ctx.locale.subscribe(() => { langStore.dsh = ctx.locale.getLocale(); langStore.subs.forEach((f) => f()) })
      }, 'dsh-ensemble: follow DSH language')
      const t = ctx.locale.bind(NS)
      const openSession = (id) => ctx.uiWorkspace.openSession(id)
      // Session tab beside Chat / Trajectory: scoped to this session's dispatcher team.
      ctx.effect(() => ctx.slots.inject('conversation.view', () => ctx.slots.register({
        name: 'conversation.view',
        id: VIEW_ID,
        order: 20,
        locale: NS,
        label: () => t('view.ensemble'),
        inject: (sessionId) => ({ sessionId, openSession }),
      }, function EnsembleView(props) { return h(SwarmView, { sessionId: props.sessionId, openSession: props.openSession, host: 'tab' }) })), 'dsh-ensemble: conversation view')

      // Compact page in the right Sidebar (opened from its guide page): the current session's member status + approvals.
      const SIDE_ID = 'dsh-ensemble/sidebar'
      ctx.effect(() => ctx.sidebarRightTabs.register({
        id: SIDE_ID, kind: 'dsh-ensemble', priority: 'extension',
        title: () => t('side.title'),
        guide: [{ id: 'ensemble', order: 60, title: () => t('side.title'), description: () => t('side.desc') }],
      }), 'dsh-ensemble: sidebar page type')
      ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
        name: 'sidebar.right.pane.tab', key: SIDE_ID, locale: NS,
        inject: (sessionId) => ({ sessionId, openSession }),
      }, function EnsembleSide(props) { return h('div', { className: 'sw-side-scroll' }, h(SwarmView, { sessionId: props.sessionId, openSession: props.openSession, host: 'sidebar' })) })), 'dsh-ensemble: sidebar page body')
    }

    return module.exports
  },
})
