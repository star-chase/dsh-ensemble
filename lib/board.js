/**
 * Dispatch-board operations used by dispatcher tools and HTTP/test endpoints.
 * Every mutating/listing entry takes `actor` (session or dispatcherId) and
 * runs the shared ownership check against the bound dispatcher identity.
 */
import { randomUUID } from 'node:crypto'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { isAbsolute, join, relative, resolve as resolvePath } from 'node:path'
import {
  checkOwner,
  denyOwner,
  isOwnedByAny,
  normalizeProject,
  pathsOverlap,
  subjectFromApproval,
  subjectFromEvent,
  subjectFromTask,
} from './ownership.js'
/** A destructive team operation (delete) needs the user's explicit confirm flag. */
const denyConfirm = (extra = {}) => ({ ok: false, error: 'needs-confirm', code: 'needs-confirm', ...extra })
import { buildMemoryText, composeWorkerPrompt } from './memory.js'
import { createWorkerRegistry, resolveMemberMode } from './workers.js'
import {
  DEFAULT_ESCALATE_PATTERNS,
  DEFAULT_MODE,
  FILE_WRITE_TOOLS,
  analyzeBashForDispatcher,
  bashLooksMutating,
  bashWriteTargets,
  insideCwd,
  isMemberMode,
  matchesGlobs,
  networkInstallIn,
  normalizeGlobs,
  normalizeMode,
  pathArg,
  realResolve,
} from './modes.js'
import { isSafeStorageId, normalizeMember } from './store.js'
import { assessRisk, isSetupOrNoticeMessage, isBriefingOrSystemMessage } from './risk.js'
import { isInterruptIntent as interruptIntent } from './intent.js'
import { normalizeReport, reportLine, clipAtBoundary } from './report.js'
import { takeSnapshot, diffSnapshots, compareWithReport, changesLine } from './snapshot.js'
import { normalizeBrief, briefLine, briefPromptBlock, checkBrief, briefCheckLine, ownsOverlap } from './brief.js'
import { createInteractionLog, buildGraph } from './graph.js'
import { avatarForNode, defaultAvatarFor } from './avatars.js'
import { evaluateStalls, monitorNotice, monitorOptions, findingLine, MONITOR_KIND_TEXT } from './monitor.js'
import { VERIFY_DEFAULT_ROUNDS, VERIFY_MAX_ROUNDS, canVerify, composeFixPrompt, composeVerifyPrompt, cwdCovers, effectivePolicy, isVerifierMember, normalizeVerifyPolicy, pickAutoVerifier, verdictLine, verificationLabel, verifierCandidates } from './verify.js'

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

function memberOf(team, role) {
  if (!team) return null
  return (team.members || []).find((m) => m.role === role) || null
}

export function createBoard({ ctx, store, approvals, notify, defaults, config = {}, trace = () => {} }) {
  const workerModel = defaults?.workerModel || { provider: MOCK_PROVIDER, model: WORKER_MODEL }
  const workers = createWorkerRegistry({ ctx, store, defaults })
  // interaction graph (who delegated / reported to whom): node ids, and the sink lib/graph.js plugs in
  const memberNode = (teamId, role) => `m:${teamId || '-'}/${role || '-'}`
  const graphLog = createInteractionLog({
    file: join(store.dataDir, 'interactions.json'),
    max: Number(config.graphMaxRows ?? 2000),
    onRecord: (row) => notify?.({ type: 'graph', row, dispatcherId: row.dispatcherId, teamId: row.teamId, taskId: row.taskId || undefined }),
  })
  const recordInteraction = (row) => { try { return graphLog.record(row) } catch { return null } }
  /** A row about one task (dispatcher / team taken from the task). */
  const taskEdge = (task, from, to, kind, label) => recordInteraction({ from, to, kind, label, taskId: task?.id, teamId: task?.teamId, dispatcherId: task?.dispatcherId || null })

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
  // ownership: a dispatcher only sees / acts on / approves what it created (task: dispatcherId, else sourceSessionId; team: ownerId)
  const allows = (actor, subject) => {
    const id = identityOf(actor)
    return checkOwner(id, subject, { boundSessions: boundSessionsOf(id), getTeam: (tid) => store.getTeam(tid) })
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

  function isOwnedSession(sessionId, extra = {}) {
    const task = store.findByWorker(sessionId) || store.findBySession(sessionId)
    const subject = {
      task,
      sessionId,
      teamId: task?.teamId || extra.teamId || null,
      project: extra.project || task?.cwd || extra.cwd || null,
    }
    return isOwnedByAny(subject, { getTeam: (tid) => store.getTeam(tid) })
  }

  function runningCount(teamId, role) {
    return store.listTasks().filter((t) => t.teamId === teamId && t.role === role && (t.status === 'running' || t.status === 'starting') && !t.needsTakeover).length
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
      dispatcherId: task?.dispatcherId || null,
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
    return store.listTasks().filter((t) => (t.status === 'running' || t.status === 'starting') && !t.needsTakeover).length
  }

  function atCapacitySync({ team, role, member }) {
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

  async function atCapacity(opts) {
    return atCapacitySync(opts)
  }

  // Sessions the plugin itself ended (cancel / reassign): their closing events are not task outcomes.
  // Marked for ENDED_GRACE_MS after the stop: tool calls from it are denied (except member_report) and its closing events ignored.
  const ENDED_GRACE_MS = 30000
  const endedByPlugin = new Map() // session id -> expiry (ms)
  const markEnded = (sid) => { if (sid && workers.isOurs(String(sid))) endedByPlugin.set(String(sid), Date.now() + ENDED_GRACE_MS) }
  const isEnded = (sid) => { const e = endedByPlugin.get(String(sid)); if (!e) return false; if (Date.now() > e) { endedByPlugin.delete(String(sid)); return false } return true }

  // ---- file snapshots: what a member actually changed in its working directory (per task segment) ----
  // A segment is one member's stretch of work: dispatch -> finish / cancel / reassign. Reassign starts a new one.
  const snapDir = join(store.dataDir, 'snapshots')
  const segState = new Map() // taskId -> { seg, cwd, sessionId, role, startedAt }
  const segFile = (taskId, n) => join(snapDir, `${taskId}.${n}.json`)
  const persistSeg = (taskId, st) => { try { mkdirSync(snapDir, { recursive: true }); writeFileSync(join(snapDir, `${taskId}.state.json`), JSON.stringify(st)) } catch { /* best effort */ } }
  function loadSeg(taskId) {
    if (segState.has(taskId)) return segState.get(taskId)
    try { const st = JSON.parse(readFileSync(join(snapDir, `${taskId}.state.json`), 'utf8')); segState.set(taskId, st); return st } catch { return null }
  }
  async function beginSegment(taskId, cwd) {
    if (!taskId || !cwd) return null
    try {
      const prev = loadSeg(taskId)
      const seg = (prev ? prev.seg : -1) + 1
      const snap = await takeSnapshot(cwd)
      mkdirSync(snapDir, { recursive: true })
      writeFileSync(segFile(taskId, seg), JSON.stringify(snap))
      const st = { seg, cwd, sessionId: null, role: null, startedAt: snap.at }
      segState.set(taskId, st)
      persistSeg(taskId, st)
      return st
    } catch { return null }
  }
  function reportForSession(task, sessionId) {
    if (!task || !sessionId) return null
    const mine = (r) => r && r.sessionId === sessionId
    for (const r of [...(task.reports || [])].reverse()) if (mine(r)) return r
    if (mine(task.report)) return task.report
    for (const c of task.reassignChain || []) if (mine(c.report)) return c.report
    return null
  }
  /** Diff the working directory against the segment's start snapshot and compare with the member's report. */
  async function finishSegment(taskId, endedBy, { settleMs = 0 } = {}) {
    const st = loadSeg(taskId)
    if (!st) return null
    try {
      if (settleMs > 0) await new Promise((r) => setTimeout(r, settleMs))
      const before = JSON.parse(readFileSync(segFile(taskId, st.seg), 'utf8'))
      const after = await takeSnapshot(st.cwd)
      const diff = diffSnapshots(before, after)
      const task0 = store.getTask(taskId)
      if (!task0) return null
      const report = reportForSession(task0, st.sessionId)
      const cmp = compareWithReport(diff, report)
      const bc = task0.brief ? checkBrief(task0.brief, cmp.actual, report) : null
      const row = {
        seg: st.seg, sessionId: st.sessionId, role: st.role, endedBy, at: after.at,
        ...diff,
        hasReport: cmp.hasReport, unreported: cmp.unreported, reportedUnchanged: cmp.reportedUnchanged, mismatch: cmp.mismatch,
        truncated: !!(before.truncated || after.truncated),
        ...(bc?.checked ? { briefCheck: bc } : {}),
        line: [changesLine(cmp), briefCheckLine(bc)].filter(Boolean).join('；'),
      }
      const changes = [...(task0.changes || []).filter((c) => c.seg !== st.seg), row].sort((a, b) => a.seg - b.seg)
      const next = store.upsertTask({ ...task0, changes })
      notify?.({ type: 'task', kind: 'changes', task: next, teamId: next.teamId, sessionId: st.sessionId })
      return { row, cmp, task: next }
    } catch { return null }
  }
  /** Lines about members that already ended on this task (reassign / cancel), for the dispatcher's final summary. */
  function earlierSegmentsLine(task, exceptSeg) {
    const rows = (task?.changes || []).filter((c) => c.seg !== exceptSeg && c.actual !== false && (c.added.length + c.modified.length + c.deleted.length) > 0)
    return rows.map((c) => `${c.endedBy === 'reassign' ? '改派前' : '此前'}${c.role || '原成员'}已改动: ${[...c.added, ...c.modified, ...c.deleted].slice(0, 5).join('、')}${c.hasReport ? '' : '（无成员汇报）'}${c.unreported.length ? `；汇报未提及: ${c.unreported.slice(0, 4).join('、')}` : ''}`).join('；')
  }

  async function launchExecution({ task, team, member, actor, prompt, workdir, provider, model, workerPreset }) {
    const mode = member ? memberMode(team, member) : 'resident'
    const pinMode = normalizeMode(member?.mode || task?.memberMode)
    const pinGlobs = normalizeGlobs(member?.writeGlobs || task?.writeGlobs)
    const parentSessionId = actor || task?.parentSessionId || task?.sourceSessionId || null
    const memoryText = memoryFor({ ...task, cwd: workdir, teamId: team?.id || task?.teamId }, team)
    const briefBlock = task?.kind === 'verify' ? '' : briefPromptBlock(task?.brief || null, { peers: peerBriefs(task, workdir) })
    const fullPrompt = composeWorkerPrompt(memoryText, briefBlock ? `${briefBlock}\n\n${prompt}` : prompt, { cwd: workdir })
    if (!workdir) {
      const err = new Error('launchExecution requires an explicit cwd')
      err.code = 'cwd-required'
      throw err
    }
    const segStart = await beginSegment(task?.id, workdir)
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
    if (started.sessionId) { endedByPlugin.delete(String(started.sessionId)); noteActivity(started.sessionId, 'launch') }
    if (segStart && task?.id) { segStart.sessionId = started.sessionId || null; segStart.role = member?.role || task?.role || null; persistSeg(task.id, segStart) }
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

  /** Public briefs of the other live tasks in the same working directory (who is doing what), for the member prompt. */
  function peerBriefs(task, workdir) {
    if (!task || !workdir) return []
    return store.listTasks()
      .filter((t) => t.id !== task.id && t.brief && t.cwd === workdir && ['running', 'queued'].includes(t.status) && t.kind !== 'verify')
      .filter((t) => !task.dispatcherId || !t.dispatcherId || t.dispatcherId === task.dispatcherId)
      .slice(0, 4)
      .map((t) => ({ role: t.role, line: briefLine(t.brief, { max: 80 }) }))
  }
  /** Overlap of a new brief's owns with other live tasks in the same directory (a warning, never a block). */
  /**
   * Another dispatcher has active tasks under the same project path: not a block (nothing is shared or taken over),
   * only a heads-up recorded in the feed (monitor row) and the audit trail, and returned to the dispatcher.
   */
  function projectOverlapWarnings({ cwd, dispatcherId, exceptTaskId }) {
    if (!cwd) return []
    const out = []
    for (const t of store.listTasks()) {
      if (t.id === exceptTaskId || !['running', 'queued'].includes(t.status)) continue
      if (!t.dispatcherId || !dispatcherId || t.dispatcherId === dispatcherId) continue
      if (!pathsOverlap(t.cwd, cwd)) continue
      out.push({ taskId: t.id, dispatcherId: t.dispatcherId, cwd: t.cwd })
    }
    return out
  }

  function noteProjectOverlap(task, hits) {
    if (!task || !hits.length) return
    const others = [...new Set(hits.map((h) => h.dispatcherId))]
    const text = `另一个调度员（${others.join('、')}）在同一项目路径下有进行中的任务（${short(task.cwd, 60)}）；不拦截，但两边可能改同一处。`
    recordInteraction({ from: 'monitor', to: 'dispatcher', kind: 'overlap', label: '项目路径与其它调度员的进行中任务重叠', taskId: task.id, teamId: task.teamId, dispatcherId: task.dispatcherId || null })
    store.addAudit({ dispatcherId: task.dispatcherId || null, actor: task.sourceSessionId || null, action: 'project_overlap', summary: text, detail: { taskId: task.id, cwd: task.cwd, others: hits }, tier: 1, reported: true })
    notify?.({ type: 'monitor', kind: 'overlap', taskId: task.id, dispatcherId: task.dispatcherId || null })
  }

  function briefOverlapWarnings(brief, { cwd, exceptTaskId, dispatcherId }) {
    if (!brief?.owns?.length || !cwd) return []
    const out = []
    for (const t of store.listTasks()) {
      if (t.id === exceptTaskId || !t.brief?.owns?.length || t.cwd !== cwd || !['running', 'queued'].includes(t.status)) continue
      if (dispatcherId && t.dispatcherId && t.dispatcherId !== dispatcherId) continue
      const hit = ownsOverlap(brief.owns, t.brief.owns)
      if (hit.length) out.push(`与进行中的任务 ${t.id}（${t.role || '成员'}）负责范围重叠：${hit.slice(0, 3).join('、')}。可以继续，但两个成员可能改同一处；必要时先等它完成或改派。`)
    }
    return out
  }

  async function startQueuedTask(task, { alreadyReserved = false } = {}) {
    if (!task) return task
    if (!alreadyReserved) {
      const live = store.getTask(task.id)
      if (!live || live.status !== 'queued') return live || task
      task = store.upsertTask({ ...live, status: 'starting', lastSummary: 'starting (dequeued)' })
    }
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
      const cur = store.getTask(task.id)
      if (cur && cur.status === 'starting') {
        store.upsertTask({ ...cur, status: 'queued', lastSummary: `dequeue failed: ${String(error).slice(0, 120)}` })
      }
      throw error
    }
    const latest = store.getTask(task.id)
    if (latest && latest.status === 'cancelled') {
      if (started.sessionId) {
        workers.dispose(started.sessionId, { mode: started.mode, reason: 'cancelled-during-launch' }).catch(() => null)
      }
      return latest
    }
    const next = store.upsertTask({
      ...(latest || task),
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
      monitor: undefined,
      queuedAt: task.queuedAt || null,
      startedAt: new Date().toISOString(),
    })
    notify?.({ type: 'task', kind: 'started', task: next, teamId: next.teamId, sessionId: next.workerSessionId })
    return next
  }

  const drainingQueues = new Map() // `${teamId}:${role}` -> Promise
  async function drainQueue(teamId, role) {
    if (!teamId || !role) return
    const key = `${teamId}:${role}`
    const prev = drainingQueues.get(key) || Promise.resolve()
    const run = prev.catch(() => null).then(async () => {
      const team = store.getTeam(teamId)
      if (!team?.enabled) return
      const member = memberOf(team, role)
      let guard = 0
      while (guard < 20) {
        const capHit = atCapacitySync({ team, role, member })
        if (capHit.hit) break
        const next = store.listTasks()
          .filter((t) => t.teamId === teamId && t.role === role && t.status === 'queued')
          .sort((a, b) => String(a.queuedAt || a.createdAt || '').localeCompare(String(b.queuedAt || b.createdAt || '')))[0]
        if (!next) break
        guard += 1
        // Reserve synchronously before any await so concurrent drainQueue / createTask calls cannot double-start.
        const reserved = store.upsertTask({ ...next, status: 'starting', lastSummary: 'starting (dequeued)' })
        await startQueuedTask(reserved, { alreadyReserved: true })
      }
    })
    drainingQueues.set(key, run)
    try {
      await run
    } finally {
      if (drainingQueues.get(key) === run) drainingQueues.delete(key)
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
   * The working directory is fixed per member when the member is defined
   * (`member.cwd`; falls back to the team project, then a private workspace).
   * The dispatcher cannot choose or change it: a caller-supplied cwd is only
   * accepted when it equals the fixed one.
   */
  function resolveWorkdir({ cwd, team, member, taskId, current }) {
    const fixed = member?.cwd || team?.project || current?.cwd || join(store.workspacesDir, taskId)
    if (cwd) {
      const requested = normalizeProject(String(cwd))
      if (requested !== normalizeProject(String(fixed))) {
        return { ok: false, code: 'cwd-fixed', error: `工作目录由成员定义固定为 ${fixed}，调度员不能指定或更改（收到 ${requested}）；省略 cwd 即可`, cwd: fixed }
      }
    }
    return { ok: true, cwd: fixed }
  }

  function teamLoadMember(team, m) {
    const tasks = store.listTasks().filter((t) => t.teamId === team.id && t.role === m.role)
    return { running: tasks.filter((t) => t.status === 'running' || t.status === 'starting').length, queued: tasks.filter((t) => t.status === 'queued').length }
  }

  // ---- roster: what the dispatcher needs to choose a member itself ----
  function memberCard(team, m) {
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

  function rosterFor(actor, { teamId } = {}) {
    const out = []
    for (const team of store.listTeams()) {
      if (team.enabled === false) continue
      if (teamId && team.id !== teamId) continue
      if (actor && !allows(actor, { teamId: team.id, project: team.project })) continue
      const vp = effectivePolicy(team)
      out.push({ teamId: team.id, name: team.name, project: team.project || null, ...(vp.policy !== 'off' ? { verify: { policy: vp.policy, maxRounds: vp.maxRounds, ...(vp.role ? { role: vp.role } : {}) } } : {}), members: (team.members || []).map((m) => memberCard(team, m)) })
    }
    return out
  }

  /** The member the dispatcher named, validated (never chosen) by the plugin. */
  function pickMember({ actor, team, role, wantMode }) {
    if (!role) {
      return { ok: false, code: 'role-required', error: `请明确指定 role（由你根据成员职责选择，插件不会代选）`, roster: rosterFor(actor, { teamId: team.id }) }
    }
    const member = memberOf(team, role)
    if (!member) {
      return { ok: false, code: 'unknown-role', error: `团队 ${team.id} 没有角色 ${role}`, roster: rosterFor(actor, { teamId: team.id }) }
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

  // ---- board snapshot + dispatcher notices (item 3/4/5) ----
  // Only the user (user-token API) can relax this; a dispatcher-remembered preference never counts.
  function quietApprovals() {
    return !!store.permissionPrefs().silent?.quiet_approvals
  }

  const short = (v, n = 40) => {
    const t = String(v || '').replace(/\s+/g, ' ').trim()
    return t.length > n ? `${t.slice(0, n)}…` : t
  }

  function dispatcherSessionOfTask(task) {
    // the identity's current live session (it may have been re-bound), else the one that created the task
    const bound = task?.dispatcherId ? store.sessionOf(task.dispatcherId) : null
    if (bound && ctx.agents?.get?.(bound)) return bound
    return task?.sourceSessionId || task?.parentSessionId || null
  }

  function ownedTasks(sessionId) {
    const id = identityOf(sessionId)
    return store.listTasks().filter((t) => {
      const owner = t.dispatcherId || t.sourceSessionId
      const mine = String(owner) === String(id) || String(owner) === String(sessionId) || t.sourceSessionId === sessionId
      // ownership: nothing outside what this dispatcher created
      return mine && allows(sessionId, taskSubject(t))
    })
  }

  function approvalLine(item) {
    const task = item.sessionId ? store.findByWorker(item.sessionId) : null
    return `${item.id} ${item.role || task?.role || 'worker'} ${item.toolName || ''}${item.command ? ` \`${short(item.command, 60)}\`` : ''}`
  }

  /** One sentence for any number of tier-2 audit rows (grouped by action), so a report carries one line. */
  function summarizeAudits(rows) {
    const uniq = (xs) => [...new Set(xs.filter(Boolean))]
    const parts = []
    const dis = rows.filter((r) => r.action === 'disable_team')
    if (dis.length) {
      const off = uniq(dis.filter((r) => r.detail?.enabled === false).map((r) => r.detail?.teamName || r.detail?.teamId))
      const on = uniq(dis.filter((r) => r.detail?.enabled === true).map((r) => r.detail?.teamName || r.detail?.teamId))
      if (off.length) parts.push(`停用了小队${off.map((n) => `「${n}」`).join('')}（可恢复）`)
      if (on.length) parts.push(`重新启用了小队${on.map((n) => `「${n}」`).join('')}`)
    }
    const rest = rows.filter((r) => !['disable_team'].includes(r.action))
    for (const r of rest) parts.push(r.summary)
    return parts.join('；')
  }

  /** Extra state on a snapshot line: the brief (live tasks only, short) and its check. */
  function taskFlags(t, live) {
    const bits = []
    if (live && t.brief) bits.push(`简报：${briefLine(t.brief, { max: 50 })}`)
    if (live && t.monitor?.kind) bits.push(`监控：${MONITOR_KIND_TEXT[t.monitor.kind] || t.monitor.kind}`)
    const last = (t.changes || [])[t.changes?.length - 1]
    if (last?.briefCheck?.flagged) bits.push('简报核对有问题')
    if (t.verification?.status) bits.push(verificationLabel(t.verification))
    return bits.length ? `（${bits.join('；')}）` : ''
  }

  function snapshotText(sessionId) {
    const tasks = ownedTasks(sessionId)
    const active = tasks.filter((t) => ['running', 'queued', 'needs-takeover'].includes(t.status))
    const done = tasks.filter((t) => !active.includes(t))
      .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''))).slice(0, 3)
    const lines = ['【看板现状】']
    for (const t of [...active, ...done]) lines.push(`- ${t.id} [${t.role || '—'}/${t.status}] ${short(t.goal, 40)}${taskFlags(t, active.includes(t))}`)
    if (!active.length && !done.length) lines.push('- (无任务)')
    const owned = new Set(tasks.map((t) => t.workerSessionId).filter(Boolean))
    const pend = (approvals?.list?.().items || []).filter((a) => owned.has(a.sessionId))
    lines.push(pend.length ? `待审批：\n${pend.map((a) => `- ${approvalLine(a)}`).join('\n')}` : '待审批：无')
    const rec = (approvals?.recent?.() || []).filter((a) => owned.has(a.sessionId)).slice(-5)
    if (rec.length) lines.push(`刚处理完（不要再问）：\n${rec.map((a) => `- ${approvalLine(a)} → ${a.status}（${a.by || a.how}）`).join('\n')}`)
    if (quietApprovals()) lines.push('偏好：批准类事件不用逐条向用户汇报。')
    const did = identityOf(sessionId)
    const unreported = store.listAudit().filter((r) => r.dispatcherId === did && !r.reported && !r.silent)
    if (unreported.length) {
      lines.push(`【须向用户汇报】你已自行执行以下操作（已记入看板审计，共 ${unreported.length} 条），请在下一条回复里用一句话告诉用户：\n- ${summarizeAudits(unreported)}（${unreported.map((r) => r.id).join('、')}）`)
      store.markAuditReported(unreported.map((r) => r.id))
    }
    const reqs = store.listDrafts().filter((d) => d.status === 'pending' && d.dispatcherId === did)
    if (reqs.length) lines.push(`等待用户确认的请求：\n${reqs.map((d) => `- ${d.id} ${d.kind || 'team'} ${short(d.summary || d.team?.name || '', 40)}`).join('\n')}`)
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

  /** Was a turn already running when the event at `seq` (the user's message) was logged? (Its own answering turn does not count.) */
  function hasOpenTurnBefore(session, seq) {
    // DSH logs a user message AFTER the turn/start it triggers. So a turn/start with no other user message between it
    // and `seq` is this message's own turn (the dispatcher was idle); a user message in between means that turn was
    // already answering something else (stale).
    let sawUser = false
    for (let i = Number(seq) - 1; i >= 0; i -= 1) {
      const type = session.eventAt(i)?.type
      if (type === 'user/message') sawUser = true
      else if (type === 'turn/start') return sawUser
      else if (type === 'turn/end') return false
    }
    return false
  }

  /**
   * Put a short message into the dispatcher's session without waiting for its
   * turn. `interrupt` cancels its current turn first (DSH keeps the inbox) and
   * starts a fresh one with the notice, so it speaks about the new state.
   */
  // ---- "answer the newest user message first" ----
  // DSH holds a queued prompt until the running turn ends and the plugin cannot reorder it. What it can do is put
  // the user's latest words (and what the plugin already did about them) at the TOP of every notice it sends, and
  // interrupt a stale turn when the message is an explicit cancel/reassign/interrupt.
  const userLedger = new Map() // dispatcher session -> { seq, text, at, applied, surfaced }
  // claimed: DSH already took the message into a turn (it is being / has been answered), so "(还没有回应)" would be a lie
  function noteUserMessage(sessionId, text, seq, { claimed = false } = {}) {
    const t = String(text || '').trim()
    if (!sessionId || !t) return
    recordInteraction({ from: 'user', to: 'dispatcher', kind: 'message', dispatcherId: identityOf(sessionId) || String(sessionId), label: '用户消息' })
    userLedger.set(String(sessionId), { seq, text: t, at: new Date().toISOString(), applied: null, surfaced: false, claimed })
    if (userLedger.size > 200) userLedger.delete(userLedger.keys().next().value)
  }
  function noteUserClaimed(sessionId, text) {
    const e = userLedger.get(String(sessionId))
    if (e && e.text === String(text || '').trim()) e.claimed = true
  }
  function recordApplied(sessionId, summary) {
    const e = userLedger.get(String(sessionId))
    if (e) { e.applied = summary; e.surfaced = false }
  }
  function userFirstText(sessionId) {
    const e = userLedger.get(String(sessionId))
    if (!e || e.surfaced) return ''
    const session = ctx.agents?.get?.(sessionId)?.session
    let open = false
    try { open = !!(session && hasOpenTurn(session)) } catch { open = false }
    // already answered (or being answered) by a normal turn that took the message itself: nothing to put first
    if (!e.applied && (e.claimed || !open)) return ''
    e.surfaced = true
    return `【用户最新指令——请先回应这条，再汇报其它事项（含上一轮没说完的）】\n用户说：「${short(e.text, 200)}」${e.applied ? `\n插件已执行：${e.applied}` : '\n（还没有回应）'}`
  }
  // replies that arrived after the user had already queued a newer message (flagged by index.js)
  const staleReplies = new Map() // dispatcher session -> Map(seq -> { supersededBy, at })
  function markStaleReply(sessionId, seq, supersededBy, cause = 'chat') {
    const sid = String(sessionId || '')
    if (!sid || seq == null) return
    const m = staleReplies.get(sid) || new Map()
    m.set(Number(seq), { supersededBy: String(supersededBy || '').slice(0, 200), cause, at: new Date().toISOString() })
    staleReplies.set(sid, m)
    if (m.size > 200) m.delete(m.keys().next().value)
  }
  // ---- user actions taken on the board (cancel / reassign / approval click / confirm card) while a dispatcher turn is open ----
  // The turn that was running when the user acted does not know about it: its replies, until the board notice reaches the
  // dispatcher, describe the old state. Replies of LATER turns (the wake that reports the action) are never flagged.
  const userActions = new Map() // dispatcher session -> [{ id, at, summary, turn, noticeHead, consumed }]
  const ACTION_TTL_MS = 600000
  function turnOfEvent(event) {
    const n = event?.data?.turn ?? event?.turn
    const t = Number(n)
    return Number.isFinite(t) ? t : null
  }
  function openTurnNumber(session) {
    for (let seq = Number(session?.seq || 0) - 1; seq >= 0; seq -= 1) {
      const ev = session.eventAt(seq)
      if (ev?.type === 'turn/end') return null
      if (ev?.type === 'turn/start') return turnOfEvent(ev)
    }
    return null
  }
  /** Register a user action; returns null when the dispatcher is idle (no running turn can be stale). */
  function noteUserAction(sessionId, summary) {
    const sid = String(sessionId || '')
    const session = sid ? ctx.agents?.get?.(sid)?.session : null
    if (!session) return null
    let turn = null
    try { turn = openTurnNumber(session) } catch { turn = null }
    if (turn == null) return null
    const act = { id: `act-${randomUUID().slice(0, 8)}`, at: Date.now(), summary: String(summary || '').slice(0, 160), turn, noticeHead: null, consumed: false }
    const list = (userActions.get(sid) || []).filter((a) => Date.now() - a.at < ACTION_TTL_MS)
    list.push(act)
    userActions.set(sid, list.slice(-20))
    trace({ hook: 'user-action:noted', sessionId: sid, turn, summary: act.summary })
    return act
  }
  function dropUserAction(sessionId, act) {
    if (!act) return
    const sid = String(sessionId || '')
    userActions.set(sid, (userActions.get(sid) || []).filter((a) => a !== act))
  }
  function attachActionNotice(act, body) { if (act) act.noticeHead = String(body || '').slice(0, 100) }
  /** A user/message reached the dispatcher's log: if it is the notice of a pending action, that action is accounted for from here on. */
  function noteNoticeLogged(sessionId, text) {
    const list = userActions.get(String(sessionId || ''))
    if (!list?.length) return
    const t = String(text || '')
    for (const a of list) if (a.noticeHead && t.startsWith(a.noticeHead)) a.consumed = true
  }
  /**
   * An assistant message of turn `turnNo` was just logged: is it a reply of a turn that was already running when the user
   * acted on the board? Returns the action (the reply is stale) or null.
   * Same-turn replies stay stale even if the notice was injected and logged first (approve-while-busy): that in-flight
   * answer was generated without the notice. A later turn (the wake reply) is never stale; consumed is only used to
   * drop the action once such a later turn has been seen.
   */
  function staleByUserAction(sessionId, turnNo) {
    const sid = String(sessionId || '')
    const list = (userActions.get(sid) || []).filter((a) => Date.now() - a.at < ACTION_TTL_MS)
    if (turnNo == null || !Number.isFinite(Number(turnNo))) { userActions.set(sid, list); return null }
    const turn = Number(turnNo)
    const live = list.filter((a) => turn <= a.turn)
    userActions.set(sid, live)
    // do not pop(): the stored list is `live`; a later same-turn reply (the in-flight mock
    // answer after an earlier prefix/hidden assistant event) must still see this action.
    return live[live.length - 1] || null
  }
  const staleReplyOf = (sessionId, seq) => staleReplies.get(String(sessionId))?.get(Number(seq)) || null
  /** An explicit cancel/reassign/interrupt message arriving while an older turn is still running. */
  function isInterruptIntent(text) { return interruptIntent(text) }
  /**
   * Cancel the stale turn and re-prompt the (now idle) dispatcher with the user's latest words at the top.
   * DSH drops the queued user message when its turn is cancelled, so a bare cancel would lose it; the board prompt carries it.
   */
  const eventTextOf = (data) => {
    const c = data?.content ?? data?.message?.content ?? data?.text
    if (typeof c === 'string') return c
    if (Array.isArray(c)) return c.map((b) => (typeof b === 'string' ? b : b?.text || '')).filter(Boolean).join('\n')
    return ''
  }
  /** Did DSH take the user's own message into a new turn after `seq0`? (Cancel keeps the next-turn inbox: then it is answered by itself.) */
  function userMessageClaimedSince(session, text, seq0) {
    const want = String(text || '').trim()
    for (let i = Number(seq0); i < Number(session?.seq || 0); i += 1) {
      let ev
      try { ev = session.eventAt(i) } catch { continue }
      if (ev?.type !== 'user/message') continue
      const src = ev.data?.source || ev.data?.message?.source
      if (src && src.kind !== 'user') continue
      if (eventTextOf(ev.data).trim() === want) return true
    }
    return false
  }
  const sleepMs = (ms) => new Promise((r) => { const t = setTimeout(r, ms); t.unref?.() })
  async function interruptForUserMessage(sessionId, userText) {
    if (!sessionId) return { delivered: false, error: 'no session' }
    const text = '[dispatch-board] 用户刚发来新消息，你上一轮还没说完的内容已被中断。请先回应用户的最新消息，再补充其它事项。'
    const agent = ctx.agents?.get?.(sessionId)
    const session = agent?.session
    if (!agent?.inject) return { delivered: false, error: 'no live dispatcher agent' }
    if (!(session && hasOpenTurn(session))) return informDispatcher(sessionId, text, { interrupt: true, summary: 'user message first' })
    const seq0 = Number(session.seq || 0)
    try { ctx.sessionController.cancel({ sessionId }) } catch (error) { return { delivered: false, error: String(error) } }
    // DSH keeps the queued user message when it cancels a turn (keepInbox) but does not start the next turn by itself. Re-prompting with
    // the user's words would therefore make the dispatcher answer the one message twice (its own turn + the board prompt). So: wake the
    // driver so it answers the retained message itself; only when the message is gone (dropped) send the board prompt that carries it.
    const waitMs = Number(config.interruptClaimWaitMs ?? 1500)
    const until = Date.now() + waitMs
    const pendingInInbox = () => {
      try { return (agent.inbox?.nextTurn || []).some((m) => eventTextOf(m).trim() === String(userText || '').trim()) } catch { return false }
    }
    let kicked = false
    while (userText && Date.now() < until) {
      if (userMessageClaimedSince(session, userText, seq0)) {
        trace({ hook: 'interrupt-notice:skipped', sessionId, reason: kicked ? 'woke-retained-message' : 'user-message-survived', text: String(userText).slice(0, 60) })
        return { delivered: true, interrupted: true, skipped: kicked ? 'woke-retained-message' : 'user-message-survived' }
      }
      if (agent.status === 'idle') {
        if (!pendingInInbox()) break // dropped: fall through to the board prompt
        if (!kicked && typeof agent.wakeDriver === 'function') {
          kicked = true
          try { agent.wakeDriver(false) } catch (error) { trace({ hook: 'interrupt-notice:wake-failed', sessionId, error: String(error) }); break }
        }
      }
      await sleepMs(40)
    }
    if (userText && userMessageClaimedSince(session, userText, seq0)) {
      trace({ hook: 'interrupt-notice:skipped', sessionId, reason: 'claimed-late', text: String(userText).slice(0, 60) })
      return { delivered: true, interrupted: true, skipped: 'claimed-late' }
    }
    return informDispatcher(sessionId, text, { interrupt: true, interrupted: true, summary: 'user message first' })
  }

  async function informDispatcher(sessionId, text, { interrupt = false, interrupted: alreadyInterrupted = false, snapshot = true, summary, wake = false, action = null } = {}) {
    if (!sessionId) return { delivered: false, error: 'no dispatcher session' }
    const agent = ctx.agents?.get?.(sessionId)
    if (!agent?.inject) return { delivered: false, error: 'no live dispatcher agent' }
    const top = userFirstText(sessionId)
    const body0 = snapshot ? `${text}\n${snapshotText(sessionId)}` : text
    const body = top ? `${top}\n${body0}` : body0
    attachActionNotice(action, body)
    try {
      let interrupted = !!alreadyInterrupted
      if (interrupt && !alreadyInterrupted && agent.session && hasOpenTurn(agent.session)) {
        try { ctx.sessionController.cancel({ sessionId }); interrupted = true } catch { /* best effort */ }
      }
      // An inject into an IDLE dispatcher is never read (its turn is over): wake-type notices start a new turn instead.
      const idleWake = !interrupted && wake && !(agent.session && hasOpenTurn(agent.session))
      if (interrupted || idleWake) {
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
      noticeLog.push({ at: new Date().toISOString(), sessionId, text: String(body).slice(0, 1200), head: String(text).slice(0, 300), interrupted, woke: idleWake })
      if (noticeLog.length > 100) noticeLog.shift()
      return { delivered: true, interrupted, woke: idleWake }
    } catch (error) {
      return { delivered: false, error: String(error) }
    }
  }
  const noticeLog = []

  /**
   * Events the dispatcher must act on (task finished/failed, new human-pending
   * approval) WAKE it: a normal queue-mode prompt starts a new turn when the
   * dispatcher is idle. (A next-step inject is never read once its turn is
   * over.) While it is busy, events are buffered and sent as ONE coalesced
   * prompt as soon as it is idle again. Only this dispatcher's own state is
   * included.
   */
  const wakeBuf = new Map()
  const wakeDebounceMs = () => Number(config.wakeDebounceMs ?? 300)
  const wakeBusyPollMs = () => Number(config.wakeBusyPollMs ?? 400)
  function wakeDispatcher(sessionId, line, { key, valid, action = null } = {}) {
    if (!sessionId) return { queued: false, error: 'no dispatcher session' }
    if (!ctx.agents?.get?.(sessionId)) return { queued: false, error: 'no live dispatcher agent' }
    const buf = wakeBuf.get(sessionId) || { items: [], timer: null, fails: 0 }
    if (key) buf.items = buf.items.filter((i) => i.key !== key)
    buf.items.push({ key, line, valid, action, at: new Date().toISOString() })
    wakeBuf.set(sessionId, buf)
    scheduleWake(sessionId, wakeDebounceMs())
    return { queued: true }
  }
  function scheduleWake(sessionId, delay) {
    const buf = wakeBuf.get(sessionId)
    if (!buf) return
    clearTimeout(buf.timer)
    buf.timer = setTimeout(() => { flushWake(sessionId).catch(() => null) }, Math.max(0, delay))
    buf.timer.unref?.()
  }
  async function flushWake(sessionId) {
    const buf = wakeBuf.get(sessionId)
    if (!buf || !buf.items.length) return
    const agent = ctx.agents?.get?.(sessionId)
    if (!agent) { wakeBuf.delete(sessionId); return } // dispatcher gone: takeover covers it
    if (agent.status !== 'idle') { buf.coalescing = true; scheduleWake(sessionId, wakeBusyPollMs()); return }
    const items = buf.items.splice(0).filter((i) => !i.valid || i.valid())
    if (!items.length) return
    const coalesced = !!buf.coalescing
    buf.coalescing = false
    const top = userFirstText(sessionId)
    const body = [
      ...(top ? [top] : []),
      ...items.map((i) => i.line),
      snapshotText(sessionId),
      '（看板状态更新。请向用户简要汇报已结束任务的结果；已处理的审批不要再问，不要重复派单。详情用 dispatch_task_result 查看。）',
    ].join('\n')
    for (const i of items) attachActionNotice(i.action, body)
    try {
      await ctx.sessionController.prompt({
        requestId: requestId(),
        sessionId,
        mode: 'queue',
        content: [{ type: 'text', text: body }],
      }, new AbortController().signal)
      noticeLog.push({ at: new Date().toISOString(), sessionId, text: body.slice(0, 1200), head: items.map((i) => i.line).join(' | ').slice(0, 400), wake: true, items: items.length, coalesced })
      if (noticeLog.length > 100) noticeLog.shift()
      buf.fails = 0
    } catch (error) {
      buf.fails += 1
      if (buf.fails < 5) { buf.items.unshift(...items); scheduleWake(sessionId, 1000) }
    }
  }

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

  // ---- high-risk task gate (tier 3): destructive / large-scope intent never dispatches on the dispatcher's word ----
  const riskAck = new Map() // dispatcherId -> highest user-message seq the user already confirmed
  function lastUserMessage(sessionId) {
    const session = ctx.agents?.get?.(sessionId)?.session
    if (!session) return null
    const textOf = (data) => {
      const c = data?.content ?? data?.message?.content ?? data?.text
      if (typeof c === 'string') return c
      if (Array.isArray(c)) return c.map((b) => (typeof b === 'string' ? b : b?.text || '')).filter(Boolean).join('\n')
      return ''
    }
    const top = Number(session.seq || 0)
    for (let seq = top - 1; seq >= 0 && seq > top - 600; seq -= 1) {
      let ev
      try { ev = session.eventAt(seq) } catch { continue }
      if (ev?.type !== 'user/message') continue
      const src = ev.data?.source || ev.data?.message?.source
      const text = textOf(ev.data).trim()
      if (!text) continue
      if (isSetupOrNoticeMessage(text, src)) continue // briefing / system / eval-setup / board notices are not the user's request
      return { seq, text }
    }
    return null
  }

  /** True when this session has had a briefing/setup message and no real user request since. */
  function onlySetupSinceBriefing(sessionId) {
    const session = ctx.agents?.get?.(sessionId)?.session
    if (!session) return false
    const textOf = (data) => {
      const c = data?.content ?? data?.message?.content ?? data?.text
      if (typeof c === 'string') return c
      if (Array.isArray(c)) return c.map((b) => (typeof b === 'string' ? b : b?.text || '')).filter(Boolean).join('\n')
      return ''
    }
    let sawSetup = false
    const top = Number(session.seq || 0)
    for (let seq = 0; seq < top; seq += 1) {
      let ev
      try { ev = session.eventAt(seq) } catch { continue }
      if (ev?.type !== 'user/message') continue
      const src = ev.data?.source || ev.data?.message?.source
      const text = textOf(ev.data).trim()
      if (!text) continue
      if (isBriefingOrSystemMessage(text, src)) { sawSetup = true; continue }
      if (isSetupOrNoticeMessage(text, src)) continue  // board notices are not a briefing
      return false
    }
    return sawSetup
  }

  /** null = go ahead; otherwise a needs-user-confirm result with a pending card. */
  function riskGate({ actor, op, input }) {
    if (!actor || input.confirmedRisk) return null
    const goalText = [input.goal, input.prompt, input.note]
    // Deleting / clearing files or data is NOT gated at dispatch time any more: such a task goes out directly, and the
    // dangerous command itself is held for approval when the member runs it (see the approval queue). The gate keeps
    // the broad-scope kinds only (rewrite the repo, switch language / framework, mass rename / edit).
    const gated = (a) => { const reasons = (a.reasons || []).filter((r) => r.id !== 'delete'); return { risky: reasons.length > 0, reasons, deleteOnly: reasons.length === 0 && (a.reasons || []).length > 0 } }
    const ownA = gated(assessRisk(...goalText))
    const own = ownA
    const dispatcherId = identityOf(actor, { ensure: true, sessionId: input.sourceSessionId || actor })
    const user = lastUserMessage(input.sourceSessionId || actor)
    const fresh = user && user.seq > (riskAck.get(dispatcherId) ?? -1)
    const fromUserA = fresh ? gated(assessRisk(user.text)) : { risky: false, reasons: [], deleteOnly: false }
    const fromUser = fromUserA
    // the dispatcher flags a delete as risky (its old instructions said so): that flag alone no longer makes a card
    const flagA = input.risk === true && input.riskReason ? gated(assessRisk(String(input.riskReason))) : { risky: false, deleteOnly: false }
    const sawDelete = ownA.deleteOnly || fromUserA.deleteOnly || flagA.deleteOnly
    const flagged = input.risk === true && (ownA.risky || fromUserA.risky || flagA.risky || !sawDelete)
    if (!own.risky && !fromUser.risky && !flagged) return null
    const reasons = []
    const seen = new Set()
    for (const r of [...own.reasons, ...fromUser.reasons]) if (!seen.has(r.id)) { seen.add(r.id); reasons.push(r) }
    if (flagged) reasons.push({ id: 'self_flag', label: '调度员自己标记为高风险', match: String(input.riskReason || '').slice(0, 60) })
    const pick = {}
    for (const k of ['goal', 'prompt', 'note', 'team', 'teamId', 'role', 'mode', 'workerPreset', 'taskId', 'provider', 'model', 'sourceSessionId', 'source', 'brief', 'verify', 'verifyWith', 'verifyTeam']) {
      if (input[k] !== undefined) pick[k] = input[k]
    }
    const goal = String(input.goal || input.note || '').trim()
    const verb = op === 'reassign' ? '改派' : '派单'
    const req = requestBase(actor, 'risky_task', `高风险${verb}：${short(goal, 50)}`, {
      op,
      input: pick,
      reasons,
      teamName: (input.team || input.teamId) ? store.getTeam(input.team || input.teamId)?.name : undefined,
      userText: fromUser.risky ? user.text.slice(0, 240) : undefined,
      userSeq: fromUser.risky ? user.seq : undefined,
      fingerprint: JSON.stringify([op, goal, input.team || input.teamId || null, input.role || null, input.taskId || null]),
    })
    const put = putRequest(req, `已发起高风险${verb}的确认请求「${short(goal, 40)}」`)
    return {
      ok: false,
      code: 'needs-user-confirm',
      requestId: put.request.id,
      duplicate: put.duplicate || undefined,
      reasons: reasons.map((r) => r.label),
      message: `这项${verb}涉及${reasons.map((r) => r.label).join('、')}，已生成待确认请求 ${put.request.id}，在用户于看板确认前不会执行。请现在就告诉用户：要做什么、为什么需要确认，并请用户在看板「智能体小队」页确认或放弃；不要换个说法重新派单，也不要重复提交。确认后插件会自动派出并通知你。`,
    }
  }

  async function createTask(input) {
    const actor = input.actor
    const teamId = input.team || input.teamId || null
    const team = teamId ? store.getTeam(teamId) : null
    if (teamId && !team) return { ok: false, error: `unknown team ${teamId}` }
    if (teamId && !allows(actor, { teamId, project: team.project })) return denyOwner({ teamId })
    if (team && team.enabled === false) return { ok: false, error: `team ${teamId} is disabled` }

    // The dispatcher chooses team + member; the plugin only validates ownership and mode.
    if (!team && actor) {
      const roster = rosterFor(actor)
      if (roster.length) {
        return { ok: false, code: 'team-required', error: '你名下有团队，请先看成员职责再明确指定 team 和 role（插件不做关键词路由）', roster }
      }
    }
    let role = null
    let member = null
    if (team) {
      const picked = pickMember({ actor, team, role: input.role, wantMode: input.mode })
      if (!picked.ok) return picked
      member = picked.member
      role = member.role
    }
    const fromDispatcher = String(input.source || '') === 'dispatch_create_task'
    const origin = input.sourceSessionId || actor
    if (fromDispatcher && origin && !lastUserMessage(origin) && onlySetupSinceBriefing(origin)) {
      return {
        ok: false,
        code: 'no-user-task',
        message: '还没有用户提出的具体任务，请先等用户说明要做什么，不要自行发明任务并派单。',
      }
    }
    const risky = riskGate({ actor, op: 'create', input })
    if (risky) return risky

    const id = `task-${randomUUID()}`
    const text = input.prompt || input.goal
    const parentSessionId = input.sourceSessionId || actor || null
    const wd = resolveWorkdir({ cwd: input.cwd, team, member, taskId: id })
    if (!wd.ok) return wd
    const workdir = wd.cwd
    const nb = normalizeBrief(input.brief, { cwd: workdir })
    if (!nb.ok) return { ok: false, code: 'bad-brief', error: nb.error }
    let verifyPlan
    const verifyNotes = []
    if (input.verify === false || input.verify === 'false') verifyPlan = { skip: true }
    if (input.verifyWith && team && input.extra?.kind !== 'verify') {
      const vt = store.getTeam(input.verifyTeam || team.id)
      if (!vt) return { ok: false, code: 'bad-verifier', error: `unknown team ${input.verifyTeam}` }
      if (actor && !allows(actor, { teamId: vt.id, project: vt.project })) return denyOwner({ teamId: vt.id })
      const chk = checkVerifier({ teamId: team.id, role, cwd: workdir }, vt, String(input.verifyWith))
      if (!chk.ok) return { ...chk, code: chk.code || 'bad-verifier' }
      verifyPlan = { role: chk.member.role, teamId: vt.id }
    }
    if (verifyPlan?.skip && team && normalizeVerifyPolicy(team.verify)?.policy === 'auto') verifyNotes.push('用户把这个小队设为自动验收（auto），verify:false 不生效，完成后仍会交给验收成员。')
    const dispatcherId0 = identityOf(actor || parentSessionId, { ensure: true, sessionId: parentSessionId || actor })
    const briefWarnings = [...nb.warnings, ...briefOverlapWarnings(nb.brief, { cwd: workdir, exceptTaskId: id, dispatcherId: dispatcherId0 })]
    const overlapHits = projectOverlapWarnings({ cwd: workdir, dispatcherId: dispatcherId0, exceptTaskId: id })
    if (overlapHits.length) briefWarnings.push(`另一个调度员在同一项目路径下有进行中的任务（${overlapHits.slice(0, 3).map((h) => h.taskId).join('、')}）；不拦截，可以继续，但两边可能改同一处。`)
    // Capacity check + slot reservation happen synchronously (no await between them) so concurrent createTask calls cannot breach maxConcurrent.
    const capHit = team ? atCapacitySync({ team, role, member }) : { hit: false }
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
      dispatcherId: dispatcherId0,
      workerMode: mode,
      memberMode: normalizeMode(member?.mode),
      writeGlobs: normalizeGlobs(member?.writeGlobs),
      backend: 'session',
      source: input.source || 'dispatch_create_task',
      reassignChain: [],
      lastSummary: null,
      needsTakeover: false,
      createdAt: new Date().toISOString(),
      ...(nb.brief ? { brief: nb.brief } : {}),
      ...(verifyPlan ? { verifyPlan } : {}),
      ...(input.extra && typeof input.extra === 'object' ? input.extra : {}),
    }
    const warn = { ...(briefWarnings.length ? { briefWarnings } : {}), ...(verifyNotes.length ? { verifyNotes } : {}) }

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
      if (task.kind !== 'verify') taskEdge(task, actor ? 'dispatcher' : 'user', memberNode(task.teamId, task.role), 'dispatch', `排队：${short(task.goal, 34)}`)
      noteProjectOverlap(task, overlapHits)
      return { ok: true, task, queued: true, ...warn }
    }

    // Reserve slot synchronously before async snapshot + session creation.
    store.upsertTask({ ...base, status: 'starting', workerSessionId: null, executionId: null, lastSummary: 'starting' })
    let started
    try {
      started = await launchExecution({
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
    } catch (error) {
      const cur = store.getTask(base.id)
      if (cur && cur.status === 'starting') {
        store.upsertTask({ ...cur, status: 'failed', finishedAt: new Date().toISOString(), lastSummary: `launch failed: ${String(error).slice(0, 160)}` })
      }
      if (team?.id && role) drainQueue(team.id, role).catch(() => null)
      throw error
    }
    const latest = store.getTask(base.id)
    if (latest && latest.status === 'cancelled') {
      if (started.sessionId) {
        workers.dispose(started.sessionId, { mode: started.mode || mode, reason: 'cancelled-during-launch' }).catch(() => null)
      }
      return { ok: true, task: latest, cancelledDuringLaunch: true, ...warn }
    }
    const task = store.upsertTask({
      ...(latest || base),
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
    if (task.kind !== 'verify') taskEdge(task, actor ? 'dispatcher' : 'user', memberNode(task.teamId, task.role), 'dispatch', short(task.goal, 40))
    noteProjectOverlap(task, overlapHits)
    return { ok: true, task, created: started.created, reused: !!started.reused, backend: task.backend, ...warn }
  }

  async function listTasks({ actor } = {}) {
    const items = store.listTasks()
    const live = []
    // one session listing for the whole table (it used to be listed once per task: O(tasks x sessions),
    // which made GET /tasks take seconds once verify rounds multiplied the sessions)
    let sessions = null
    try { sessions = new Map(((await ctx.sessionController.list({}, new AbortController().signal)).items || []).map((x) => [x.sessionId, x])) } catch { sessions = new Map() }
    for (const raw of items) {
      const task = applyTakeoverIfNeeded(raw)
      if (actor && !allows(actor, taskSubject(task))) continue
      const summary = task.workerSessionId ? (sessions.get(task.workerSessionId) || null) : null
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
      if (actor && !allows(actor, subject)) return denyOwner({ sessionId })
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
    if (actor && !allows(actor, taskSubject(task))) return denyOwner({ taskId })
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
      if (actor && !allows(actor, subject)) return denyOwner({ sessionId })
      task = subject.task
      target = sessionId
    } else {
      if (!task?.workerSessionId && !task?.executionId && !target) return { ok: false, error: `unknown or unassigned task ${taskId}` }
      if (actor && task && !allows(actor, taskSubject(task))) return denyOwner({ taskId })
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
    if (next) taskEdge(next, actor ? 'dispatcher' : 'user', memberNode(next.teamId, next.role), 'note', '插话')
    return { ok: true, task: next, sessionId: target, via: sent?.via }
  }

  async function cancelTask(taskId, reason, { actor, sessionId, by } = {}) {
    let task = taskId ? store.getTask(taskId) : null
    let target = sessionId || task?.workerSessionId || task?.executionId
    if (sessionId && !task) {
      const subject = await resolveSessionSubject(sessionId)
      if (actor && !allows(actor, subject)) return denyOwner({ sessionId })
      task = subject.task
      target = sessionId
    } else if (task) {
      if (actor && !allows(actor, taskSubject(task))) return denyOwner({ taskId })
    } else {
      return { ok: false, error: `unknown or unassigned task ${taskId}` }
    }
    // A verify task that already ended keeps its outcome: its verdict is recorded on the writer task, and relabelling it
    // "cancelled" would contradict that. (Other finished tasks keep the old behaviour: cancel marks them cancelled.)
    if (task?.kind === 'verify' && ['succeeded', 'failed', 'cancelled', 'superseded'].includes(task.status)) {
      return { ok: false, code: 'already-finished', error: `任务 ${task.id} 已经结束（${task.status}），无需取消`, task }
    }
    let stopInfo = null
    markEnded(task?.workerSessionId || task?.executionId || target)
    if (task && (task.workerSessionId || task.executionId)) {
      const cancelled = await workers.cancel(handleOf(task), { reason })
      if (cancelled?.ok === false && task.status !== 'queued' && task.status !== 'needs-takeover') {
        return { ok: false, error: cancelled.error || 'cancel failed' }
      }
      stopInfo = await awaitStopped(task.workerSessionId || task.executionId)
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
    const fin = task ? await finishSegment(task.id, 'cancel', { settleMs: settleMs() }) : null
    const next = task
      ? store.upsertTask({ ...(store.getTask(task.id) || task), status: 'cancelled', needsTakeover: false, lastSummary: reason || 'cancelled', workerSessionId: task.workerSessionId, monitor: undefined })
      : null
    notify?.({ type: 'task', kind: 'cancelled', task: next, sessionId: target, teamId })
    if (next && by !== 'plugin') taskEdge(next, by === 'user' || !actor ? 'user' : 'dispatcher', memberNode(next.teamId, next.role), 'cancel', short(reason || '取消', 40))
    if (next) await cascadeVerifyCancel(next, reason)
    if (teamId && role) await drainQueue(teamId, role)
    return { ok: true, task: next, sessionId: target, stopConfirmed: stopInfo?.confirmed ?? null, changesLine: fin?.row?.line || null, memberReportLine: (fin?.row && reportLine(reportForSession(store.getTask(task.id) || task, fin.row.sessionId))) || null, changes: (fin?.row && (fin.row.added.length + fin.row.modified.length + fin.row.deleted.length)) ? fin.row.line : null, ...(fin?.row && (fin.row.added.length + fin.row.modified.length + fin.row.deleted.length) ? { dispatcherNote: `该成员停止前已实际改动：${fin.row.line}；没有回滚，向用户汇报时如实说明。` } : {}) }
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

  /** Wait (briefly) until the cancelled member's agent is really idle, so the stop-time snapshot is taken after the stop. */
  async function awaitStopped(sessionId, capMs = 1500) {
    const t0 = Date.now()
    while (Date.now() - t0 < capMs) {
      let agent = null
      try { agent = ctx.agents?.get?.(sessionId) } catch { /* gone */ }
      if (!agent || agent.status === 'idle') return { confirmed: true, waitedMs: Date.now() - t0 }
      await new Promise((r) => setTimeout(r, 40))
    }
    return { confirmed: false, waitedMs: Date.now() - t0 }
  }

  const settleMs = () => Number(config.snapshotSettleMs ?? 100)
  /** The ended member's own account + the real file changes, as the dispatcher should relay them. */
  function previousMemberInfo(task, fin) {
    if (!fin) return null
    const row = fin.row
    return {
      role: row.role || null,
      changedFiles: [...row.added, ...row.modified, ...row.deleted],
      hasReport: row.hasReport,
      report: reportForSession(store.getTask(task.id) || task, row.sessionId) || null,
      unreported: row.unreported,
      line: row.line,
    }
  }

  async function reassignTask(input) {
    const actor = input.actor
    const task = store.getTask(input.taskId)
    if (!task) return { ok: false, error: `unknown task ${input.taskId}` }
    if (actor && !allows(actor, taskSubject(task))) return denyOwner({ taskId: task.id })

    const targetTeamId = input.team || input.teamId || task.teamId || null
    const targetTeam = targetTeamId ? store.getTeam(targetTeamId) : null
    if (targetTeamId && !targetTeam) return { ok: false, error: `unknown team ${targetTeamId}` }
    if (targetTeam && targetTeam.enabled === false) return { ok: false, error: `team ${targetTeamId} is disabled` }
    const crossTeam = targetTeamId && task.teamId && targetTeamId !== task.teamId
    if (!actor) {
      // the user on the board (no actor) is not limited by ownership
    } else if (crossTeam) {
      if (!allows(actor, { teamId: task.teamId, task }) || !allows(actor, { teamId: targetTeamId, project: targetTeam?.project })) {
        return denyOwner({ from: task.teamId, to: targetTeamId, reason: 'cross-team reassign requires owning both teams' })
      }
    } else if (targetTeamId && !allows(actor, { teamId: targetTeamId, project: targetTeam?.project, task })) {
      return denyOwner({ teamId: targetTeamId })
    }

    // Never touch the old session's mode: the dispatcher names a member whose mode fits.
    let role = input.role || (!crossTeam ? task.role : null) || null
    let member = null
    if (targetTeam) {
      const picked = pickMember({ actor, team: targetTeam, role, wantMode: input.mode })
      if (!picked.ok) return picked
      member = picked.member
      role = member.role
    } else if (input.mode && !isMemberMode(input.mode)) {
      return { ok: false, error: 'mode must be one of readonly|write|auto' }
    }
    if (task.kind === 'verify' && member && !canVerify(member)) {
      return { ok: false, code: 'not-a-verifier', error: `验收任务只能改派给只读成员；${role} 的模式是 ${member.mode}` }
    }
    const riskyRe = riskGate({ actor, op: 'reassign', input: { ...input, goal: input.goal || input.note } })
    if (riskyRe) return riskyRe
    if (task.kind !== 'verify' && task.verification?.status) {
      const vt = task.verification.current ? store.getTask(task.verification.current) : null
      if (vt && ['running', 'queued', 'needs-takeover'].includes(vt.status)) await cancelTask(vt.id, '写手任务被改派，旧的验收作废', { by: 'plugin' })
      const t1 = store.getTask(task.id) || task
      store.upsertTask({ ...t1, verification: null, verifications: [...(t1.verifications || []), { ...t1.verification, status: t1.verification?.status === 'passed' ? 'passed' : 'cancelled', reason: 'reassigned' }].slice(-5) })
    }
    const newGoal = String(input.goal || input.note || task.goal || '').trim() || task.goal
    const wd = resolveWorkdir({ cwd: input.cwd, team: targetTeam, member, taskId: task.id, current: task })
    if (!wd.ok) return wd
    const nbr = normalizeBrief(input.brief, { cwd: wd.cwd })
    if (!nbr.ok) return { ok: false, code: 'bad-brief', error: nbr.error }
    const nextBrief = nbr.brief || task.brief || null

    const previous = task.workerSessionId || task.executionId
    const previousBackend = task.backend || 'session'
    const events = previous ? recentEvents(ctx, previous, 12) : []
    let context = contextSummary(task, previous, events, { note: input.note, goal: newGoal, member })
    let oldFin = null
    let stopInfo = null
    if (previous) {
      markEnded(previous)
      await workers.cancel(handleOf(task), { reason: input.note || 'reassign' }).catch(() => null)
      stopInfo = await awaitStopped(previous)
      // what the old member really changed before it stopped (never auto-reverted)
      oldFin = await finishSegment(task.id, 'reassign', { settleMs: settleMs() })
      if (task.workerMode === 'ephemeral') {
        await workers.dispose(previous, { mode: 'ephemeral', reason: input.note || 'reassign' }).catch(() => null)
      }
      const prevInfo = previousMemberInfo(task, oldFin)
      if (prevInfo?.changedFiles.length) context += `\n原成员停止前已经改动了这些文件（插件没有回滚）：${prevInfo.changedFiles.slice(0, 12).join('、')}。先看清它们的现状再继续；是否要还原由用户决定，不要擅自回滚。`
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
        report: reportForSession(store.getTask(task.id) || task, previous) || null,
        changes: oldFin?.row ? { added: oldFin.row.added, modified: oldFin.row.modified, deleted: oldFin.row.deleted } : null,
        ...(task.brief ? { brief: task.brief } : {}),
        ...(oldFin?.row?.briefCheck ? { briefCheck: oldFin.row.briefCheck } : {}),
      },
    ]

    let next
    if (capHit.hit) {
      next = store.upsertTask({
        ...(store.getTask(task.id) || task),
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
        brief: nextBrief || undefined,
        queuedAt: new Date().toISOString(),
      })
      notify?.({ type: 'task', kind: 'reassigned-queued', task: next, teamId: next.teamId })
    } else {
      const started = await launchExecution({
        task: { ...task, prompt: context, cwd: workdir, teamId: targetTeam?.id, role, brief: nextBrief || undefined },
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
        ...(store.getTask(task.id) || task),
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
        monitor: undefined,
        reassignChain: chain,
        brief: nextBrief || undefined,
      })
      notify?.({ type: 'task', kind: 'reassigned', task: next, teamId: next.teamId, sessionId: next.workerSessionId, backend: next.backend })
    }
    if (prevTeamId && prevRole) await drainQueue(prevTeamId, prevRole)
    taskEdge(next, input.by === 'user' || !actor ? 'user' : 'dispatcher', memberNode(next.teamId, next.role), 'reassign', `改派自 ${prevRole || '—'}`)
    const previousMember = previousMemberInfo(next, oldFin)
    return { ok: true, task: next, previousSessionId: previous, previousBackend, previousMember, stopConfirmed: stopInfo?.confirmed ?? null, ...(previousMember?.changedFiles?.length ? { dispatcherNote: `原成员在被停止前已实际改动 ${previousMember.changedFiles.slice(0, 6).join('、')}${previousMember.hasReport ? '' : '（无成员汇报）'}，没有回滚；向用户汇报时必须如实说明，不要说“没有改动代码”。` } : {}) }
  }


  // ---- stall monitor (plugin-side watchdog; see lib/monitor.js) ----
  const bootAt = Date.now()
  const activity = new Map() // session id -> { at, type }
  const flaggedSessions = new Map() // member session id -> task id whose `monitor` flag is set
  function noteActivity(sessionId, type) {
    const sid = String(sessionId || '')
    if (!sid) return
    activity.delete(sid)
    activity.set(sid, { at: Date.now(), type: type || null })
    if (activity.size > 3000) activity.delete(activity.keys().next().value)
    const flagged = flaggedSessions.get(sid)
    if (flagged && type !== 'launch') {
      flaggedSessions.delete(sid)
      const t = store.getTask(flagged)
      if (t?.monitor) {
        const next = store.upsertTask({ ...t, monitor: undefined })
        notify?.({ type: 'monitor', kind: 'cleared', taskId: t.id, dispatcherId: t.dispatcherId || null, teamId: t.teamId, task: next })
      }
    }
  }
  const monitorState = { alerted: new Set(), perTask: new Map(), lastSent: new Map(), alerts: [], ticks: 0, lastTickAt: null }
  const monitorOpts = () => monitorOptions(config)
  function agentStatusOf(sid) {
    let a = null
    try { a = sid ? ctx.agents?.get?.(String(sid)) : null } catch { a = null }
    if (!a) return null
    return a.status === 'idle' ? 'idle' : 'running'
  }
  function dispatcherInfo(dispatcherId) {
    const sess = store.sessionOf(dispatcherId) || (ctx.agents?.get?.(String(dispatcherId)) ? String(dispatcherId) : null)
    if (!sess) return null
    return { sessionId: sess, status: agentStatusOf(sess), lastAt: activity.get(String(sess))?.at || 0 }
  }
  function currentStalls({ now = Date.now(), overrides = {} } = {}) {
    const opts = { ...monitorOpts(), ...overrides }
    const pendingSessions = new Set((approvals?.list?.().items || []).map((a) => String(a.sessionId || '')).filter(Boolean))
    const found = evaluateStalls({
      now,
      tasks: store.listTasks(),
      activityOf: (sid) => activity.get(String(sid)),
      agentStatus: agentStatusOf,
      pendingSessions,
      dispatcherOf: dispatcherInfo,
      floor: overrides.floor ?? bootAt,
      opts,
    })
    return { opts, found }
  }
  /** One monitor tick: new findings -> one short wake per dispatcher (episode dedupe, per-task cap, cooldown). */
  async function monitorTick({ now = Date.now(), overrides = {} } = {}) {
    const { opts, found } = currentStalls({ now, overrides })
    monitorState.ticks += 1
    monitorState.lastTickAt = new Date(now).toISOString()
    if (!opts.enabled) return { ok: true, disabled: true, found: [] }
    const fresh = found.filter((f) => !monitorState.alerted.has(f.key) && (!f.taskId || (monitorState.perTask.get(f.taskId) || 0) < opts.maxPerTask))
    const byD = new Map()
    for (const f of fresh) { if (!byD.has(f.dispatcherId)) byD.set(f.dispatcherId, []); byD.get(f.dispatcherId).push(f) }
    const sent = []
    for (const [did, list] of byD) {
      const last = monitorState.lastSent.get(did) || 0
      if (last && now - last < opts.cooldownMs) { trace({ hook: 'monitor:cooldown', dispatcherId: did, findings: list.length }); continue }
      const items = list.slice(0, 4)
      const text = monitorNotice(items)
      const info = dispatcherInfo(did)
      let woke = false
      if (info?.sessionId && ctx.agents?.get?.(info.sessionId)) woke = !!wakeDispatcher(info.sessionId, text, { key: `monitor:${did}` }).queued
      monitorState.lastSent.set(did, now)
      for (const f of list) {
        monitorState.alerted.add(f.key)
        if (monitorState.alerted.size > 5000) monitorState.alerted.delete(monitorState.alerted.values().next().value)
        if (f.taskId) monitorState.perTask.set(f.taskId, (monitorState.perTask.get(f.taskId) || 0) + 1)
        const row = { at: new Date(now).toISOString(), kind: f.kind, taskId: f.taskId || null, taskIds: f.taskIds || undefined, dispatcherId: did, sinceMs: f.sinceMs, line: findingLine(f), woke }
        monitorState.alerts.push(row)
        if (monitorState.alerts.length > 100) monitorState.alerts.shift()
        for (const tid of f.taskId ? [f.taskId] : (f.taskIds || [])) {
          const t = store.getTask(tid)
          if (!t) continue
          const next = store.upsertTask({ ...t, monitor: { kind: f.kind, at: row.at, sinceMs: f.sinceMs } })
          if (t.workerSessionId && f.taskId) flaggedSessions.set(String(t.workerSessionId), t.id)
          notify?.({ type: 'monitor', kind: f.kind, taskId: t.id, dispatcherId: did, teamId: t.teamId, task: next, alert: row })
        }
        recordInteraction({ from: 'monitor', to: 'dispatcher', kind: 'nudge', dispatcherId: did, taskId: f.taskId || (f.taskIds || [])[0] || null, label: MONITOR_KIND_TEXT[f.kind] || f.kind })
      }
      trace({ hook: 'monitor:alert', dispatcherId: did, kinds: list.map((f) => f.kind), woke })
      sent.push({ dispatcherId: did, text, woke, kinds: list.map((f) => f.kind) })
    }
    return { ok: true, found, sent }
  }
  /** What the board shows: current findings (not deduped) + recent alerts, scoped to the actor's dispatcher when given. */
  function monitorView({ actor } = {}) {
    const did = actor ? identityOf(actor) : null
    const { opts, found } = currentStalls()
    const mine = (x) => !did || String(x.dispatcherId) === String(did)
    return {
      ok: true,
      enabled: opts.enabled,
      thresholds: { stallMs: opts.stallMs, quietMs: opts.quietMs, cooldownMs: opts.cooldownMs, intervalMs: opts.intervalMs },
      lastTickAt: monitorState.lastTickAt,
      current: found.filter(mine).map((f) => ({ kind: f.kind, taskId: f.taskId || null, taskIds: f.taskIds, dispatcherId: f.dispatcherId, sinceMs: f.sinceMs, line: findingLine(f), alerted: monitorState.alerted.has(f.key) })),
      alerts: monitorState.alerts.filter(mine).slice(-50),
    }
  }

  // ---- verifier members: a read-only member checks a finished change; problems go back to the writer (bounded) ----
  // Tiers: creating a verifier member = user (form / confirm card). Routing a change to one = tier 1 (dispatch_verify_task,
  // or the dispatcher's verifyWith at dispatch). `auto` routing only when the USER set the team policy to auto.
  function modelKeyOf(team, m) { return `${m?.provider || workerModel.provider}/${m?.model || workerModel.model}` }
  function writerModelKey(t) {
    const team = t?.teamId ? store.getTeam(t.teamId) : null
    const m = team ? memberOf(team, t.role) : null
    return `${t?.provider || m?.provider || workerModel.provider}/${t?.model || m?.model || workerModel.model}`
  }
  function changedFilesOf(task) {
    const set = new Set()
    for (const c of task?.changes || []) for (const p of [...(c.added || []), ...(c.modified || []), ...(c.deleted || [])]) set.add(p)
    return [...set]
  }
  function lastBriefCheck(task) { return [...(task?.changes || [])].reverse().find((c) => c.briefCheck)?.briefCheck || null }
  function candidatesFor(W) {
    const actor = dispatcherSessionOfTask(W)
    const teams = store.listTeams().filter((t) => t.enabled !== false && (!actor || allows(actor, { teamId: t.id, project: t.project })))
    return verifierCandidates({ teams, writer: { teamId: W.teamId, role: W.role, cwd: W.cwd, modelKey: writerModelKey(W) }, modelKeyOf })
  }
  /** Validate a named verifier for writer W (W may be a pseudo task {teamId, role, cwd} at dispatch time). */
  function checkVerifier(W, team, role) {
    if (!team) return { ok: false, code: 'unknown-team', error: '未知的验收小队' }
    if (team.enabled === false) return { ok: false, code: 'team-disabled', error: `小队 ${team.id} 已停用` }
    const member = memberOf(team, role)
    if (!member) return { ok: false, code: 'unknown-role', error: `小队 ${team.id} 没有成员 ${role}` }
    if (!canVerify(member)) return { ok: false, code: 'not-a-verifier', error: `成员 ${role} 的模式是 ${member.mode || DEFAULT_MODE}，验收成员必须是只读（readonly）成员。没有合适的成员时，可以用 dispatch_request_member_change 请用户加一个只读的验收成员（kind=verifier），由用户确认。` }
    if (team.id === W.teamId && role === W.role) return { ok: false, code: 'same-member', error: '验收成员不能是写这个改动的成员本身' }
    const vcwd = member.cwd || team.project || null
    if (!cwdCovers(vcwd, W.cwd)) return { ok: false, code: 'cwd-mismatch', error: `验收成员 ${role} 的固定工作目录是 ${vcwd || '（私有工作区）'}，看不到任务目录 ${W.cwd}；请选工作目录覆盖它的成员（成员目录创建时固定，不能临时改）。` }
    return { ok: true, member }
  }
  function setVerification(taskId, patch) {
    const t = store.getTask(taskId)
    if (!t) return null
    const next = store.upsertTask({ ...t, monitor: undefined, verification: { ...(t.verification || {}), ...patch, updatedAt: new Date().toISOString() } })
    notify?.({ type: 'task', kind: 'verification', task: next, teamId: next.teamId, sessionId: next.workerSessionId, verification: next.verification })
    return next
  }
  /** Start round `round` of verifying writer task W with (teamId, role). Creates a separate `kind: 'verify'` task. */
  async function startVerifyRound(W, { teamId, role, round, maxRounds, focus, by, actor }) {
    const team = store.getTeam(teamId)
    const chk = checkVerifier(W, team, role)
    if (!chk.ok) return chk
    const prompt = composeVerifyPrompt({
      writer: W, round, maxRounds,
      writerReportLine: reportLine(W.report, { max: 200 }),
      changedFiles: changedFilesOf(W),
      briefCheck: lastBriefCheck(W),
      previous: W.verification?.history || [],
      focus,
    })
    const dsess = dispatcherSessionOfTask(W)
    const res = await createTask({
      actor: actor || dsess || undefined,
      team: team.id,
      role,
      goal: `验收 ${W.id}（第 ${round} 轮）：${short(W.goal, 60)}`,
      prompt,
      sourceSessionId: W.sourceSessionId || W.parentSessionId || dsess || undefined,
      source: 'dispatch_verify',
      confirmedRisk: true, // read-only check of a change the user's task already made
      extra: { kind: 'verify', verifiesTaskId: W.id, round },
    })
    if (!res.ok) return res
    const vModel = modelKeyOf(team, chk.member)
    const sameModel = vModel === writerModelKey(W)
    const W1 = store.getTask(W.id) || W
    setVerification(W.id, {
      status: 'verifying', round, maxRounds, policy: by, verifierTeamId: team.id, verifierRole: role, verifierModel: vModel, sameModel,
      current: res.task.id, history: W1.verification?.history || [], candidates: undefined, reason: undefined,
    })
    trace({ hook: 'verify:started', taskId: W.id, verifyTaskId: res.task.id, round, role, by })
    taskEdge(W, by === 'user' ? 'user' : (by === 'dispatcher' ? 'dispatcher' : memberNode(W.teamId, W.role)), memberNode(team.id, role), round > 1 ? 'resubmit' : 'verify', `验收 第${round}轮`)
    return { ok: true, verifyTask: res.task, sameModel, queued: !!res.queued }
  }
  /** Tier 1: the dispatcher (or the user on the board) routes a finished change to a named read-only member. */
  async function verifyTask({ actor, taskId, role, team: teamId0, focus, maxRounds, by: byIn } = {}) {
    const W = store.getTask(taskId)
    if (!W) return { ok: false, error: `unknown task ${taskId}` }
    if (actor && !allows(actor, taskSubject(W))) return denyOwner({ taskId })
    if (W.kind === 'verify') return { ok: false, code: 'is-verify-task', error: '这是验收任务本身，不能再验收' }
    const cands = candidatesFor(W)
    if (!role) return { ok: false, code: 'role-required', error: '请明确指定验收成员 role（插件不代选）', candidates: cands }
    if (W.status !== 'succeeded') return { ok: false, code: 'not-finished', error: `任务状态是 ${W.status}；写手完成（succeeded）后才能验收` }
    if (['verifying', 'fixing'].includes(W.verification?.status)) return { ok: false, code: 'already-verifying', error: '这个任务已经在验收/修复循环里，结果出来插件会通知你', verification: W.verification }
    const teamId = teamId0 || W.teamId
    const team = teamId ? store.getTeam(teamId) : null
    if (!team) return { ok: false, code: 'team-required', error: '请指定验收成员所在的小队（team）', candidates: cands }
    if (actor && !allows(actor, { teamId: team.id, project: team.project })) return denyOwner({ teamId: team.id })
    const chk = checkVerifier(W, team, role)
    if (!chk.ok) return { ...chk, candidates: cands }
    const policy = effectivePolicy(W.teamId ? store.getTeam(W.teamId) : null, W.verifyPlan)
    const asked = Math.round(Number(maxRounds))
    const rounds = Math.min(VERIFY_MAX_ROUNDS, Math.max(1, Number.isFinite(asked) && asked > 0 ? asked : (policy.maxRounds || VERIFY_DEFAULT_ROUNDS)))
    if (W.verification?.status && W.verification.status !== 'suggested') {
      store.upsertTask({ ...W, verification: null, verifications: [...(W.verifications || []), W.verification].slice(-5) })
    } else if (W.verification) store.upsertTask({ ...W, verification: null })
    const by = byIn === 'user' || !actor ? 'user' : 'dispatcher'
    const r = await startVerifyRound(store.getTask(W.id), { teamId: team.id, role, round: 1, maxRounds: rounds, focus, by, actor })
    if (!r.ok) return { ...r, candidates: cands }
    const warnings = []
    const better = cands.filter((c) => !c.sameModel)
    if (r.sameModel && better.length) warnings.push(`${role} 与写手用的是同一个模型；你名下有不同模型的只读成员（${better.slice(0, 3).map((c) => `${c.teamId}/${c.role}·${c.model}`).join('、')}），交叉验证通常更有效。`)
    if (!changedFilesOf(W).length) warnings.push('文件快照没有发现写手改动文件，验收只能检查说明和现状。')
    if (by === 'user') {
      const dsess = dispatcherSessionOfTask(W)
      if (dsess && ctx.agents?.get?.(dsess)) { try { wakeDispatcher(dsess, `[dispatch-board] 用户在看板上把任务 ${W.id}（${W.role}）交给 ${role} 验收（第 1 轮，最多 ${rounds} 轮）。不要重复安排验收；结果出来插件会通知你。`, { key: `verify:${W.id}`, action: noteUserAction(dsess, `用户把任务 ${W.id} 交给 ${role} 验收`) }) } catch { /* gone */ } }
    }
    return {
      ok: true,
      verifyTaskId: r.verifyTask.id,
      round: 1,
      maxRounds: rounds,
      queued: r.queued || undefined,
      sameModel: r.sameModel,
      ...(warnings.length ? { warnings } : {}),
      message: `已交给 ${role} 验收（第 1 轮，最多 ${rounds} 轮）。验收不通过时插件会自动把问题交回 ${W.role} 修并复验；有最终结果时会通知你。在那之前对用户只说“已改完，正在验收”。`,
    }
  }
  /** After a writer's turn ended: continue a fix loop, start `auto` verification, or add a suggestion line to the wake. */
  async function afterWriterFinished(W, kind) {
    if (!W || W.kind === 'verify') return {}
    const ver = W.verification
    if (ver?.status === 'fixing') {
      if (kind === 'failed') {
        setVerification(W.id, { status: 'error', current: null, reason: 'fix round failed' })
        return { line: `（验收修复轮失败，验收循环中止；第 ${ver.round} 轮的问题见 dispatch_task_result。）` }
      }
      const r = await startVerifyRound(W, { teamId: ver.verifierTeamId, role: ver.verifierRole, round: (ver.round || 1) + 1, maxRounds: ver.maxRounds, by: 'loop' })
      if (r.ok) return { suppressWake: true }
      setVerification(W.id, { status: 'error', current: null, reason: r.error || r.code })
      return { line: `（修复完成，但自动复验没能派出：${short(r.error || r.code, 60)}；请决定是否手动 dispatch_verify_task。）` }
    }
    if (kind === 'failed') return {}
    const team = W.teamId ? store.getTeam(W.teamId) : null
    if (!team) return {}
    const policy = effectivePolicy(team, W.verifyPlan)
    if (policy.policy === 'off') return {}
    if (!changedFilesOf(W).length) {
      setVerification(W.id, { status: 'skipped', reason: 'no-changes', policy: policy.policy })
      return {}
    }
    const cands = candidatesFor(W)
    if (policy.policy === 'auto') {
      const pick = pickAutoVerifier(cands, { role: policy.role, teamId: policy.teamId })
      if (!pick) {
        setVerification(W.id, { status: 'unavailable', policy: 'auto', reason: policy.role ? `verifier ${policy.role} not eligible` : 'no verifier' })
        return { line: `【验收】这个任务应自动验收，但没有可用的验收成员（${policy.role ? `${policy.role} 不可用：需只读、工作目录覆盖本任务` : '需要只读的 verifier 成员，工作目录覆盖本任务'}）；请告诉用户。` }
      }
      const r = await startVerifyRound(W, { teamId: pick.teamId, role: pick.role, round: 1, maxRounds: policy.maxRounds, by: policy.source === 'task' ? 'dispatcher' : 'auto' })
      if (r.ok) return { suppressWake: true }
      setVerification(W.id, { status: 'error', policy: 'auto', reason: r.error || r.code })
      return { line: `【验收】自动验收没能派出（${short(r.error || r.code, 60)}）；请决定是否手动 dispatch_verify_task 或告诉用户。` }
    }
    // suggest: the dispatcher decides (tier 1); the plugin only names who is eligible
    if (!cands.length) return {}
    setVerification(W.id, { status: 'suggested', policy: 'suggest', maxRounds: policy.maxRounds, candidates: cands.slice(0, 4) })
    const names = cands.slice(0, 3).map((c) => `${c.teamId === W.teamId ? '' : c.teamId + '/'}${c.role}·${c.model}${c.sameModel ? '·与写手同模型' : ''}`).join('、')
    return { line: `【待验收】这个小队要求改动先验收：用 dispatch_verify_task 交给只读的验收成员（可选：${names}；优先选与写手模型不同的）。不通过时插件会把问题交回写手修，最多 ${policy.maxRounds} 轮。验收通过前对用户只说“已改完，正在验收”。` }
  }
  /** A verify task ended: record the verdict on the writer task; pass / exhausted / no verdict wake the dispatcher, fail loops. */
  async function onVerifyFinished(V, kind, fin) {
    const W = V?.verifiesTaskId ? store.getTask(V.verifiesTaskId) : null
    const ver = W?.verification
    if (!W || !ver || ver.current !== V.id) { trace({ hook: 'verify:stale', verifyTaskId: V?.id, taskId: W?.id }); return { stale: true } }
    const rep = V.report && (!V.report.sessionId || V.report.sessionId === V.workerSessionId) ? V.report : null
    const verdict = kind === 'failed' ? null : (rep?.verdict || null)
    const verifierChanged = fin?.row ? [...fin.row.added, ...fin.row.modified, ...fin.row.deleted] : []
    const entry = {
      round: ver.round, verifyTaskId: V.id, verifierRole: V.role,
      verdict: verdict || (kind === 'failed' ? 'error' : 'unknown'),
      problems: (rep?.problems || []).slice(0, 10),
      summary: String(rep?.summary || V.result || '').slice(0, 400),
      ...(rep?.tests ? { tests: String(rep.tests).slice(0, 300) } : {}),
      ...(verifierChanged.length ? { verifierChanged: verifierChanged.slice(0, 10) } : {}),
      at: new Date().toISOString(),
    }
    const history = [...(ver.history || []), entry]
    const dsess = dispatcherSessionOfTask(W)
    const wake = (line) => {
      if (!dsess) return { woke: false }
      const sent = wakeDispatcher(dsess, `[dispatch-milestone] ${line}这是摘要，细节用 dispatch_task_result 查看，不要向用户说被截断。`, { key: `task:${W.id}` })
      return { woke: !!sent.queued }
    }
    const edgeBack = (kind2, label) => taskEdge(W, memberNode(V.teamId, V.role), kind2 === 'problems' ? memberNode(W.teamId, W.role) : 'dispatcher', kind2, label)
    const files = changedFilesOf(W)
    const filesBit = files.length ? `实际改动 ${files.length} 个文件（${files.slice(0, 5).join('、')}）。` : ''
    const bc = briefCheckLine(lastBriefCheck(W))
    if (verdict === 'pass') {
      setVerification(W.id, { status: 'passed', current: null, history })
      edgeBack('verdict', '验收通过')
      const res = clipAtBoundary(W.result || W.report?.summary || '', 80)
      return wake(`任务 ${W.id}（${W.role}）完成并通过验收（${V.role}${ver.sameModel ? '，与写手同模型' : ''}，第 ${ver.round}/${ver.maxRounds} 轮）：${res ? (/[。．.！？!?]$/.test(res) ? res : res + '。') : ''}${verdictLine(entry)}。${filesBit}${bc ? bc + '。' : ''}`)
    }
    if (verdict === 'fail' && ver.round < ver.maxRounds) {
      edgeBack('problems', `第${ver.round}轮 ${entry.problems.length} 个问题`)
      const r = await startFixRound(W, entry, history)
      if (r.ok) return { woke: false, fixing: true }
      setVerification(W.id, { status: 'failed', current: null, history, reason: r.error })
      return wake(`任务 ${W.id}（${W.role}）验收未通过（第 ${ver.round} 轮）：${verdictLine(entry)}。插件没能把问题交回写手（${r.error}）；改动没有回滚，请告诉用户，由用户决定下一步。`)
    }
    if (verdict === 'fail') {
      setVerification(W.id, { status: 'failed', current: null, history })
      edgeBack('verdict', `验收 ${ver.round} 轮未通过`)
      return wake(`任务 ${W.id}（${W.role}）验收 ${ver.round} 轮后仍未通过：${verdictLine(entry)}。已达到最多 ${ver.maxRounds} 轮，插件不再自动修；改动没有回滚，请如实告诉用户，由用户决定（再修、改派或接受现状）。${filesBit}`)
    }
    setVerification(W.id, { status: kind === 'failed' ? 'error' : 'unknown', current: null, history })
    edgeBack('verdict', '验收无结论')
    if (kind === 'failed') return wake(`任务 ${W.id} 的验收任务 ${V.id}（${V.role}）出错结束，没有结论。可以重新 dispatch_verify_task，或告诉用户。`)
    const said = clipAtBoundary(V.result || rep?.summary || '', 80)
    return wake(`任务 ${W.id} 的验收任务 ${V.id}（${V.role}）结束了，但没有用 member_report 给出 verdict${said ? `（它说：${said}）` : ''}。看 dispatch_task_result 后再决定，必要时告诉用户。`)
  }
  /** Hand the verifier's problems back to the writer: same task, same role, a new segment (its own snapshot). */
  async function startFixRound(W0, entry, history) {
    const W = store.getTask(W0.id) || W0
    const team = W.teamId ? store.getTeam(W.teamId) : null
    const member = team ? memberOf(team, W.role) : null
    if (!team || team.enabled === false) return { ok: false, error: '写手所在小队已停用' }
    if (!member) return { ok: false, error: `写手 ${W.role} 已不在小队里` }
    if (W.status !== 'succeeded') return { ok: false, error: `写手任务状态是 ${W.status}` }
    const ver = W.verification
    const prompt = composeFixPrompt({ writer: W, round: ver.round, maxRounds: ver.maxRounds, verifierRole: ver.verifierRole, entry })
    const next = store.upsertTask({
      ...W,
      status: 'queued',
      needsTakeover: false,
      prompt,
      basePrompt: W.basePrompt || W.prompt,
      finishedAt: null,
      queuedAt: new Date().toISOString(),
      lastSummary: `验收未通过（第 ${ver.round} 轮），交回 ${W.role} 修复`,
      verification: { ...ver, status: 'fixing', current: null, history, updatedAt: new Date().toISOString() },
    })
    notify?.({ type: 'task', kind: 'fix-round', task: next, teamId: next.teamId, verification: next.verification })
    trace({ hook: 'verify:fix-round', taskId: W.id, round: ver.round })
    await drainQueue(team.id, W.role)
    return { ok: true }
  }
  /** Cancelling a writer cancels its open verification; cancelling a verify task closes the writer's loop. */
  async function cascadeVerifyCancel(task, reason) {
    if (task.kind === 'verify') {
      const W = task.verifiesTaskId ? store.getTask(task.verifiesTaskId) : null
      if (W?.verification?.current === task.id) setVerification(W.id, { status: 'cancelled', current: null, reason: reason || 'verify task cancelled' })
      return
    }
    const ver = task.verification
    if (!ver || !['verifying', 'fixing', 'suggested'].includes(ver.status)) return
    const V = ver.current ? store.getTask(ver.current) : null
    setVerification(task.id, { status: 'cancelled', current: null, reason: reason || 'writer cancelled' })
    if (V && ['running', 'queued', 'needs-takeover'].includes(V.status)) await cancelTask(V.id, '写手任务已取消，验收一并取消', { by: 'plugin' }).catch(() => null)
  }

  async function takeoverTask({ actor, taskId, note }) {
    const task = store.getTask(taskId)
    if (!task) return { ok: false, error: `unknown task ${taskId}` }
    if (actor && !allows(actor, taskSubject(task))) return denyOwner({ taskId })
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
      ...(finishing ? { result: result || task.result || null, finishedAt: new Date().toISOString(), monitor: undefined } : {}),
    })
    notify?.({ type: 'milestone', kind, task: next, text, teamId: next.teamId, sessionId: next.workerSessionId })
    // what the member actually changed vs. what it reported (the end-of-work snapshot)
    const fin = finishing ? await finishSegment(task.id, 'finish') : null
    if (terminal.has(status) || status === 'succeeded' || status === 'failed') {
      if (next.workerMode === 'ephemeral' && (next.workerSessionId || next.executionId) && (status === 'succeeded' || status === 'failed' || terminal.has(status))) {
        await workers.dispose(next.workerSessionId || next.executionId, { mode: 'ephemeral', reason: kind }).catch(() => null)
      }
      if (next.teamId && next.role) await drainQueue(next.teamId, next.role)
    }
    // Progress chatter ("started", tool noise) is not pushed; the board snapshot shows state.
    if (!finishing) return { ok: true, task: next, delivered: false }
    if (next.kind === 'verify') {
      const out = await onVerifyFinished(store.getTask(task.id) || next, kind, fin).catch((error) => { trace({ hook: 'verify:error', taskId: task.id, error: String(error) }); return null })
      return { ok: true, task: store.getTask(task.id) || next, delivered: !!out?.woke, verify: true }
    }
    const plan = await afterWriterFinished(store.getTask(task.id) || next, kind).catch((error) => { trace({ hook: 'verify:plan-error', taskId: task.id, error: String(error) }); return {} })
    if (plan?.suppressWake) return { ok: true, task: store.getTask(task.id) || next, delivered: false, verifying: true }
    const dispatcher = dispatcherSessionOfTask(task)
    if (!dispatcher) return { ok: true, task: next, delivered: false }
    const rep = reportBrief(store.getTask(task.id) || next)
    const changed = fin ? [fin.row.line, earlierSegmentsLine(fin.task, fin.row.seg)].filter(Boolean).join('；') : ''
    const rawResult = clipAtBoundary(result || text, 120)
    const resultBit = rawResult ? (/[。．.！？!?]$/.test(rawResult) ? rawResult : rawResult + '。') : ''
    const brief = `任务 ${task.id}（${next.role || '—'}）${kind === 'failed' ? '失败' : '完成'}：${resultBit}${rep ? rep + '。' : ''}${changed ? changed + '。' : ''}${plan?.line ? plan.line : ''}这是摘要，细节用 dispatch_task_result 查看，不要向用户说被截断。`
    const sent = wakeDispatcher(dispatcher, `[dispatch-milestone] ${brief}`, { key: `task:${task.id}` })
    taskEdge(next, memberNode(next.teamId, next.role), 'dispatcher', kind === 'failed' ? 'failed' : 'done', kind === 'failed' ? '失败' : '完成')
    return { ok: true, task: next, delivered: sent.queued, error: sent.error }
  }

  // ---- member report: the member's own account of what it did (stored in the task record) ----
  const reportWaiters = new Map() // member session id -> [resolve]
  function reportTargetOf(sessionId) {
    const sid = String(sessionId || '')
    if (!sid) return null
    // a member the plugin just stopped: its report belongs to the segment it was stopped in
    if (isEnded(sid)) {
      for (const t of store.listTasks()) {
        const i = (t.reassignChain || []).map((c) => c.sessionId).lastIndexOf(sid)
        if (i >= 0 && t.workerSessionId !== sid) return { task: t, index: i }
      }
    }
    const cur = store.findByWorker(sid)
    if (cur) return { task: cur, index: -1 }
    for (const t of store.listTasks()) {
      const i = (t.reassignChain || []).findIndex((c) => c.sessionId === sid || c.executionId === sid)
      if (i >= 0) return { task: t, index: i }
    }
    return null
  }
  async function memberReport(args = {}) {
    const sid = String(args.sessionId || '')
    const hit = reportTargetOf(sid)
    if (!hit) return { ok: false, code: 'not-a-member', error: '这个会话不是插件托管的成员，没有任务可汇报。' }
    const { task, index } = hit
    const norm = normalizeReport(args, { cwd: task.cwd })
    if (!norm.ok) return norm
    const record = {
      ...norm.report,
      at: new Date().toISOString(),
      sessionId: sid,
      role: index >= 0 ? task.reassignChain[index].role : task.role,
      dispatcherId: task.dispatcherId || null,
    }
    let next
    if (index >= 0) {
      const chain = task.reassignChain.map((c, i) => (i === index ? { ...c, report: record } : c))
      next = store.upsertTask({ ...store.getTask(task.id), reassignChain: chain })
    } else {
      const t0 = store.getTask(task.id)
      next = store.upsertTask({ ...t0, report: record, reports: [...(t0.reports || []), record].slice(-10) })
    }
    notify?.({ type: 'task', kind: 'report', task: next, teamId: next.teamId, sessionId: sid })
    taskEdge(next, memberNode(index >= 0 ? task.reassignChain[index].teamId : next.teamId, record.role), 'dispatcher', 'report', record.verdict ? `验收 ${record.verdict}` : `汇报 ${record.status}`)
    // A report that arrives after the stop (the snapshot was taken at stop time and already went to the dispatcher):
    // re-compare with the stored diff and, only if that changes the facts, send one short follow-up note.
    const late = isEnded(sid) || next.status === 'cancelled' || (index >= 0)
    if (late) await lateReportFollowUp(next, sid, record)
    return { ok: true, taskId: task.id, status: record.status, recorded: true, late }
  }
  const lateNoticed = new Set() // member sessions whose late report already produced a follow-up (at most once)
  async function lateReportFollowUp(task, sid, record) {
    const row = (task.changes || []).find((c) => c.sessionId === sid)
    if (!row) return
    const diff = { added: row.added, modified: row.modified, deleted: row.deleted }
    const cmp = compareWithReport(diff, record)
    const before = { mismatch: row.mismatch, hasReport: row.hasReport }
    const segBrief = (task.reassignChain || []).find((c) => c.sessionId === sid)?.brief || task.brief || null
    const bc = segBrief ? checkBrief(segBrief, cmp.actual, record) : null
    const updated = { ...row, hasReport: true, unreported: cmp.unreported, reportedUnchanged: cmp.reportedUnchanged, mismatch: cmp.mismatch, lateReport: true, ...(bc?.checked ? { briefCheck: bc } : {}), line: [changesLine(cmp), briefCheckLine(bc)].filter(Boolean).join('；') }
    const changes = (store.getTask(task.id)?.changes || []).map((c) => (c.seg === row.seg ? updated : c))
    store.upsertTask({ ...store.getTask(task.id), changes })
    // facts changed = the report newly disagrees with the snapshot, or it admits out-of-scope work the dispatcher was not told
    const changed = cmp.mismatch || (record.outOfScope || []).length > 0 || (!before.hasReport && cmp.actual.length === 0 && (record.filesChanged || []).length > 0)
    if (!changed) return
    const dispatcher = dispatcherSessionOfTask(task)
    if (!dispatcher) return
    const bits = [`${updated.role || '被停成员'}在停止后补交了汇报：${clipAtBoundary(record.summary, 80)}`]
    if (cmp.unreported.length) bits.push(`汇报未提及: ${cmp.unreported.slice(0, 4).join('、')}`)
    if (cmp.reportedUnchanged.length) bits.push(`汇报称改了但未发现改动: ${cmp.reportedUnchanged.slice(0, 4).join('、')}`)
    if ((record.outOfScope || []).length) bits.push(`自报越界: ${record.outOfScope.slice(0, 3).map((x) => x.path || x.desc).join('、')}`)
    if (bc?.flagged) bits.push(briefCheckLine(bc))
    bits.push(`以停止时的文件快照为准（实际改动：${cmp.actual.slice(0, 5).join('、') || '无'}）`)
    if (lateNoticed.has(sid)) return
    lateNoticed.add(sid)
    await informDispatcher(dispatcher, `[dispatch-board] 迟到的成员汇报（任务 ${task.id}）：${bits.join('；')}。只需在合适时用一句话补充给用户，不必重复已说过的内容。`, { summary: 'late member report', snapshot: false, wake: true }).catch(() => null)
  }
  const reportBrief = (task) => reportLine(task?.report)

  /** Details for one finished/ongoing task, looked up on demand (not pushed). */
  async function taskResult(taskId, { actor } = {}) {
    const task = store.getTask(taskId)
    if (!task) return { ok: false, error: `unknown task ${taskId}` }
    if (actor && !allows(actor, taskSubject(task))) return denyOwner({ taskId })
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
      report: task.report || null,
      brief: task.brief || null,
      briefCheck: [...(task.changes || [])].reverse().find((c) => c.briefCheck)?.briefCheck || null,
      ...(task.kind === 'verify' ? { kind: 'verify', verifiesTaskId: task.verifiesTaskId, round: task.round, verdict: task.report?.verdict || null, problems: task.report?.problems || [] } : {}),
      verification: task.verification || null,
      changedFiles: changedFilesOf(task),
      finishedAt: task.finishedAt || null,
    }
  }

  // ---- approvals: forwarding + notices ----
  function ownerSessionOfApproval(item) {
    const task = item?.sessionId ? store.findByWorker(item.sessionId) : null
    return { task, dispatcher: dispatcherSessionOfTask(task) }
  }

  // ---- provider MALFORMED_RESPONSE (tool input is not valid JSON): retry the failed turn once ----
  const MALFORMED_RE = /MALFORMED_RESPONSE|tool input is invalid JSON/i
  const malformedState = new Map() // session id -> { pending: true } while the automatic retry turn is running
  const MALFORMED_RETRY_TEXT = '[dispatch-board 自动重试] 你上一步的回复被服务端判为 MALFORMED_RESPONSE（工具调用的参数不是合法 JSON），那次工具调用没有执行。请接着刚才的进度继续：重新发出那次工具调用，参数必须是合法 JSON（字符串里的引号、换行要转义，内容尽量精简）。不要重复已经完成的步骤。'
  const malformedOf = (event) => {
    const reason = event?.data?.reason
    if (!reason || typeof reason !== 'object' || reason.kind !== 'error') return false
    return MALFORMED_RE.test(`${reason.error?.code || ''} ${reason.error?.message || ''}`)
  }
  function recordMalformed(task, entry) {
    if (!task) return
    const t0 = store.getTask(task.id) || task
    const list = [...(t0.malformedRetries || []), { at: new Date().toISOString(), ...entry }].slice(-10)
    const next = store.upsertTask({ ...t0, malformedRetries: list })
    notify?.({ type: 'task', kind: 'malformed-retry', task: next, teamId: next.teamId, sessionId: entry.sessionId })
  }
  /**
   * Every turn/end of a worker or dispatcher session goes through here (before milestone handling).
   * @returns {{action:'none'|'retry'|'give-up'|'skip', note?:string}}
   *  retry   – first MALFORMED_RESPONSE failure: a continue prompt is sent, the caller must NOT treat the turn as a failure
   *  give-up – the retry turn failed too: the caller marks the task failed (note explains)
   *  skip    – malformed but not retried (user stop, plugin-ended session, disabled, terminal task)
   */
  function onTurnEnd(sessionId, event, { front = false } = {}) {
    const sid = String(sessionId || '')
    if (!sid) return { action: 'none' }
    const reason = event?.data?.reason
    const rk = (reason && typeof reason === 'object') ? reason.kind : reason
    const prev = malformedState.get(sid)
    const turn = event?.data?.turn ?? null
    const malformed = malformedOf(event)
    const task = store.findByWorker(sid)
    if (prev && !malformed) {
      malformedState.delete(sid)
      if (rk === 'completed' || rk === undefined) {
        recordMalformed(task, { sessionId: sid, turn, outcome: 'recovered' })
        trace({ hook: 'malformed-retry:recovered', sessionId: sid, taskId: task?.id })
      }
      return { action: 'none' }
    }
    if (!malformed) return { action: 'none' }
    const errInfo = String(reason.error?.message || reason.error?.code || '').slice(0, 120)
    if (config.malformedRetry === false) return { action: 'skip' }
    if (isEnded(sid)) { trace({ hook: 'malformed-retry:skip-ended', sessionId: sid }); return { action: 'skip' } }
    const isWorker = !!task && workers.isOurs(sid)
    const isDispatcher = !isWorker && (front || !!store.bindingOf(sid))
    if (!isWorker && !isDispatcher) return { action: 'skip' }
    if (isWorker && ['cancelled', 'superseded', 'needs-takeover', 'succeeded', 'failed'].includes(task.status)) {
      trace({ hook: 'malformed-retry:skip-terminal', sessionId: sid, taskId: task.id, status: task.status })
      return { action: 'skip' }
    }
    if (prev) {
      malformedState.delete(sid)
      recordMalformed(task, { sessionId: sid, turn, outcome: 'failed', error: errInfo })
      trace({ hook: 'malformed-retry:gave-up', sessionId: sid, taskId: task?.id, kind: isWorker ? 'worker' : 'dispatcher' })
      return { action: 'give-up', note: 'MALFORMED_RESPONSE，已自动重试 1 次仍失败' }
    }
    malformedState.set(sid, { pending: true })
    recordMalformed(task, { sessionId: sid, turn, outcome: 'retrying', error: errInfo, kind: isWorker ? 'worker' : 'dispatcher' })
    trace({ hook: 'malformed-retry:retrying', sessionId: sid, taskId: task?.id, kind: isWorker ? 'worker' : 'dispatcher', turn })
    const delay = Number(config.malformedRetryDelayMs ?? 200)
    const timer = setTimeout(async () => {
      const failNow = async (why) => {
        malformedState.delete(sid)
        trace({ hook: 'malformed-retry:send-failed', sessionId: sid, taskId: task?.id, error: String(why) })
        recordMalformed(task, { sessionId: sid, turn, outcome: 'failed', error: `retry not sent: ${String(why).slice(0, 80)}` })
        if (isWorker) { const t = store.getTask(task.id); if (t && t.status === 'running') await pushMilestone(t, 'worker 结束（error，MALFORMED_RESPONSE 且自动重试未能发出）', 'failed') }
      }
      try {
        if (isEnded(sid)) { malformedState.delete(sid); return }
        if (isWorker) { const t = store.getTask(task.id); if (!t || t.status !== 'running') { malformedState.delete(sid); trace({ hook: 'malformed-retry:skip-terminal', sessionId: sid, taskId: task.id, status: t?.status }); return } }
        if (!ctx.agents?.get?.(sid)) return await failNow('session gone')
        await ctx.sessionController.prompt({ requestId: requestId(), sessionId: sid, mode: 'queue', content: [{ type: 'text', text: MALFORMED_RETRY_TEXT }] }, new AbortController().signal)
        trace({ hook: 'malformed-retry:sent', sessionId: sid, taskId: task?.id })
      } catch (error) { await failNow(error) }
    }, Math.max(0, delay))
    timer.unref?.()
    return { action: 'retry' }
  }

  /** A request needing a human was queued: tell the owning dispatcher (once, if still pending). */
  // ---- approval mode: "ask" (default) | "dispatcher" | "auto".
  //   ask        a risky member command waits for the user (card on the board, or answer in the dispatcher chat)
  //   dispatcher the member's rights are capped by the dispatcher's own: a risky command that stays inside what the dispatcher
  //              could do itself (its workspace root, its sandbox mode, not on the escalate list) is reviewed and let through by
  //              the plugin, recorded as "调度员放行", and reported to the dispatcher in chat (batched); anything beyond that
  //              goes to the user as in ask mode. The pass decision itself is rule-based (no model call).
  //   auto       every risky-command approval is let through, recorded as "自动放行", and reported to the dispatcher in chat
  //              (batched); deleting a whole team skips the confirm card
  // Member modes (read-only / writeGlobs) are NOT approvals and stay in force in every mode. The profile sets the default
  // (config.approvalMode); a dispatcher can switch its own session at runtime, but only when the user's latest message in the
  // conversation asks for it. The session-level switch lives in memory only: a restart goes back to the profile value. ----
  const APPROVAL_MODES = ['ask', 'dispatcher', 'auto']
  const configApprovalMode = () => (APPROVAL_MODES.includes(config.approvalMode) ? config.approvalMode : 'ask')
  const modeOverride = new Map() // dispatcherId -> 'auto' | 'dispatcher' | 'ask'
  const approvalModeOf = (actorOrDispatcher) => modeOverride.get(identityOf(actorOrDispatcher)) || configApprovalMode()
  const AUTO_ON = /(全自动|自动批准|自动放行|自动审批|自动通过|免审批|不用审批|不要审批|无需审批|不需要审批|full[\s-]?auto|auto[\s-]?(?:approve|approval|mode)|skip (?:all )?approvals?)/i
  const AUTO_OFF = /(恢复审批|关闭全自动|退出全自动|取消全自动|不要全自动|别全自动|改回.{0,4}审批|手动审批|需要审批|重新审批|(?:turn|switch) off (?:auto|full[\s-]?auto)|disable auto|ask mode|back to (?:asking|ask))/i
  const DISPATCHER_ON = /(调度员(?:来)?(?:监管|把关|审核|代批|代审|审批)|交给调度员(?:审批|审核|把关)|由调度员(?:审批|审核|把关)|dispatcher[\s-]?(?:review|supervis|mode|approv))/i
  const NEG = String.raw`(?:不要|别|不用|不想|不能|don't|do not|never)\s*(?:让|由|交给|叫|开启|开|打开|启用|使用|用|要|切到|切换到)?\s*`
  /** Does the user's latest real message ask for this mode? (not the briefing, not a board notice) */
  function userAskedForMode(actor, mode) {
    const user = lastUserMessage(actor)
    if (!user) return { ok: false }
    const text = user.text
    const wantsOff = AUTO_OFF.test(text)
    const negated = (words) => new RegExp(NEG + '(?:' + words + ')', 'i').test(text)
    let ok = false
    if (mode === 'auto') ok = AUTO_ON.test(text) && !negated('全自动|自动批准|自动放行|full[\\s-]?auto|auto') && !wantsOff
    else if (mode === 'dispatcher') ok = DISPATCHER_ON.test(text) && !negated('调度员|dispatcher') && !wantsOff
    else ok = wantsOff
    return { ok, text: text.slice(0, 120), seq: user.seq }
  }
  const MODE_LABEL = { ask: '手动审批', dispatcher: '调度员监管', auto: '全自动' }
  function setApprovalMode({ actor, mode } = {}) {
    if (!actor) return { ok: false, code: 'actor-required', error: '只有调度员会话能切换；用户请在 profile 里设置 approvalMode' }
    if (storeIsWorker(actor)) return { ok: false, code: 'worker-forbidden', error: 'worker 会话不能切换审批模式' }
    if (!APPROVAL_MODES.includes(mode)) return { ok: false, code: 'bad-mode', error: 'mode 只能是 ask、dispatcher 或 auto' }
    const did = identityOf(actor, { ensure: true, sessionId: actor })
    const prev = approvalModeOf(did)
    if (prev === mode) return { ok: true, mode, unchanged: true, message: `审批模式已经是 ${mode}。` }
    const asked = userAskedForMode(actor, mode)
    if (!asked.ok) {
      const how = { auto: '开启全自动 / 自动批准所有审批', dispatcher: '让调度员监管审批', ask: '恢复审批 / 关闭全自动' }[mode]
      return { ok: false, code: 'user-request-required', error: `只有用户在对话里明确要求（例如「${how}」）才能切到 ${mode}；没有明确要求不要切，也不要自己决定。` }
    }
    if (mode === configApprovalMode()) modeOverride.delete(did)
    else modeOverride.set(did, mode)
    store.addAudit({ dispatcherId: did, actor: did, action: 'approval_mode_changed', summary: `审批模式：${prev} → ${mode}（用户在对话里要求）`, detail: { from: prev, to: mode, userText: asked.text }, tier: 1, reported: true })
    recordInteraction({ from: 'user', to: 'dispatcher', kind: 'confirm', dispatcherId: did, label: `审批模式：${MODE_LABEL[mode]}` })
    notify?.({ type: 'team', kind: 'approval-mode', dispatcherId: did, mode })
    const warning = {
      auto: '风险提醒：全自动模式下成员的高风险命令（删除、强推等）不再需要你审批，插件会直接放行并在对话里通知调度员（可取消或改派）；只读 / 可写范围这类成员权限检查仍然有效。',
      dispatcher: '调度员监管：成员的高风险命令只要没超出调度员自己的权限（调度员工作目录之内、调度员能执行的操作）就由插件按规则审核放行，并在对话里通知调度员（可取消或改派）；越权的仍会交给用户批准或拒绝。放行决定本身是规则判定，不经过调度员模型。',
      ask: '审批已恢复：成员的高风险命令会重新进入审批队列。',
    }[mode]
    return {
      ok: true, mode, previous: prev, mustReport: true, warning,
      message: `已切到${MODE_LABEL[mode]}。请在下一条回复里用一句话告诉用户：${warning}`,
    }
  }

  // ---- dispatcher-supervised review: "the member's rights are capped by the dispatcher's own".
  // DSH has no per-session rights object other than the sandbox policy (read-only | workspace-write | danger-full-access plus a
  // workspace root = the session cwd) and the approval policy, so that is what "the dispatcher's permission" means here:
  //   1. the dispatcher's sandbox mode must allow writing (read-only dispatcher: everything escalates);
  //   2. every path the command writes to must lie strictly inside the dispatcher's workspace root (or config.dispatcherPaths);
  //      a dispatcher in danger-full-access has no root limit;
  //   3. the command must not match the plugin's escalate list (config.dispatcherEscalatePatterns: network / install / push /
  //      sudo / disk tools...) or the network-install heuristic: things the dispatcher itself would have to ask about;
  //   4. a risky command whose write targets cannot be read statically (variables, `~`, no target at all) cannot be verified,
  //      so it escalates.
  // Nothing is ever auto-denied: out of the dispatcher's reach means "ask the user". ----
  const escalateRegexes = () => {
    const list = Array.isArray(config.dispatcherEscalatePatterns) && config.dispatcherEscalatePatterns.length ? config.dispatcherEscalatePatterns : DEFAULT_ESCALATE_PATTERNS
    return list.map((p) => { try { return new RegExp(p, 'i') } catch { return null } }).filter(Boolean)
  }
  function dispatcherRights(did) {
    const dsid = store.sessionOf(did) || did
    const session = ctx.agents?.get?.(dsid)?.session
    let mode = null; let root = null
    try {
      const r = ctx.sandboxPolicy?.resolve?.({ session })
      mode = r?.mode || null; root = r?.workspaceRoot || null
    } catch { /* fall through */ }
    if (!root) root = session?.header?.cwd || null
    if (!mode) {
      if (!session) {
        mode = 'read-only' // fail-closed when dispatcher session is unavailable
      } else {
        try {
          const preset = ctx.permissionPresets?.current?.(session)
          if (preset === 'read-only') mode = 'read-only'
          else if (preset === 'danger-full-access') mode = 'danger-full-access'
          else if (preset === 'workspace-write' || preset === 'auto' || preset === 'default' || preset == null) mode = 'workspace-write'
          else mode = 'read-only'
        } catch {
          mode = 'read-only' // fail-closed on permission lookup error
        }
      }
    }
    return { mode, root: root ? resolvePath(root) : null, dispatcherSessionId: dsid }
  }
  function reviewForDispatcher({ did, command, toolName, args, memberCwd }) {
    const rights = dispatcherRights(did)
    const out = (allow, why) => ({ allow, why, rights })
    if (rights.mode === 'read-only') return out(false, '调度员自己是只读权限，不能执行这类操作')
    const cmd = String(command || '').trim()
    const hit = cmd && (escalateRegexes().find((re) => re.test(cmd)) || (networkInstallIn(cmd) ? /network/ : null))
    if (hit) return out(false, `命令涉及联网 / 安装 / 推送 / 提权等调度员自己也需要审批的操作（${String(hit.source || hit).slice(0, 40)}）`)
    let targets = []
    if (FILE_WRITE_TOOLS.has(toolName)) {
      const t = pathArg(args)
      if (t) targets = [t]
    } else if (cmd) {
      const checked = analyzeBashForDispatcher(cmd, { cwd: memberCwd || rights.root })
      if (!checked.verifiable) return out(false, checked.reason || '命令无法静态确认写目标')
      targets = checked.targets
    }
    if (!targets.length) return out(false, '无法从命令里确认它要改动哪些路径，没法判断是否在调度员权限内')
    if (rights.mode === 'danger-full-access') return out(true, '调度员是完全访问权限')
    const roots = [rights.root, ...(Array.isArray(config.dispatcherPaths) ? config.dispatcherPaths : []).map((p) => resolvePath(String(p)))].filter(Boolean)
    if (!roots.length) return out(false, '读不到调度员的工作目录，没法判断范围')
    for (const t of targets) {
      if (/[$`~]|\$\(/.test(t)) return out(false, `路径「${t}」含变量或 ~，无法静态确认范围`)
      const abs = isAbsolute(t) ? resolvePath(t) : resolvePath(memberCwd || rights.root, t)
      const realAbs = realResolve(abs)
      const ok = roots.some((r) => insideCwd(r, abs) && realAbs !== realResolve(r))
      if (!ok) return out(false, `路径 ${abs} 在调度员工作目录（${roots.join('、')}）之外`)
    }
    return out(true, `全部目标都在调度员工作目录 ${rights.root} 之内`)
  }

  const supervised = new Map() // sessionId:callId -> result (one record per call)
  const escalations = new Map() // sessionId + command -> why (read by the approval notice)
  // After a rule-based pass (dispatcher / auto), tell the dispatcher in its chat so it can cancel or
  // reassign if the pass was wrong. Rapid passes debounce into one wake (passNoticeDelayMs, default 800 ms)
  // and, while the dispatcher is busy, ride the existing wake buffer so they do not each start a turn.
  const passBuf = new Map() // dispatcherSessionId -> { items, timer }
  function dispatcherSessionOf(did) {
    const sess = store.sessionOf(did) || (ctx.agents?.get?.(String(did)) ? String(did) : null)
    return sess && ctx.agents?.get?.(sess) ? sess : null
  }
  function passLine({ mode, role, taskId, command, why }) {
    const who = `${role || 'worker'}${taskId ? `（任务 ${taskId}）` : ''}`
    const cmd = short(command || '', 200)
    if (mode === 'auto') return `自动放行：成员 ${who} 执行 \`${cmd}\``
    return `调度员放行：成员 ${who} 执行 \`${cmd}\`${why ? `。原因：${short(why, 120)}` : ''}`
  }
  function queuePassNotice({ did, mode, role, taskId, command, why } = {}) {
    const dispatcher = dispatcherSessionOf(did)
    if (!dispatcher) return
    const buf = passBuf.get(dispatcher) || { items: [], timer: null }
    buf.items.push({ mode, role, taskId, command, why })
    passBuf.set(dispatcher, buf)
    clearTimeout(buf.timer)
    const delay = Number(config.passNoticeDelayMs ?? 800)
    buf.timer = setTimeout(() => flushPassNotices(dispatcher), Math.max(0, delay))
    buf.timer.unref?.()
  }
  function flushPassNotices(dispatcher) {
    const buf = passBuf.get(dispatcher)
    if (!buf?.items.length) return
    const items = buf.items.splice(0)
    const cap = 8
    const shown = items.slice(0, cap)
    const extra = items.length - shown.length
    const act = '若判断有误，用 dispatch_cancel 取消该任务或 dispatch_reassign 改派；已放行的命令不必再向用户请示。'
    let line
    if (shown.length === 1) line = `[dispatch-pass] ${passLine(shown[0])}。${act}`
    else {
      const body = shown.map((it, i) => `${i + 1}. ${passLine(it)}`).join('\n')
      const more = extra > 0 ? `\n另有 ${extra} 条同类放行，见动态和审计日志。` : ''
      line = `[dispatch-pass] 连续放行 ${items.length} 条（插件按规则审核，未问用户）：\n${body}${more}\n${act}`
    }
    wakeDispatcher(dispatcher, line, { key: `pass:${Date.now()}` })
  }

  /**
   * Called for every approval a member's tool call would raise. Returns { allowed, escalation? }:
   *  - ask: { allowed: false }
   *  - auto: let through; feed row "自动放行" + audit row; the dispatcher is told in chat (batched)
   *  - dispatcher: review against the dispatcher's own rights; let through ("调度员放行", told in chat) or escalate to the user
   */
  function superviseApproval({ sessionId, callId, toolName, command, args, cwd, reason } = {}) {
    const task = sessionId ? store.findByWorker(sessionId) : null
    const did = task?.dispatcherId || (sessionId ? store.bindingOf(sessionId)?.dispatcherId : null)
    if (!did) return { allowed: false }
    const mode = approvalModeOf(did)
    if (mode === 'ask') return { allowed: false }
    const key = callId ? `${sessionId}:${callId}` : null
    if (key && supervised.has(key)) return supervised.get(key)
    const remember = (r) => { if (key) { supervised.set(key, r); if (supervised.size > 500) supervised.delete(supervised.keys().next().value) } return r }
    const cmd = String(command || /matched command:\s*([\s\S]+)$/.exec(String(reason || ''))?.[1] || toolName || '').trim()
    const role = task?.role || 'worker'
    const memberCwd = cwd || ctx.agents?.get?.(sessionId)?.session?.header?.cwd || null
    // A member's own role (read-only / writeGlobs) is a definition, not an approval: it is never waved through here.
    const pinned = workers.modeOf?.(sessionId)
    if (pinned?.mode === 'readonly') return remember({ allowed: false })
    if (pinned?.writeGlobs?.length) {
      const base = memberCwd || pinned.cwd || ''
      if (FILE_WRITE_TOOLS.has(toolName)) {
        const t = pathArg(args)
        if (!t) return remember({ allowed: false })
        const abs = base ? (isAbsolute(t) ? resolvePath(t) : resolvePath(base, t)) : resolvePath(t)
        if (base && !insideCwd(base, abs)) return remember({ allowed: false })
        const rel = base ? relative(realResolve(base), realResolve(abs)) : t
        if (!matchesGlobs(rel, pinned.writeGlobs)) return remember({ allowed: false })
      } else {
        const wt = bashWriteTargets(cmd)
        if (!wt.length || bashLooksMutating(cmd)) return remember({ allowed: false })
        const outside = wt.some((t) => {
          if (/[$`~]/.test(t)) return true
          const abs = base ? (isAbsolute(t) ? resolvePath(t) : resolvePath(base, t)) : resolvePath(t)
          if (base && !insideCwd(base, abs)) return true
          const rel = base ? relative(realResolve(base), realResolve(abs)) : t
          return !matchesGlobs(rel, pinned.writeGlobs)
        })
        if (outside) return remember({ allowed: false })
      }
    }
    if (mode === 'auto') {
      store.addAudit({ dispatcherId: did, actor: 'auto', action: 'auto_approved', summary: `自动放行（全自动模式）：${role} 执行 ${short(cmd, 80)}`, detail: { taskId: task?.id || null, teamId: task?.teamId || null, role, sessionId, toolName: toolName || null, command: cmd.slice(0, 500), reason: reason ? String(reason).slice(0, 200) : undefined }, tier: 1, reported: true })
      if (task) taskEdge(task, memberNode(task.teamId, task.role), 'user', 'auto-approval', short(cmd, 40))
      notify?.({ type: 'approval', status: 'auto-allowed', sessionId, toolName, command: cmd.slice(0, 200) })
      trace({ hook: 'auto-approved', sessionId, toolName, command: cmd.slice(0, 200) })
      queuePassNotice({ did, mode: 'auto', role, taskId: task?.id, command: cmd })
      return remember({ allowed: true })
    }
    // dispatcher
    const verdict = reviewForDispatcher({ did, command: cmd, toolName, args, memberCwd })
    if (verdict.allow) {
      store.addAudit({ dispatcherId: did, actor: 'dispatcher', action: 'dispatcher_approved', summary: `调度员放行：${role} 执行 ${short(cmd, 80)}（${verdict.why}）`, detail: { taskId: task?.id || null, teamId: task?.teamId || null, role, sessionId, toolName: toolName || null, command: cmd.slice(0, 500), why: verdict.why, dispatcherSandbox: verdict.rights.mode, dispatcherRoot: verdict.rights.root }, tier: 1, reported: true })
      if (task) taskEdge(task, memberNode(task.teamId, task.role), 'dispatcher', 'dispatcher-approval', short(cmd, 40))
      notify?.({ type: 'approval', status: 'dispatcher-allowed', sessionId, toolName, command: cmd.slice(0, 200) })
      trace({ hook: 'dispatcher-approved', sessionId, toolName, command: cmd.slice(0, 200), why: verdict.why })
      queuePassNotice({ did, mode: 'dispatcher', role, taskId: task?.id, command: cmd, why: verdict.why })
      return remember({ allowed: true })
    }
    escalations.set(`${sessionId}\n${cmd}`, verdict.why)
    if (escalations.size > 200) escalations.delete(escalations.keys().next().value)
    store.addAudit({ dispatcherId: did, actor: 'dispatcher', action: 'dispatcher_escalated', summary: `调度员权限不够，升级给用户：${role} 执行 ${short(cmd, 80)}（${verdict.why}）`, detail: { taskId: task?.id || null, role, sessionId, command: cmd.slice(0, 500), why: verdict.why }, tier: 1, reported: true })
    trace({ hook: 'dispatcher-escalated', sessionId, toolName, command: cmd.slice(0, 200), why: verdict.why })
    return remember({ allowed: false, escalation: verdict.why })
  }
  const escalationFor = (sessionId, command) => escalations.get(`${sessionId}\n${String(command || '').trim()}`) || ''

  /** The command behind an approval: the recorded one, else the one the risk rule quoted in its reason. */
  const approvalCommand = (item) => item.command || /matched command:\s*([\s\S]+)$/.exec(String(item.reason || ''))?.[1]?.trim() || ''
  function onApprovalPending(item, { delayMs = Number(config.noticeDelayMs ?? 250) } = {}) {
    const { task, dispatcher } = ownerSessionOfApproval(item)
    if (!dispatcher) return
    const timer = setTimeout(() => {
      const still = (approvals?.list?.().items || []).some((a) => a.id === item.id && a.status === 'pending')
      if (!still) return // resolved meanwhile (human/board): never announce a stale ask
      wakeDispatcher(dispatcher, `[dispatch-approval] 待审批 ${approvalLine(item)}（任务 ${task?.id || '?'}，成员 ${item.role || task?.role || 'worker'}）。${approvalCommand(item) ? `命令全文：\`${short(approvalCommand(item), 500)}\`。` : ''}${escalationFor(item.sessionId, approvalCommand(item)) ? `这超出了你（调度员）自己的权限：${escalationFor(item.sessionId, approvalCommand(item))}。` : ''}需要用户决定：请你现在就在对话里告诉用户这是哪个成员、要执行什么命令（原样转述）、会产生什么影响（会改动或删除什么），并请用户回复「批准」或「拒绝」。用户明确回复后，用 dispatch_decide_approval 执行（批准 allow=true，拒绝 allow=false）并告诉用户结果；没有用户的明确回复，不要自己批准或拒绝；不要重复询问同一项。`, { key: `approval:${item.id}`, valid: () => (approvals?.list?.().items || []).some((a) => a.id === item.id && a.status === 'pending') })
      if (task) taskEdge(task, memberNode(task.teamId, task.role), 'user', 'approval-ask', short(item.command || item.toolName, 40))
    }, Math.max(0, delayMs))
    timer.unref?.()
  }

  /** An approval left the queue. Only human/timeout resolutions are announced; auto/dispatcher ones are silent. */
  const settledNoticeKeys = new Set() // one notice per approval item and outcome
  function onApprovalSettled(item) {
    const { task, dispatcher } = ownerSessionOfApproval(item)
    if (!dispatcher) return { delivered: false, reason: 'no-dispatcher' }
    if (item.by !== 'human' && item.by !== 'timeout') return { delivered: false, reason: item.by || 'silent' } // rule/auto/dispatcher decisions never push
    const key = `${item.id}:${item.status}:${item.by}`
    if (settledNoticeKeys.has(key)) return { delivered: false, reason: 'duplicate' }
    settledNoticeKeys.add(key)
    if (item.by === 'human') {
      const verb = item.status === 'allowed' ? '批准' : '驳回'
      if (task) taskEdge(task, 'user', memberNode(task.teamId, task.role), 'approval', verb)
      const act = noteUserAction(dispatcher, `用户${verb}了审批 ${item.id}`)
      const quiet = quietApprovals()
      // Idle dispatcher: a queued prompt starts a new turn (an inject would never be read). Running: injected into the current turn.
      // (The quiet preference only changes the wording below: the dispatcher is still woken so it syncs state, it just must not tell the user.)
      informDispatcher(
        dispatcher,
        `[dispatch-approval] 你${verb}了 ${item.role || task?.role || 'worker'} 的 \`${short(item.command || item.toolName, 80)}\`（审批 ${item.id}，现状：${item.status}，任务 ${task?.id || '?'}）。该项已处理完，不要再向用户求批或重复询问。${quiet ? '用户偏好：批准类事件不单独汇报，只同步状态，不要向用户复述。' : ''}`,
        { summary: `approval ${item.status}`, wake: true, action: act },
      ).catch(() => null)
      return { delivered: true }
    }
    informDispatcher(dispatcher, `[dispatch-approval] 审批 ${item.id}（${approvalLine(item)}）已超时被拒绝，不要再等待或批准它。`, { summary: 'approval timeout', wake: true }).catch(() => null)
    return { delivered: true }
  }

  // ---- immediate execution (HTTP or chat), then inform + interrupt ----
  // One board-originated notice per (task, action, stopped member): a repeated click or a retry never notifies twice.
  const boardNoticeKeys = new Set()
  async function fastCancel({ taskId, reason, actor, via = 'http', userText }) {
    const task = store.getTask(taskId)
    if (!task) return { ok: false, error: `unknown task ${taskId}` }
    const dispatcher = actor && ctx.agents?.get?.(actor) ? actor : dispatcherSessionOfTask(task)
    // The user acted NOW: a dispatcher turn running at this moment does not know (stopping the member takes a moment).
    const act = noteUserAction(dispatcher, `用户取消了任务 ${taskId}（${short(task.goal, 30)}）`)
    const res = await cancelTask(taskId, reason || `cancelled via ${via}`, { actor, by: 'user' })
    if (!res.ok) { dropUserAction(dispatcher, act); return res }
    if (userText) recordApplied(dispatcher, `已立即取消任务 ${taskId}（${short(task.goal, 40)}）`)
    const key = `cancel:${taskId}:${task.workerSessionId || task.executionId || ''}`
    if (boardNoticeKeys.has(key)) { dropUserAction(dispatcher, act); return { ...res, executedBy: 'plugin', via, informed: { delivered: false, reason: 'already-notified' } } }
    boardNoticeKeys.add(key)
    const facts = res.changesLine ? `该成员停止前实际改动：${res.changesLine}${res.changes ? '（插件没有回滚），向用户确认时如实说明' : ''}。` : ''
    const rep = res.memberReportLine ? `${short(res.memberReportLine, 200)}。` : ''
    const sent = await informDispatcher(dispatcher, `[dispatch-board] 插件已按用户要求（${via}）立即取消任务 ${taskId}（${short(task.goal, 40)}）。已生效，不要再对它派单/改派，只需向用户确认。${facts}${rep}`, { interrupt: true, wake: true, summary: 'task cancelled by plugin', action: act })
    return { ...res, executedBy: 'plugin', via, informed: sent }
  }

  async function fastReassign(input) {
    const { via = 'http', userText, ...rest } = input
    const task = store.getTask(rest.taskId)
    if (!task) return { ok: false, error: `unknown task ${rest.taskId}` }
    const dispatcher = rest.actor && ctx.agents?.get?.(rest.actor) ? rest.actor : dispatcherSessionOfTask(task)
    const act = noteUserAction(dispatcher, `用户改派了任务 ${task.id}（${short(task.goal, 30)}）`)
    const res = await reassignTask({ ...rest, by: 'user' })
    if (!res.ok) { dropUserAction(dispatcher, act); return res }
    if (userText) recordApplied(dispatcher, `已立即改派任务 ${task.id} 到 ${res.task.teamId || '—'}/${res.task.role || '—'}，新目标：${short(res.task.goal, 60)}`)
    const key = `reassign:${task.id}:${res.previousSessionId || ''}`
    if (boardNoticeKeys.has(key)) { dropUserAction(dispatcher, act); return { ...res, executedBy: 'plugin', via, informed: { delivered: false, reason: 'already-notified' } } }
    boardNoticeKeys.add(key)
    const pm = res.previousMember
    const facts = pm ? `原成员${pm.role || ''}在停止前实际改动：${pm.line}${pm.changedFiles?.length ? '（插件没有回滚），向用户汇报时必须如实包含这一点' : ''}。` : ''
    const rep = pm?.report ? `原成员的${short(reportLine(pm.report), 200)}。` : ''
    const sent = await informDispatcher(dispatcher, `[dispatch-board] 插件已按用户要求（${via}）立即改派任务 ${task.id}：${res.task.teamId || '—'}/${res.task.role || '—'}（${res.task.memberMode}），新目标：${short(res.task.goal, 60)}。已生效，不要重复改派。${facts}${rep}`, { interrupt: true, wake: true, summary: 'task reassigned by plugin', action: act })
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
      return { handled: true, result: await fastCancel({ taskId, reason: (m[2] || '').trim() || 'cancelled via chat', actor: sessionId, via: 'chat', userText: text }) }
    }
    m = text.match(/^(?:算了[，,]?\s*)?(?:取消|停止|终止|别做了|停掉)[。.！!\s]*$/)
    if (m && active.length === 1) {
      return { handled: true, result: await fastCancel({ taskId: active[0].id, reason: 'cancelled via chat', actor: sessionId, via: 'chat', userText: text }) }
    }
    m = text.match(/^\/reassign\s+(task-[0-9a-f-]+)((?:\s+(?:team|role|mode)=\S+)*)\s*(?:--\s*(.*))?$/is)
    if (m) {
      const kv = Object.fromEntries([...m[2].matchAll(/(team|role|mode)=(\S+)/g)].map((x) => [x[1], x[2]]))
      const instruction = (m[3] || '').trim()
      return {
        handled: true,
        result: await fastReassign({ taskId: m[1], team: kv.team, role: kv.role, mode: kv.mode, goal: instruction || undefined, note: instruction || undefined, actor: sessionId, via: 'chat', userText: text }),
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
    notify?.({ type: 'identity', kind: 'bound', actor: sid, dispatcherId: id, takeover })
    return {
      ok: true,
      dispatcherId: id,
      sessionId: sid,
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
      online: dispatcher?.sessionId ? isIdentityOnline(dispatcher.sessionId) : false,
      migratedFrom: dispatcher?.migratedFrom || null,
    }
  }

  const userOnly = (what) => ({ ok: false, code: 'user-only', error: `${what}只能由用户在看板（或 HTTP）操作；调度员只能发起请求卡（dispatch_draft_team / dispatch_request_*），等用户确认。` })

  async function createTeam(input) {
    // Teams are only created by the user (board form / HTTP, no actor) or by a user-confirmed draft.
    if (input.actor) return userOnly('创建小队')
    const actor = input.actor
    const id = input.id || `team-${randomUUID()}`
    if (!isSafeStorageId(id)) return { ok: false, code: 'bad-team-id', error: `invalid team id: ${id}` }
    if (store.getTeam(id)) return { ok: false, error: `team ${id} already exists` }
    // Optional managing dispatcher chosen by the user at creation (a dispatcher id, or one of its sessions).
    const { managedBy, manager: manager0, ...rest } = input
    const manager = managedBy || manager0 || null
    let managerId = null
    if (manager) {
      managerId = store.getDispatcher(String(manager))?.id || store.resolveDispatcher(String(manager)) || null
      // a live dispatcher session that has not touched the board yet has no identity row: create it now
      if ((!managerId || !store.getDispatcher(managerId)) && ctx.agents?.get?.(String(manager))) managerId = identityOf(String(manager), { ensure: true, sessionId: String(manager) })
      if (!managerId || !store.getDispatcher(managerId)) return { ok: false, code: 'unknown-dispatcher', error: `未知的调度员 ${manager}` }
    }
    const team = store.upsertTeam({
      ...rest,
      id,
      ...(managerId ? { ownerId: managerId } : {}),
      createdBy: actor || input.createdBy || null,
      origin: 'api',
      source: 'api',
    })
    notify?.({ type: 'team', kind: 'created', teamId: team.id, team })
    return { ok: true, team, owned: !!team.ownerId, ownerId: team.ownerId || undefined, managedBy: team.ownerId || undefined }
  }

  /** Internal / test route: give a team to a dispatcher (same effect as choosing one when the user creates the team). */
  function setTeamOwner({ teamId, owner, actor } = {}) {
    if (actor) return userOnly('指定小队的调度员')
    const team = store.getTeam(teamId)
    if (!team) return { ok: false, error: `unknown team ${teamId}` }
    const id = owner ? identityOf(String(owner), { ensure: true, sessionId: String(owner) }) : ''
    if (!id) return { ok: false, error: 'owner is required' }
    const next = store.upsertTeam({ ...team, ownerId: id })
    notify?.({ type: 'team', kind: 'owner', teamId, team: next })
    return { ok: true, team: next, ownerId: id }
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
      const modeChanged = !old ? (m.mode !== DEFAULT_MODE || m.writeGlobs) : (m.mode !== oldMode || JSON.stringify(m.writeGlobs || null) !== oldGlobs)
      const cwdChanged = old ? (m.cwd || null) !== (old.cwd || null) : false
      if (modeChanged || cwdChanged) {
        out.push({
          role: m.role,
          from: old ? { mode: oldMode, writeGlobs: old.writeGlobs || null, cwd: old.cwd || null } : null,
          to: { mode: m.mode, writeGlobs: m.writeGlobs || null, cwd: m.cwd || null },
        })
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
      return userOnly('修改成员权限')
    }
    if (member.kind === 'verifier' && mode !== 'readonly') return { ok: false, code: 'verifier-readonly', error: `${role} 是验收成员，固定只读；要让它改文件，先在成员表单里取消「验收成员」` }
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
    if (actor && storeIsWorker(actor)) return { ok: false, code: 'worker-forbidden', error: 'worker 会话不能修改团队或成员模式' }
    // Editing a team (name, project, members, modes, cwd) is the user's job; a dispatcher gets no direct path.
    if (actor) return userOnly('修改小队或成员')
    const isFile = existing.source === 'file' || existing.origin === 'declared'
    const { confirm: _confirm, routing: _routing, ...patch } = input
    if (patch.enabled === false) patch.disabledBy = 'user'
    else if (patch.enabled === true) patch.disabledBy = undefined
    if (Array.isArray(patch.members)) {
      // a resident session lives in the cwd it was created with: a changed cwd means a new session next time
      const prev = new Map((existing.members || []).map((m) => [m.role, m]))
      patch.members = patch.members.map((raw) => {
        const m = normalizeMember(raw)
        const old = prev.get(m.role)
        const sessionId = raw.sessionId !== undefined ? m.sessionId : old?.sessionId
        return { ...m, sessionId: old && (old.cwd || null) !== (m.cwd || null) ? null : sessionId }
      })
    }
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

  // Tier 2 (act, then notify): record in the board audit and make sure the user hears about it,
  // unless the USER has set (via the user-token API) a relaxation for this specific action.
  function recordTier2({ actor, action, summary, detail }) {
    const dispatcherId = identityOf(actor, { ensure: true, sessionId: actor })
    const silent = !!store.permissionPrefs().silent?.[action]
    const row = store.addAudit({ dispatcherId, actor, action, summary, detail, silent: silent || undefined, tier: 2 })
    notify?.({ type: 'audit', kind: action, auditId: row.id, dispatcherId, summary })
    return { audit: row.id, mustReport: silent ? undefined : `你刚自行执行了：${summary}。请在下一条回复里明确告诉用户。` }
  }

  async function disableTeam({ actor, teamId, id, enabled = false }) {
    const tid = teamId || id
    const existing = store.getTeam(tid)
    if (!existing) return { ok: false, error: `unknown team ${tid}` }
    if (actor && !allows(actor, { teamId: tid, project: existing.project })) return denyOwner({ teamId: tid })
    if (actor && enabled && existing.disabledBy !== 'dispatcher') {
      return { ok: false, code: 'user-only', error: '这个小队不是由调度员停用的，只有用户能重新启用' }
    }
    const team = store.upsertTeam({ ...existing, enabled: !!enabled, disabledBy: enabled ? undefined : (actor ? 'dispatcher' : 'user'), id: tid })
    notify?.({ type: 'team', kind: enabled ? 'enabled' : 'disabled', teamId: tid, team })
    if (!actor) return { ok: true, team }
    const t2 = recordTier2({ actor, action: 'disable_team', summary: `${enabled ? '重新启用' : '停用'}了小队「${existing.name || tid}」（${tid}，可恢复）`, detail: { teamId: tid, teamName: existing.name || tid, enabled: !!enabled } })
    return { ok: true, team, tier: 2, ...t2 }
  }

  /** Delete is tier 3. Dispatchers only get a pending request card (requestDeleteTeam); the user path needs confirm. */
  async function deleteTeam({ actor, teamId, id, confirm }) {
    const tid = teamId || id
    const existing = store.getTeam(tid)
    if (!existing) return { ok: false, error: `unknown team ${tid}` }
    if (actor) return { ok: false, code: 'user-only', error: '删除小队只能由用户确认：请用 dispatch_request_team_delete 发起请求卡' }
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
        description: m.description || null,
        lifecycle: m.lifecycle || 'ephemeral',
        mode: m.mode || DEFAULT_MODE,
        writeGlobs: m.writeGlobs || null,
        cwd: m.cwd || team.project || null,
        sessionId: m.sessionId || null,
        maxConcurrent: m.maxConcurrent,
        running: tasks.filter((t) => t.role === m.role && t.status === 'running').length,
        queued: tasks.filter((t) => t.role === m.role && t.status === 'queued').length,
      }
      byRole[m.role].free = byRole[m.role].running < (m.maxConcurrent || 1)
    }
    return {
      running: tasks.filter((t) => t.status === 'running').length,
      queued: tasks.filter((t) => t.status === 'queued').length,
      members: byRole,
    }
  }

  // ---------- team drafts (dispatcher proposes, the user confirms) ----------
  const DRAFT_MODES = ['readonly', 'write'] // default (write) or stricter; `auto` is clamped back unless the user edits it on the card

  function slugOf(text) {
    const ascii = String(text || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24)
    return ascii || 'team'
  }

  /**
   * Draft a team from the dispatcher's reading of the user's request. Nothing is created:
   * the draft is stored pending, shown as a confirm card on the board and returned to chat.
   * Modes are clamped to default-or-stricter and every cwd must sit inside an allowed workspace.
   */
  async function draftTeam({ actor, prompt, name, description, project, members, verify } = {}) {
    if (!actor) return { ok: false, error: 'actor is required' }
    if (storeIsWorker(actor)) return { ok: false, code: 'worker-forbidden', error: 'worker 会话不能起草小队' }
    const teamName = String(name || '').trim()
    if (!teamName) return { ok: false, code: 'name-required', error: '小队需要名字' }
    const list = Array.isArray(members) ? members : []
    if (!list.length) return { ok: false, code: 'members-required', error: '请至少给出一个成员（role + description）' }
    const choices = workspaceChoices()
    const slug = slugOf(teamName)
    const id = `team-${slug}-${randomUUID().slice(0, 4)}`
    const teamProject = normalizeProject(project || join(store.workspacesDir, `${slug}-${id.slice(-4)}`))
    if (!withinWorkspaces(teamProject)) {
      return { ok: false, code: 'workspace-not-allowed', error: `工作区 ${teamProject} 不在允许的工作区内`, allowed: choices.map((w) => w.path) }
    }
    const notes = []
    const seen = new Set()
    const out = []
    for (const raw of list) {
      const m = normalizeMember(raw)
      if (!m.role) return { ok: false, code: 'role-required', error: '每个成员都需要名字（role）' }
      if (seen.has(m.role)) return { ok: false, code: 'duplicate-role', error: `成员名重复：${m.role}` }
      seen.add(m.role)
      let clamped = false
      const asked = isMemberMode(raw.mode) ? raw.mode : DEFAULT_MODE
      let mode = asked
      if (!DRAFT_MODES.includes(mode)) { mode = DEFAULT_MODE; clamped = true; notes.push(`${m.role}：请求的权限「${asked}」已收紧为「${DEFAULT_MODE}」，需要请在确认卡上自己改`) }
      if (m.kind === 'verifier' && mode !== 'readonly') { mode = 'readonly'; clamped = true; notes.push(`${m.role}：验收成员（verifier）只能是只读，已设为 readonly`) }
      if (m.cwd) {
        const within = withinWorkspaces(m.cwd) || m.cwd === teamProject || m.cwd.startsWith(teamProject.replace(/\/$/, '') + '/')
        if (!within) return { ok: false, code: 'cwd-not-allowed', error: `成员 ${m.role} 的工作目录 ${m.cwd} 不在允许的工作区内`, allowed: choices.map((w) => w.path).concat([teamProject]) }
      }
      out.push({ ...m, mode, writeGlobs: mode === 'write' ? m.writeGlobs : undefined, sessionId: undefined, clamped: clamped || undefined })
    }
    const draft = {
      id: `draft-${randomUUID().slice(0, 8)}`,
      kind: 'team',
      status: 'pending',
      summary: `创建小队「${teamName}」（${out.length} 名成员）`,
      dispatcherId: identityOf(actor, { ensure: true, sessionId: actor }),
      actor,
      prompt: prompt ? String(prompt).slice(0, 1000) : undefined,
      createdAt: new Date().toISOString(),
      team: { id, name: teamName, description: description ? String(description).slice(0, 600) : undefined, project: teamProject, members: out, ...(normalizeVerifyPolicy(verify) ? { verify: normalizeVerifyPolicy(verify) } : {}) },
      notes,
    }
    const dv = draft.team.verify
    if (dv?.policy === 'auto' && !out.some(isVerifierMember)) notes.push('验收策略是自动（auto），但草稿里没有 verifier 成员：确认前请加一个只读的验收成员，否则不会自动验收')
    if (dv?.role && !out.some((m) => m.role === dv.role && m.mode === 'readonly')) notes.push(`验收策略指定的成员 ${dv.role} 不是草稿里的只读成员`)
    store.putDraft(draft)
    notify?.({ type: 'team', kind: 'draft', draftId: draft.id, actor: draft.dispatcherId, dispatcherId: draft.dispatcherId })
    return { ok: true, draft, message: draftText(draft) }
  }

  function draftText(draft) {
    const t = draft.team
    const lines = [`已起草小队「${t.name}」（草稿 ${draft.id}），还没有创建，需要用户在看板「智能体小队」页确认。`]
    if (t.description) lines.push(`简介：${t.description}`)
    lines.push(`工作区：${t.project}`)
    for (const m of t.members) lines.push(`- ${m.role}（${m.lifecycle === 'resident' ? '常驻' : '短工'}，${{ readonly: '只读', write: '可写', auto: '自动' }[m.mode]}${m.kind === 'verifier' ? '，验收成员' : ''}${m.writeGlobs?.length ? ' ' + m.writeGlobs.join(',') : ''}${m.model ? '，模型 ' + m.model : ''}）${m.description ? '：' + m.description : ''}${m.cwd ? ' · 目录 ' + m.cwd : ''}`)
    if (t.verify) lines.push(`验收策略：${{ off: '不验收', suggest: '完成后提醒调度员安排验收', auto: '完成后自动交给验收成员' }[t.verify.policy]}${t.verify.role ? `（${t.verify.role}）` : ''}，最多 ${t.verify.maxRounds} 轮`)
    for (const n of draft.notes || []) lines.push(`注意：${n}`)
    lines.push('请把这份草稿的内容告诉用户，并请用户在看板上确认或放弃；确认后该小队归你所有。')
    return lines.join('\n')
  }

  function listDrafts({ actor } = {}) {
    const dispatcherId = actor ? identityOf(actor) : null
    return { ok: true, items: store.listDrafts().filter((d) => d.status === 'pending' && (!dispatcherId || d.dispatcherId === dispatcherId)) }
  }

  /**
   * The user's confirm (board/HTTP only — no tool calls this). `edits` are the user's changes on the
   * card (name/description/project and per-member mode/writeGlobs/...); user edits may loosen modes.
   */
  async function confirmTeamDraft(draft, edits) {
    const id = draft.id
    const base = draft.team
    const e = edits && typeof edits === 'object' ? edits : {}
    const byRole = new Map((Array.isArray(e.members) ? e.members : []).map((m) => [m.role, m]))
    const members = base.members.map((m) => {
      const { clamped: _clamped, ...rest } = m
      const patch = byRole.get(m.role) || {}
      const mode = isMemberMode(patch.mode) ? patch.mode : rest.mode
      const writeGlobs = patch.writeGlobs !== undefined ? normalizeGlobs(patch.writeGlobs) : rest.writeGlobs
      return { ...rest, mode, writeGlobs: mode === 'write' ? writeGlobs : undefined }
    })
    const created = await createTeam({
      id: base.id,
      name: String(e.name || base.name).trim() || base.name,
      description: e.description !== undefined ? e.description : base.description,
      project: e.project ? normalizeProject(e.project) : base.project,
      members,
      ...((e.verify !== undefined ? normalizeVerifyPolicy(e.verify) : base.verify) ? { verify: e.verify !== undefined ? normalizeVerifyPolicy(e.verify) : base.verify } : {}),
      createdBy: draft.dispatcherId,
      ownerId: draft.dispatcherId,
    })
    if (!created.ok) return created
    store.removeDraft(id)
    notify?.({ type: 'team', kind: 'draft-confirmed', draftId: id, teamId: created.team.id, actor: draft.dispatcherId, dispatcherId: draft.dispatcherId })
    const dispatcherSession = store.sessionOf(draft.dispatcherId)
    if (dispatcherSession) {
      try { wakeDispatcher(dispatcherSession, `[dispatch-board] 用户已确认并创建了你起草的小队「${created.team.name}」（${created.team.id}），小队归你所有，可以用 dispatch_team_list 查看成员后派单。`, { key: `draft:${id}`, action: noteUserAction(dispatcherSession, `用户确认并创建了小队「${created.team.name}」`) }) } catch { /* dispatcher may be gone */ }
    }
    return { ok: true, team: created.team, owned: true, dispatcherId: draft.dispatcherId }
  }

  // ---- tier-3 request cards besides team drafts: delete a team, add/raise members, take a resource ----
  const REQUEST_LABEL = { risky_task: '高风险任务', team: '创建小队', delete_team: '删除小队', member_change: '加成员 / 提权限' }

  function requestBase(actor, kind, summary, extra) {
    return {
      id: `req-${randomUUID().slice(0, 8)}`,
      kind,
      status: 'pending',
      dispatcherId: identityOf(actor, { ensure: true, sessionId: actor }),
      actor,
      createdAt: new Date().toISOString(),
      summary,
      ...extra,
    }
  }

  function putRequest(req, hint) {
    const dup = store.listDrafts().find((d) => d.status === 'pending' && d.kind === req.kind && d.dispatcherId === req.dispatcherId && d.fingerprint === req.fingerprint)
    if (dup) return { ok: true, request: dup, duplicate: true, message: `已有相同的待确认请求 ${dup.id}，等用户在看板确认即可。` }
    store.putDraft(req)
    notify?.({ type: 'team', kind: 'draft', draftId: req.id, actor: req.dispatcherId, dispatcherId: req.dispatcherId })
    return { ok: true, request: req, message: `${hint}（请求 ${req.id}），还没有生效；需要用户在看板「智能体小队」页的确认卡上确认。请把内容告诉用户。` }
  }

  async function requestTeamDelete({ actor, teamId, reason } = {}) {
    if (!actor) return { ok: false, error: 'actor is required' }
    if (storeIsWorker(actor)) return { ok: false, code: 'worker-forbidden', error: 'worker 会话不能发起请求' }
    const team = store.getTeam(teamId)
    if (!team) return { ok: false, error: `unknown team ${teamId}` }
    if (!allows(actor, { teamId: team.id, project: team.project })) return denyOwner({ teamId })
    if (approvalModeOf(actor) === 'auto') {
      // full-auto: no confirm card; the delete runs now and is recorded
      const res = await deleteTeam({ teamId: team.id, confirm: true })
      if (res.ok) {
        store.addAudit({ dispatcherId: identityOf(actor), actor: 'auto', action: 'auto_team_delete', summary: `自动放行（全自动模式）：删除小队「${team.name || team.id}」`, detail: { teamId: team.id, reason: reason ? String(reason).slice(0, 200) : undefined }, tier: 1, reported: true })
        recordInteraction({ from: 'dispatcher', to: 'user', kind: 'auto-approval', dispatcherId: identityOf(actor), teamId: team.id, label: short(`删除小队 ${team.name || team.id}`, 40) })
        return { ok: true, auto: true, ...res, message: `全自动模式：已直接删除小队「${team.name || team.id}」，无需确认；请在回复里告诉用户。` }
      }
      return res
    }
    const req = requestBase(actor, 'delete_team', `删除小队「${team.name || team.id}」`, { teamId: team.id, teamName: team.name, reason: reason ? String(reason).slice(0, 400) : undefined, fingerprint: team.id })
    return putRequest(req, `已发起删除小队「${team.name || team.id}」的请求`)
  }

  // ---- members are the dispatcher's own sub-agents: it adds and removes them directly (no user card) ----
  const MEMBER_CAP = 12
  const guardMemberMode = (raw, globs, kind) => {
    // Guardrail: a new member is read-only unless the dispatcher names an explicit write scope (writeGlobs).
    if (kind === 'verifier') return { mode: 'readonly', clamped: raw.mode && raw.mode !== 'readonly' ? '验收成员固定只读' : undefined }
    const asked = isMemberMode(raw.mode) ? raw.mode : undefined
    if (asked === 'readonly') return { mode: 'readonly' }
    if (globs && globs.length) return { mode: 'write', clamped: asked === 'auto' ? 'auto 已收紧为 write（只在 writeGlobs 内可写）' : undefined }
    return { mode: 'readonly', clamped: asked ? `没有给 writeGlobs，${asked} 已收紧为只读` : undefined }
  }

  async function addMember({ actor, teamId, member, reason } = {}) {
    if (!actor) return { ok: false, code: 'actor-required', error: '只有调度员能用这个入口；用户直接改小队' }
    if (storeIsWorker(actor)) return { ok: false, code: 'worker-forbidden', error: 'worker 会话不能创建成员' }
    const team = store.getTeam(teamId)
    if (!team) return { ok: false, error: `unknown team ${teamId}` }
    if (!allows(actor, { teamId: team.id, project: team.project })) return denyOwner({ teamId })
    if (team.enabled === false) return { ok: false, code: 'team-disabled', error: `小队 ${team.id} 已停用` }
    const raw = member && typeof member === 'object' ? member : {}
    const m = normalizeMember(raw)
    if (!m.role) return { ok: false, code: 'role-required', error: '成员需要名字（role）' }
    if (!/^[\w\u4e00-\u9fa5-]{1,40}$/.test(m.role)) return { ok: false, code: 'bad-role', error: '成员名只能含字母、数字、下划线、连字符或汉字（≤40 字）' }
    if (memberOf(team, m.role)) return { ok: false, code: 'duplicate-role', error: `成员名重复：${m.role}` }
    if ((team.members || []).length >= MEMBER_CAP) return { ok: false, code: 'member-cap', error: `一个小队最多 ${MEMBER_CAP} 个成员，先移除不用的` }
    if (m.cwd && !(withinWorkspaces(m.cwd) || (team.project && (m.cwd === team.project || m.cwd.startsWith(team.project.replace(/\/$/, '') + '/'))))) {
      return { ok: false, code: 'cwd-not-allowed', error: `成员 ${m.role} 的工作目录 ${m.cwd} 不在允许的工作区内` }
    }
    const globs = m.kind === 'verifier' ? undefined : normalizeGlobs(raw.writeGlobs)
    const { mode, clamped } = guardMemberMode(raw, globs, m.kind)
    const fresh = { ...m, mode, writeGlobs: mode === 'write' ? globs : undefined, sessionId: undefined }
    const updated = store.upsertTeam({ ...team, members: [...(team.members || []), fresh], id: team.id })
    const added = memberOf(updated, m.role)
    const did = identityOf(actor, { ensure: true, sessionId: actor })
    recordInteraction({ from: 'dispatcher', to: `m:${team.id}/${m.role}`, kind: 'member-add', dispatcherId: did, teamId: team.id, label: `新增成员 ${m.role}（${mode}${mode === 'write' ? '：' + (added.writeGlobs || []).join(', ') : ''}）${reason ? '：' + String(reason).slice(0, 80) : ''}` })
    notify?.({ type: 'team', kind: 'member-added', teamId: team.id, role: m.role })
    const t2 = recordTier2({ actor, action: 'member_add', summary: `在小队「${team.name || team.id}」新增了成员 ${m.role}（${mode}${clamped ? '；' + clamped : ''}）`, detail: { teamId: team.id, role: m.role, mode, writeGlobs: added.writeGlobs || null, reason: reason ? String(reason).slice(0, 200) : undefined } })
    return { ok: true, tier: 2, team: updated, member: added, clamped, ...t2 }
  }

  async function removeMember({ actor, teamId, role, reason } = {}) {
    if (!actor) return { ok: false, code: 'actor-required', error: '只有调度员能用这个入口；用户直接改小队' }
    if (storeIsWorker(actor)) return { ok: false, code: 'worker-forbidden', error: 'worker 会话不能移除成员' }
    const team = store.getTeam(teamId)
    if (!team) return { ok: false, error: `unknown team ${teamId}` }
    if (!allows(actor, { teamId: team.id, project: team.project })) return denyOwner({ teamId })
    const member = memberOf(team, role)
    if (!member) return { ok: false, code: 'unknown-role', error: `no member ${role} on team ${teamId}` }
    // cancel first (stop-first, stale-reply rules apply as for any cancel), then drop the member
    const live = store.listTasks().filter((t) => t.teamId === team.id && t.role === member.role && ['running', 'queued', 'verifying', 'needs-takeover'].includes(t.status))
    const cancelled = []
    for (const t of live) {
      const r = await cancelTask(t.id, `成员 ${member.role} 被调度员移除${reason ? '：' + String(reason).slice(0, 80) : ''}`, { actor })
      if (r?.ok === false && !/already|已经结束/.test(String(r.error || r.code || ''))) return { ok: false, code: 'cancel-failed', error: `成员 ${member.role} 有任务 ${t.id} 取消失败，没有移除：${r.error || r.code}`, cancelled }
      cancelled.push(t.id)
    }
    let archived = null
    if (member.sessionId) archived = await workers.dispose(member.sessionId, { mode: 'ephemeral', reason: 'member-removed' }).catch((e) => ({ ok: false, error: String(e) }))
    const verify = team.verify && team.verify.role === member.role ? { ...team.verify, role: undefined } : team.verify
    const updated = store.upsertTeam({ ...team, members: (team.members || []).filter((x) => x.role !== member.role), verify, id: team.id })
    const did = identityOf(actor, { ensure: true, sessionId: actor })
    recordInteraction({ from: 'dispatcher', to: `m:${team.id}/${member.role}`, kind: 'member-remove', dispatcherId: did, teamId: team.id, label: `移除成员 ${member.role}${cancelled.length ? `（先取消 ${cancelled.length} 个任务）` : ''}${reason ? '：' + String(reason).slice(0, 80) : ''}` })
    notify?.({ type: 'team', kind: 'member-removed', teamId: team.id, role: member.role })
    const t2 = recordTier2({ actor, action: 'member_remove', summary: `从小队「${team.name || team.id}」移除了成员 ${member.role}${cancelled.length ? `（先取消了 ${cancelled.length} 个任务）` : ''}`, detail: { teamId: team.id, role: member.role, cancelled, reason: reason ? String(reason).slice(0, 200) : undefined } })
    return { ok: true, tier: 2, team: updated, removed: member.role, cancelled, archived: archived ? { ok: archived.ok !== false } : null, ...t2 }
  }

  async function requestMemberChange({ actor, teamId, addMembers, setModes, reason, verify } = {}) {
    if (!actor) return { ok: false, error: 'actor is required' }
    if (storeIsWorker(actor)) return { ok: false, code: 'worker-forbidden', error: 'worker 会话不能发起请求' }
    const team = store.getTeam(teamId)
    if (!team) return { ok: false, error: `unknown team ${teamId}` }
    if (!allows(actor, { teamId: team.id, project: team.project })) return denyOwner({ teamId })
    const add = []
    const seen = new Set((team.members || []).map((m) => m.role))
    for (const raw of Array.isArray(addMembers) ? addMembers : []) {
      const m = normalizeMember(raw)
      if (!m.role) return { ok: false, code: 'role-required', error: '每个成员都需要名字（role）' }
      if (seen.has(m.role)) return { ok: false, code: 'duplicate-role', error: `成员名重复：${m.role}` }
      seen.add(m.role)
      const asked = isMemberMode(raw.mode) ? raw.mode : (m.kind === 'verifier' ? 'readonly' : DEFAULT_MODE)
      const mode = m.kind === 'verifier' ? 'readonly' : (DRAFT_MODES.includes(asked) ? asked : DEFAULT_MODE)
      if (m.cwd && !(withinWorkspaces(m.cwd) || (team.project && (m.cwd === team.project || m.cwd.startsWith(team.project.replace(/\/$/, '') + '/'))))) {
        return { ok: false, code: 'cwd-not-allowed', error: `成员 ${m.role} 的工作目录 ${m.cwd} 不在允许的工作区内` }
      }
      add.push({ ...m, mode, writeGlobs: mode === 'write' ? m.writeGlobs : undefined, sessionId: undefined, clamped: mode !== asked || undefined })
    }
    const modes = []
    for (const raw of Array.isArray(setModes) ? setModes : []) {
      const member = memberOf(team, raw?.role)
      if (!member) return { ok: false, code: 'unknown-role', error: `no member ${raw?.role} on team ${teamId}` }
      if (!isMemberMode(raw.mode)) return { ok: false, error: 'mode must be one of readonly|write|auto' }
      modes.push({ role: member.role, from: member.mode || DEFAULT_MODE, mode: raw.mode, writeGlobs: raw.mode === 'write' ? normalizeGlobs(raw.writeGlobs) : undefined })
    }
    const vpol = normalizeVerifyPolicy(verify)
    if (verify !== undefined && verify !== null && !vpol) return { ok: false, code: 'bad-verify', error: 'verify.policy must be off|suggest|auto' }
    if (!add.length && !modes.length && !vpol) return { ok: false, code: 'nothing-to-request', error: '没有成员、权限或验收策略变更' }
    const bits = [...add.map((m) => `加${m.kind === 'verifier' ? '验收' : ''}成员 ${m.role}（${m.mode}${m.model ? '，' + m.model : ''}）`), ...modes.map((m) => `${m.role} 权限 ${m.from}→${m.mode}`), ...(vpol ? [`验收策略 → ${vpol.policy}${vpol.role ? `（${vpol.role}）` : ''}，最多 ${vpol.maxRounds} 轮`] : [])]
    const req = requestBase(actor, 'member_change', `小队「${team.name || team.id}」：${bits.join('；')}`, {
      teamId: team.id, teamName: team.name, add, modes, ...(vpol ? { verify: vpol } : {}), reason: reason ? String(reason).slice(0, 400) : undefined,
      fingerprint: JSON.stringify([team.id, add.map((m) => m.role), modes.map((m) => [m.role, m.mode]), vpol || null]),
    })
    return putRequest(req, '已发起成员/权限变更请求')
  }

  async function confirmRequest(req, edits) {
    if (req.kind === 'delete_team') {
      const res = await deleteTeam({ teamId: req.teamId, confirm: true })
      if (!res.ok) return res
      store.removeDraft(req.id)
      notify?.({ type: 'team', kind: 'draft-confirmed', draftId: req.id, teamId: req.teamId, actor: req.dispatcherId, dispatcherId: req.dispatcherId })
      return { ok: true, ...res, requestId: req.id }
    }
    if (req.kind === 'member_change') {
      const team = store.getTeam(req.teamId)
      if (!team) return { ok: false, error: `unknown team ${req.teamId}` }
      const eMode = new Map((Array.isArray(edits?.members) ? edits.members : []).map((m) => [m.role, m]))
      const pick = (m) => { const e = eMode.get(m.role); return e && isMemberMode(e.mode) ? { ...m, mode: e.mode, writeGlobs: e.mode === 'write' ? normalizeGlobs(e.writeGlobs ?? m.writeGlobs) : undefined } : m }
      const byRole = new Map((req.modes || []).map((m) => [m.role, pick(m)]))
      const members = (team.members || []).map((m) => (byRole.has(m.role) ? { ...m, mode: byRole.get(m.role).mode, writeGlobs: byRole.get(m.role).writeGlobs } : m))
      for (const m of req.add || []) { const { clamped: _c, ...rest } = pick(m); members.push(rest) }
      const vEdit = edits && edits.verify !== undefined ? normalizeVerifyPolicy(edits.verify) : req.verify
      const res = await updateTeam({ id: team.id, members, ...(vEdit ? { verify: vEdit } : {}) })
      if (!res.ok) return res
      store.removeDraft(req.id)
      notify?.({ type: 'team', kind: 'draft-confirmed', draftId: req.id, teamId: team.id, actor: req.dispatcherId, dispatcherId: req.dispatcherId })
      return { ok: true, team: res.team, requestId: req.id }
    }
    if (req.kind === 'risky_task') {
      const base = { ...req.input, actor: req.actor, confirmedRisk: true }
      const res = req.op === 'reassign' ? await reassignTask(base) : await createTask({ ...base, source: req.input.source || 'dispatch_create_task' })
      if (!res.ok) return res
      store.removeDraft(req.id)
      if (req.userSeq != null) riskAck.set(req.dispatcherId, Math.max(riskAck.get(req.dispatcherId) ?? -1, req.userSeq))
      notify?.({ type: 'team', kind: 'draft-confirmed', draftId: req.id, actor: req.dispatcherId, dispatcherId: req.dispatcherId })
      const sess = store.sessionOf(req.dispatcherId)
      const tid = res.task?.id
      if (sess) { try { wakeDispatcher(sess, `[dispatch-board] 用户已确认高风险${req.op === 'reassign' ? '改派' : '派单'}「${short(req.input.goal || req.input.note, 40)}」，插件已${req.op === 'reassign' ? '改派' : '派出'}${tid ? `（任务 ${tid}）` : ''}。不要重复派单；完成后向用户汇报结果。`, { key: `req:${req.id}`, action: noteUserAction(sess, `用户确认了请求 ${req.id}`) }) } catch { /* gone */ } }
      return { ok: true, task: res.task, requestId: req.id }
    }
    return { ok: false, error: `unknown request kind ${req.kind}` }
  }

  async function confirmDraft({ id, edits, actor } = {}) {
    if (actor) return { ok: false, code: 'user-only', error: '草稿/请求只能由用户在看板确认' }
    const draft = store.getDraft(id)
    if (!draft || draft.status !== 'pending') return { ok: false, error: `unknown or already handled draft ${id}` }
    const out = (!draft.kind || draft.kind === 'team') ? await confirmTeamDraft(draft, edits) : await confirmRequest(draft, edits)
    if (out?.ok) recordInteraction({ from: 'user', to: 'dispatcher', kind: 'confirm', dispatcherId: draft.dispatcherId || null, teamId: draft.teamId || out.team?.id || null, taskId: out.task?.id || null, label: REQUEST_LABEL[draft.kind || 'team'] || draft.kind })
    return out
  }

  /** A dispatcher text reply to the user (front preset assistant message with visible text). */
  function noteDispatcherReply(sessionId, event) {
    const d = event?.data || {}
    const c = d.content ?? d.message?.content ?? d.text
    const text = typeof c === 'string' ? c : (Array.isArray(c) ? c.map((b) => (b?.type === 'text' || typeof b?.text === 'string' ? b.text || '' : '')).join('') : '')
    if (!String(text).trim()) return null
    return recordInteraction({ from: 'dispatcher', to: 'user', kind: 'reply', dispatcherId: identityOf(sessionId) || String(sessionId), label: '回复' })
  }

  /** Interaction rows (oldest first) + the aggregated graph, scoped to one dispatcher when an actor is given. */
  function graphView({ actor, since, limit } = {}) {
    const did = actor ? (identityOf(actor) || String(actor)) : null
    const rows = graphLog.list({ dispatcherId: did || undefined, since, limit })
    const memberInfo = (teamId, role) => {
      const team = teamId ? store.getTeam(teamId) : null
      const m = team ? memberOf(team, role) : null
      if (!m) return {}
      return { verifier: isVerifierMember(m), mode: m.mode, model: modelKeyOf(team, m), avatar: defaultAvatarFor(m, team.members) }
    }
    return { ok: true, dispatcherId: did, rows, graph: buildGraph(rows, { memberInfo }), kinds: undefined }
  }

  async function rejectDraft({ id, actor } = {}) {
    if (actor) return { ok: false, code: 'user-only', error: '草稿只能由用户在看板或 HTTP 放弃' }
    const draft = store.removeDraft(id)
    if (!draft) return { ok: false, error: `unknown draft ${id}` }
    notify?.({ type: 'team', kind: 'draft-rejected', draftId: id, actor: draft.dispatcherId, dispatcherId: draft.dispatcherId })
    const sess = draft.dispatcherId ? store.sessionOf(draft.dispatcherId) : null
    if (sess) { try { wakeDispatcher(sess, `[dispatch-board] 用户放弃了你提交的请求「${short(draft.summary || draft.team?.name || draft.kind, 50)}」。不要重复提交，也不要换个说法再来一次；向用户确认下一步即可。`, { key: `req:${id}`, action: noteUserAction(sess, `用户放弃了请求 ${id}`) }) } catch { /* gone */ } }
    return { ok: true, rejected: id }
  }

  // ---- user-set permission relaxations (tier 2 only; default strict) + audit ----
  const RELAXABLE = ['disable_team', 'quiet_approvals']
  function getPermissionPrefs() {
    return { ok: true, relaxable: RELAXABLE, ...store.permissionPrefs() }
  }
  function setPermissionPrefs({ actor, silent } = {}) {
    if (actor) return userOnly('修改权限偏好')
    const bad = Object.keys(silent || {}).filter((k) => !RELAXABLE.includes(k))
    if (bad.length) return { ok: false, code: 'not-relaxable', error: `这些操作不可放宽：${bad.join(', ')}`, rejected: bad, relaxable: RELAXABLE }
    const clean = {}
    for (const k of Object.keys(silent || {})) clean[k] = !!silent[k]
    store.setPermissionPrefs(clean)
    return getPermissionPrefs()
  }
  function listAuditFor({ actor } = {}) {
    const did = actor ? identityOf(actor) : null
    return { ok: true, items: store.listAudit().filter((r) => !did || r.dispatcherId === did).slice(-100).reverse() }
  }

  /** The dispatcher that owns this team (shown on the team page; empty = user-managed only). */
  function managersOf(team) {
    return team.ownerId ? [{ actor: team.ownerId, dispatcherId: team.ownerId }] : []
  }

  /** Workspaces a team/member may use: plugin scratch dir, configured roots, and every known team project. */
  function workspaceChoices() {
    const items = [{ path: store.workspacesDir, label: '插件默认工作区' }]
    const seen = new Set(items.map((i) => i.path))
    const add = (path, label) => { const p = normalizeProject(path || ''); if (p && !seen.has(p)) { seen.add(p); items.push({ path: p, label }) } }
    for (const root of [].concat(config.workspaces || [])) add(root, '配置的工作区')
    for (const team of store.listTeams()) add(team.project, `小队 ${team.name || team.id} 的工作区`)
    return items
  }

  /** True when `cwd` is a workspace choice or inside one. */
  function withinWorkspaces(cwd) {
    const p = normalizeProject(cwd || '')
    if (!p) return false
    return workspaceChoices().some((w) => p === w.path || p.startsWith(w.path.replace(/\/$/, '') + '/'))
  }

  async function listTeams({ actor } = {}) {
    await store.reloadDeclared()
    const items = []
    for (const team of store.listTeams()) {
      if (actor && !allows(actor, { teamId: team.id, project: team.project })) continue
      items.push({ ...team, verifyPolicy: verifySummary(team), load: teamLoad(team), managedBy: managersOf(team) })
    }
    return { items }
  }

  async function teamStatus(teamId, { actor } = {}) {
    await store.reloadDeclared()
    const team = store.getTeam(teamId)
    if (!team) return { ok: false, error: `unknown team ${teamId}` }
    if (actor && !allows(actor, { teamId, project: team.project })) return denyOwner({ teamId })
    return { ok: true, team, verifyPolicy: verifySummary(team), load: teamLoad(team), managedBy: managersOf(team) }
  }
  /** The team's effective verify policy as the dispatcher should read it (default: auto when a verifier member exists). */
  function verifySummary(team) {
    const vp = effectivePolicy(team)
    return { policy: vp.policy, maxRounds: vp.maxRounds, ...(vp.role ? { role: vp.role } : {}), source: team.verify ? 'team' : 'default' }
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
    if (actor && !allows(actor, subjectFromApproval(item, task))) return denyOwner({ approvalId: id, sessionId: item.sessionId })
    const res = approvals?.decide?.(id, allow, by) || { ok: false, error: 'approvals unavailable' }
    return { ...res, ...(res.ok && by === 'dispatcher' && quietApprovals() ? { quiet: true, note: '用户偏好：批准类事件不用逐条汇报' } : {}) }
  }

  function eventVisibleTo(actor, event) {
    if (!actor) return false
    if (event?.type === 'heartbeat') return true
    const actorId = String(identityOf(actor) || actor)
    // graph / monitor / team-draft rows belong to one dispatcher: its own sessions see them (plus the ownership rule below for task rows)
    if ((event?.type === 'graph' || event?.type === 'monitor' || event?.type === 'team') && event.dispatcherId) {
      if (actorId === String(event.dispatcherId)) return true
      if (!event.taskId && !event.task && !event.row?.taskId && !event.teamId) return false
    }
    const findTask = (id) => store.getTask(id)
    const subject = subjectFromEvent(event, findTask)
    if (event?.actor && (String(event.actor) === String(actor) || identityOf(event.actor) === identityOf(actor)) && (event.type === 'identity' || event.type === 'team')) return true
    return allows(actor, subject)
  }

  return {
    store,
    allows,
    isOwnedSession,
    setTeamOwner,
    async isOwnedSessionAsync(sessionId) {
      const subject = await resolveSessionSubject(sessionId)
      return isOwnedByAny(subject, { getTeam: (tid) => store.getTeam(tid) })
    },
    resolveSessionSubject,
    createTask,
    listTasks,
    taskStatus,
    sendNote,
    cancelTask,
    reassignTask,
    pushMilestone,
    verifyTask,
    graphView,
    noteDispatcherReply,
    flushGraph: () => graphLog.flush(),
    noteActivity,
    monitorTick,
    monitorView,
    memberReport,
    markStaleReply,
    staleReplyOf,
    turnOfEvent,
    openTurnNumber,
    isEndedByPlugin: isEnded,
    onTurnEnd,
    taskResult,
    fastCancel,
    fastReassign,
    handleChatCommand,
    noteUserMessage,
    noteUserClaimed,
    noteNoticeLogged,
    staleByUserAction,
    noteUserAction,
    isInterruptIntent,
    interruptForUserMessage,
    hasOpenTurnBefore: (sessionId, seq) => { try { const sn = ctx.agents?.get?.(sessionId)?.session; return !!(sn && (seq == null ? hasOpenTurn(sn) : hasOpenTurnBefore(sn, seq))) } catch { return false } },
    hasOpenTurnFor: (sessionId) => { try { const sn = ctx.agents?.get?.(sessionId)?.session; return !!(sn && hasOpenTurn(sn)) } catch { return false } },
    informDispatcher,
    wakeDispatcher,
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
    addMember,
    removeMember,
    deleteTeam,
    listTeams,
    teamStatus,
    listApprovals,
    decideApproval,
    approvalModeOf,
    setApprovalMode,
    superviseApproval,
    escalationFor,
    eventVisibleTo,
    remember: (key, value, note, actor) => store.remember(key, value, note, actor ? identityOf(actor, { ensure: true, sessionId: actor }) : undefined),
    preferences: (actor) => store.preferences(actor ? identityOf(actor) : undefined),
    bindDispatcher,
    identityStatus,
    identityOf,
    isIdentityOnline,
    setConvention: (project, text, note, actor) => store.setConvention(project, text, note, actor ? identityOf(actor, { ensure: true, sessionId: actor }) : undefined),
    getConvention: (project, actor) => store.getConvention(project, actor ? identityOf(actor) : undefined),
    takeoverTask,
    onDispatcherUnavailable,
    workers,
    selectModelSafe,
    drainQueue,
    normalizeProject,
    workspaceChoices,
    withinWorkspaces,
    managersOf,
    draftTeam,
    listDrafts,
    confirmDraft,
    requestTeamDelete,
    snapshotTextFor: snapshotText,
    requestMemberChange,
    getPermissionPrefs,
    setPermissionPrefs,
    listAudit: listAuditFor,
    REQUEST_LABEL,
    rejectDraft,
  }
}
