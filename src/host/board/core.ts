/**
 * Shared state, ownership checks, capacity reservations, roster helpers, and interaction graph sink
 * used across all board sub-services.
 */
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import type { DshContext } from '../../types/dsh.d.ts'
import { defaultAvatarFor } from '../avatars.js'
import type { BudgetTracker } from '../budget.js'
import { createDshAdapter, type DshAdapter } from '../dsh-adapter.js'
import { buildGraph, createInteractionLog } from '../graph.js'
import { buildMemoryText } from '../memory.js'
import { DEFAULT_MODE, isMemberMode } from '../modes.js'
import {
  checkOwner,
  denyOwner,
  isOwnedByAny,
  normalizeProject,
  subjectFromEvent,
  subjectFromTask,
} from '../ownership.js'
import { effectivePolicy, isVerifierMember } from '../verify.js'
import { createWorkerRegistry, resolveMemberMode } from '../workers.js'

export const FRONT_PRESET = 'dispatch-front'
export const WORKER_PRESET = 'dispatch-worker'
export const MOCK_PROVIDER = 'dispatch-mock'
export const FRONT_MODEL = 'dispatch-front-cheap'
export const WORKER_MODEL = 'dispatch-worker-strong'

export const denyConfirm = (extra: Record<string, any> = {}) => ({
  ok: false,
  error: 'needs-confirm',
  code: 'needs-confirm',
  ...extra,
})

export function requestId(): string {
  return `dispatch-${randomUUID()}`
}

export function confirmed(value: any): boolean {
  return value === true || value === 'true' || value === 'yes'
}

export function memberOf(team: any, role: string | null | undefined): any {
  if (!team) return null
  return (team.members || []).find((m: any) => m.role === role) || null
}

export const short = (v: any, n = 40): string => {
  const t = String(v || '')
    .replace(/\s+/g, ' ')
    .trim()
  return t.length > n ? `${t.slice(0, n)}…` : t
}

export async function selectModelSafe(ctx: DshContext, sessionId: string, provider?: string, model?: string) {
  if (!provider || !model) return { ok: false, skipped: true }
  try {
    const selected = await ctx.sessionController.selectModel?.({ sessionId, provider, model })
    return { ok: true, selected }
  } catch (error) {
    return { ok: false, error: String(error) }
  }
}

export async function sessionSummary(ctx: DshContext, sessionId: string) {
  try {
    const listed = await ctx.sessionController.list({}, new AbortController().signal)
    return (listed.items || []).find((s: any) => s.sessionId === sessionId) || null
  } catch {
    return null
  }
}

export async function sessionCwd(ctx: DshContext, sessionId: string): Promise<string | null> {
  const item = await sessionSummary(ctx, sessionId)
  return item?.cwd || item?.workingDirectory || item?.projections?.values?.cwd || null
}

export function recentEvents(ctx: DshContext, sessionId: string, limit = 8) {
  const agent = ctx.agents.get(sessionId)
  const session = agent?.session
  if (!session) return []
  const out: Array<{ type: string; data: any }> = []
  const end = Number(session.seq || 0)
  for (let seq = Math.max(0, end - 40); seq < end; seq += 1) {
    const ev = session.eventAt(seq)
    if (!ev) continue
    out.push({ type: ev.type, data: ev.data })
  }
  return out.slice(-limit)
}

export interface BoardCore {
  ctx: DshContext
  adapter: DshAdapter
  store: any
  approvals: any
  notify: ((event: Record<string, any>) => void) | undefined
  config: Record<string, any>
  trace: (entry: Record<string, any>) => void
  workerModel: { provider: string; model: string }
  workers: any
  graphLog: any
  memberNode: (teamId: string | null | undefined, role: string | null | undefined) => string
  recordInteraction: (row: Record<string, any>) => any
  taskEdge: (task: any, from: string, to: string, kind: string, label?: string) => any
  identityOf: (actor: any, opts?: { ensure?: boolean; sessionId?: any }) => string
  boundSessionsOf: (dispatcherId: string) => string[]
  allows: (actor: any, subject: Record<string, any>) => boolean
  taskSubject: (task: any) => Record<string, any>
  resolveSessionSubject: (sessionId: string) => Promise<Record<string, any>>
  isOwnedSession: (sessionId: string, extra?: Record<string, any>) => boolean
  runningCount: (teamId: string, role: string) => number
  runningGlobal: () => number
  atCapacitySync: (opts: { team: any; role: string; member?: any }) => any
  atCapacity: (opts: { team: any; role: string; member?: any }) => Promise<any>
  memberMode: (team: any, member: any) => string
  bindResidentSession: (team: any, role: string, sessionId: string) => void
  memoryFor: (task: any, team: any) => string
  handleOf: (task: any) => any
  markEnded: (sid: any) => void
  clearEnded: (sid: any) => void
  isEnded: (sid: any) => boolean
  resolveWorkdir: (opts: {
    cwd?: any
    team?: any
    member?: any
    taskId: string
    current?: any
    allowWorktreeCwd?: string
  }) => any
  teamLoadMember: (team: any, m: any) => { running: number; queued: number }
  teamLoad: (team: any) => any
  memberCard: (team: any, m: any) => any
  rosterFor: (actor: any, opts?: { teamId?: string }) => any[]
  pickMember: (opts: { actor: any; team: any; role: any; wantMode?: any }) => any
  applyTakeoverIfNeeded: (task: any) => any
  quietApprovals: () => boolean
  dispatcherSessionOfTask: (task: any) => string | null
  ownedTasks: (sessionId: any) => any[]
  approvalLine: (item: any) => string
  storeIsWorker: (actor: any) => boolean
  userOnly: (what: string) => Record<string, any>
  modelKeyOf: (team: any, m: any) => string
  writerModelKey: (t: any) => string
  changedFilesOf: (task: any) => string[]
  lastBriefCheck: (task: any) => any
  noteDispatcherReply: (sessionId: string, event: any) => any
  graphView: (opts?: { actor?: any; since?: any; limit?: any }) => any
  eventVisibleTo: (actor: any, event: any) => boolean
  // Late-bound sub-service references wired by createBoard:
  wake?: any
  approval?: any
  verify?: any
  teams?: any
  monitor?: any
  tasks?: any
  budget?: BudgetTracker
}

export function createBoardCore({
  ctx,
  store,
  approvals,
  notify,
  defaults,
  config = {},
  trace = () => {},
}: {
  ctx: DshContext
  store: any
  approvals?: any
  notify?: (event: Record<string, any>) => void
  defaults?: Record<string, any>
  config?: Record<string, any>
  trace?: (entry: Record<string, any>) => void
}): BoardCore {
  const adapter = createDshAdapter(ctx)
  const workerModel = defaults?.workerModel || { provider: MOCK_PROVIDER, model: WORKER_MODEL }
  const workers = createWorkerRegistry({ ctx, adapter, store, defaults })
  const memberNode = (teamId: string | null | undefined, role: string | null | undefined) =>
    `m:${teamId || '-'}/${role || '-'}`
  const graphLog = createInteractionLog({
    file: join(store.dataDir, 'interactions.json'),
    db: store.db,
    max: Number(config.graphMaxRows ?? 5000),
    onRecord: (row: any) =>
      notify?.({
        type: 'graph',
        row,
        dispatcherId: row.dispatcherId,
        teamId: row.teamId,
        taskId: row.taskId || undefined,
      }),
  })
  const recordInteraction = (row: Record<string, any>) => {
    try {
      return graphLog.record(row)
    } catch {
      return null
    }
  }
  const taskEdge = (task: any, from: string, to: string, kind: string, label?: string) =>
    recordInteraction({
      from,
      to,
      kind,
      label,
      taskId: task?.id,
      teamId: task?.teamId,
      dispatcherId: task?.dispatcherId || null,
    })

  const identityOf = (actor: any, { ensure = false, sessionId }: { ensure?: boolean; sessionId?: any } = {}) => {
    if (!actor) return ''
    if (ensure) return store.ensureDispatcher(String(actor), { sessionId: sessionId || String(actor) })
    return store.resolveDispatcher(String(actor))
  }
  const boundSessionsOf = (dispatcherId: string) => {
    const sid = store.sessionOf(dispatcherId)
    const binding = store.bindingOf(dispatcherId)
    const extra = store
      .listDispatchers()
      .filter((d: any) => d.id === dispatcherId)
      .map((d: any) => d.sessionId)
      .filter(Boolean)
    return [...new Set([sid, binding?.sessionId, ...extra].filter(Boolean))]
  }
  const allows = (actor: any, subject: Record<string, any>) => {
    const id = identityOf(actor)
    return checkOwner(id, subject, { boundSessions: boundSessionsOf(id), getTeam: (tid: string) => store.getTeam(tid) })
  }
  const taskSubject = (task: any) => subjectFromTask(task)

  async function resolveSessionSubject(sessionId: string) {
    const task = store.findByWorker(sessionId) || store.findBySession(sessionId)
    const cwd = task?.cwd || (await sessionCwd(ctx, sessionId))
    return { task, sessionId, teamId: task?.teamId || null, project: cwd }
  }

  function isOwnedSession(sessionId: string, extra: Record<string, any> = {}) {
    const task = store.findByWorker(sessionId) || store.findBySession(sessionId)
    const subject = {
      task,
      sessionId,
      teamId: task?.teamId || extra.teamId || null,
      project: extra.project || task?.cwd || extra.cwd || null,
    }
    return isOwnedByAny(subject, { getTeam: (tid: string) => store.getTeam(tid) })
  }

  function runningCount(teamId: string, role: string) {
    return store
      .listTasks()
      .filter(
        (t: any) =>
          t.teamId === teamId &&
          t.role === role &&
          (t.status === 'running' || t.status === 'starting') &&
          !t.needsTakeover,
      ).length
  }

  function runningGlobal() {
    return store.listTasks().filter((t: any) => (t.status === 'running' || t.status === 'starting') && !t.needsTakeover)
      .length
  }

  function atCapacitySync({ team, role, member }: { team: any; role: string; member?: any }) {
    if (!team || !role) return { hit: false }
    const cap = member?.maxConcurrent || 1
    if (runningCount(team.id, role) >= cap) {
      return { hit: true, reason: `queued (${role} at maxConcurrent=${cap})`, kind: 'role' }
    }
    const globalCap = workers.globalLimit?.()
    if (globalCap) {
      const used = runningGlobal()
      if (used >= globalCap) {
        return { hit: true, reason: `queued (global maxConcurrent=${globalCap})`, kind: 'global', used, cap: globalCap }
      }
    }
    return { hit: false }
  }

  const memberMode = (team: any, member: any) => resolveMemberMode(member, { team })

  function bindResidentSession(team: any, role: string, sessionId: string) {
    if (!team || !role || !sessionId) return
    const members = (team.members || []).map((m: any) =>
      m.role === role ? { ...m, sessionId, lifecycle: m.lifecycle || 'resident' } : m,
    )
    store.upsertTeam({ ...team, members, id: team.id })
  }

  function memoryFor(task: any, team: any) {
    return (buildMemoryText as any)(store, {
      project: task?.cwd || team?.project,
      teamId: task?.teamId || team?.id || null,
      excludeTaskId: task?.id,
      dispatcherId: task?.dispatcherId || null,
    })
  }

  function handleOf(task: any) {
    if (!task) return null
    return {
      backend: task.backend || (task.executionId && task.backend) || 'session',
      executionId: task.executionId || task.workerSessionId,
      sessionId: task.workerSessionId || task.executionId,
      parentSessionId: task.parentSessionId || task.sourceSessionId,
    }
  }

  const ENDED_GRACE_MS = 30000
  const endedByPlugin = new Map<string, number>()
  const markEnded = (sid: any) => {
    if (sid && workers.isOurs(String(sid))) endedByPlugin.set(String(sid), Date.now() + ENDED_GRACE_MS)
  }
  const clearEnded = (sid: any) => {
    if (sid) endedByPlugin.delete(String(sid))
  }
  const isEnded = (sid: any) => {
    const e = endedByPlugin.get(String(sid))
    if (!e) return false
    if (Date.now() > e) {
      endedByPlugin.delete(String(sid))
      return false
    }
    return true
  }

  function applyTakeoverIfNeeded(task: any) {
    if (!task || !['running', 'queued'].includes(task.status)) return task
    if (task.needsTakeover || task.status === 'needs-takeover') return task
    if (task.workerMode !== 'ephemeral') return task
    const parentId = task.parentSessionId || task.sourceSessionId
    if (parentId && !workers.parentLive(parentId)) {
      return store.upsertTask({
        ...task,
        needsTakeover: true,
        status: 'needs-takeover',
        lastSummary: task.lastSummary || 'dispatcher unavailable; needs-takeover',
      })
    }
    return task
  }

  function resolveWorkdir({ cwd, team, member, taskId, current, allowWorktreeCwd }: any) {
    if (allowWorktreeCwd) {
      const allowed = normalizeProject(String(allowWorktreeCwd))
      if (!cwd || normalizeProject(String(cwd)) === allowed) {
        return { ok: true, cwd: String(allowWorktreeCwd) }
      }
    }
    const fixed = member?.cwd || team?.project || current?.cwd || join(store.workspacesDir, taskId)
    if (cwd) {
      const requested = normalizeProject(String(cwd))
      if (requested !== normalizeProject(String(fixed))) {
        return {
          ok: false,
          code: 'cwd-fixed',
          error: `工作目录由成员定义固定为 ${fixed}，调度员不能指定或更改（收到 ${requested}）；省略 cwd 即可`,
          cwd: fixed,
        }
      }
    }
    return { ok: true, cwd: fixed }
  }

  function teamLoadMember(team: any, m: any) {
    const tasks = store.listTasks().filter((t: any) => t.teamId === team.id && t.role === m.role)
    return {
      running: tasks.filter((t: any) => t.status === 'running' || t.status === 'starting').length,
      queued: tasks.filter((t: any) => t.status === 'queued').length,
    }
  }

  function teamLoad(team: any) {
    const tasks = store.listTasks().filter((t: any) => t.teamId === team.id)
    const members: Record<string, any> = {}
    for (const m of team.members || []) {
      const mine = tasks.filter((t: any) => t.role === m.role)
      const running = mine.filter((t: any) => t.status === 'running' || t.status === 'starting').length
      members[m.role] = {
        role: m.role,
        preset: m.preset,
        model: m.model,
        description: m.description || null,
        lifecycle: m.lifecycle || 'ephemeral',
        mode: m.mode || DEFAULT_MODE,
        writeGlobs: m.writeGlobs || null,
        cwd: m.cwd || team.project || null,
        sessionId: m.sessionId || null,
        maxConcurrent: m.maxConcurrent,
        running,
        queued: mine.filter((t: any) => t.status === 'queued').length,
        free: running < (m.maxConcurrent || 1),
      }
    }
    return {
      running: tasks.filter((t: any) => t.status === 'running' || t.status === 'starting').length,
      queued: tasks.filter((t: any) => t.status === 'queued').length,
      members,
    }
  }

  const modelKeyOf = (_team: any, m: any) => `${m?.provider || workerModel.provider}/${m?.model || workerModel.model}`
  const writerModelKey = (t: any) => {
    const team = t?.teamId ? store.getTeam(t.teamId) : null
    const m = team ? memberOf(team, t.role) : null
    return `${t?.provider || m?.provider || workerModel.provider}/${t?.model || m?.model || workerModel.model}`
  }

  function memberCard(team: any, m: any) {
    const load = teamLoadMember(team, m)
    return {
      role: m.role,
      description: m.description || null,
      mode: m.mode || DEFAULT_MODE,
      writeGlobs: m.writeGlobs || null,
      lifecycle: m.lifecycle || 'ephemeral',
      cwd: m.cwd || team.project || null,
      ...(m.kind ? { kind: m.kind } : {}),
      model: modelKeyOf(team, m),
      maxConcurrent: m.maxConcurrent,
      running: load.running || 0,
      queued: load.queued || 0,
      free: (load.running || 0) < (m.maxConcurrent || 1),
    }
  }

  function rosterFor(actor: any, { teamId }: { teamId?: string } = {}) {
    const out: any[] = []
    for (const team of store.listTeams()) {
      if (team.enabled === false) continue
      if (teamId && team.id !== teamId) continue
      if (actor && !allows(actor, { teamId: team.id, project: team.project })) continue
      const vp = effectivePolicy(team)
      out.push({
        teamId: team.id,
        name: team.name,
        project: team.project || null,
        ...(vp.policy !== 'off'
          ? { verify: { policy: vp.policy, maxRounds: vp.maxRounds, ...(vp.role ? { role: vp.role } : {}) } }
          : {}),
        members: (team.members || []).map((m: any) => memberCard(team, m)),
      })
    }
    return out
  }

  function pickMember({ actor, team, role, wantMode }: any) {
    if (!role) {
      return {
        ok: false,
        code: 'role-required',
        error: '请明确指定 role（由你根据成员职责选择，插件不会代选）',
        roster: rosterFor(actor, { teamId: team.id }),
      }
    }
    const member = memberOf(team, role)
    if (!member) {
      return {
        ok: false,
        code: 'unknown-role',
        error: `团队 ${team.id} 没有角色 ${role}`,
        roster: rosterFor(actor, { teamId: team.id }),
      }
    }
    if (wantMode !== undefined && wantMode !== null && wantMode !== '') {
      if (!isMemberMode(wantMode)) return { ok: false, error: 'mode must be one of readonly|write|auto' }
      if (member.mode !== wantMode) {
        return {
          ok: false,
          code: 'mode-mismatch',
          error: `成员 ${member.role} 的模式是 ${member.mode}，不是要求的 ${wantMode}；请选择模式匹配的成员（不会改动会话模式）`,
          roster: rosterFor(actor, { teamId: team.id }),
        }
      }
    }
    return { ok: true, member }
  }

  const quietApprovals = () => Boolean(store.permissionPrefs().silent?.quiet_approvals)

  function dispatcherSessionOfTask(task: any): string | null {
    const bound = task?.dispatcherId ? store.sessionOf(task.dispatcherId) : null
    if (bound && ctx.agents?.get?.(bound)) return bound
    return task?.sourceSessionId || task?.parentSessionId || null
  }

  function ownedTasks(sessionId: any) {
    const id = identityOf(sessionId)
    return store.listTasks().filter((t: any) => {
      const owner = t.dispatcherId || t.sourceSessionId
      const mine =
        String(owner) === String(id) || String(owner) === String(sessionId) || t.sourceSessionId === sessionId
      return mine && allows(sessionId, taskSubject(t))
    })
  }

  function approvalLine(item: any) {
    const task = item.sessionId ? store.findByWorker(item.sessionId) : null
    return `${item.id} ${item.role || task?.role || 'worker'} ${item.toolName || ''}${item.command ? ` \`${short(item.command, 60)}\`` : ''}`
  }

  const storeIsWorker = (actor: any) => Boolean(actor && store.findByWorker(String(actor)))
  const userOnly = (what: string) => ({
    ok: false,
    code: 'user-only',
    error: `${what}只能由用户在看板（或 HTTP）操作；调度员只能发起请求卡（dispatch_draft_team / dispatch_request_*），等用户确认。`,
  })

  function changedFilesOf(task: any): string[] {
    const set = new Set<string>()
    for (const c of task?.changes || []) {
      for (const p of [...(c.added || []), ...(c.modified || []), ...(c.deleted || [])]) set.add(p)
    }
    return [...set]
  }

  function lastBriefCheck(task: any) {
    return [...(task?.changes || [])].reverse().find((c: any) => c.briefCheck)?.briefCheck || null
  }

  function noteDispatcherReply(sessionId: string, event: any) {
    const d = event?.data || {}
    const c = d.content ?? d.message?.content ?? d.text
    const text =
      typeof c === 'string'
        ? c
        : Array.isArray(c)
          ? c.map((b: any) => (b?.type === 'text' || typeof b?.text === 'string' ? b.text || '' : '')).join('')
          : ''
    if (!String(text).trim()) return null
    return recordInteraction({
      from: 'dispatcher',
      to: 'user',
      kind: 'reply',
      dispatcherId: identityOf(sessionId) || String(sessionId),
      label: '回复',
    })
  }

  function graphView({ actor, since, limit }: { actor?: any; since?: any; limit?: any } = {}) {
    const did = actor ? identityOf(actor) || String(actor) : null
    const rows = graphLog.list({ dispatcherId: did || undefined, since, limit })
    const memberInfo = (teamId: string | null, role: string) => {
      const team = teamId ? store.getTeam(teamId) : null
      const m = team ? memberOf(team, role) : null
      if (!m) return {}
      return {
        verifier: isVerifierMember(m),
        mode: m.mode,
        model: modelKeyOf(team, m),
        avatar: defaultAvatarFor(m, team.members),
      }
    }
    return { ok: true, dispatcherId: did, rows, graph: buildGraph(rows, { memberInfo }), kinds: undefined }
  }

  function eventVisibleTo(actor: any, event: any): boolean {
    if (!actor) return false
    if (event?.type === 'heartbeat') return true
    const actorId = String(identityOf(actor) || actor)
    if ((event?.type === 'graph' || event?.type === 'monitor' || event?.type === 'team') && event.dispatcherId) {
      if (actorId === String(event.dispatcherId)) return true
      if (!event.taskId && !event.task && !event.row?.taskId && !event.teamId) return false
    }
    const findTask = (id: string) => store.getTask(id)
    const subject = subjectFromEvent(event, findTask)
    if (
      event?.actor &&
      (String(event.actor) === String(actor) || identityOf(event.actor) === identityOf(actor)) &&
      (event.type === 'identity' || event.type === 'team')
    ) {
      return true
    }
    return allows(actor, subject)
  }

  return {
    ctx,
    adapter,
    store,
    approvals,
    notify,
    config,
    trace,
    workerModel,
    workers,
    graphLog,
    memberNode,
    recordInteraction,
    taskEdge,
    identityOf,
    boundSessionsOf,
    allows,
    taskSubject,
    resolveSessionSubject,
    isOwnedSession,
    runningCount,
    runningGlobal,
    atCapacitySync,
    atCapacity: async (opts) => atCapacitySync(opts),
    memberMode,
    bindResidentSession,
    memoryFor,
    handleOf,
    markEnded,
    clearEnded,
    isEnded,
    resolveWorkdir,
    teamLoadMember,
    teamLoad,
    memberCard,
    rosterFor,
    pickMember,
    applyTakeoverIfNeeded,
    quietApprovals,
    dispatcherSessionOfTask,
    ownedTasks,
    approvalLine,
    storeIsWorker,
    userOnly,
    modelKeyOf,
    writerModelKey,
    changedFilesOf,
    lastBriefCheck,
    noteDispatcherReply,
    graphView,
    eventVisibleTo,
  }
}
