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
import { backendKindForMode, createWorkerRegistry, resolveMemberMode } from './workers.js'
import { looseningIssues } from './approval-policy.js'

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

  function policyLoosenError(policy) {
    if (!policy || typeof policy !== 'object') return null
    const issues = looseningIssues(policy, config)
    if (!issues.length) return null
    return { ok: false, code: 'policy-loosen', error: 'approvalPolicy 只能收紧全局规则，不能放宽', issues }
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
    const members = (team.members || []).map((m) => m.role === role ? { ...m, sessionId, mode: m.mode || 'resident' } : m)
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

  async function atCapacity({ team, role, parentSessionId, member }) {
    if (!team || !role) return { hit: false }
    const cap = member?.maxConcurrent || 1
    if (runningCount(team.id, role) >= cap) {
      return { hit: true, reason: `queued (${role} at maxConcurrent=${cap})`, kind: 'role' }
    }
    const mode = memberMode(team, member)
    if (mode === 'ephemeral' && parentSessionId) {
      const official = await workers.wouldExceedOfficialSlots(parentSessionId)
      if (official.hit) return { hit: true, reason: `queued (${role} at ${official.reason})`, kind: 'official', ...official }
    }
    return { hit: false }
  }

  async function launchExecution({ task, team, member, actor, prompt, workdir, provider, model, workerPreset }) {
    const mode = member ? memberMode(team, member) : 'resident'
    let backend = backendKindForMode(mode)
    const parentSessionId = actor || task?.parentSessionId || task?.sourceSessionId || null
    const memoryText = memoryFor({ ...task, cwd: workdir, teamId: team?.id || task?.teamId }, team)
    const fullPrompt = composeWorkerPrompt(memoryText, prompt, { cwd: workdir })
    let started
    let fallbackReason = null
    if (backend === 'subagent') {
      try {
        started = await workers.start({
          backend: 'subagent',
          mode,
          parentSessionId,
          cwd: workdir,
          preset: workerPreset || member?.preset || WORKER_PRESET,
          prompt: fullPrompt,
          provider: provider || member?.provider || workerModel.provider,
          model: model || member?.model || workerModel.model,
          member,
          task,
          label: task?.id || task?.goal || 'dispatch-task',
        })
      } catch (error) {
        if (error?.code === 'subagent-capacity') throw error
        fallbackReason = String(error?.message || error)
        backend = 'session'
        started = await workers.start({
          backend: 'session',
          mode: 'resident',
          parentSessionId,
          cwd: workdir,
          preset: workerPreset || member?.preset || WORKER_PRESET,
          prompt: fullPrompt,
          provider: provider || member?.provider || workerModel.provider,
          model: model || member?.model || workerModel.model,
          member: { ...(member || {}), mode: 'resident' },
          task,
        })
      }
    } else {
      started = await workers.start({
        backend: 'session',
        mode,
        parentSessionId,
        cwd: workdir,
        preset: workerPreset || member?.preset || WORKER_PRESET,
        prompt: fullPrompt,
        provider: provider || member?.provider || workerModel.provider,
        model: model || member?.model || workerModel.model,
        member,
        task,
      })
    }
    if (mode === 'resident' && team && member?.role && started.sessionId) {
      bindResidentSession(store.getTeam(team.id) || team, member.role, started.sessionId)
    }
    return {
      ...started,
      backend: started.backend || backend,
      memoryText,
      fallbackReason,
      parentSessionId,
      mode,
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
      if (error?.code === 'subagent-capacity') return task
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
    if (task.backend !== 'subagent' && task.workerMode !== 'ephemeral') return task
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
    const workdir = input.cwd || team?.project || join(store.workspacesDir, id)
    const text = input.prompt || input.goal
    const parentSessionId = input.sourceSessionId || actor || null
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
      backend: backendKindForMode(mode),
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
    } else if (target) {
      try { ctx.sessionController.cancel({ sessionId: target }) } catch (error) {
        if (task?.status !== 'queued') return { ok: false, error: String(error) }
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

  function contextSummary(task, previous, events, note) {
    return [
      `改派自任务 ${task.id}（原 worker ${previous || '无'}，后端 ${task.backend || 'session'}）。`,
      task.teamId ? `原团队：${task.teamId} / ${task.role || ''}` : '',
      `原目标：${task.goal}`,
      task.prompt && task.prompt !== task.goal ? `原说明：${task.prompt}` : '',
      note ? `调度员说明：${note}` : '',
      events.length ? `最近事件：${events.map((e) => e.type).join(', ')}` : '',
      task.lastSummary ? `原摘要：${task.lastSummary}` : '',
      '请从当前位置继续完成任务，不要重复已经确认完成的步骤。',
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
    if (crossTeam) {
      if (!allows(actor, { teamId: task.teamId, task }) || !allows(actor, { teamId: targetTeamId, project: targetTeam?.project })) {
        return denyScope({ from: task.teamId, to: targetTeamId, reason: 'cross-team reassign requires both teams in scope' })
      }
    } else if (targetTeamId && !allows(actor, { teamId: targetTeamId, project: targetTeam?.project, task })) {
      return denyScope({ teamId: targetTeamId })
    }

    const role = targetTeam ? (input.role || task.role || routeRole(targetTeam, { type: input.type, goal: task.goal, prompt: input.note })) : (input.role || task.role || null)
    const member = targetTeam && role ? memberOf(targetTeam, role) : null
    if (targetTeam && !member) return { ok: false, error: `no member matches role ${role || '(none)'} on team ${targetTeamId}` }

    const previous = task.workerSessionId || task.executionId
    const previousBackend = task.backend || 'session'
    const events = previous ? recentEvents(ctx, previous, 12) : []
    const context = contextSummary(task, previous, events, input.note)
    if (previous) {
      await workers.cancel(handleOf(task), { reason: input.note || 'reassign' }).catch(() => null)
    }

    const workdir = input.cwd || targetTeam?.project || task.cwd || join(store.workspacesDir, task.id)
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
        backend: previousBackend,
        preset: task.workerPreset,
        teamId: task.teamId || null,
        role: task.role || null,
        endedAt: new Date().toISOString(),
        reason: input.note || 'reassign',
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
        backend: backendKindForMode(nextMode),
        workerMode: nextMode,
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
      const ephemeral = task.backend === 'subagent' || task.workerMode === 'ephemeral'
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
    const next = store.upsertTask({ ...task, lastSummary: text, status })
    notify?.({ type: 'milestone', kind, task: next, text, teamId: next.teamId, sessionId: next.workerSessionId })
    if (terminal.has(status) || status === 'succeeded' || status === 'failed') {
      if (next.teamId && next.role) await drainQueue(next.teamId, next.role)
    }
    const dispatcher = task.sourceSessionId
    if (!dispatcher) return { ok: true, task: next, delivered: false }
    try {
      const agent = ctx.agents.get(dispatcher)
      if (!agent?.inject) return { ok: true, task: next, delivered: false, error: 'no live dispatcher agent' }
      const summary = `任务 ${task.id}（${kind}）：${text}`
      agent.inject(createUserMessage({
        content: [{ type: 'text', text: `[dispatch-milestone] ${summary}` }],
        source: { kind: 'dispatch-board', form: 'notice', summary: summary.slice(0, 120) },
      }))
      return { ok: true, task: next, delivered: true }
    } catch (error) {
      return { ok: true, task: next, delivered: false, error: String(error) }
    }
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
    const loosened = policyLoosenError(input.approvalPolicy)
    if (loosened) return loosened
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

  async function updateTeam(input) {
    const actor = input.actor
    const id = input.id || input.teamId
    const existing = store.getTeam(id)
    if (!existing) return { ok: false, error: `unknown team ${id}` }
    if (actor && !allows(actor, { teamId: id, project: existing.project })) return denyScope({ teamId: id })
    const nextPolicy = input.approvalPolicy !== undefined ? input.approvalPolicy : existing.approvalPolicy
    const loosened = policyLoosenError(nextPolicy)
    if (loosened) return loosened
    const isFile = existing.source === 'file' || existing.origin === 'declared'
    const team = store.upsertTeam({
      ...existing,
      ...input,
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
        mode: m.mode || 'ephemeral',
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
    return { items }
  }

  function decideApproval(id, allow, { actor } = {}) {
    const raw = approvals?.list?.() || { items: [] }
    const item = (raw.items || []).find((x) => x.id === id)
    if (!item) return { ok: false, error: 'not-found-or-settled', id }
    const task = item.sessionId ? store.findByWorker(item.sessionId) : null
    if (actor && !allows(actor, subjectFromApproval(item, task))) return denyScope({ approvalId: id, sessionId: item.sessionId })
    return approvals?.decide?.(id, allow) || { ok: false, error: 'approvals unavailable' }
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
