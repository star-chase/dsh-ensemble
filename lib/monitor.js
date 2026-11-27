/**
 * Stall monitor: a plugin-side watchdog (no model, no tokens). It looks at the board's own state on a timer and
 * finds work that stopped moving:
 *   stuck         a member's turn is open but nothing happened for `stallMs` (hung command / request)
 *   idle-running  a task still says running but its member is idle or gone for `quietMs` (finish never arrived)
 *   all-quiet     every member of a dispatcher is idle, the dispatcher is idle for `quietMs`, and something is
 *                 still unfinished (queued, needs takeover, verification suggested / without a verdict)
 * Work waiting on a human approval is never a stall. The board turns findings into ONE short scoped wake per
 * dispatcher (deduped per episode, with a cooldown); the plugin never cancels or reassigns on its own.
 */
import { clipAtBoundary } from './report.js'

export const MONITOR_DEFAULTS = {
  enabled: true,
  intervalMs: 15000,
  stallMs: 240000,
  quietMs: 120000,
  cooldownMs: 120000,
  maxPerTask: 3,
}

export function monitorOptions(config = {}) {
  const num = (v, d, min) => { const n = Number(v); return Number.isFinite(n) && n >= min ? n : d }
  return {
    enabled: config.monitor !== false,
    intervalMs: num(config.monitorIntervalMs, MONITOR_DEFAULTS.intervalMs, 1000),
    stallMs: num(config.monitorStallMs, MONITOR_DEFAULTS.stallMs, 1000),
    quietMs: num(config.monitorQuietMs, MONITOR_DEFAULTS.quietMs, 1000),
    cooldownMs: num(config.monitorCooldownMs, MONITOR_DEFAULTS.cooldownMs, 0),
    maxPerTask: num(config.monitorMaxPerTask, MONITOR_DEFAULTS.maxPerTask, 1),
  }
}

const ms = (iso) => { const t = Date.parse(iso || ''); return Number.isFinite(t) ? t : 0 }
const UNFINISHED_VERIFY = new Set(['suggested', 'unknown', 'error'])

/**
 * Pure evaluation of one tick.
 * @param {object} p
 * @param {number} p.now
 * @param {object[]} p.tasks              task records
 * @param {(sid:string)=>({at:number,type?:string}|undefined)} p.activityOf  last event seen per session
 * @param {(sid:string)=>('running'|'idle'|null)} p.agentStatus           null = no live agent
 * @param {Set<string>} p.pendingSessions  member sessions with a pending (human) approval
 * @param {(dispatcherId:string)=>({sessionId:string,status:'running'|'idle'|null,lastAt:number}|null)} p.dispatcherOf
 * @param {number} [p.floor]               ignore activity older than this (plugin start)
 * @param {object} p.opts                  monitorOptions()
 * @returns {object[]} findings {kind, key, taskId?, taskIds?, dispatcherId, sinceMs, role?, items?}
 */
export function evaluateStalls({ now, tasks = [], activityOf, agentStatus, pendingSessions = new Set(), dispatcherOf, floor = 0, opts }) {
  const out = []
  const busyByDispatcher = new Map() // dispatcherId -> a member turn is open and recently active
  for (const t of tasks) {
    if (t.status !== 'running' || t.needsTakeover) continue
    const sid = t.workerSessionId ? String(t.workerSessionId) : null
    if (!sid) continue
    const did = t.dispatcherId || t.sourceSessionId || ''
    const act = activityOf(sid)
    const lastAt = Math.max(act?.at || 0, ms(t.startedAt || t.createdAt), floor)
    const status = agentStatus(sid)
    const quiet = now - lastAt
    if (pendingSessions.has(sid)) { busyByDispatcher.set(did, true); continue } // waiting on the user, not stalled
    if (status === 'running') {
      if (quiet > opts.stallMs) out.push({ kind: 'stuck', key: `stuck:${t.id}:${lastAt}`, taskId: t.id, role: t.role, dispatcherId: did, sinceMs: quiet })
      else busyByDispatcher.set(did, true)
    } else if (quiet > opts.quietMs) {
      out.push({ kind: 'idle-running', key: `idle-running:${t.id}:${lastAt}`, taskId: t.id, role: t.role, dispatcherId: did, sinceMs: quiet, gone: status === null })
    } else busyByDispatcher.set(did, true)
  }
  // all-quiet: per dispatcher, nothing is moving but something is unfinished
  const byDispatcher = new Map()
  for (const t of tasks) {
    const did = t.dispatcherId || t.sourceSessionId || ''
    if (!did) continue
    let why = null
    if (t.status === 'queued') why = 'queued'
    else if (t.status === 'needs-takeover' || t.needsTakeover) why = 'needs-takeover'
    else if (t.status === 'succeeded' && t.kind !== 'verify' && UNFINISHED_VERIFY.has(t.verification?.status)) why = `verify-${t.verification.status}`
    if (!why) continue
    if (!byDispatcher.has(did)) byDispatcher.set(did, [])
    byDispatcher.get(did).push({ taskId: t.id, role: t.role, why })
  }
  for (const [did, items] of byDispatcher) {
    if (busyByDispatcher.get(did)) continue
    if (tasks.some((t) => (t.dispatcherId || t.sourceSessionId) === did && t.status === 'running' && !t.needsTakeover && agentStatus(String(t.workerSessionId || '')) === 'running')) continue
    const d = dispatcherOf(did)
    if (!d || d.status !== 'idle') continue
    const quiet = now - Math.max(d.lastAt || 0, floor)
    if (quiet <= opts.quietMs) continue
    const sig = items.map((x) => `${x.taskId}:${x.why}`).sort().join(',')
    out.push({ kind: 'all-quiet', key: `all-quiet:${did}:${sig}:${Math.max(d.lastAt || 0, floor)}`, dispatcherId: did, taskIds: items.map((x) => x.taskId), items, sinceMs: quiet })
  }
  return out
}

const mins = (v) => `${Math.max(1, Math.round(v / 60000))} 分钟`
const WHY = { queued: '排队中', 'needs-takeover': '需要接管', 'verify-suggested': '待验收', 'verify-unknown': '验收无结论', 'verify-error': '验收出错' }

/** One short line per finding (ids and roles are plugin data; no member text). */
export function findingLine(f) {
  if (f.kind === 'stuck') return `任务 ${f.taskId}（${f.role || '成员'}）已经 ${mins(f.sinceMs)}没有任何动静（回合还开着，可能卡在某个命令或模型请求上）`
  if (f.kind === 'idle-running') return `任务 ${f.taskId}（${f.role || '成员'}）显示进行中，但成员${f.gone ? '会话已不在' : '已经空闲'} ${mins(f.sinceMs)}，没有收到完成通知`
  if (f.kind === 'all-quiet') return `成员和你都闲了 ${mins(f.sinceMs)}，但还有没了结的事：${f.items.slice(0, 4).map((x) => `${x.taskId}（${x.role || '—'}，${WHY[x.why] || x.why}）`).join('、')}${f.items.length > 4 ? ` 等 ${f.items.length} 项` : ''}`
  return f.kind
}

/** The wake text for one dispatcher (short; clipped at a boundary). */
export function monitorNotice(findings, { max = 360 } = {}) {
  const body = clipAtBoundary(findings.map(findingLine).join('；') + '。', max)
  return `[dispatch-monitor] 看板监控：${body}这是插件的自动提醒，不是用户的消息：先用 dispatch_task_status 看一眼，再决定催一下（dispatch_send_note）、改派还是取消；拿不准就用一句话告诉用户。不要因此重复派单。`
}

export const MONITOR_KIND_TEXT = { stuck: '疑似卡住', 'idle-running': '成员已停但任务未结束', 'all-quiet': '全员空闲但有未了结的事' }
