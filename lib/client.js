/*
 * dsh-ensemble web client for @deepseek-ai/dsh@0.2.1-rc.3.
 *
 * Contract this file follows (read from the installed DSH client packages, see docs/sidebar-console.md):
 *  - a client bundle is `window.__ModuleLoader__.load({ id, factory })`; the factory receives ONLY `require`
 *    and returns `{ apply(ctx), inject: [service names] }` (what ui-schedule / ui-trajectory ship);
 *  - the shell's shared module table is react, react/jsx-runtime, react-dom, @deepseek-ai/cordis, zod, ...
 *    (there is no solid-js / cordis-client: the previous version of this file required them and never booted);
 *  - slot used:   `conversation.view`  (session tab next to Chat / Trajectory, scope: session). Only that: the board
 *                 always shows the team of THE session it is opened in (no all-dispatchers view, no sidebar row).
 *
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
    const { useState, useEffect, useRef, useMemo, useCallback } = React

    const NS = 'dsh-ensemble'
    const VIEW_ID = 'dsh-ensemble'
    const B = '/dispatch-board'

    // ---- strings (zh; the board data itself is zh-first) ----
    const VST = { suggested: '待验收', verifying: '验收中', fixing: '验收未通过·修复中', passed: '验收通过', failed: '验收未通过', unknown: '验收无结论', error: '验收出错', skipped: '无改动·未验收', cancelled: '验收已取消', unavailable: '没有可用的验收成员' }
    const MKIND = { stuck: '疑似卡住', 'idle-running': '成员已停但任务未结束', 'all-quiet': '全员空闲但有未了结的事' }
    const MODE = { readonly: '只读', write: '可写', auto: '自动' }
    const STATUS_LABEL = { running: '进行中', queued: '排队', succeeded: '完成', failed: '失败', cancelled: '已取消', 'needs-takeover': '待接管', verifying: '验收中' }

    // ---- styles (DSH theme variables, with fallbacks) ----
    function ensureStyle() {
      if (typeof document === 'undefined' || document.querySelector('style[data-plugin-css="dsh-ensemble"]')) return
      const tag = document.createElement('style')
      tag.setAttribute('data-plugin-css', 'dsh-ensemble')
      tag.textContent = `
.ens-root{box-sizing:border-box;height:100%;overflow:auto;padding:20px 28px 180px;color:var(--dsw-alias-label-primary,#222);font-size:13px;line-height:19px}
.ens-root *{box-sizing:border-box}
.ens-head{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:4px}
.ens-head h1{font-size:18px;line-height:26px;margin:0;font-weight:600}
.ens-chip{display:inline-flex;align-items:center;gap:6px;font-size:11px;line-height:18px;padding:1px 9px;border-radius:999px;border:.5px solid var(--dsw-alias-border-l2,#ccc);color:var(--dsw-alias-label-secondary,#555)}
.ens-chip.me{border-color:var(--dsw-alias-state-business-primary,#4d6bfe);color:var(--dsw-alias-state-business-primary,#4d6bfe)}
.ens-links{margin-left:auto;display:flex;gap:12px;font-size:12px}
.ens-links a{color:var(--dsw-alias-label-secondary,#555);text-decoration:none}
.ens-links a:hover{color:var(--dsw-alias-label-primary,#222);text-decoration:underline}
.ens-hint{color:var(--dsw-alias-label-tertiary,#888);font-size:12px;margin:2px 0 14px}
.ens-warn{color:var(--dsw-alias-state-warn-label,#a15c00);font-size:12px;margin:2px 0 14px}
.ens-h2{font-size:12px;letter-spacing:.04em;color:var(--dsw-alias-label-tertiary,#888);margin:22px 0 8px;font-weight:500}
.ens-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:10px}
.ens-card{border:.5px solid var(--dsw-alias-border-l2,#d5d5d5);border-radius:12px;padding:10px 12px;background:var(--dsw-alias-bg-layer-1,transparent);display:flex;flex-direction:column;gap:6px;min-width:0}
.ens-card.here{border-color:var(--dsw-alias-state-business-primary,#4d6bfe);box-shadow:0 0 0 1px var(--dsw-alias-state-business-primary,#4d6bfe) inset}
.ens-card.team{grid-column:1/-1}
.ens-row{display:flex;align-items:center;gap:8px;min-width:0}
.ens-av{width:36px;height:36px;flex:none;object-fit:contain;border-radius:8px}
.ens-av.sm{width:22px;height:22px;border-radius:5px}
.ens-name{font-weight:600;font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ens-sub{color:var(--dsw-alias-label-tertiary,#888);font-size:11px;line-height:16px}
.ens-grow{flex:1;min-width:0}
.ens-dot{width:8px;height:8px;border-radius:50%;flex:none;background:var(--dsw-alias-label-tertiary,#aaa)}
.ens-dot.run{background:#2fa84f;animation:ens-pulse 1.4s ease-in-out infinite}
.ens-dot.ok{background:#2fa84f}.ens-dot.bad{background:#d23b3b}.ens-dot.wait{background:#d9962b}
@keyframes ens-pulse{50%{opacity:.35}}
@media (prefers-reduced-motion:reduce){.ens-dot.run{animation:none}}
.ens-btn{font:inherit;font-size:12px;cursor:pointer;border-radius:8px;border:.5px solid var(--dsw-alias-border-l3,#bbb);background:transparent;color:var(--dsw-alias-label-primary,#222);padding:3px 10px}
.ens-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.06))}
.ens-btn:disabled{opacity:.45;cursor:default}
.ens-btn.go{border-color:var(--dsw-alias-state-business-primary,#4d6bfe);color:var(--dsw-alias-state-business-primary,#4d6bfe)}
.ens-btn.rej{color:var(--dsw-alias-state-error-primary,#c33)}
.ens-task{border:.5px solid var(--dsw-alias-border-l2,#d5d5d5);border-radius:10px;padding:8px 12px;display:flex;flex-direction:column;gap:3px;margin-bottom:8px}
.ens-task.here{border-color:var(--dsw-alias-state-business-primary,#4d6bfe)}
.ens-goal{overflow-wrap:anywhere}
.ens-task .ens-meta{display:flex;gap:6px;align-items:center;flex-wrap:wrap}
.ens-badge{font-size:11px;padding:0 7px;border-radius:6px;background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.06));color:var(--dsw-alias-label-secondary,#555)}
.ens-empty{color:var(--dsw-alias-label-tertiary,#888);font-size:12px;padding:6px 0}
.ens-pair{display:flex;gap:8px;align-items:center;margin-top:6px}
.ens-pair input{font:inherit;padding:3px 8px;border-radius:8px;border:.5px solid var(--dsw-alias-border-l3,#bbb);background:transparent;color:inherit}
`
      document.head.appendChild(tag)
    }

    // ---- data ----
    class Unauthorized extends Error {}
    async function api(path, init) {
      const r = await fetch(B + path, { credentials: 'same-origin', ...(init || {}) })
      if (r.status === 401 || r.status === 403) throw new Unauthorized(String(r.status))
      return r.json()
    }
    const q = (actor) => '?actor=' + encodeURIComponent(actor)

    function useBoard(sessionId) {
      const [state, setState] = useState({ phase: 'loading' })
      const alive = useRef(true)
      const refresh = useCallback(async () => {
        try {
          const sctx = await api('/api/session-context?sessionId=' + encodeURIComponent(sessionId))
          if (sctx.kind === 'none') { if (alive.current) setState({ phase: 'none', sctx }); return }
          const actor = sctx.actor
          const [teams, tasks, approvals] = await Promise.all([
            api('/api/teams' + q(actor)), api('/api/tasks' + q(actor)), api('/api/approvals' + q(actor)),
          ])
          const dispatcherSession = sctx.kind === 'dispatcher' ? sessionId : (sctx.dispatcherSessionId || null)
          if (alive.current) setState({ phase: 'ready', sctx, actor, dispatcherSession, teams: teams.items || [], tasks: tasks.items || [], approvals: approvals.items || [] })
        } catch (error) {
          if (!alive.current) return
          setState(error instanceof Unauthorized ? { phase: 'unauth' } : { phase: 'error', message: String(error) })
        }
      }, [sessionId])
      useEffect(() => {
        alive.current = true
        refresh()
        const timer = setInterval(refresh, 4000)
        let es
        try {
          es = new EventSource(B + '/events')
          const bump = () => refresh()
          for (const k of ['task', 'milestone', 'approval', 'team', 'scope', 'monitor']) es.addEventListener(k, bump)
          es.onmessage = bump
        } catch { /* polling only */ }
        return () => { alive.current = false; clearInterval(timer); if (es) es.close() }
      }, [refresh])
      return { state, refresh }
    }

    // ---- small pieces ----
    const avUrl = (id) => B + '/ui/avatars/' + encodeURIComponent(id || 'violin')
    function Avatar({ id, busy, small }) {
      const base = avUrl(id)
      const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
      const [hover, setHover] = useState(false)
      const [animOk, setAnimOk] = useState(true)
      const play = !reduce && animOk && (busy || hover)
      return h('img', {
        className: 'ens-av' + (small ? ' sm' : ''), alt: '', src: play ? base + '.webp' : base,
        onError: () => setAnimOk(false),
        onMouseEnter: () => setHover(true), onMouseLeave: () => setHover(false),
      })
    }
    const statusDot = (st) => h('span', { className: 'ens-dot ' + (st === 'running' || st === 'verifying' ? 'run' : st === 'succeeded' ? 'ok' : st === 'failed' || st === 'needs-takeover' ? 'bad' : st === 'queued' ? 'wait' : '') })

    function swarmLine(t) {
      const bits = []
      if (t.kind === 'verify') bits.push('验收任务·第 ' + (t.round || 1) + ' 轮')
      if (t.brief && typeof t.brief === 'object') {
        const b = t.brief
        const parts = [(b.owns || []).length ? '负责 ' + b.owns.join('、') : '', (b.mustNotTouch || []).length ? '不要碰 ' + b.mustNotTouch.join('、') : '', b.done ? '完成标准 ' + b.done : ''].filter(Boolean)
        if (parts.length) bits.push('简报：' + parts.join('；'))
      }
      const bc = [...(t.changes || [])].reverse().find((c) => c && c.briefCheck)?.briefCheck
      if (bc && bc.flagged) bits.push('简报越界 ' + ((bc.forbidden || []).length + (bc.outsideOwns || []).length) + ' 处')
      if (t.verification && t.verification.status) bits.push(VST[t.verification.status] || t.verification.status)
      if (t.monitor && t.monitor.kind) bits.push('监控：' + (MKIND[t.monitor.kind] || t.monitor.kind))
      return bits.join(' · ')
    }

    function memberSession(team, role, tasks) {
      const lm = team.load?.members?.[role]
      if (lm && lm.sessionId) return lm.sessionId
      const mine = tasks.filter((t) => t.teamId === team.id && t.role === role && t.workerSessionId)
      mine.sort((a, b) => String(b.startedAt || b.updatedAt || '').localeCompare(String(a.startedAt || a.updatedAt || '')))
      return (mine.find((t) => t.status === 'running') || mine[0])?.workerSessionId || null
    }

    // ---- the board ----
    function Board({ sessionId, openSession }) {
      ensureStyle()
      const { state, refresh } = useBoard(sessionId)
      const [note, setNote] = useState('')
      const go = (sid) => { try { openSession(sid) } catch (e) { setNote('打开会话失败：' + String(e && e.message || e)) } }
      const decide = async (id, allow, actor) => {
        await fetch(B + '/api/approvals/' + id + '/' + (allow ? 'approve' : 'reject') + q(actor), {
          method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ actor }),
        })
        refresh()
      }

      const head = (chips) => h('div', { className: 'ens-head' },
        h('h1', null, '合奏'), chips,
        h('span', { className: 'ens-links' },
          h('a', { href: B + '/ui/teams?session=' + encodeURIComponent(sessionId) + '#/graph', target: '_blank', rel: 'noopener' }, '协作图 / 回放'),
          h('a', { href: B + '/ui/teams?session=' + encodeURIComponent(sessionId), target: '_blank', rel: 'noopener' }, '团队管理')))
      const shell = (...kids) => h('div', { className: 'ens-root', 'data-ensemble-view': 'session' }, ...kids)

      if (state.phase === 'loading') return shell(head(null), h('p', { className: 'ens-hint' }, '连接中…'))
      if (state.phase === 'unauth') return shell(head(null), h('p', { className: 'ens-warn' }, '没有读取权限：请从 DSH 启动时打印的链接（带 ?token=）打开这个页面。合奏跟随 DSH 的登录状态，不需要另外配对。'))
      if (state.phase === 'error') return shell(head(null), h('p', { className: 'ens-warn' }, '读取失败：' + state.message))
      if (state.phase === 'none') return shell(head(null),
        h('p', { className: 'ens-hint' }, '这个会话不属于任何调度员的小队，所以这里没有看板。'),
        h('p', { className: 'ens-hint' }, '想用合奏：新建会话，智能体选「调度员」，一句话交代任务。之后调度员和它派出的成员会话，都会在各自的「合奏」标签里显示同一块看板。'))

      const { sctx, actor, teams, tasks, approvals, dispatcherSession } = state
      const hereTask = sctx.kind === 'member' ? sctx.taskId : null
      const hereRole = sctx.kind === 'member' ? sctx.role : null
      const chips = [
        h('span', { key: 'k', className: 'ens-chip me' }, sctx.kind === 'dispatcher' ? '本会话 = 调度员' : '本会话 = 成员 ' + (sctx.role || '') + (sctx.taskId ? ' · ' + String(sctx.taskId).slice(0, 13) : '')),
        h('span', { key: 'c', className: 'ens-chip' }, '团队 ' + teams.length + ' · 任务 ' + tasks.length + ' · 待审批 ' + approvals.length),
      ]
      const sorted = tasks.slice().sort((a, b) => String(b.startedAt || b.createdAt || '').localeCompare(String(a.startedAt || a.createdAt || '')))
      return shell(
        head(chips),
        note && h('p', { className: 'ens-warn' }, note),
        h('div', { className: 'ens-h2' }, '调度员'),
        h('div', { className: 'ens-grid' },
          h('div', { className: 'ens-card' + (sctx.kind === 'dispatcher' ? ' here' : '') },
            h('div', { className: 'ens-row' }, h(Avatar, { id: 'baton' }),
              h('div', { className: 'ens-grow' }, h('div', { className: 'ens-name' }, '调度员'), h('div', { className: 'ens-sub' }, '一句话派活 · 汇报里程碑')),
              h('button', { type: 'button', className: 'ens-btn go', disabled: !dispatcherSession || dispatcherSession === sessionId, onClick: () => go(dispatcherSession) }, dispatcherSession === sessionId ? '当前会话' : '对话 →')))),
        h('div', { className: 'ens-h2' }, '团队与成员'),
        teams.length === 0 && h('p', { className: 'ens-empty' }, '范围内没有团队。'),
        teams.map((team) => h('div', { key: team.id, className: 'ens-card team', style: { marginBottom: 10 } },
          h('div', { className: 'ens-row' },
            h('div', { className: 'ens-name' }, team.name || team.id),
            h('span', { className: 'ens-sub' }, (team.enabled === false ? '停用' : '启用') + ' · 运行 ' + (team.load?.running ?? 0) + ' / 排队 ' + (team.load?.queued ?? 0) + (team.project ? ' · ' + team.project : ''))),
          h('div', { className: 'ens-grid' }, (team.members || []).map((m) => {
            const lm = team.load?.members?.[m.role] || {}
            const sid = memberSession(team, m.role, tasks)
            const here = hereRole === m.role && (sctx.teamId ? sctx.teamId === team.id : true)
            return h('div', { key: m.role, className: 'ens-card' + (here ? ' here' : ''), 'data-member': m.role },
              h('div', { className: 'ens-row' },
                h(Avatar, { id: m.avatar || (m.kind === 'verifier' ? 'tuning-fork' : 'violin'), busy: (lm.running || 0) > 0 }),
                h('div', { className: 'ens-grow' },
                  h('div', { className: 'ens-name' }, m.role, m.kind === 'verifier' ? ' · 验收' : ''),
                  h('div', { className: 'ens-sub' }, (MODE[m.mode] || m.mode || '') + (m.writeGlobs?.length ? '(' + m.writeGlobs.join(',') + ')' : '') + ' · ' + (m.lifecycle === 'resident' ? '常驻' : '短工') + ' · 运行 ' + (lm.running || 0) + '/' + (lm.maxConcurrent ?? m.maxConcurrent ?? 1) + ' · 排队 ' + (lm.queued || 0))),
                h('button', { type: 'button', className: 'ens-btn go', disabled: !sid || sid === sessionId, title: sid ? '切换到这位成员的会话' : '这位成员还没有会话', onClick: () => go(sid) }, sid === sessionId ? '当前会话' : '对话 →')),
              m.description && h('div', { className: 'ens-sub' }, m.description))
          })))),
        h('div', { className: 'ens-h2' }, '任务'),
        sorted.length === 0 && h('p', { className: 'ens-empty' }, '范围内暂无任务。'),
        sorted.slice(0, 40).map((t) => {
          const team = teams.find((x) => x.id === t.teamId)
          const mem = (team?.members || []).find((x) => x.role === t.role)
          const line = swarmLine(t)
          return h('div', { key: t.id, className: 'ens-task' + (t.id === hereTask ? ' here' : ''), 'data-task': t.id },
            h('div', { className: 'ens-row' },
              statusDot(t.status),
              t.role && h(Avatar, { id: mem?.avatar || (t.kind === 'verify' ? 'tuning-fork' : 'violin'), busy: t.status === 'running', small: true }),
              h('span', { className: 'ens-name' }, t.role || '任务'),
              h('span', { className: 'ens-badge' }, (STATUS_LABEL[t.status] || t.status) + (t.needsTakeover ? ' · 待接管' : '')),
              h('span', { className: 'ens-sub ens-grow' }, String(t.id).slice(0, 13) + (t.teamId ? ' · ' + t.teamId : '')),
              h('button', { type: 'button', className: 'ens-btn', disabled: !t.workerSessionId || t.workerSessionId === sessionId, onClick: () => go(t.workerSessionId) }, t.workerSessionId === sessionId ? '当前会话' : '查看对话 / 轨迹 →')),
            h('div', { className: 'ens-goal' }, t.goal || t.prompt || ''),
            h('div', { className: 'ens-sub' }, t.lastSummary || '尚无节点'),
            line && h('div', { className: 'ens-sub' }, line))
        }),
        approvals.length > 0 && h('div', { className: 'ens-h2' }, '待审批'),
        approvals.map((a) => h('div', { key: a.id, className: 'ens-task' },
          h('div', { className: 'ens-row' }, h('span', { className: 'ens-name' }, a.toolName || 'tool'), h('span', { className: 'ens-badge' }, a.status)),
          h('div', { className: 'ens-sub' }, a.reason || a.command || a.id),
          h('div', { className: 'ens-row' },
            h('button', { type: 'button', className: 'ens-btn go', onClick: () => decide(a.id, true, actor) }, '批准'),
            h('button', { type: 'button', className: 'ens-btn rej', onClick: () => decide(a.id, false, actor) }, '拒绝')))),
      )
    }

    // ---- plugin body ----
    exports.inject = ['slots', 'locale', 'uiWorkspace']
    exports.apply = function apply(ctx) {
      ctx.effect(() => ctx.locale.register(NS, {
        zh: { 'view.ensemble': '合奏' },
        en: { 'view.ensemble': 'Ensemble' },
      }), 'dsh-ensemble: dictionaries')
      const t = ctx.locale.bind(NS)
      const openSession = (id) => ctx.uiWorkspace.openSession(id)

      // Session tab beside Chat / Trajectory: scoped to this session's dispatcher team.
      ctx.slots.inject('conversation.view', () => ctx.slots.register({
        name: 'conversation.view',
        id: VIEW_ID,
        order: 20,
        locale: NS,
        label: () => t('view.ensemble'),
        inject: (sessionId) => ({ sessionId, openSession }),
      }, function EnsembleView(props) { return h(Board, { sessionId: props.sessionId, openSession: props.openSession }) }))
    }

    return module.exports
  },
})
