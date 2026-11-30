/**
 * Pure derived view model and replay state machine for the Ensemble UI.
 */
import { curLang, DICT, T } from './i18n.js'
import { B } from './store.js'

export const avUrl = (id?: string | null) => `${B}/ui/avatars/${encodeURIComponent(id || 'violin')}`

export const clip = (s: any, n: number) => {
  const t = String(s || '')
    .replace(/\s+/g, ' ')
    .trim()
  return t.length > n ? `${t.slice(0, n - 1)}…` : t
}

export const hhmmss = (iso: string) => {
  const d = new Date(iso)
  return Number.isNaN(d.getTime())
    ? ''
    : d.toLocaleTimeString(curLang() === 'zh' ? 'zh-CN' : 'en-GB', { hour12: false })
}

export const dur = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000))
  return s >= 60 ? T('dur.ms', { m: Math.floor(s / 60), s: s % 60 }) : T('dur.s', { s })
}

export const mkey = (team: string, role: string) => `m:${team}/${role}`

export const statusText = (t: string) => (DICT.zh[`st.${t}`] ? T(`st.${t}`) : t)

export const dotOf = (t: string) =>
  t === 'running' || t === 'verifying'
    ? 'run'
    : t === 'succeeded'
      ? 'ok'
      : t === 'failed' || t === 'needs-takeover'
        ? 'bad'
        : t === 'queued'
          ? 'wait'
          : ''

export const reducedMotion = () =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

export function derive(state: any) {
  const { sb, teams, tasks, sessionId } = state
  const posts: any[] = sb.posts || []
  const people = new Map<string, any>()
  people.set('user', { key: 'user', name: T('you'), role: T('role.user'), avatar: null })
  people.set('dispatcher', {
    key: 'dispatcher',
    name: T('dispatcher'),
    role: T('role.dispatcher'),
    avatar: 'baton',
    model: sb.dispatcherModel || '',
    session: sb.dispatcherSessionId,
    dispatcher: true,
  })
  people.set('monitor', { key: 'monitor', name: T('monitor'), role: T('role.monitor'), avatar: null })
  const latestTask = (team: any, role: string) => {
    const mine = tasks.filter((t: any) => t.teamId === team.id && t.role === role && t.workerSessionId)
    mine.sort((a: any, b: any) =>
      String(b.startedAt || b.updatedAt || '').localeCompare(String(a.startedAt || a.updatedAt || '')),
    )
    return mine.find((t: any) => t.status === 'running') || mine[0] || null
  }
  const members: any[] = []
  for (const team of teams) {
    for (const m of team.members || []) {
      const lm = team.load?.members?.[m.role] || {}
      const lt = latestTask(team, m.role)
      const p = {
        key: mkey(team.id, m.role),
        name: m.role,
        role: m.description || '',
        avatar: m.avatar || (m.kind === 'verifier' ? 'tuning-fork' : 'violin'),
        model: (m.provider ? `${m.provider}/` : '') + (m.model || ''),
        mode: m.mode,
        writeGlobs: m.writeGlobs,
        lifecycle: m.lifecycle,
        verifier: m.kind === 'verifier',
        team: team.id,
        running: lm.running || 0,
        queued: lm.queued || 0,
        session: lm.sessionId || lt?.workerSessionId || null,
      }
      members.push(p)
      people.set(p.key, p)
    }
  }
  const latestBy = new Map<string, any>()
  const counts = new Map<string, number>()
  for (const p of posts) {
    latestBy.set(p.from, p)
    counts.set(p.from, (counts.get(p.from) || 0) + 1)
  }
  const byId = new Map<string, any>(tasks.map((t: any) => [t.id, t]))
  const verifyOf = new Map<string, any[]>()
  for (const t of tasks) {
    if (t.kind === 'verify' && t.verifiesTaskId) {
      const l = verifyOf.get(t.verifiesTaskId) || []
      l.push(t)
      verifyOf.set(t.verifiesTaskId, l)
    }
  }
  const sorted = tasks
    .slice()
    .sort((a: any, b: any) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')))
  const keyOf = (t: any) => mkey(t.teamId, t.role)
  const threads: any[] = []
  for (const t of sorted) {
    const isV = t.kind === 'verify'
    const writer = isV ? byId.get(t.verifiesTaskId) : null
    const vts = isV ? [] : verifyOf.get(t.id) || []
    threads.push({
      id: t.id,
      kind: isV ? 'verify' : 'work',
      task: t,
      title: isV ? T('verify.title', { role: writer?.role || '?', n: t.round || 1 }) : clip(t.goal || t.id, 56),
      desc: isV
        ? clip(writer?.goal || '', 80)
        : clip(t.brief?.done ? T('done.criteria', { x: t.brief.done }) : t.prompt || '', 90),
      members: isV ? [keyOf(t), writer ? keyOf(writer) : null].filter(Boolean) : [keyOf(t), ...new Set(vts.map(keyOf))],
      writerId: writer?.id || null,
      hasVerify:
        !isV &&
        (vts.length > 0 || Boolean(t.verification && t.verification.status && t.verification.status !== 'skipped')),
      session: t.workerSessionId || null,
    })
  }
  const hereKey =
    state.sb.kind === 'member' ? mkey(state.sb.teamId || state.sb.task?.teamId || '', state.sb.role || '') : null
  return { people, members, posts, threads, latestBy, counts, byId, hereKey, sessionId }
}

export function replay(model: any, cursor: number) {
  const { posts, threads, byId } = model
  const st = new Map<string, any>(
    threads.map((t: any) => [t.id, { dispatched: false, reported: false, verified: false, vDone: false, fail: false }]),
  )
  const waiting = new Map<string, string>()
  let last: any = null
  for (let i = 0; i < Math.min(cursor, posts.length); i += 1) {
    const p = posts[i]
    last = p
    const s = p.thread ? st.get(p.thread) : null
    const t = p.thread ? byId.get(p.thread) : null
    if (p.kind === 'dispatch' && s) {
      s.dispatched = true
      waiting.set(p.to[0], p.thread)
    } else if (p.kind === 'report' && s && t) {
      if (t.kind === 'verify') {
        s.dispatched = true
        s.reported = true
        s.vDone = true
        waiting.delete(p.from)
        const w = st.get(t.verifiesTaskId)
        if (w) {
          if (p.tag === '通过') {
            w.verified = true
            w.fail = false
          } else if (p.tag === '未通过') w.fail = true
        }
      } else {
        s.reported = true
        if (/失败|受阻/.test(p.tag)) s.fail = true
        waiting.delete(p.from)
      }
    } else if ((p.kind === 'verify' || p.kind === 'resubmit') && s) {
      waiting.set(p.to[0], p.thread)
    } else if (p.kind === 'failed' && s) {
      s.fail = true
    }
  }
  const prog = new Map<string, { k: number; n: number }>()
  for (const th of threads) {
    const s = st.get(th.id)
    if (th.kind === 'verify') prog.set(th.id, { k: s.vDone ? 1 : 0, n: 1 })
    else {
      const n = th.hasVerify ? 3 : 2
      prog.set(th.id, {
        k: (s.dispatched ? 1 : 0) + (s.reported ? 1 : 0) + (th.hasVerify ? (s.verified ? 1 : 0) : 0),
        n,
      })
    }
  }
  return { st, prog, waiting, last }
}
