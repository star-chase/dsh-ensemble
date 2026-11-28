/*
 * dsh-ensemble web client for @deepseek-ai/dsh@0.2.1-rc.3: the per-session 「合奏」 tab (swarm-style team view).
 *
 * Contract this file follows (read from the installed DSH client packages, see docs/sidebar-console.md):
 *  - a client bundle is `window.__ModuleLoader__.load({ id, factory })`; the factory receives ONLY `require`
 *    and returns `{ apply(ctx), inject: [service names] }` (what ui-schedule / ui-trajectory ship);
 *  - the shell's shared module table is react, react/jsx-runtime, react-dom, @deepseek-ai/cordis, zod, ...
 *    (no solid-js / cordis-client: the previous version of this file required them and never booted);
 *  - slot used: `conversation.view` (session tab next to Chat / Trajectory, scope: session). Only that: the view
 *    always shows the team of THE session it is opened in (no all-dispatchers view, no sidebar row).
 *
 * Four sub-tabs: 总览 (goal, threads, the team), 动态 (feed of posts), 成员, 关系图 (replay + hive / mentions).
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

    const VST = { suggested: '待验收', verifying: '验收中', fixing: '验收未通过·修复中', passed: '验收通过', failed: '验收未通过', unknown: '验收无结论', error: '验收出错', skipped: '无改动·未验收', cancelled: '验收已取消', unavailable: '没有可用的验收成员' }
    const MODE = { readonly: '只读', write: '可写', auto: '自动' }
    const TAG_COLOR = { 完成: 'ok', 通过: 'ok', 未通过: 'bad', 失败: 'bad', 受阻: 'bad', 验收问题: 'bad', 派单: 'acc', 交验收: 'acc', 复验: 'acc', 监控: 'warn', 请求审批: 'warn', 取消: 'bad', 改派: 'warn', 插话: 'acc', 新成员: 'ok', 移除成员: 'warn' }

    // ---------------------------------------------------------------- styles (own dark surface; DSH light/dark independent)
    function ensureStyle() {
      if (typeof document === 'undefined' || document.querySelector('style[data-plugin-css="dsh-ensemble"]')) return
      const tag = document.createElement('style')
      tag.setAttribute('data-plugin-css', 'dsh-ensemble')
      tag.textContent = `
.sw-root{--bg:#0d1017;--pn:#151a24;--pn2:#1b2130;--ln:#252d3d;--tx:#e7ebf3;--mu:#8a93a6;--acc:#6f8cff;--ok:#3ecf8e;--warn:#f0b64a;--bad:#ef6a6a;
  box-sizing:border-box;min-height:100%;overflow:visible;background:var(--bg);color:var(--tx);font-size:13px;line-height:19px;padding:0 0 200px}
.sw-root *{box-sizing:border-box}
.sw-top{position:sticky;top:0;z-index:5;background:var(--bg);border-bottom:1px solid var(--ln);padding:14px 28px 0}
.sw-title{display:flex;align-items:center;gap:12px;margin-bottom:10px}
.sw-title h1{font-size:18px;line-height:26px;margin:0;font-weight:600}
.sw-live{display:inline-flex;align-items:center;gap:6px;font-size:12px;color:var(--ok)}
.sw-live.idle{color:var(--mu)}
.sw-live i{width:8px;height:8px;border-radius:50%;background:currentColor;display:inline-block}
.sw-live:not(.idle) i{animation:sw-pulse 1.4s ease-in-out infinite}
@keyframes sw-pulse{50%{opacity:.3}}
@media (prefers-reduced-motion:reduce){.sw-live i,.sw-dot.run{animation:none!important}}
.sw-links{margin-left:auto;display:flex;gap:14px;font-size:12px}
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
.sw-thread{cursor:pointer;margin-bottom:6px;padding:7px 12px}.sw-thread.compact .sw-row{min-height:22px}.sw-thread:hover{border-color:#34406a}
.sw-chev{color:var(--mu);transition:transform .15s}.sw-chev.open{transform:rotate(90deg)}
.sw-av{width:34px;height:34px;object-fit:contain;border-radius:9px;background:var(--pn2);border:1px solid var(--ln);padding:2px;flex:none}
.sw-av.lg{width:52px;height:52px;border-radius:13px;padding:4px}.sw-av.sm{width:24px;height:24px;border-radius:7px;padding:1px}
.sw-av.click{cursor:pointer}.sw-av.click:hover{border-color:var(--acc)}
.sw-chips{display:flex;flex-wrap:wrap;gap:8px;margin-top:8px}
.sw-chip{display:inline-flex;align-items:center;gap:6px;font:inherit;font-size:12px;border-radius:999px;border:1px solid var(--ln);background:var(--pn);color:var(--mu);padding:3px 10px 3px 4px;cursor:pointer}
.sw-chip:hover{border-color:#34406a;color:var(--tx)}.sw-chip.on{border-color:var(--acc);color:var(--tx);background:#1a2240}
.sw-chip .sw-av{width:22px;height:22px;border-radius:50%;padding:1px}.sw-chip .c{font-size:11px;color:var(--mu)}
.sw-tools{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:10px}
.sw-tools input,.sw-tools select{font:inherit;font-size:12px;background:var(--pn);color:var(--tx);border:1px solid var(--ln);border-radius:8px;padding:5px 9px}
.sw-tools input[type=search]{min-width:200px}
.sw-pop{position:absolute;z-index:6;background:var(--pn2);border:1px solid var(--ln);border-radius:10px;padding:10px;margin-top:4px;display:flex;flex-direction:column;gap:6px;min-width:160px}
.sw-pop label{display:flex;gap:8px;align-items:center;font-size:12px;cursor:pointer}
.sw-post{display:flex;gap:10px;padding:10px 0;border-bottom:1px solid #1b2230}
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
.sw-seg{display:inline-flex;border:1px solid var(--ln);border-radius:8px;overflow:hidden}.sw-seg button{font:inherit;font-size:12px;background:var(--pn);color:var(--mu);border:0;padding:4px 12px;cursor:pointer}.sw-seg button.on{background:#1a2240;color:var(--tx)}
.sw-gsvg{width:100%;height:auto;background:var(--pn);border:1px solid var(--ln);border-radius:12px}
.sw-legend{display:flex;gap:16px;flex-wrap:wrap;margin-top:8px;font-size:12px;color:var(--mu)}
.sw-legend span{display:inline-flex;align-items:center;gap:6px}
.sw-legend i{width:14px;height:14px;border-radius:50%;display:inline-block;border:2px solid}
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

    function useSwarm(sessionId) {
      const [state, setState] = useState({ phase: 'loading' })
      const alive = useRef(true)
      const refresh = useCallback(async () => {
        try {
          const sb = await api('/api/session-board?sessionId=' + encodeURIComponent(sessionId))
          if (sb.kind === 'none') { if (alive.current) setState({ phase: 'none' }); return }
          const actor = sb.actor
          const [teams, tasks, approvals, drafts] = await Promise.all([api('/api/teams' + q(actor)), api('/api/tasks' + q(actor)), api('/api/approvals' + q(actor)), api('/api/requests' + q(actor))])
          if (alive.current) setState({ phase: 'ready', sb, actor, sessionId, teams: teams.items || [], tasks: tasks.items || [], approvals: approvals.items || [], drafts: drafts.items || [] })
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

    // ---------------------------------------------------------------- derived model
    const avUrl = (id) => B + '/ui/avatars/' + encodeURIComponent(id || 'violin')
    const clip = (s, n) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s }
    const hhmmss = (iso) => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleTimeString('zh-CN', { hour12: false }) }
    const dur = (ms) => { const s = Math.max(0, Math.round(ms / 1000)); return s >= 60 ? Math.floor(s / 60) + '分' + (s % 60) + '秒' : s + '秒' }
    const mkey = (team, role) => 'm:' + team + '/' + role

    function derive(state) {
      const { sb, teams, tasks, sessionId } = state
      const posts = sb.posts || []
      const people = new Map()
      people.set('user', { key: 'user', name: '你', role: '用户', avatar: null })
      people.set('dispatcher', { key: 'dispatcher', name: '调度员', role: '一句话派活 · 汇报里程碑', avatar: 'baton', model: sb.dispatcherModel || '', session: sb.dispatcherSessionId, dispatcher: true })
      people.set('monitor', { key: 'monitor', name: '监控', role: '看板监控（不调用模型）', avatar: null })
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
          title: isV ? '验收 · ' + (writer?.role || '?') + ' 第 ' + (t.round || 1) + ' 轮' : clip(t.goal || t.id, 56),
          desc: isV ? clip(writer?.goal || '', 80) : clip(t.brief?.done ? '完成标准：' + t.brief.done : (t.prompt || ''), 90),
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
      const [animOk, setAnimOk] = useState(true)
      const cls = 'sw-av' + (size ? ' ' + size : '') + (onClick ? ' click' : '')
      if (!id) {
        return h('span', { className: cls, onClick, style: { display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: size === 'lg' ? 22 : 14, color: 'var(--mu)' } }, person && person.key === 'user' ? '你' : '◎')
      }
      const base = avUrl(id)
      const play = !reduce && animOk && (busy || hover)
      return h('img', { className: cls, alt: '', src: play ? base + '.webp' : base, onError: () => setAnimOk(false), onClick, onMouseEnter: () => setHover(true), onMouseLeave: () => setHover(false) })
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
      return h('div', null, h('div', { className: 'sw-md' + (long && !open ? ' clamp' : '') }, body), long && h('button', { type: 'button', className: 'sw-more', onClick: () => setOpen(!open) }, open ? '收起' : '展开'))
    }

    const statusText = (t) => ({ running: '进行中', queued: '排队', succeeded: '已完成', failed: '失败', cancelled: '已取消', 'needs-takeover': '待接管' }[t] || t)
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
        state.approvals.length > 0 && h('div', { className: 'sw-card', style: { borderColor: 'var(--warn)', marginBottom: 12 } },
          h('div', { className: 'sw-h', style: { margin: '0 0 6px' } }, '待审批 ' + state.approvals.length),
          state.approvals.map((a) => h('div', { key: a.id, className: 'sw-row', style: { marginBottom: 6 } },
            h('span', { className: 'sw-grow' }, h('b', null, a.toolName || 'tool'), ' ', h('span', { className: 'sw-sub' }, clip(a.reason || a.command || a.id, 120))),
            h('button', { type: 'button', className: 'sw-btn go', onClick: () => go.decide(a.id, true) }, '批准'),
            h('button', { type: 'button', className: 'sw-btn rej', onClick: () => go.decide(a.id, false) }, '拒绝')))),
        (state.drafts || []).length > 0 && h('div', { className: 'sw-card', 'data-sw': 'drafts', style: { borderColor: 'var(--warn)', marginBottom: 12 } },
          h('div', { className: 'sw-h', style: { margin: '0 0 6px' } }, '待你确认的请求 ' + state.drafts.length),
          state.drafts.map((d) => h('div', { key: d.id, className: 'sw-row', 'data-draft': d.id, style: { marginBottom: 6, alignItems: 'flex-start' } },
            h('span', { className: 'sw-grow' }, h('b', null, '新建小队：' + (d.team?.name || d.id)), ' ', h('span', { className: 'sw-sub' }, ((d.team?.members) || []).map((m) => m.role + '（' + m.mode + (m.clamped ? '，已收紧' : '') + '）').join('、')),
              d.team?.description && h('div', { className: 'sw-sub' }, clip(d.team.description, 120))),
            h('button', { type: 'button', className: 'sw-btn go', 'data-confirm-draft': d.id, onClick: () => go.draft(d.id, true) }, '确认创建'),
            h('button', { type: 'button', className: 'sw-btn rej', onClick: () => go.draft(d.id, false) }, '放弃')))),
        h('div', { className: 'sw-h', style: { marginTop: 0 } }, '目标'),
        h('div', { className: 'sw-card sw-goal', 'data-sw': 'goal' },
          goal ? h('div', null, h('h2', null, goal.title), goal.text && goal.text !== goal.title && h('p', null, goal.text)) : h('p', { className: 'sw-sub' }, '还没有目标：对调度员说一句话，它会派活。')),
        work.length > 0 && h('div', { className: 'sw-card', style: { marginTop: 8, cursor: 'pointer' }, onClick: () => setTasksOpen(!tasksOpen), 'data-sw': 'done-row' },
          h('div', { className: 'sw-row' }, h('span', { className: 'sw-chev' + (tasksOpen ? ' open' : '') }, '▸'), h('b', null, doneWork.length + ' / ' + work.length + ' 个任务完成'),
            h('span', { className: 'sw-bar' }, h('b', { style: { width: (work.length ? 100 * doneWork.length / work.length : 0) + '%' } }))),
          tasksOpen && h('div', { style: { marginTop: 8 } }, work.map((t) => { const p = rp.prog.get(t.id); const done = p.k >= p.n; return h('div', { key: t.id, className: 'sw-row sw-sub', style: { padding: '2px 0' } }, h('span', { className: 'sw-dot ' + (done ? 'ok' : dotOf(t.task.status)) }), t.title, ' · ', people.get(t.members[0])?.name || '') }))),
        h('div', { className: 'sw-h' }, '线程 ' + shown.length),
        shown.length === 0 && h('div', { className: 'sw-empty' }, filter ? '这位成员还没有线程。' : '还没有线程：调度员派第一个任务后会出现。'),
        (allThreads || shown.length <= 4 ? shown : shown.slice(0, 3)).map((t) => {
          const p = rp.prog.get(t.id) || { k: 0, n: 1 }
          const done = p.k >= p.n && !rp.st.get(t.id).fail
          const open = !!openThreads[t.id]
          const st = rp.st.get(t.id)
          const label = st.fail ? '未通过' : done ? '已完成' : statusText(t.task.status)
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
                h('button', { type: 'button', className: 'sw-btn go', disabled: !t.session || t.session === state.sessionId, onClick: (e) => { e.stopPropagation(); go.open(t.session) } }, t.session === state.sessionId ? '当前会话' : '查看对话 / 轨迹 →')),
              t.task.lastSummary && h('div', { className: 'sw-sub', style: { marginTop: 6 } }, t.task.lastSummary),
              t.task.verification?.status && h('div', { className: 'sw-sub' }, VST[t.task.verification.status] || t.task.verification.status),
              (() => {
                const tk = t.task
                if (tk.kind === 'verify' || tk.status !== 'succeeded' || ['verifying', 'fixing', 'passed'].includes(tk.verification?.status)) return null
                const team = state.teams.find((x) => x.id === tk.teamId)
                const cands = ((tk.verification?.candidates || []).length ? tk.verification.candidates.map((c) => ({ teamId: c.teamId, role: c.role, kind: c.kind })) : ((team?.members) || []).filter((m) => m.mode === 'readonly' && m.role !== tk.role).map((m) => ({ teamId: team.id, role: m.role, kind: m.kind })))
                if (!cands.length) return null
                const pick = cands.find((c) => c.kind === 'verifier') || cands[0]
                return h('div', { className: 'sw-row', style: { marginTop: 6 } }, h('span', { className: 'sw-sub' }, '还没验收'), h('button', { type: 'button', className: 'sw-btn go', 'data-verify': tk.id, onClick: (e) => { e.stopPropagation(); go.verify(tk.id, pick.teamId, pick.role) } }, '交给 @' + pick.role + ' 验收'))
              })()))
        }),
        shown.length > 4 && h('button', { type: 'button', className: 'sw-btn', 'data-sw': 'threads-toggle', style: { marginBottom: 2 }, onClick: () => setAllThreads(!allThreads) }, allThreads ? '收起' : '展开全部 ' + shown.length + ' 个线程'),
        h('div', { className: 'sw-h' }, '团队'),
        h('div', { className: 'sw-card', 'data-sw': 'dispatcher-card' },
          h('div', { className: 'sw-row', style: { alignItems: 'flex-start' } },
            h(Avatar, { person: disp, size: 'lg', busy: running, onClick: disp.session ? () => go.open(disp.session) : undefined }),
            h('div', { className: 'sw-grow' },
              h('div', { className: 'sw-row' }, h('b', { style: { fontSize: 15 } }, '@调度员'), h('span', { className: 'sw-dot ' + (running ? 'run' : 'ok') }), h('span', { className: 'sw-sub' }, running ? '在调度' : '待命'), disp.model && h('span', { className: 'sw-tag' }, disp.model)),
              h('div', { className: 'sw-sub', style: { marginTop: 4 } }, lastDisp ? '#' + lastDisp.n + ' · ' + clip(lastDisp.text.replace(/[*`]/g, ''), 160) : '还没有发言'))),
          h('div', { className: 'sw-chips' },
            h('button', { type: 'button', className: 'sw-chip' + (!filter ? ' on' : ''), style: { paddingLeft: 10 }, onClick: () => setFilter('') }, '全部'),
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
          h('input', { type: 'search', placeholder: '搜索动态…', value: qs, onChange: (e) => setQs(e.target.value) }),
          h('span', { style: { position: 'relative' } },
            h('button', { type: 'button', className: 'sw-btn' + (Object.values(tags).some((v) => v === false) ? ' on' : ''), onClick: () => setPop(!pop) }, '过滤 ▾'),
            pop && h('div', { className: 'sw-pop' }, allTags.length === 0 ? h('span', { className: 'sw-sub' }, '暂无标签') : allTags.map((t) => h('label', { key: t }, h('input', { type: 'checkbox', checked: !off(t), onChange: () => setTags({ ...tags, [t]: off(t) }) }), '[' + t + ']')))),
          sel(from, setFrom, '任何发送者'), sel(to, setTo, '任何接收者'),
          h('button', { type: 'button', className: 'sw-btn' + (follow ? ' on' : ''), onClick: () => setFollow(!follow), 'aria-pressed': follow }, follow ? '● 跟随' : '○ 跟随')),
        h('div', { className: 'sw-chips', style: { marginTop: 0, marginBottom: 6 } }, [...counts.entries()].map(([k, c]) => h('button', { key: k, type: 'button', className: 'sw-chip' + (from === k ? ' on' : ''), onClick: () => setFrom(from === k ? '' : k) }, h(Avatar, { person: people.get(k) }), '@' + (people.get(k)?.name || k), ' ', h('span', { className: 'c' }, c)))),
        view.length === 0 && h('div', { className: 'sw-empty' }, posts.length ? '没有符合筛选的动态。' : '还没有动态。'),
        view.map((p) => { const sid = sessionOf(p); const who = people.get(p.from); return h('div', { key: p.n, className: 'sw-post', 'data-post': p.n },
          h(Avatar, { person: who, size: undefined, onClick: sid ? () => go.open(sid) : undefined }),
          h('div', { className: 'sw-grow' },
            h('div', { className: 'hd' }, h('span', { className: 'who' }, '@' + (who?.name || p.from)), h('span', { className: 'meta' }, '→ ' + p.to.map((k) => '@' + (people.get(k)?.name || k)).join(', ')), h('span', { className: 'meta' }, '#' + p.n + ' · ' + hhmmss(p.at)), p.tag && h('span', { className: 'sw-tag ' + (TAG_COLOR[p.tag] || '') }, '[' + p.tag + ']')),
            h(Md, { text: p.text }))) }),
        h('div', { ref: endRef }))
    }

    // ---------------------------------------------------------------- 成员
    function Members({ model, state, go }) {
      const { members, people, latestBy } = model
      const [qs, setQs] = useState('')
      const hit = (m) => !qs || (m.name + ' ' + m.role + ' ' + m.model).toLowerCase().includes(qs.toLowerCase())
      const disp = people.get('dispatcher')
      const line = (k) => { const p = latestBy.get(k); return p ? '#' + p.n + ' · ' + clip(p.text.replace(/[*`]/g, ''), 140) : '还没有发言' }
      const card = (m, extra) => h('div', { key: m.key, className: 'sw-card' + (model.hereKey === m.key ? ' here' : ''), style: { marginBottom: 8 }, 'data-member': m.name },
        h('div', { className: 'sw-row', style: { alignItems: 'flex-start' } },
          h(Avatar, { person: m, busy: (m.running || 0) > 0, onClick: m.session ? () => go.open(m.session) : undefined }),
          h('div', { className: 'sw-grow' },
            h('div', { className: 'sw-row' }, h('b', null, '@' + m.name), model.hereKey === m.key && h('span', { className: 'sw-tag acc' }, '本会话'), m.verifier && h('span', { className: 'sw-tag' }, '验收'), m.model && h('span', { className: 'sw-tag' }, m.model), extra),
            h('div', { className: 'sw-sub' }, m.role),
            m.mode && h('div', { className: 'sw-sub' }, (MODE[m.mode] || m.mode) + (m.writeGlobs && m.writeGlobs.length ? '(' + m.writeGlobs.join(',') + ')' : '') + ' · ' + (m.lifecycle === 'resident' ? '常驻' : '短工') + ' · 运行 ' + m.running + ' · 排队 ' + m.queued),
            h('div', { className: 'sw-sub', style: { marginTop: 4 } }, line(m.key))),
          h('button', { type: 'button', className: 'sw-btn go', disabled: !m.session || m.session === state.sessionId, onClick: () => go.open(m.session) }, m.session === state.sessionId ? '当前会话' : '对话 →')))
      return h('div', null,
        h('div', { className: 'sw-tools' }, h('input', { type: 'search', placeholder: '搜索成员…', value: qs, onChange: (e) => setQs(e.target.value) })),
        hit(disp) && card({ ...disp, role: '调度员 · ' + disp.role, running: 0, queued: 0, mode: null }, null),
        h('div', { className: 'sw-h' }, '团队 ' + members.filter(hit).length),
        members.filter(hit).map((m) => card(m)))
    }

    // ---------------------------------------------------------------- 关系图
    function hexPath(cx, cy, r) {
      const pts = []
      for (let i = 0; i < 6; i += 1) { const a = Math.PI / 6 + i * Math.PI / 3; pts.push((cx + r * Math.cos(a)).toFixed(1) + ',' + (cy + r * Math.sin(a)).toFixed(1)) }
      return 'M' + pts.join('L') + 'Z'
    }
    function Graph({ model, state, go, cursor, setCursor, live, setLive }) {
      const { posts, threads, people } = model
      const [view, setView] = useState('hive')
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
        h('button', { type: 'button', className: 'sw-btn', title: '回到开头', onClick: () => { setPlaying(false); set(0) } }, '⏮'),
        h('button', { type: 'button', className: 'sw-btn', title: '上一条', onClick: () => { setPlaying(false); set(cur - 1) } }, '◀'),
        h('button', { type: 'button', className: 'sw-btn on', title: playing ? '暂停' : '播放', onClick: () => { if (!playing && cur >= total) set(0); setPlaying(!playing) } }, playing ? '⏸' : '▶'),
        h('button', { type: 'button', className: 'sw-btn', title: '下一条', onClick: () => { setPlaying(false); set(cur + 1) } }, '▶|'),
        h('input', { type: 'range', min: 0, max: total, value: cur, onChange: (e) => { setPlaying(false); set(Number(e.target.value)) }, 'aria-label': '回放进度' }),
        h('span', { className: 'sw-sub' }, cur + '/' + total + ' · ' + total + ' 条动态，历时 ' + dur(span)),
        h('button', { type: 'button', className: 'sw-btn' + (live ? ' on' : ''), onClick: () => { setPlaying(false); setLive(true) } }, '● 实时'),
        h('span', { className: 'sw-seg' }, h('button', { type: 'button', className: view === 'hive' ? 'on' : '', onClick: () => setView('hive') }, '蜂巢'), h('button', { type: 'button', className: view === 'mentions' ? 'on' : '', onClick: () => setView('mentions') }, '提及')),
        h('select', { value: pacing, onChange: (e) => setPacing(e.target.value), 'aria-label': '节奏' }, h('option', { value: 'even' }, '节奏：匀速'), h('option', { value: 'real' }, '节奏：按真实间隔')),
        h('select', { value: speed, onChange: (e) => setSpeed(Number(e.target.value)), 'aria-label': '速度' }, [0.5, 1, 2, 4, 8].map((s) => h('option', { key: s, value: s }, s + '×'))))
      const lastPost = cur > 0 ? posts[cur - 1] : null
      const svg = view === 'hive' ? HiveSvg({ model, rp, lastPost, go }) : MentionsSvg({ model, cur, lastPost, go })
      return h('div', null, bar, svg,
        view === 'hive' && h('div', { className: 'sw-legend' },
          h('span', null, h('i', { style: { borderColor: 'var(--ok)' } }), '任务完成'), h('span', null, h('i', { style: { borderColor: 'var(--acc)', boxShadow: '0 0 6px var(--acc)' } }), '刚发出消息'), h('span', null, h('i', { style: { borderColor: 'var(--warn)', borderStyle: 'dashed' } }), '被等待')),
        lastPost && h('div', { className: 'sw-sub', style: { marginTop: 8 } }, '#' + lastPost.n + ' @' + (people.get(lastPost.from)?.name || lastPost.from) + ' → ' + lastPost.to.map((k) => '@' + (people.get(k)?.name || k)).join(', ') + (lastPost.tag ? ' [' + lastPost.tag + ']' : '') + ' ' + clip(lastPost.text.replace(/[*`]/g, ''), 120)))
    }

    function HiveSvg({ model, rp, lastPost, go }) {
      const { threads, people } = model
      const W = 960; const H = 600; const cx = W / 2; const cy = H / 2
      const work = threads.filter((t) => t.kind === 'work')
      const done = work.filter((t) => { const p = rp.prog.get(t.id); return p.k >= p.n && !rp.st.get(t.id).fail }).length
      const hexR = work.length > 4 ? 92 : 104
      const ringR = Math.min(220, Math.max(170, 60 + work.length * 34))
      const waitedOn = new Set([...rp.waiting.keys()])
      const justFrom = lastPost ? lastPost.from : null
      const justTo = lastPost ? lastPost.to : []
      const memberNode = (k, x, y, tid, i) => {
        const m = people.get(k); if (!m) return null
        const th = rp.st.get(tid); const prog = rp.prog.get(tid)
        const doneM = th && prog && prog.k >= prog.n && !th.fail
        const wait = waitedOn.has(k) && rp.waiting.get(k) === tid
        const just = justFrom === k || justTo.includes(k)
        const ring = just ? 'var(--acc)' : doneM ? 'var(--ok)' : wait ? 'var(--warn)' : '#2d3650'
        return h('g', { key: k + tid, 'data-hex-member': m.name, style: { cursor: m.session ? 'pointer' : 'default' }, onClick: () => m.session && go.open(m.session) },
          h('circle', { cx: x, cy: y, r: 21, fill: '#10141d', stroke: ring, strokeWidth: 2.5, strokeDasharray: wait && !just ? '5 4' : undefined, style: just ? { filter: 'drop-shadow(0 0 6px var(--acc))' } : undefined }),
          m.avatar ? h('image', { href: avUrl(m.avatar), x: x - 15, y: y - 15, width: 30, height: 30 }) : h('text', { x, y: y + 4, textAnchor: 'middle', fill: '#8a93a6', fontSize: 12 }, '◎'),
          h('circle', { cx: x + 15, cy: y + 15, r: 5, fill: doneM ? 'var(--ok)' : wait ? 'var(--warn)' : '#8a93a6', stroke: '#0d1017', strokeWidth: 1.5 }),
          h('text', { x, y: y + 36, textAnchor: 'middle', fill: '#c7cede', fontSize: 11 }, '@' + m.name))
      }
      const nodes = work.map((t, i) => {
        const ang = -Math.PI / 2 + (2 * Math.PI * i) / Math.max(1, work.length)
        const x = cx + ringR * Math.cos(ang) * 1.35; const y = cy + ringR * Math.sin(ang)
        const p = rp.prog.get(t.id); const st = rp.st.get(t.id)
        const dn = p.k >= p.n && !st.fail
        const waitingT = st.dispatched && !dn
        const vts = threads.filter((v) => v.kind === 'verify' && v.writerId === t.id)
        const mem = [t.members[0], ...new Set(vts.map((v) => v.members[0]))]
        return h('g', { key: t.id, 'data-hex': t.id },
          h('line', { x1: cx, y1: cy, x2: x, y2: y, stroke: waitingT ? 'var(--warn)' : dn ? 'var(--ok)' : '#2d3650', strokeWidth: 1.6, strokeDasharray: waitingT ? '6 5' : undefined, opacity: st.dispatched ? 1 : 0.35 }),
          h('path', { d: hexPath(x, y, hexR), fill: '#151a24', stroke: dn ? 'var(--ok)' : '#2d3650', strokeWidth: dn ? 2 : 1.4, opacity: st.dispatched ? 1 : 0.55 }),
          h('text', { x, y: y - hexR + 24, textAnchor: 'middle', fill: '#e7ebf3', fontSize: 12, fontWeight: 600 }, clip(t.title, 12)),
          h('text', { x, y: y - hexR + 40, textAnchor: 'middle', fill: dn ? 'var(--ok)' : '#8a93a6', fontSize: 11 }, p.k + '/' + p.n),
          mem.map((k, j) => memberNode(k, x + (j - (mem.length - 1) / 2) * 52, y + 12, t.id, j)))
      })
      const disp = people.get('dispatcher')
      const dJust = justFrom === 'dispatcher' || justTo.includes('dispatcher')
      return h('svg', { className: 'sw-gsvg', viewBox: '0 0 ' + W + ' ' + H, 'data-sw': 'hive', role: 'img', 'aria-label': '蜂巢图' },
        nodes,
        h('g', { 'data-hex': 'dispatcher', style: { cursor: disp.session ? 'pointer' : 'default' }, onClick: () => disp.session && go.open(disp.session) },
          h('path', { d: hexPath(cx, cy, 70), fill: '#1a2240', stroke: dJust ? 'var(--acc)' : '#34406a', strokeWidth: 2.5, style: dJust ? { filter: 'drop-shadow(0 0 8px var(--acc))' } : undefined }),
          h('image', { href: avUrl('baton'), x: cx - 20, y: cy - 38, width: 40, height: 40 }),
          h('text', { x: cx, y: cy + 22, textAnchor: 'middle', fill: '#e7ebf3', fontSize: 12, fontWeight: 600 }, '@调度员'),
          h('text', { x: cx, y: cy + 38, textAnchor: 'middle', fill: 'var(--ok)', fontSize: 11 }, done + ' / ' + work.length + ' 完成')))
    }

    function MentionsSvg({ model, cur, lastPost, go }) {
      const { posts, people } = model
      const used = new Set(['user', 'dispatcher'])
      const edges = new Map()
      posts.slice(0, cur).forEach((p) => { used.add(p.from); p.to.forEach((t) => { used.add(t); const k = p.from + '>' + t; edges.set(k, (edges.get(k) || 0) + 1) }) })
      const keys = [...used].filter((k) => people.has(k))
      const W = 960; const H = 560; const cx = W / 2; const cy = H / 2
      const pos = {}
      const others = keys.filter((k) => k !== 'dispatcher')
      pos.dispatcher = [cx, cy]
      others.forEach((k, i) => { const a = -Math.PI / 2 + (2 * Math.PI * i) / Math.max(1, others.length); pos[k] = [cx + 300 * Math.cos(a), cy + 200 * Math.sin(a)] })
      const lastKey = lastPost ? lastPost.from + '>' + lastPost.to[0] : ''
      return h('svg', { className: 'sw-gsvg', viewBox: '0 0 ' + W + ' ' + H, 'data-sw': 'mentions', role: 'img', 'aria-label': '提及图' },
        h('defs', null, h('marker', { id: 'sw-arr', viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 6, markerHeight: 6, orient: 'auto' }, h('path', { d: 'M0,0L10,5L0,10z', fill: '#4a5678' }))),
        [...edges.entries()].map(([k, c]) => {
          const [a, b] = k.split('>'); if (!pos[a] || !pos[b]) return null
          const [x1, y1] = pos[a]; const [x2, y2] = pos[b]
          const dx = x2 - x1; const dy = y2 - y1; const len = Math.hypot(dx, dy) || 1
          const sx = x1 + dx / len * 28; const sy = y1 + dy / len * 28; const ex = x2 - dx / len * 32; const ey = y2 - dy / len * 32
          const hot = k === lastKey
          return h('g', { key: k }, h('line', { x1: sx, y1: sy, x2: ex, y2: ey, stroke: hot ? 'var(--acc)' : '#4a5678', strokeWidth: 1 + Math.min(6, c * 0.8), markerEnd: 'url(#sw-arr)', opacity: hot ? 1 : 0.8 }),
            h('text', { x: (sx + ex) / 2, y: (sy + ey) / 2 - 4, fill: '#8a93a6', fontSize: 10, textAnchor: 'middle' }, c))
        }),
        keys.map((k) => { const m = people.get(k); const [x, y] = pos[k]; const sid = m.session
          return h('g', { key: k, 'data-node': m.name, style: { cursor: sid ? 'pointer' : 'default' }, onClick: () => sid && go.open(sid) },
            h('circle', { cx: x, cy: y, r: 27, fill: '#151a24', stroke: lastPost && (lastPost.from === k || lastPost.to.includes(k)) ? 'var(--acc)' : '#34406a', strokeWidth: 2 }),
            m.avatar ? h('image', { href: avUrl(m.avatar), x: x - 19, y: y - 19, width: 38, height: 38 }) : h('text', { x, y: y + 5, textAnchor: 'middle', fill: '#8a93a6', fontSize: 14 }, k === 'user' ? '你' : '◎'),
            h('text', { x, y: y + 44, textAnchor: 'middle', fill: '#c7cede', fontSize: 11 }, '@' + m.name)) }))
    }

    // ---------------------------------------------------------------- the tab
    function SwarmView({ sessionId, openSession }) {
      ensureStyle()
      const { state, refresh } = useSwarm(sessionId)
      const [tab, setTab] = useState('overview')
      const [filter, setFilter] = useState('')
      const [cursor, setCursor] = useState(0)
      const [live, setLive] = useState(true)
      const [note, setNote] = useState('')
      const go = useMemo(() => ({
        open: (sid) => { if (!sid) return; try { openSession(sid) } catch (e) { setNote('打开会话失败：' + String(e && e.message || e)) } },
        draft: async (id, ok) => {
          const actor = state.actor
          const r = await fetch(B + '/api/requests/' + encodeURIComponent(id) + '/' + (ok ? 'confirm' : 'reject') + q(actor), { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(ok ? { team: {} } : {}) }).then((x) => x.json()).catch(() => ({}))
          if (!r.ok) setNote((ok ? '确认失败：' : '操作失败：') + (r.error || ''))
          refresh()
        },
        verify: async (taskId, teamId, role) => {
          const actor = state.actor
          const r = await fetch(B + '/api/tasks/' + encodeURIComponent(taskId) + '/verify' + q(actor), { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ team: teamId, role, actor }) }).then((x) => x.json()).catch(() => ({}))
          setNote(r.ok ? '已交给 ' + role + ' 验收' : '验收没有派出：' + (r.error || ''))
          refresh()
        },
        decide: async (id, allow) => {
          const actor = state.actor
          await fetch(B + '/api/approvals/' + id + '/' + (allow ? 'approve' : 'reject') + q(actor), { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ actor }) })
          refresh()
        },
      }), [openSession, state.actor, refresh])
      const shell = (kids, top) => h('div', { className: 'sw-root', 'data-ensemble-view': 'session' }, top, h('div', { className: 'sw-body' }, kids))
      const titleBar = (teamTitle, liveOn, counts) => h('div', { className: 'sw-top' },
        h('div', { className: 'sw-title' }, h('h1', null, teamTitle || '合奏'),
          h('span', { className: 'sw-live' + (liveOn ? '' : ' idle'), 'data-sw': 'live' }, h('i'), liveOn ? '实时' : '空闲')),
        h('div', { className: 'sw-tabs', role: 'tablist' }, [['overview', '总览'], ['board', '动态', counts && counts.posts], ['members', '成员', counts && counts.members], ['graph', '关系图']].map(([id, label, n]) =>
          h('button', { key: id, type: 'button', role: 'tab', 'aria-selected': tab === id, 'data-sw-tab': id, className: 'sw-tab', onClick: () => setTab(id) }, label, n != null && h('span', { className: 'n' }, n)))))
      if (state.phase === 'loading') return shell(h('p', { className: 'sw-sub' }, '连接中…'), titleBar('', false))
      if (state.phase === 'unauth') return shell(h('p', { className: 'sw-warn' }, '没有读取权限：请从 DSH 启动时打印的链接（带 ?token=）打开这个页面。合奏跟随 DSH 的登录状态，不需要另外配对。'), titleBar('', false))
      if (state.phase === 'error') return shell(h('p', { className: 'sw-warn' }, '读取失败：' + state.message), titleBar('', false))
      if (state.phase === 'none') return shell([h('p', { key: 1, className: 'sw-sub' }, '这个会话不属于任何调度员的小队，所以这里没有看板。'), h('p', { key: 2, className: 'sw-sub' }, '想用合奏：新建会话，智能体选「调度员」，一句话交代任务。之后调度员和它派出的成员会话，都会在各自的「合奏」标签里显示这支小队。')], titleBar('', false))
      const model = derive(state)
      const liveOn = state.tasks.some((t) => ['running', 'queued', 'verifying'].includes(t.status))
      const teamTitle = state.teams.map((t) => t.name || t.id).join(' · ')
      const overviewReplay = replay(model, model.posts.length)
      const body = tab === 'overview' ? h(Overview, { model, state, go, filter, setFilter, live: overviewReplay })
        : tab === 'board' ? h(Board, { model, state, go })
        : tab === 'members' ? h(Members, { model, state, go })
        : h(Graph, { model, state, go, cursor, setCursor, live, setLive })
      return shell([note && h('p', { key: 'n', className: 'sw-warn' }, note), h('div', { key: 'b' }, body)], titleBar(teamTitle, liveOn, { posts: model.posts.length, members: model.members.length + 1 }))
    }

    // ---------------------------------------------------------------- plugin body
    exports.inject = ['slots', 'locale', 'uiWorkspace']
    exports.apply = function apply(ctx) {
      ctx.effect(() => ctx.locale.register(NS, {
        zh: { 'view.ensemble': '合奏' },
        en: { 'view.ensemble': '合奏' }, // the tab is called 「合奏」 in every language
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
      }, function EnsembleView(props) { return h(SwarmView, { sessionId: props.sessionId, openSession: props.openSession }) }))
    }

    return module.exports
  },
})
