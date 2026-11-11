/**
 * Dispatch-board operations used by dispatcher tools and HTTP/test endpoints.
 * Every mutating/listing entry takes `actor` (session or dispatcherId) and
 * runs the shared scope check against the bound dispatcher identity.
 */
import { randomUUID } from 'node:crypto'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import {
  checkScope,
  denyConfirm,
  denyConflict,
  denyScope,
  emptyScope,
  findScopeConflicts,
  isManagedByAny,
  normalizeProject,
  subjectFromApproval,
  subjectFromEvent,
  subjectFromTask,
} from './scope.js'
import { buildMemoryText, composeWorkerPrompt } from './memory.js'
import { createWorkerRegistry, resolveMemberMode } from './workers.js'
import { DEFAULT_MODE, insideCwd, isMemberMode, normalizeGlobs, normalizeMode } from './modes.js'
import { normalizeMember } from './store.js'

export const FRONT_PRESET = 'dispatch-front'
export const WORKER_PRESET = 'dispatch-worker'
export const MOCK_PROVIDER = 'dispatch-mock'
export const FRONT_MODEL = 'dispatch-front-cheap'
export const WORKER_MODEL = 'dispatch-worker-strong'

function requestId() {
  return `dispatch-${randomUUID()}`
}

async function selectModelSafe(ctx, sessionId, provider, model) {
  if (!provider || !model) return { ok: false, skipped: true }
  try {
    const selected = await ctx.sessionController.selectModel({ sessionId, provider, model })
    return { ok: true, selected }
  } catch (error) {
    return { ok: false, error: String(error) }
  }
}

async function sessionSummary(ctx, sessionId) {
  try {
    const listed = await ctx.sessionController.list({}, new AbortController().signal)
    const item = (listed.items || []).find((s) => s.sessionId === sessionId)
    return item || null
  } catch {
    return null
  }
}

async function sessionCwd(ctx, sessionId) {
  const item = await sessionSummary(ctx, sessionId)
  return item?.cwd || item?.workingDirectory || item?.projections?.values?.cwd || null
}

function recentEvents(ctx, sessionId, limit = 8) {
  const agent = ctx.agents.get(sessionId)
  const session = agent?.session
  if (!session) return []
  const out = []
  const end = Number(session.seq || 0)
  for (let seq = Math.max(0, end - 40); seq < end; seq += 1) {
    const ev = session.eventAt(seq)
    if (!ev) continue
    out.push({ type: ev.type, data: ev.data })
  }
  return out.slice(-limit)
}

function confirmed(value) {
  return value === true || value === 'true' || value === 'yes'
}

export function routeRole(team, { type, goal, prompt } = {}) {
  const text = `${type || ''} ${goal || ''} ${prompt || ''}`
  const rules = team?.routing?.rules || []
  for (const rule of rules) {
    if (rule.type && type && String(rule.type) === String(type)) return rule.role
    const kws = rule.keywords || []
    if (kws.length && kws.some((k) => k && text.includes(k))) return rule.role
  }
  return team?.routing?.defaultRole || team?.members?.[0]?.role || null
}

function memberOf(team, role) {
  if (!team) return null
  return (team.members || []).find((m) => m.role === role) || null
}

export function createBoard({ ctx, store, approvals, notify, defaults, config = {} }) {
  const workerModel = defaults?.workerModel || { provider: MOCK_PROVIDER, model: WORKER_MODEL }
  const workers = createWorkerRegistry({ ctx, store, defaults })

  const identityOf = (actor, { ensure = false, sessionId } = {}) => {
    if (!actor) return ''
    if (ensure) return store.ensureDispatcher(String(actor), { sessionId: sessionId || String(actor) })
    return store.resolveDispatcher(String(actor))
  }
  const boundSessionsOf = (dispatcherId) => {
    const sid = store.sessionOf(dispatcherId)
    const binding = store.bindingOf(dispatcherId)
    const extra = store.listDispatchers()
      .filter((d) => d.id === dispatcherId)
      .map((d) => d.sessionId)
      .filter(Boolean)
    return [...new Set([sid, binding?.sessionId, ...extra].filter(Boolean))]
  }
  const scopeOf = (actor) => store.getScope(identityOf(actor))
  const allows = (actor, subject) => {
    const id = identityOf(actor)
    return checkScope(scopeOf(actor), subject, { actor: id, boundSessions: boundSessionsOf(id) })
  }

  const taskSubject = (task) => subjectFromTask(task)

  async function resolveSessionSubject(sessionId) {
    const task = store.findByWorker(sessionId) || store.findBySession(sessionId)
    const cwd = task?.cwd || await sessionCwd(ctx, sessionId)
    return {
      task,
      sessionId,
      teamId: task?.teamId || null,
      project: cwd,
    }
  }

  function isManagedSession(sessionId, extra = {}) {
    const task = store.findByWorker(sessionId) || store.findBySession(sessionId)
    const subject = {
      task,
      sessionId,
      teamId: task?.teamId || extra.teamId || null,
      project: extra.project || task?.cwd || extra.cwd || null,
    }
    return isManagedByAny(store.allScopes(), subject)
  }

  function runningCount(teamId, role) {
    return store.listTasks().filter((t) => t.teamId === teamId && t.role === role && t.status === 'running' && !t.needsTakeover).length
  }

  function memberMode(team, member) {
    return resolveMemberMode(member, { team })
  }

  function bindResidentSession(team, role, sessionId) {
    if (!team || !role || !sessionId) return
    const members = (team.members || []).map((m) => m.role === role ? { ...m, sessionId, lifecycle: m.lifecycle || 'resident' } : m)
    store.upsertTeam({ ...team, members, id: team.id })
  }

  function memoryFor(task, team) {
    return buildMemoryText(store, {
      project: task?.cwd || team?.project,
      teamId: task?.teamId || team?.id || null,
      excludeTaskId: task?.id,
    })
  }

  function handleOf(task) {
    if (!task) return null
    return {
      backend: task.backend || (task.executionId && task.backend) || 'session',
      executionId: task.executionId || task.workerSessionId,
      sessionId: task.workerSessionId || task.executionId,
      parentSessionId: task.parentSessionId || task.sourceSessionId,
    }
  }

  function runningGlobal() {
    return store.listTasks().filter((t) => t.status === 'running' && !t.needsTakeover).length
  }

  async function atCapacity({ team, role, member }) {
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

  async function launchExecution({ task, team, member, actor, prompt, workdir, provider, model, workerPreset }) {
    const mode = member ? memberMode(team, member) : 'resident'
    const pinMode = normalizeMode(member?.mode || task?.memberMode)
    const pinGlobs = normalizeGlobs(member?.writeGlobs || task?.writeGlobs)
    const parentSessionId = actor || task?.parentSessionId || task?.sourceSessionId || null
    const memoryText = memoryFor({ ...task, cwd: workdir, teamId: team?.id || task?.teamId }, team)
    const fullPrompt = composeWorkerPrompt(memoryText, prompt, { cwd: workdir })
    if (!workdir) {
      const err = new Error('launchExecution requires an explicit cwd')
      err.code = 'cwd-required'
      throw err
    }
    const started = await workers.start({
      backend: 'session',
      mode,
      parentSessionId,
      cwd: workdir,
      preset: workerPreset || member?.preset || WORKER_PRESET,
      prompt: fullPrompt,
      provider: provider || member?.provider || workerModel.provider,
      model: model || member?.model || workerModel.model,
      member: { ...(member || {}), lifecycle: mode },
      memberMode: pinMode,
      writeGlobs: pinGlobs,
      role: member?.role || task?.role || null,
      teamId: team?.id || task?.teamId || null,
      task,
    })
    if (mode === 'resident' && team && member?.role && started.sessionId) {
      bindResidentSession(store.getTeam(team.id) || team, member.role, started.sessionId)
    }
    return {
      ...started,
      backend: 'session',
      memoryText,
      fallbackReason: null,
      parentSessionId,
      mode,
      memberMode: pinMode,
      writeGlobs: pinGlobs,
    }
  }

  async function startQueuedTask(task) {
    if (!task || task.status !== 'queued') return task
    const team = task.teamId ? store.getTeam(task.teamId) : null
    const member = team ? memberOf(team, task.role) : null
    const workdir = task.cwd || join(store.workspacesDir, task.id)
    const actor = task.parentSessionId || task.sourceSessionId
    let started
    try {
      started = await launchExecution({
        task,
        team,
        member,
        actor,
        prompt: task.prompt || task.goal,
        workdir,
        provider: task.provider || member?.provider,
        model: task.model || member?.model,
        workerPreset: task.workerPreset || member?.preset || WORKER_PRESET,
      })
    } catch (error) {
      throw error
    }
    const next = store.upsertTask({
      ...task,
      status: 'running',
      needsTakeover: false,
      backend: started.backend,
      executionId: started.executionId,
      workerSessionId: started.sessionId,
      workerPreset: started.preset,
      parentSessionId: started.parentSessionId || actor,
      workerMode: started.mode,
      memoryText: started.memoryText || null,
      fallbackReason: started.fallbackReason || null,
      cwd: workdir,
      lastSummary: started.reused ? 'dequeued (reused resident session)' : 'dequeued',
      queuedAt: task.queuedAt || null,
      startedAt: new Date().toISOString(),
    })
    notify?.({ type: 'task', kind: 'started', task: next, teamId: next.teamId, sessionId: next.workerSessionId })
    return next
  }

  async function drainQueue(teamId, role) {
    if (!teamId || !role) return
    const team = store.getTeam(teamId)
    if (!team?.enabled) return
    const member = memberOf(team, role)
    let guard = 0
    while (guard < 20) {
      const parentGuess = store.listTasks().find((t) => t.teamId === teamId && t.role === role && t.status === 'queued')
      const capHit = await atCapacity({
        team,
        role,
        parentSessionId: parentGuess?.parentSessionId || parentGuess?.sourceSessionId,
        member,
      })
      if (capHit.hit) break
      guard += 1
      const next = store.listTasks()
        .filter((t) => t.teamId === teamId && t.role === role && t.status === 'queued')
        .sort((a, b) => String(a.queuedAt || a.createdAt || '').localeCompare(String(b.queuedAt || b.createdAt || '')))[0]
      if (!next) break
      await startQueuedTask(next)
    }
  }

  function applyTakeoverIfNeeded(task) {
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


  /**
   * cwd comes from the task's own record by default (team project, else the
   * task's existing cwd, else a fresh workspace). A caller-supplied cwd must
   * live inside the team project and must not point at another task's workdir.
   */
  function resolveWorkdir({ cwd, team, taskId, current, dispatcherId }) {
    const fallback = team?.project || current?.cwd || join(store.workspacesDir, taskId)
    if (!cwd) return { ok: true, cwd: fallback }
    const requested = normalizeProject(String(cwd))
    if (team?.project && !insideCwd(team.project, requested)) {
      return { ok: false, code: 'cwd-mismatch', error: `cwd ${requested} 不在团队 ${team.id} 的 project ${team.project} 内；cwd 以任务记录为准，可省略`, expected: team.project }
    }
    const teamKey = team?.id || null
    for (const t of store.listTasks()) {
      if (t.id === taskId || !t.cwd) continue
      const same = (t.teamId || null) === teamKey && (teamKey || !t.dispatcherId || !dispatcherId || t.dispatcherId === dispatcherId)
      if (same) continue
      if (insideCwd(t.cwd, requested) || insideCwd(requested, t.cwd)) {
        return { ok: false, code: 'cwd-other-task', error: `cwd ${requested} 属于另一个任务 ${t.id} 的工作目录；cwd 以本任务记录为准，可省略`, otherTaskId: t.id }
      }
    }
    return { ok: true, cwd: requested }
  }

  // ---- board snapshot + dispatcher notices (item 3/4/5) ----
  const quietRe = /不用逐条|不逐条|不单独汇报|不用单独汇报|批完不用|no per-approval|quiet/i
  function quietApprovals(dispatcherId) {
    let prefs = {}
    try { prefs = store.preferences(dispatcherId) || {} } catch { prefs = {} }
    for (const [key, item] of Object.entries(prefs)) {
      const value = item && typeof item === 'object' && 'value' in item ? item.value : item
      const note = item && typeof item === 'object' ? item.note : ''
      const text = `${key} ${value} ${note || ''}`
      if (/^(quiet_approvals|no_per_approval_reports|quiet)$/i.test(key) && !/^(false|off|0|no)$/i.test(String(value))) return true
      if (/^approval_reports?$/i.test(key) && /^(false|off|0|no|none)$/i.test(String(value))) return true
      if (quietRe.test(text)) return true
    }
    return false
  }

  const short = (v, n = 40) => {
    const t = String(v || '').replace(/\s+/g, ' ').trim()
    return t.length > n ? `${t.slice(0, n)}…` : t
  }

  function dispatcherSessionOfTask(task) {
    return task?.sourceSessionId || task?.parentSessionId || null
  }

  function ownedTasks(sessionId) {
    const id = identityOf(sessionId)
    return store.listTasks().filter((t) => {
      const owner = t.dispatcherId || t.sourceSessionId
      return String(owner) === String(id) || String(owner) === String(sessionId) || t.sourceSessionId === sessionId
    })
  }

  function approvalLine(item) {
    const task = item.sessionId ? store.findByWorker(item.sessionId) : null
    return `${item.id} ${item.role || task?.role || 'worker'} ${item.toolName || ''}${item.command ? ` \`${short(item.command, 60)}\`` : ''}`
  }

  function snapshotText(sessionId) {
    const tasks = ownedTasks(sessionId)
    const active = tasks.filter((t) => ['running', 'queued', 'needs-takeover'].includes(t.status))
    const done = tasks.filter((t) => !active.includes(t))
      .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''))).slice(0, 3)
    const lines = ['【看板现状】']
    for (const t of [...active, ...done]) lines.push(`- ${t.id} [${t.role || '—'}/${t.status}] ${short(t.goal, 40)}`)
    if (!active.length && !done.length) lines.push('- (无任务)')
    const owned = new Set(tasks.map((t) => t.workerSessionId).filter(Boolean))
    const pend = (approvals?.list?.().items || []).filter((a) => owned.has(a.sessionId))
    lines.push(pend.length ? `待审批：\n${pend.map((a) => `- ${approvalLine(a)}`).join('\n')}` : '待审批：无')
    const rec = (approvals?.recent?.() || []).filter((a) => owned.has(a.sessionId)).slice(-5)
    if (rec.length) lines.push(`刚处理完（不要再问）：\n${rec.map((a) => `- ${approvalLine(a)} → ${a.status}（${a.by || a.how}）`).join('\n')}`)
    if (quietApprovals(identityOf(sessionId))) lines.push('偏好：批准类事件不用逐条向用户汇报。')
    return lines.join('\n')
  }

  function hasOpenTurn(session) {
    for (let seq = Number(session.seq) - 1; seq >= 0; seq -= 1) {
      const type = session.eventAt(seq)?.type
      if (type === 'turn/start') return true
      if (type === 'turn/end') return false
    }
    return false
  }

  /**
   * Put a short message into the dispatcher's session without waiting for its
   * turn. `interrupt` cancels its current turn first (DSH keeps the inbox) and
   * starts a fresh one with the notice, so it speaks about the new state.
   */
  async function informDispatcher(sessionId, text, { interrupt = false, snapshot = true, summary } = {}) {
    if (!sessionId) return { delivered: false, error: 'no dispatcher session' }
    const agent = ctx.agents?.get?.(sessionId)
    if (!agent?.inject) return { delivered: false, error: 'no live dispatcher agent' }
    const body = snapshot ? `${text}\n${snapshotText(sessionId)}` : text
    try {
      let interrupted = false
      if (interrupt && agent.session && hasOpenTurn(agent.session)) {
        try { ctx.sessionController.cancel({ sessionId }); interrupted = true } catch { /* best effort */ }
      }
      if (interrupted) {
        await ctx.sessionController.prompt({
          requestId: requestId(),
          sessionId,
          mode: 'queue',
          content: [{ type: 'text', text: body }],
        }, new AbortController().signal)
      } else {
        agent.inject(createUserMessage({
          content: [{ type: 'text', text: body }],
          source: { kind: 'dispatch-board', form: 'notice', summary: String(summary || text).slice(0, 120) },
        }))
      }
      noticeLog.push({ at: new Date().toISOString(), sessionId, text: String(body).slice(0, 1200), head: String(text).slice(0, 300), interrupted })
      if (noticeLog.length > 100) noticeLog.shift()
      return { delivered: true, interrupted }
    } catch (error) {
      return { delivered: false, error: String(error) }
    }
  }
  const noticeLog = []

  function finalTextOf(sessionId) {
    const agent = ctx.agents?.get?.(sessionId)
    const session = agent?.session
    if (!session) return ''
    const textOf = (data) => {
      const c = data?.content || data?.message?.content || data?.text
      if (typeof c === 'string') return c
      if (Array.isArray(c)) return c.map((b) => b?.text || '').filter(Boolean).join('\n')
      return ''
    }
    for (let seq = Number(session.seq || 0) - 1; seq >= 0 && seq > Number(session.seq || 0) - 400; seq -= 1) {
      let ev
      try { ev = session.eventAt(seq) } catch { continue }
      if (ev?.type === 'assistant/message') {
        const t = textOf(ev.data)
        if (t.trim()) return t.trim().slice(0, 3000)
      }
    }
    return ''
  }

  async function createTask(input) {
    const actor = input.actor
    const teamId = input.team || input.teamId || null
    const team = teamId ? store.getTeam(teamId) : null
    if (teamId && !team) return { ok: false, error: `unknown team ${teamId}` }
    if (teamId && !allows(actor, { teamId, project: team.project })) return denyScope({ teamId })
    if (team && team.enabled === false) return { ok: false, error: `team ${teamId} is disabled` }

    const role = team ? (input.role || routeRole(team, input)) : null
    const member = team && role ? memberOf(team, role) : null
    if (team && !member) return { ok: false, error: `no member matches role ${role || '(none)'} on team ${teamId}` }

    const id = `task-${randomUUID()}`
    const text = input.prompt || input.goal
    const parentSessionId = input.sourceSessionId || actor || null
    const wd = resolveWorkdir({ cwd: input.cwd, team, taskId: id, dispatcherId: identityOf(actor || parentSessionId) })
    if (!wd.ok) return wd
    const workdir = wd.cwd
    const capHit = team ? await atCapacity({ team, role, parentSessionId, member }) : { hit: false }
    const mode = member ? memberMode(team, member) : 'resident'
    const base = {
      id,
      goal: input.goal,
      prompt: text,
      teamId: team?.id || null,
      role: role || null,
      provider: input.provider || member?.provider || null,
      model: input.model || member?.model || null,
      workerPreset: input.workerPreset || member?.preset || WORKER_PRESET,
      cwd: workdir,
      sourceSessionId: parentSessionId,
      parentSessionId,
      dispatcherId: identityOf(actor || parentSessionId, { ensure: true, sessionId: parentSessionId || actor }),
      workerMode: mode,
      memberMode: normalizeMode(member?.mode),
      writeGlobs: normalizeGlobs(member?.writeGlobs),
      backend: 'session',
      source: input.source || 'dispatch_create_task',
      reassignChain: [],
      lastSummary: null,
      needsTakeover: false,
      createdAt: new Date().toISOString(),
    }

    if (capHit.hit) {
      const task = store.upsertTask({
        ...base,
        status: 'queued',
        workerSessionId: null,
        executionId: null,
        queuedAt: new Date().toISOString(),
        lastSummary: capHit.reason,
      })
      notify?.({ type: 'task', kind: 'queued', task, teamId: task.teamId })
      return { ok: true, task, queued: true }
    }

    const started = await launchExecution({
      task: base,
      team,
      member,
      actor: parentSessionId,
      prompt: text,
      workdir,
      provider: base.provider,
      model: base.model,
      workerPreset: base.workerPreset,
    })
    const task = store.upsertTask({
      ...base,
      status: 'running',
      backend: started.backend,
      executionId: started.executionId,
      workerSessionId: started.sessionId,
      workerPreset: started.preset,
      parentSessionId: started.parentSessionId || parentSessionId,
      workerMode: started.mode || mode,
      memoryText: started.memoryText || null,
      fallbackReason: started.fallbackReason || null,
      lastSummary: started.reused ? 'started (reused resident session)' : (started.fallbackReason ? `started via session fallback: ${started.fallbackReason}` : null),
    })
    notify?.({ type: 'task', kind: 'created', task, teamId: task.teamId, sessionId: task.workerSessionId, backend: task.backend })
    return { ok: true, task, created: started.created, reused: !!started.reused, backend: task.backend }
  }

  async function listTasks({ actor } = {}) {
    const items = store.listTasks()
    const live = []
    for (const raw of items) {
      const task = applyTakeoverIfNeeded(raw)
      if (actor && !allows(actor, taskSubject(task))) continue
      const summary = task.workerSessionId ? await sessionSummary(ctx, task.workerSessionId) : null
      live.push({
        ...task,
        session: summary && {
          running: summary.running,
          blank: summary.blank,
          agentPreset: summary.agentPreset || summary.projections?.values?.agentPreset,
        },
      })
    }
    return { items: live }
  }

  async function taskStatus(taskId, { actor, sessionId } = {}) {
    if (sessionId && !taskId) {
      const subject = await resolveSessionSubject(sessionId)
      if (actor && !allows(actor, subject)) return denyScope({ sessionId })
      const task = subject.task
      if (task) return taskStatus(task.id, { actor })
      const summary = await sessionSummary(ctx, sessionId)
      if (!summary) return { ok: false, error: `unknown session ${sessionId}` }
      return {
        ok: true,
        task: null,
        session: summary,
        recentEvents: recentEvents(ctx, sessionId),
        source: 'external',
      }
    }
    let task = store.getTask(taskId)
    if (!task) return { ok: false, error: `unknown task ${taskId}` }
    if (actor && !allows(actor, taskSubject(task))) return denyScope({ taskId })
    task = applyTakeoverIfNeeded(task)
    const handle = handleOf(task)
    const backendStatus = handle?.executionId ? await workers.status(handle) : null
    const summary = task.workerSessionId ? await sessionSummary(ctx, task.workerSessionId) : null
    const events = task.workerSessionId ? recentEvents(ctx, task.workerSessionId) : []
    return { ok: true, task, session: summary, recentEvents: events, backendStatus, memoryText: task.memoryText || null }
  }

  async function sendNote(taskId, note, { actor, sessionId } = {}) {
    if (!note?.trim()) return { ok: false, error: 'note is required' }
    let task = taskId ? store.getTask(taskId) : null
    let target = sessionId || task?.workerSessionId || task?.executionId
    if (sessionId && !task) {
      const subject = await resolveSessionSubject(sessionId)
      if (actor && !allows(actor, subject)) return denyScope({ sessionId })
      task = subject.task
      target = sessionId
    } else {
      if (!task?.workerSessionId && !task?.executionId && !target) return { ok: false, error: `unknown or unassigned task ${taskId}` }
      if (actor && task && !allows(actor, taskSubject(task))) return denyScope({ taskId })
    }
    if (task) task = applyTakeoverIfNeeded(task)
    if (task?.needsTakeover || task?.status === 'needs-takeover') {
      return { ok: false, error: 'task needs-takeover; continue or reassign first', code: 'needs-takeover', task }
    }
    const handle = task ? handleOf(task) : { backend: 'session', executionId: target, sessionId: target }
    const sent = await workers.send(handle, note, { mode: 'steer' })
    if (sent?.ok === false) return { ok: false, error: sent.error || 'send failed', task }
    const next = task
      ? store.upsertTask({ ...task, lastSummary: `note: ${note.slice(0, 200)}`, status: task.status === 'queued' ? 'queued' : 'running' })
      : null
    notify?.({ type: 'task', kind: 'note', task: next, note, sessionId: target, teamId: task?.teamId, backend: handle.backend })
    return { ok: true, task: next, sessionId: target, via: sent?.via }
  }

  async function cancelTask(taskId, reason, { actor, sessionId } = {}) {
    let task = taskId ? store.getTask(taskId) : null
    let target = sessionId || task?.workerSessionId || task?.executionId
    if (sessionId && !task) {
      const subject = await resolveSessionSubject(sessionId)
      if (actor && !allows(actor, subject)) return denyScope({ sessionId })
      task = subject.task
      target = sessionId
    } else if (task) {
      if (actor && !allows(actor, taskSubject(task))) return denyScope({ taskId })
    } else {
      return { ok: false, error: `unknown or unassigned task ${taskId}` }
    }
    if (task && (task.workerSessionId || task.executionId)) {
      const cancelled = await workers.cancel(handleOf(task), { reason })
      if (cancelled?.ok === false && task.status !== 'queued' && task.status !== 'needs-takeover') {
        return { ok: false, error: cancelled.error || 'cancel failed' }
      }
      if (task.workerMode === 'ephemeral') {
        await workers.dispose(task.workerSessionId || task.executionId, { mode: 'ephemeral', reason: reason || 'cancelled' }).catch(() => null)
      }
    } else if (target) {
      try { ctx.sessionController.cancel({ sessionId: target }) } catch (error) {
        if (task?.status !== 'queued') return { ok: false, error: String(error) }
      }
      if (task?.workerMode === 'ephemeral') {
        await workers.dispose(target, { mode: 'ephemeral', reason: reason || 'cancelled' }).catch(() => null)
      }
    }
    const teamId = task?.teamId
    const role = task?.role
    const next = task
      ? store.upsertTask({ ...task, status: 'cancelled', needsTakeover: false, lastSummary: reason || 'cancelled', workerSessionId: task.workerSessionId })
      : null
    notify?.({ type: 'task', kind: 'cancelled', task: next, sessionId: target, teamId })
    if (teamId && role) await drainQueue(teamId, role)
    return { ok: true, task: next, sessionId: target }
  }

  function contextSummary(task, previous, events, { note, goal, member } = {}) {
    const perm = member
      ? `你的权限：${member.mode || DEFAULT_MODE}${member.writeGlobs?.length ? `，只能写 ${member.writeGlobs.join(', ')}` : ''}（由系统硬性限制，超出会被拒绝）。`
      : ''
    return [
      `【用户最新指令（优先于原目标）】${goal || task.goal}`,
      note ? `【用户的约束（原话，必须遵守）】${note}` : '',
      perm,
      `改派自任务 ${task.id}（原 worker ${previous || '无'}，后端 ${task.backend || 'session'}）。`,
      task.teamId ? `原团队：${task.teamId} / ${task.role || ''}` : '',
      `原目标：${task.goal}`,
      events.length ? `最近事件：${events.map((e) => e.type).join(', ')}` : '',
      task.lastSummary ? `原摘要：${task.lastSummary}` : '',
      '请从当前位置继续完成上面的新指令；原目标只作背景，与新指令冲突时以新指令为准。不要重复已经确认完成的步骤。',
    ].filter(Boolean).join('\n')
  }

  async function reassignTask(input) {
    const actor = input.actor
    const task = store.getTask(input.taskId)
    if (!task) return { ok: false, error: `unknown task ${input.taskId}` }
    if (actor && !allows(actor, taskSubject(task))) return denyScope({ taskId: task.id })

    const targetTeamId = input.team || input.teamId || task.teamId || null
    const targetTeam = targetTeamId ? store.getTeam(targetTeamId) : null
    if (targetTeamId && !targetTeam) return { ok: false, error: `unknown team ${targetTeamId}` }
    if (targetTeam && targetTeam.enabled === false) return { ok: false, error: `team ${targetTeamId} is disabled` }
    const crossTeam = targetTeamId && task.teamId && targetTeamId !== task.teamId
    if (!actor) {
      // the user on the board (no actor) is not scope-limited
    } else if (crossTeam) {
      if (!allows(actor, { teamId: task.teamId, task }) || !allows(actor, { teamId: targetTeamId, project: targetTeam?.project })) {
        return denyScope({ from: task.teamId, to: targetTeamId, reason: 'cross-team reassign requires both teams in scope' })
      }
    } else if (targetTeamId && !allows(actor, { teamId: targetTeamId, project: targetTeam?.project, task })) {
      return denyScope({ teamId: targetTeamId })
    }

    // Never touch the old session's mode: pick a member whose mode fits.
    const wantMode = input.mode
    if (wantMode !== undefined && !isMemberMode(wantMode)) return { ok: false, error: 'mode must be one of readonly|write|auto' }
    let role = targetTeam ? (input.role || null) : (input.role || task.role || null)
    if (targetTeam && !role && wantMode) {
      const fit = (targetTeam.members || []).find((m) => m.mode === wantMode && (!input.writeGlobs || m.writeGlobs?.length))
        || (targetTeam.members || []).find((m) => m.mode === wantMode)
      role = fit?.role || null
    }
    if (targetTeam && !role) role = task.role || routeRole(targetTeam, { type: input.type, goal: task.goal, prompt: input.note })
    const member = targetTeam && role ? memberOf(targetTeam, role) : null
    if (targetTeam && !member) return { ok: false, error: `no member matches role ${role || '(none)'} on team ${targetTeamId}` }
    if (member && wantMode && member.mode !== wantMode) {
      return { ok: false, code: 'mode-mismatch', error: `成员 ${member.role} 的模式是 ${member.mode}，不是要求的 ${wantMode}；请选择模式匹配的成员（不会改动会话模式）` }
    }
    const newGoal = String(input.goal || input.note || task.goal || '').trim() || task.goal
    const wd = resolveWorkdir({ cwd: input.cwd, team: targetTeam, taskId: task.id, current: task, dispatcherId: identityOf(actor || task.sourceSessionId) })
    if (!wd.ok) return wd

    const previous = task.workerSessionId || task.executionId
    const previousBackend = task.backend || 'session'
    const events = previous ? recentEvents(ctx, previous, 12) : []
    const context = contextSummary(task, previous, events, { note: input.note, goal: newGoal, member })
    if (previous) {
      await workers.cancel(handleOf(task), { reason: input.note || 'reassign' }).catch(() => null)
      if (task.workerMode === 'ephemeral') {
        await workers.dispose(previous, { mode: 'ephemeral', reason: input.note || 'reassign' }).catch(() => null)
      }
    }

    const workdir = wd.cwd
    const prevTeamId = task.teamId
    const prevRole = task.role
    const parentSessionId = actor || task.sourceSessionId
    const dispatcherId = identityOf(actor || parentSessionId, { ensure: true, sessionId: parentSessionId || actor })
    const capHit = targetTeam ? await atCapacity({ team: targetTeam, role, parentSessionId, member }) : { hit: false }
    const nextMode = member ? memberMode(targetTeam, member) : 'resident'
    const chain = [
      ...(task.reassignChain || []),
      {
        sessionId: previous,
        executionId: task.executionId || previous,
        backend: 'session',
        workerMode: task.workerMode || null,
        preset: task.workerPreset,
        teamId: task.teamId || null,
        role: task.role || null,
        endedAt: new Date().toISOString(),
        reason: input.note || 'reassign',
        goal: task.goal,
        memberMode: task.memberMode || null,
      },
    ]

    let next
    if (capHit.hit) {
      next = store.upsertTask({
        ...task,
        status: 'queued',
        needsTakeover: false,
        teamId: targetTeam?.id || null,
        role,
        workerSessionId: null,
        executionId: null,
        backend: 'session',
        workerMode: nextMode,
        goal: newGoal,
        originalGoal: task.originalGoal || task.goal,
        constraints: input.note || task.constraints || null,
        memberMode: normalizeMode(member?.mode),
        writeGlobs: normalizeGlobs(member?.writeGlobs),
        workerPreset: input.workerPreset || member?.preset || task.workerPreset,
        provider: input.provider || member?.provider,
        model: input.model || member?.model,
        cwd: workdir,
        prompt: context,
        parentSessionId,
        dispatcherId,
        lastSummary: `reassigned-queued (${role} ${capHit.reason})`,
        reassignChain: chain,
        queuedAt: new Date().toISOString(),
      })
      notify?.({ type: 'task', kind: 'reassigned-queued', task: next, teamId: next.teamId })
    } else {
      const started = await launchExecution({
        task: { ...task, prompt: context, cwd: workdir, teamId: targetTeam?.id, role },
        team: targetTeam,
        member,
        actor: parentSessionId,
        prompt: context,
        workdir,
        provider: input.provider || member?.provider,
        model: input.model || member?.model,
        workerPreset: input.workerPreset || member?.preset || task.workerPreset || WORKER_PRESET,
      })
      next = store.upsertTask({
        ...task,
        status: 'running',
        needsTakeover: false,
        teamId: targetTeam?.id || null,
        role,
        backend: started.backend,
        executionId: started.executionId,
        workerSessionId: started.sessionId,
        workerPreset: started.preset,
        workerMode: started.mode || nextMode,
        goal: newGoal,
        originalGoal: task.originalGoal || task.goal,
        constraints: input.note || task.constraints || null,
        memberMode: normalizeMode(member?.mode),
        writeGlobs: normalizeGlobs(member?.writeGlobs),
        dispatcherId,
        provider: input.provider || member?.provider,
        model: input.model || member?.model,
        cwd: workdir,
        prompt: context,
        parentSessionId: started.parentSessionId || parentSessionId,
        memoryText: started.memoryText || null,
        fallbackReason: started.fallbackReason || null,
        lastSummary: 'reassigned',
        reassignChain: chain,
      })
      notify?.({ type: 'task', kind: 'reassigned', task: next, teamId: next.teamId, sessionId: next.workerSessionId, backend: next.backend })
    }
    if (prevTeamId && prevRole) await drainQueue(prevTeamId, prevRole)
    return { ok: true, task: next, previousSessionId: previous, previousBackend }
  }

  async function takeoverTask({ actor, taskId, note }) {
    const task = store.getTask(taskId)
    if (!task) return { ok: false, error: `unknown task ${taskId}` }
    if (actor && !allows(actor, taskSubject(task))) return denyScope({ taskId })
    const marked = applyTakeoverIfNeeded(task)
    return reassignTask({
      actor,
      taskId,
      team: marked.teamId,
      role: marked.role,
      note: note || 'takeover after dispatcher change',
    })
  }

  function onDispatcherUnavailable(sessionId, reason = 'offline') {
    const id = String(sessionId || '')
    if (!id) return { ok: false, error: 'sessionId required' }
    store.markUnavailable(id, reason)
    const updated = []
    for (const task of store.listTasks()) {
      const parent = task.parentSessionId || task.sourceSessionId
      const ephemeral = task.workerMode === 'ephemeral'
      if (!ephemeral || parent !== id) continue
      if (!['running', 'queued', 'needs-takeover'].includes(task.status) && !task.needsTakeover) continue
      if (['cancelled', 'succeeded', 'failed', 'superseded'].includes(task.status)) continue
      const next = store.upsertTask({
        ...task,
        needsTakeover: true,
        status: 'needs-takeover',
        lastSummary: `dispatcher ${reason}; needs-takeover`,
      })
      updated.push(next)
      notify?.({ type: 'task', kind: 'needs-takeover', task: next, teamId: next.teamId, sessionId: id })
    }
    return { ok: true, sessionId: id, tasks: updated }
  }

  async function pushMilestone(task, text, kind) {
    const terminal = new Set(['cancelled', 'superseded', 'needs-takeover'])
    const status = terminal.has(task.status)
      ? task.status
      : (kind === 'failed' ? 'failed' : (kind === 'completed' ? 'succeeded' : task.status))
    const finishing = (kind === 'completed' || kind === 'failed') && !terminal.has(task.status)
    // Details live in the task record; the dispatcher only gets a short line.
    const result = finishing && task.workerSessionId ? finalTextOf(task.workerSessionId) : ''
    const next = store.upsertTask({
      ...task,
      lastSummary: text,
      status,
      ...(finishing ? { result: result || task.result || null, finishedAt: new Date().toISOString() } : {}),
    })
    notify?.({ type: 'milestone', kind, task: next, text, teamId: next.teamId, sessionId: next.workerSessionId })
    if (terminal.has(status) || status === 'succeeded' || status === 'failed') {
      if (next.workerMode === 'ephemeral' && (next.workerSessionId || next.executionId) && (status === 'succeeded' || status === 'failed' || terminal.has(status))) {
        await workers.dispose(next.workerSessionId || next.executionId, { mode: 'ephemeral', reason: kind }).catch(() => null)
      }
      if (next.teamId && next.role) await drainQueue(next.teamId, next.role)
    }
    const dispatcher = dispatcherSessionOfTask(task)
    if (!dispatcher) return { ok: true, task: next, delivered: false }
    const brief = finishing
      ? `任务 ${task.id}（${next.role || '—'}）${kind === 'failed' ? '失败' : '完成'}：${short(result || text, 120)}。详情用 dispatch_task_result 查看。`
      : `任务 ${task.id}（${kind}）：${short(text, 80)}`
    const sent = await informDispatcher(dispatcher, `[dispatch-milestone] ${brief}`, { snapshot: finishing })
    return { ok: true, task: next, delivered: sent.delivered, error: sent.error }
  }

  /** Details for one finished/ongoing task, looked up on demand (not pushed). */
  async function taskResult(taskId, { actor } = {}) {
    const task = store.getTask(taskId)
    if (!task) return { ok: false, error: `unknown task ${taskId}` }
    if (actor && !allows(actor, taskSubject(task))) return denyScope({ taskId })
    const live = task.workerSessionId ? finalTextOf(task.workerSessionId) : ''
    return {
      ok: true,
      taskId: task.id,
      status: task.status,
      role: task.role,
      teamId: task.teamId,
      goal: task.goal,
      originalGoal: task.originalGoal || null,
      constraints: task.constraints || null,
      cwd: task.cwd,
      memberMode: task.memberMode || null,
      writeGlobs: task.writeGlobs || null,
      lastSummary: task.lastSummary,
      result: task.result || live || null,
      reassignChain: task.reassignChain || [],
      finishedAt: task.finishedAt || null,
    }
  }

  // ---- approvals: forwarding + notices ----
  function ownerSessionOfApproval(item) {
    const task = item?.sessionId ? store.findByWorker(item.sessionId) : null
    return { task, dispatcher: dispatcherSessionOfTask(task) }
  }

  /** A request needing a human was queued: tell the owning dispatcher (once, if still pending). */
  function onApprovalPending(item, { delayMs = Number(config.noticeDelayMs ?? 250) } = {}) {
    const { task, dispatcher } = ownerSessionOfApproval(item)
    if (!dispatcher) return
    const timer = setTimeout(() => {
      const still = (approvals?.list?.().items || []).some((a) => a.id === item.id && a.status === 'pending')
      if (!still) return // resolved meanwhile (human/board): never announce a stale ask
      informDispatcher(dispatcher, `[dispatch-approval] 待审批 ${approvalLine(item)}（任务 ${task?.id || '?'}）。需要用户决定；不要重复询问同一项。`, { summary: 'approval pending' }).catch(() => null)
    }, Math.max(0, delayMs))
    timer.unref?.()
  }

  /** An approval left the queue. Only human/timeout resolutions are announced; auto/dispatcher ones are silent. */
  function onApprovalSettled(item) {
    const { task, dispatcher } = ownerSessionOfApproval(item)
    if (!dispatcher) return { delivered: false, reason: 'no-dispatcher' }
    if (item.by === 'human') {
      const verb = item.status === 'allowed' ? '批准' : '驳回'
      const quiet = quietApprovals(identityOf(dispatcher))
      informDispatcher(
        dispatcher,
        `[dispatch-approval] 你${verb}了 ${item.role || task?.role || 'worker'} 的 \`${short(item.command || item.toolName, 80)}\`（审批 ${item.id}，现状：${item.status}，任务 ${task?.id || '?'}）。该项已处理完，不要再向用户求批或重复询问。${quiet ? '用户偏好：批准类事件不单独汇报，只同步状态，不要向用户复述。' : ''}`,
        { summary: `approval ${item.status}` },
      ).catch(() => null)
      return { delivered: true }
    }
    if (item.by === 'timeout') {
      informDispatcher(dispatcher, `[dispatch-approval] 审批 ${item.id}（${approvalLine(item)}）已超时被拒绝，不要再等待或批准它。`, { summary: 'approval timeout' }).catch(() => null)
      return { delivered: true }
    }
    return { delivered: false, reason: item.by || 'silent' }
  }

  // ---- immediate execution (HTTP or chat), then inform + interrupt ----
  async function fastCancel({ taskId, reason, actor, via = 'http' }) {
    const task = store.getTask(taskId)
    if (!task) return { ok: false, error: `unknown task ${taskId}` }
    const res = await cancelTask(taskId, reason || `cancelled via ${via}`, { actor })
    if (!res.ok) return res
    const dispatcher = actor && ctx.agents?.get?.(actor) ? actor : dispatcherSessionOfTask(task)
    const sent = await informDispatcher(dispatcher, `[dispatch-board] 插件已按用户要求（${via}）立即取消任务 ${taskId}（${short(task.goal, 40)}）。已生效，不要再对它派单/改派，只需向用户确认。`, { interrupt: true, summary: 'task cancelled by plugin' })
    return { ...res, executedBy: 'plugin', via, informed: sent }
  }

  async function fastReassign(input) {
    const { via = 'http', ...rest } = input
    const task = store.getTask(rest.taskId)
    if (!task) return { ok: false, error: `unknown task ${rest.taskId}` }
    const res = await reassignTask(rest)
    if (!res.ok) return res
    const dispatcher = rest.actor && ctx.agents?.get?.(rest.actor) ? rest.actor : dispatcherSessionOfTask(task)
    const sent = await informDispatcher(dispatcher, `[dispatch-board] 插件已按用户要求（${via}）立即改派任务 ${task.id}：${res.task.teamId || '—'}/${res.task.role || '—'}（${res.task.memberMode}），新目标：${short(res.task.goal, 60)}。已生效，不要重复改派。`, { interrupt: true, summary: 'task reassigned by plugin' })
    return { ...res, executedBy: 'plugin', via, informed: sent }
  }

  /**
   * Chat fast path for the dispatcher's own session. Deterministic syntax only:
   *   /cancel [taskId] [reason]
   *   /reassign <taskId> [team=..] [role=..] [mode=..] -- <instruction>
   * plus a bare short "取消/停止" when exactly one task is active. Everything
   * else is left to the dispatcher model.
   */
  async function handleChatCommand(sessionId, rawText) {
    const text = String(rawText || '').trim()
    if (!text) return null
    const owned = ownedTasks(sessionId)
    const active = owned.filter((t) => ['running', 'queued', 'needs-takeover'].includes(t.status))
    let m = text.match(/^\/cancel(?:\s+(task-[0-9a-f-]+))?(?:\s+(.*))?$/is)
    if (m) {
      const taskId = m[1] || (active.length === 1 ? active[0].id : null)
      if (!taskId) return { handled: false }
      return { handled: true, result: await fastCancel({ taskId, reason: (m[2] || '').trim() || 'cancelled via chat', actor: sessionId, via: 'chat' }) }
    }
    m = text.match(/^(?:算了[，,]?\s*)?(?:取消|停止|终止|别做了|停掉)[。.！!\s]*$/)
    if (m && active.length === 1) {
      return { handled: true, result: await fastCancel({ taskId: active[0].id, reason: 'cancelled via chat', actor: sessionId, via: 'chat' }) }
    }
    m = text.match(/^\/reassign\s+(task-[0-9a-f-]+)((?:\s+(?:team|role|mode)=\S+)*)\s*(?:--\s*(.*))?$/is)
    if (m) {
      const kv = Object.fromEntries([...m[2].matchAll(/(team|role|mode)=(\S+)/g)].map((x) => [x[1], x[2]]))
      const instruction = (m[3] || '').trim()
      return {
        handled: true,
        result: await fastReassign({ taskId: m[1], team: kv.team, role: kv.role, mode: kv.mode, goal: instruction || undefined, note: instruction || undefined, actor: sessionId, via: 'chat' }),
      }
    }
    return null
  }

  function isIdentityOnline(sessionId) {
    if (!sessionId) return false
    if (store.isUnavailable(sessionId)) return false
    return !!workers.parentLive(sessionId)
  }

  function bindDispatcher({ sessionId, dispatcherId, actor } = {}) {
    const sid = String(sessionId || actor || '')
    const id = String(dispatcherId || '').trim()
    if (!sid) return { ok: false, error: 'sessionId is required' }
    if (!id) return { ok: false, error: 'dispatcherId is required' }
    const current = store.sessionOf(id)
    if (current && current !== sid && isIdentityOnline(current)) {
      return {
        ok: false,
        code: 'dispatcher-online',
        error: `调度员 ${id} 已有在线会话 ${current}，同一身份同时只能有一个在线会话`,
        sessionId: current,
        dispatcherId: id,
      }
    }
    const bound = store.bindSession(sid, id)
    const takeover = !!(current && current !== sid)
    if (takeover) store.clearUnavailable(sid)
    notify?.({ type: 'scope', kind: 'bound', actor: sid, dispatcherId: id, takeover })
    return {
      ok: true,
      dispatcherId: id,
      sessionId: sid,
      scope: store.getScope(id),
      takeover,
      dispatcher: bound.dispatcher,
    }
  }

  function identityStatus({ actor, sessionId, dispatcherId } = {}) {
    const sid = sessionId || actor || null
    const id = dispatcherId || (sid ? store.resolveDispatcher(sid) : null)
    const dispatcher = id ? store.getDispatcher(id) : null
    const bound = sid ? store.bindingOf(sid) : (dispatcher?.sessionId ? store.bindingOf(dispatcher.sessionId) : null)
    return {
      ok: true,
      dispatcherId: id || null,
      sessionId: sid || dispatcher?.sessionId || null,
      dispatcher,
      bound,
      scope: id ? store.getScope(id) : emptyScope(),
      online: dispatcher?.sessionId ? isIdentityOnline(dispatcher.sessionId) : false,
      migratedFrom: dispatcher?.migratedFrom || null,
    }
  }

    async function createTeam(input) {
    const actor = input.actor
    const id = input.id || `team-${randomUUID()}`
    if (store.getTeam(id)) return { ok: false, error: `team ${id} already exists` }
    const team = store.upsertTeam({
      ...input,
      id,
      createdBy: actor || input.createdBy || null,
      origin: 'api',
      source: 'api',
    })
    // Creating a team does not put it in scope — the dispatcher must scope_add.
    notify?.({ type: 'team', kind: 'created', teamId: team.id, team })
    return { ok: true, team }
  }

  function storeIsWorker(actor) {
    return !!(actor && store.findByWorker(String(actor)))
  }

  function memberModeChanges(existing, members) {
    const prev = new Map((existing.members || []).map((m) => [m.role, m]))
    const out = []
    for (const raw of members || []) {
      const m = normalizeMember(raw)
      const old = prev.get(m.role)
      const oldMode = old?.mode || DEFAULT_MODE
      const oldGlobs = JSON.stringify(old?.writeGlobs || null)
      if (!old ? m.mode !== DEFAULT_MODE || m.writeGlobs : (m.mode !== oldMode || JSON.stringify(m.writeGlobs || null) !== oldGlobs)) {
        out.push({ role: m.role, from: old ? { mode: oldMode, writeGlobs: old.writeGlobs || null } : null, to: { mode: m.mode, writeGlobs: m.writeGlobs || null } })
      }
    }
    return out
  }

  /**
   * Change a member's fixed mode. Only the user (no actor: HTTP/board) or an
   * in-scope dispatcher (with confirm) may do this; worker sessions never.
   * Running ephemeral sessions keep the mode they were created with; a
   * resident session is re-pinned.
   */
  async function setMemberMode({ actor, teamId, role, mode, writeGlobs, confirm } = {}) {
    const team = store.getTeam(teamId)
    if (!team) return { ok: false, error: `unknown team ${teamId}` }
    if (!isMemberMode(mode)) return { ok: false, error: `mode must be one of readonly|write|auto` }
    const member = memberOf(team, role)
    if (!member) return { ok: false, error: `no member ${role} on team ${teamId}` }
    if (actor) {
      if (storeIsWorker(actor)) return { ok: false, code: 'worker-forbidden', error: 'worker 会话不能修改成员模式' }
      if (!allows(actor, { teamId, project: team.project })) return denyScope({ teamId })
      if (!confirmed(confirm)) return denyConfirm({ action: 'member_set_mode', teamId, role })
    }
    const members = (team.members || []).map((m) => m.role === role
      ? { ...m, mode, writeGlobs: writeGlobs !== undefined ? normalizeGlobs(writeGlobs) : m.writeGlobs }
      : m)
    const updated = store.upsertTeam({ ...team, members, id: team.id })
    const next = memberOf(updated, role)
    let repinned = null
    if (next?.sessionId) {
      const live = workers.parentAgent(next.sessionId)
      if (live) repinned = workers.applyMode(next.sessionId, { mode: next.mode, writeGlobs: next.writeGlobs, cwd: workers.modeOf(next.sessionId)?.cwd, role, teamId: team.id, agent: live })
    }
    notify?.({ type: 'team', kind: 'member-mode', teamId: team.id, role, mode: next.mode })
    return { ok: true, team: updated, member: next, repinned, appliesTo: 'new sessions (resident session re-pinned)' }
  }

  async function updateTeam(input) {
    const actor = input.actor
    const id = input.id || input.teamId
    const existing = store.getTeam(id)
    if (!existing) return { ok: false, error: `unknown team ${id}` }
    if (actor && !allows(actor, { teamId: id, project: existing.project })) return denyScope({ teamId: id })
    if (actor && storeIsWorker(actor)) return { ok: false, code: 'worker-forbidden', error: 'worker 会话不能修改团队或成员模式' }
    if (Array.isArray(input.members)) {
      const changed = memberModeChanges(existing, input.members)
      if (changed.length && actor && !confirmed(input.confirm)) {
        return denyConfirm({ action: 'member_mode_change', teamId: id, changes: changed })
      }
    }
    const isFile = existing.source === 'file' || existing.origin === 'declared'
    const { confirm: _confirm, ...patch } = input
    const team = store.upsertTeam({
      ...existing,
      ...patch,
      id,
      origin: existing.origin,
      source: existing.source || (isFile ? 'file' : 'api'),
      declaredFile: existing.declaredFile,
      createdAt: existing.createdAt,
      createdBy: existing.createdBy,
    })
    notify?.({ type: 'team', kind: 'updated', teamId: id, team, overlay: !!team.overlay })
    return { ok: true, team, overlay: !!team.overlay, source: team.source }
  }

  async function disableTeam({ actor, teamId, id, confirm, enabled = false }) {
    const tid = teamId || id
    const existing = store.getTeam(tid)
    if (!existing) return { ok: false, error: `unknown team ${tid}` }
    if (actor && !allows(actor, { teamId: tid, project: existing.project })) return denyScope({ teamId: tid })
    if (!confirmed(confirm)) return denyConfirm({ action: enabled ? 'enable' : 'disable', teamId: tid })
    const team = store.upsertTeam({ ...existing, enabled: !!enabled, id: tid })
    notify?.({ type: 'team', kind: enabled ? 'enabled' : 'disabled', teamId: tid, team })
    return { ok: true, team }
  }

  async function deleteTeam({ actor, teamId, id, confirm }) {
    const tid = teamId || id
    const existing = store.getTeam(tid)
    if (!existing) return { ok: false, error: `unknown team ${tid}` }
    if (actor && !allows(actor, { teamId: tid, project: existing.project })) return denyScope({ teamId: tid })
    if (!confirmed(confirm)) return denyConfirm({ action: 'delete', teamId: tid })
    const isFile = existing.source === 'file' || existing.origin === 'declared'
    const result = store.deleteTeam(tid)
    if (isFile || result?.blocked) {
      const team = result.team || store.getTeam(tid)
      notify?.({ type: 'team', kind: 'blocked', teamId: tid, team })
      return {
        ok: true,
        blocked: true,
        team,
        declaredFile: team?.declaredFile || existing.declaredFile,
        message: team?.blockedMessage || `团队 ${tid} 由文件声明，已写入屏蔽并停用。请编辑或删除声明文件后才会真正移除。`,
      }
    }
    notify?.({ type: 'team', kind: 'deleted', teamId: tid })
    return { ok: true, deleted: tid }
  }

  function teamLoad(team) {
    const tasks = store.listTasks().filter((t) => t.teamId === team.id)
    const byRole = {}
    for (const m of team.members || []) {
      byRole[m.role] = {
        role: m.role,
        preset: m.preset,
        model: m.model,
        lifecycle: m.lifecycle || 'ephemeral',
        mode: m.mode || DEFAULT_MODE,
        writeGlobs: m.writeGlobs || null,
        sessionId: m.sessionId || null,
        maxConcurrent: m.maxConcurrent,
        running: tasks.filter((t) => t.role === m.role && t.status === 'running').length,
        queued: tasks.filter((t) => t.role === m.role && t.status === 'queued').length,
      }
    }
    return {
      running: tasks.filter((t) => t.status === 'running').length,
      queued: tasks.filter((t) => t.status === 'queued').length,
      members: byRole,
    }
  }

  async function listTeams({ actor } = {}) {
    await store.reloadDeclared()
    const items = []
    for (const team of store.listTeams()) {
      if (actor && !allows(actor, { teamId: team.id, project: team.project })) continue
      items.push({ ...team, load: teamLoad(team) })
    }
    return { items }
  }

  async function teamStatus(teamId, { actor } = {}) {
    await store.reloadDeclared()
    const team = store.getTeam(teamId)
    if (!team) return { ok: false, error: `unknown team ${teamId}` }
    if (actor && !allows(actor, { teamId, project: team.project })) return denyScope({ teamId })
    return { ok: true, team, load: teamLoad(team) }
  }

  function listScope({ actor } = {}) {
    if (!actor) return { ok: false, error: 'actor is required' }
    const dispatcherId = identityOf(actor)
    return {
      ok: true,
      actor,
      dispatcherId,
      sessionId: store.sessionOf(dispatcherId) || (store.bindingOf(actor)?.sessionId) || actor,
      scope: scopeOf(actor),
    }
  }

  async function addScope({ actor, teams, projects, sessions, confirm }) {
    if (!actor) return { ok: false, error: 'actor is required' }
    if (!confirmed(confirm)) return denyConfirm({ action: 'scope_add' })
    const dispatcherId = identityOf(actor, { ensure: true, sessionId: actor })
    const add = { teams, projects, sessions }
    return store.withScopeLock(async () => {
      const needed = new Set([...(sessions || [])])
      for (const scope of Object.values(store.allScopes())) {
        for (const id of scope.sessions || []) needed.add(id)
      }
      const cwdCache = {}
      for (const id of needed) {
        cwdCache[id] = await sessionCwd(ctx, id)
      }
      const conflicts = findScopeConflicts(dispatcherId, add, {
        scopes: store.allScopes(),
        tasks: store.listTasks(),
        getTeam: (id) => store.getTeam(id),
        sessionCwd: (id) => cwdCache[id] || null,
      })
      if (conflicts.length) return denyConflict({ conflicts })
      const scope = store.patchScope(dispatcherId, { add })
      notify?.({ type: 'scope', kind: 'added', actor, dispatcherId, scope })
      return { ok: true, actor, dispatcherId, scope }
    })
  }

  function removeScope({ actor, teams, projects, sessions }) {
    if (!actor) return { ok: false, error: 'actor is required' }
    const dispatcherId = identityOf(actor)
    const scope = store.patchScope(dispatcherId, { remove: { teams, projects, sessions } })
    notify?.({ type: 'scope', kind: 'removed', actor, dispatcherId, scope })
    return { ok: true, actor, dispatcherId, scope }
  }

  function listApprovals({ actor } = {}) {
    const raw = approvals?.list?.() || { items: [] }
    if (!actor) return { items: [] }
    const items = (raw.items || []).filter((item) => {
      const task = item.sessionId ? store.findByWorker(item.sessionId) : null
      return allows(actor, subjectFromApproval(item, task))
    })
    return { items, recentlyResolved: (approvals?.recent?.() || []).filter((item) => {
      const task = item.sessionId ? store.findByWorker(item.sessionId) : null
      return actor ? allows(actor, subjectFromApproval(item, task)) : false
    }).slice(-10) }
  }

  function decideApproval(id, allow, { actor, by = 'dispatcher' } = {}) {
    const raw = approvals?.list?.() || { items: [] }
    const item = (raw.items || []).find((x) => x.id === id)
    if (!item) {
      const done = (approvals?.recent?.() || []).find((x) => x.id === id)
      return { ok: false, error: 'not-found-or-settled', id, ...(done ? { alreadyResolved: done.status, by: done.by } : {}) }
    }
    const task = item.sessionId ? store.findByWorker(item.sessionId) : null
    if (actor && !allows(actor, subjectFromApproval(item, task))) return denyScope({ approvalId: id, sessionId: item.sessionId })
    const res = approvals?.decide?.(id, allow, by) || { ok: false, error: 'approvals unavailable' }
    const dispatcherId = identityOf(dispatcherSessionOfTask(task) || actor)
    return { ...res, ...(res.ok && by === 'dispatcher' && quietApprovals(dispatcherId) ? { quiet: true, note: '用户偏好：批准类事件不用逐条汇报' } : {}) }
  }

  function eventVisibleTo(actor, event) {
    if (!actor) return false
    if (event?.type === 'heartbeat') return true
    const findTask = (id) => store.getTask(id)
    const subject = subjectFromEvent(event, findTask)
    if (event?.actor && (String(event.actor) === String(actor) || identityOf(event.actor) === identityOf(actor)) && (event.type === 'scope' || event.type === 'team')) return true
    return allows(actor, subject)
  }

  return {
    store,
    allows,
    isManagedSession,
    async isManagedSessionAsync(sessionId) {
      const subject = await resolveSessionSubject(sessionId)
      return isManagedByAny(store.allScopes(), subject)
    },
    resolveSessionSubject,
    routeRole,
    createTask,
    listTasks,
    taskStatus,
    sendNote,
    cancelTask,
    reassignTask,
    pushMilestone,
    taskResult,
    fastCancel,
    fastReassign,
    handleChatCommand,
    informDispatcher,
    snapshotText,
    quietApprovals,
    noticeLog: () => noticeLog.slice(),
    onApprovalPending,
    onApprovalSettled,
    setMemberMode,
    resolveWorkdir,
    createTeam,
    updateTeam,
    disableTeam,
    deleteTeam,
    listTeams,
    teamStatus,
    listScope,
    addScope,
    removeScope,
    listApprovals,
    decideApproval,
    eventVisibleTo,
    remember: (key, value, note, dispatcherId) => store.remember(key, value, note, dispatcherId),
    preferences: (dispatcherId) => store.preferences(dispatcherId),
    bindDispatcher,
    identityStatus,
    identityOf,
    isIdentityOnline,
    setConvention: (project, text, note) => store.setConvention(project, text, note),
    getConvention: (project) => store.getConvention(project),
    takeoverTask,
    onDispatcherUnavailable,
    workers,
    selectModelSafe,
    drainQueue,
    normalizeProject,
  }
}
