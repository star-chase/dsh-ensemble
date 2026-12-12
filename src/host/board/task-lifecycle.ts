/**
 * Task lifecycle: segment snapshots, launch/queue/drain, create/cancel/reassign/takeover,
 * milestones, member reports, fast chat/board actions, and dispatcher session binding.
 */
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { briefCheckLine, briefLine, briefPromptBlock, checkBrief, normalizeBrief, ownsOverlap } from '../brief.js'
import { executeSlashCommand, startDispatcherSession as startDispatcherSess } from '../commands.js'
import {
  composeHandoffBlock,
  computeDagLayout,
  detectCycle,
  evaluateDependencies,
  extractHandoff,
  normalizeDependsOn,
  validateWorkflowSpec,
} from '../dag.js'
import { composeWorkerPrompt } from '../memory.js'
import { DEFAULT_MODE, isMemberMode, normalizeGlobs, normalizeMode } from '../modes.js'
import { denyOwner, pathsOverlap } from '../ownership.js'
import { clipAtBoundary, MEMBER_SUMMARY_MAX_CHARS, normalizeReport, reportLine } from '../report.js'
import { changesLine, compareWithReport, diffSnapshots, pruneSnapshotFiles, takeSnapshot } from '../snapshot.js'
import { canVerify, normalizeVerifyPolicy } from '../verify.js'
import {
  createTaskWorktree,
  discardTaskWorktree as discardWt,
  exportWorktreePatch,
  inspectTaskWorktree,
  mergeTaskWorktree as mergeWt,
} from '../worktree.js'
import { type BoardCore, memberOf, recentEvents, sessionSummary, short, WORKER_PRESET } from './core.js'

export function createTaskLifecycle(core: BoardCore) {
  const {
    ctx,
    store,
    notify,
    config,
    trace,
    workerModel,
    workers,
    memberNode,
    recordInteraction,
    taskEdge,
    identityOf,
    allows,
    taskSubject,
    resolveSessionSubject,
    atCapacitySync,
    atCapacity,
    memberMode,
    bindResidentSession,
    memoryFor,
    handleOf,
    markEnded,
    clearEnded,
    isEnded,
    resolveWorkdir,
    rosterFor,
    pickMember,
    applyTakeoverIfNeeded,
    dispatcherSessionOfTask,
    ownedTasks,
    changedFilesOf,
  } = core

  // ---- file snapshots: per-segment working directory diff ----
  const snapDir = join(store.dataDir, 'snapshots')
  const segState = new Map<string, any>()
  const segFile = (taskId: string, n: number) => join(snapDir, `${taskId}.${n}.json`)
  const persistSeg = (taskId: string, st: any) => {
    try {
      mkdirSync(snapDir, { recursive: true })
      writeFileSync(join(snapDir, `${taskId}.state.json`), JSON.stringify(st))
    } catch {
      /* best effort */
    }
  }
  function loadSeg(taskId: string) {
    if (segState.has(taskId)) return segState.get(taskId)
    try {
      const st = JSON.parse(readFileSync(join(snapDir, `${taskId}.state.json`), 'utf8'))
      segState.set(taskId, st)
      return st
    } catch {
      return null
    }
  }
  async function beginSegment(taskId: string | undefined, cwd: string) {
    if (!taskId || !cwd) return null
    try {
      const prev = loadSeg(taskId)
      const seg = (prev ? prev.seg : -1) + 1
      const snap = await takeSnapshot(cwd)
      mkdirSync(snapDir, { recursive: true })
      writeFileSync(segFile(taskId, seg), JSON.stringify(snap))
      const st = { seg, cwd, sessionId: null as string | null, role: null as string | null, startedAt: snap.at }
      segState.set(taskId, st)
      persistSeg(taskId, st)
      return st
    } catch {
      return null
    }
  }
  function reportForSession(task: any, sessionId: string | null | undefined) {
    if (!task || !sessionId) return null
    const mine = (r: any) => r && r.sessionId === sessionId
    for (const r of [...(task.reports || [])].reverse()) if (mine(r)) return r
    if (mine(task.report)) return task.report
    for (const c of task.reassignChain || []) if (mine(c.report)) return c.report
    return null
  }
  async function finishSegment(taskId: string, endedBy: string, { settleMs: waitMs = 0 } = {}) {
    const st = loadSeg(taskId)
    if (!st) return null
    try {
      if (waitMs > 0) await new Promise((r) => setTimeout(r, waitMs))
      const before = JSON.parse(readFileSync(segFile(taskId, st.seg), 'utf8'))
      const after = await takeSnapshot(st.cwd)
      const diff = diffSnapshots(before, after)
      const task0 = store.getTask(taskId)
      if (!task0) return null
      const report = reportForSession(task0, st.sessionId)
      const cmp = compareWithReport(diff, report)
      const bc = task0.brief ? checkBrief(task0.brief, cmp.actual, report) : null
      const row = {
        seg: st.seg,
        sessionId: st.sessionId,
        role: st.role,
        endedBy,
        at: after.at,
        ...diff,
        hasReport: cmp.hasReport,
        unreported: cmp.unreported,
        reportedUnchanged: cmp.reportedUnchanged,
        mismatch: cmp.mismatch,
        truncated: Boolean(before.truncated || after.truncated),
        ...(bc?.checked ? { briefCheck: bc } : {}),
        line: [changesLine(cmp), briefCheckLine(bc)].filter(Boolean).join('；'),
      }
      const changes = [...(task0.changes || []).filter((c: any) => c.seg !== st.seg), row].sort(
        (a: any, b: any) => a.seg - b.seg,
      )
      const next = store.upsertTask({ ...task0, changes })
      notify?.({ type: 'task', kind: 'changes', task: next, teamId: next.teamId, sessionId: st.sessionId })
      const activeIds = new Set<string>(
        store
          .listTasks()
          .filter((t: any) => ['running', 'starting', 'queued', 'needs-takeover'].includes(t.status))
          .map((t: any) => String(t.id)),
      )
      pruneSnapshotFiles(snapDir, activeIds, Number(config.snapshotRetainTasks ?? 50)).catch(() => null)
      return { row, cmp, task: next }
    } catch {
      return null
    }
  }
  function earlierSegmentsLine(task: any, exceptSeg: number): string {
    const rows = (task?.changes || []).filter(
      (c: any) =>
        c.seg !== exceptSeg && c.actual !== false && c.added.length + c.modified.length + c.deleted.length > 0,
    )
    return rows
      .map(
        (c: any) =>
          `${c.endedBy === 'reassign' ? '改派前' : '此前'}${c.role || '原成员'}已改动: ${[...c.added, ...c.modified, ...c.deleted].slice(0, 5).join('、')}${c.hasReport ? '' : '（无成员汇报）'}${c.unreported.length ? `；汇报未提及: ${c.unreported.slice(0, 4).join('、')}` : ''}`,
      )
      .join('；')
  }

  function peerBriefs(task: any, workdir: string) {
    if (!task || !workdir) return []
    return store
      .listTasks()
      .filter(
        (t: any) =>
          t.id !== task.id &&
          t.brief &&
          t.cwd === workdir &&
          ['running', 'queued'].includes(t.status) &&
          t.kind !== 'verify',
      )
      .filter((t: any) => !task.dispatcherId || !t.dispatcherId || t.dispatcherId === task.dispatcherId)
      .slice(0, 4)
      .map((t: any) => ({ role: t.role, line: briefLine(t.brief, { max: 80 }) }))
  }

  function projectOverlapWarnings({
    cwd,
    dispatcherId,
    exceptTaskId,
  }: {
    cwd?: string
    dispatcherId?: string
    exceptTaskId?: string
  }) {
    if (!cwd) return []
    const out: Array<{ taskId: string; dispatcherId: string; cwd: string }> = []
    for (const t of store.listTasks()) {
      if (t.id === exceptTaskId || !['running', 'queued'].includes(t.status)) continue
      if (!t.dispatcherId || !dispatcherId || t.dispatcherId === dispatcherId) continue
      if (!pathsOverlap(t.cwd, cwd)) continue
      out.push({ taskId: t.id, dispatcherId: t.dispatcherId, cwd: t.cwd })
    }
    return out
  }

  function noteProjectOverlap(task: any, hits: Array<{ taskId: string; dispatcherId: string; cwd: string }>) {
    if (!task || !hits.length) return
    const others = [...new Set(hits.map((h) => h.dispatcherId))]
    const text = `另一个调度员（${others.join('、')}）在同一项目路径下有进行中的任务（${short(task.cwd, 60)}）；不拦截，但两边可能改同一处。`
    recordInteraction({
      from: 'monitor',
      to: 'dispatcher',
      kind: 'overlap',
      label: '项目路径与其它调度员的进行中任务重叠',
      taskId: task.id,
      teamId: task.teamId,
      dispatcherId: task.dispatcherId || null,
    })
    store.addAudit({
      dispatcherId: task.dispatcherId || null,
      actor: task.sourceSessionId || null,
      action: 'project_overlap',
      summary: text,
      detail: { taskId: task.id, cwd: task.cwd, others: hits },
      tier: 1,
      reported: true,
    })
    notify?.({ type: 'monitor', kind: 'overlap', taskId: task.id, dispatcherId: task.dispatcherId || null })
  }

  function briefOverlapWarnings(
    brief: any,
    { cwd, exceptTaskId, dispatcherId }: { cwd?: string; exceptTaskId?: string; dispatcherId?: string },
  ) {
    if (!brief?.owns?.length || !cwd) return []
    const out: string[] = []
    for (const t of store.listTasks()) {
      if (
        t.id === exceptTaskId ||
        !t.brief?.owns?.length ||
        t.cwd !== cwd ||
        !['running', 'queued'].includes(t.status)
      ) {
        continue
      }
      if (dispatcherId && t.dispatcherId && t.dispatcherId !== dispatcherId) continue
      const hit = ownsOverlap(brief.owns, t.brief.owns)
      if (hit.length) {
        out.push(
          `与进行中的任务 ${t.id}（${t.role || '成员'}）负责范围重叠：${hit.slice(0, 3).join('、')}。可以继续，但两个成员可能改同一处；必要时先等它完成或改派。`,
        )
      }
    }
    return out
  }

  async function launchExecution({ task, team, member, actor, prompt, workdir, provider, model, workerPreset }: any) {
    const isolatedWt = Boolean(task?.worktree?.status === 'active' || task?.verifyWorktreeCwd)
    const mode = isolatedWt ? 'ephemeral' : member ? memberMode(team, member) : 'resident'
    const pinMode = normalizeMode(member?.mode || task?.memberMode)
    const pinGlobs = normalizeGlobs(member?.writeGlobs || task?.writeGlobs)
    const parentSessionId = actor || task?.parentSessionId || task?.sourceSessionId || null
    const memoryText = memoryFor({ ...task, cwd: workdir, teamId: team?.id || task?.teamId }, team)
    const briefBlock =
      task?.kind === 'verify' ? '' : briefPromptBlock(task?.brief || null, { peers: peerBriefs(task, workdir) })
    const handoffBlock = task?.kind === 'verify' ? '' : composeHandoffBlock(task?.handoffs)
    const bodyPrompt = [briefBlock, handoffBlock, prompt].filter(Boolean).join('\n\n')
    const fullPrompt = composeWorkerPrompt(memoryText, bodyPrompt, {
      cwd: workdir,
    })
    if (!workdir) {
      const err: any = new Error('launchExecution requires an explicit cwd')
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
    if (started.sessionId) {
      clearEnded(started.sessionId)
      core.monitor.noteActivity(started.sessionId, 'launch')
    }
    if (segStart && task?.id) {
      segStart.sessionId = started.sessionId || null
      segStart.role = member?.role || task?.role || null
      persistSeg(task.id, segStart)
    }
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

  async function startQueuedTask(task: any, { alreadyReserved = false } = {}) {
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
    let started: any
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

  const drainingQueues = new Map<string, Promise<void>>()
  async function drainQueue(teamId: string, role: string) {
    if (!teamId || !role) return
    const key = `${teamId}:${role}`
    const prev = drainingQueues.get(key) || Promise.resolve()
    const run = prev
      .catch(() => null)
      .then(async () => {
        const team = store.getTeam(teamId)
        if (!team?.enabled) return
        const member = memberOf(team, role)
        let guard = 0
        while (guard < 20) {
          const capHit = atCapacitySync({ team, role, member })
          if (capHit.hit) break
          const next = store
            .listTasks()
            .filter((t: any) => t.teamId === teamId && t.role === role && t.status === 'queued')
            .sort((a: any, b: any) =>
              String(a.queuedAt || a.createdAt || '').localeCompare(String(b.queuedAt || b.createdAt || '')),
            )[0]
          if (!next) break
          guard += 1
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

  async function createTask(input: any) {
    const actor = input.actor
    const teamId = input.team || input.teamId || null
    const team = teamId ? store.getTeam(teamId) : null
    if (teamId && !team) return { ok: false, error: `unknown team ${teamId}` }
    if (teamId && !allows(actor, { teamId, project: team.project })) return denyOwner({ teamId })
    if (team && team.enabled === false) return { ok: false, error: `team ${teamId} is disabled` }

    if (!team && actor) {
      const roster = rosterFor(actor)
      if (roster.length) {
        return {
          ok: false,
          code: 'team-required',
          error: '你名下有团队，请先看成员职责再明确指定 team 和 role（插件不做关键词路由）',
          roster,
        }
      }
    }
    let role: string | null = null
    let member: any = null
    if (team) {
      const picked = pickMember({ actor, team, role: input.role, wantMode: input.mode })
      if (!picked.ok) return picked
      member = picked.member
      role = member.role
    }
    const fromDispatcher = String(input.source || '') === 'dispatch_create_task'
    const origin = input.sourceSessionId || actor
    if (fromDispatcher && origin && !core.wake.lastUserMessage(origin) && core.wake.onlySetupSinceBriefing(origin)) {
      return {
        ok: false,
        code: 'no-user-task',
        message: '还没有用户提出的具体任务，请先等用户说明要做什么，不要自行发明任务并派单。',
      }
    }
    const risky = core.teams.riskGate({ actor, op: 'create', input })
    if (risky) return risky

    const depNorm = normalizeDependsOn(input.dependsOn)
    if (!depNorm.ok) return { ok: false, code: 'bad-depends-on', error: depNorm.error }
    const dependsOn = depNorm.dependsOn
    const allTasksById = new Map<string, any>(store.listTasks().map((t: any) => [t.id, t]))
    for (const depId of dependsOn) {
      const up = allTasksById.get(depId)
      if (!up) return { ok: false, code: 'unknown-dep', error: `unknown upstream task ${depId}` }
      if (actor && !allows(actor, taskSubject(up))) return denyOwner({ taskId: depId })
    }
    const id = `task-${randomUUID()}`
    if (dependsOn.length) {
      const cyc = detectCycle(id, dependsOn, allTasksById)
      if (cyc.hasCycle) {
        return { ok: false, code: 'dep-cycle', error: `dependency cycle detected: ${cyc.cycle?.join(' -> ')}` }
      }
    }
    const depEval = evaluateDependencies(dependsOn, allTasksById)
    if (depEval.state === 'failed') {
      return {
        ok: false,
        code: 'dep-failed',
        error: `上游前置任务已失败或取消：${depEval.failed.map((f) => `${f.taskId}(${f.status})`).join('、')}`,
        failedDeps: depEval.failed,
      }
    }
    const text = input.prompt || input.goal
    const parentSessionId = input.sourceSessionId || actor || null
    const wd = resolveWorkdir({
      cwd: input.cwd,
      team,
      member,
      taskId: id,
      allowWorktreeCwd: input.extra?.verifyWorktreeCwd,
    })
    if (!wd.ok) return wd
    const workdir = wd.cwd
    const nb: any = normalizeBrief(input.brief, { cwd: workdir })
    if (!nb.ok) return { ok: false, code: 'bad-brief', error: nb.error }
    let verifyPlan: any
    const verifyNotes: string[] = []
    if (input.verify === false || input.verify === 'false') verifyPlan = { skip: true }
    if (input.verifyWith && team && input.extra?.kind !== 'verify') {
      const vt = store.getTeam(input.verifyTeam || team.id)
      if (!vt) return { ok: false, code: 'bad-verifier', error: `unknown team ${input.verifyTeam}` }
      if (actor && !allows(actor, { teamId: vt.id, project: vt.project })) return denyOwner({ teamId: vt.id })
      const chk = core.verify.checkVerifier({ teamId: team.id, role, cwd: workdir }, vt, String(input.verifyWith))
      if (!chk.ok) return { ...chk, code: chk.code || 'bad-verifier' }
      verifyPlan = { role: chk.member.role, teamId: vt.id }
    }
    if (verifyPlan?.skip && team && normalizeVerifyPolicy(team.verify)?.policy === 'auto') {
      verifyNotes.push('用户把这个小队设为自动验收（auto），verify:false 不生效，完成后仍会交给验收成员。')
    }
    const dispatcherId0 = identityOf(actor || parentSessionId, { ensure: true, sessionId: parentSessionId || actor })
    const budgetCheck = core.budget?.checkDispatcherBudget(dispatcherId0)
    if (budgetCheck && !budgetCheck.ok) {
      return {
        ok: false,
        code: 'token-budget-exceeded',
        error: budgetCheck.error,
        used: budgetCheck.used,
        limit: budgetCheck.limit,
      }
    }
    const dagMeta = {
      ...(dependsOn.length ? { dependsOn } : {}),
      ...(input.workflowId ? { workflowId: String(input.workflowId) } : {}),
      ...(input.stepKey ? { stepKey: String(input.stepKey) } : {}),
      ...(input.stage ? { stage: String(input.stage) } : {}),
      ...(input.worktree !== undefined ? { worktreeRequested: Boolean(input.worktree) } : {}),
    }
    const warn0 = {
      ...(nb.warnings.length ? { briefWarnings: nb.warnings } : {}),
      ...(verifyNotes.length ? { verifyNotes } : {}),
    }
    if (depEval.state === 'waiting') {
      const mode0 = member ? memberMode(team, member) : 'resident'
      const blockedTask = store.upsertTask({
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
        workerMode: mode0,
        memberMode: normalizeMode(member?.mode),
        writeGlobs: normalizeGlobs(member?.writeGlobs),
        backend: 'session',
        source: input.source || 'dispatch_create_task',
        reassignChain: [],
        status: 'blocked',
        blockedBy: depEval.pending,
        workerSessionId: null,
        executionId: null,
        lastSummary: `等待前置任务完成：${depEval.pending.slice(0, 4).join('、')}`,
        needsTakeover: false,
        createdAt: new Date().toISOString(),
        ...(nb.brief ? { brief: nb.brief } : {}),
        ...(verifyPlan ? { verifyPlan } : {}),
        ...dagMeta,
        ...(input.extra && typeof input.extra === 'object' ? input.extra : {}),
      })
      notify?.({ type: 'task', kind: 'blocked', task: blockedTask, teamId: blockedTask.teamId })
      taskEdge(
        blockedTask,
        actor ? 'dispatcher' : 'user',
        memberNode(blockedTask.teamId, blockedTask.role),
        'dep-wait',
        `等待依赖：${short(blockedTask.goal, 30)}`,
      )
      return { ok: true, task: blockedTask, blocked: true, waitingOn: depEval.pending, ...warn0 }
    }
    const handoffs =
      dependsOn.length && depEval.ready.length
        ? depEval.ready.map((up) => extractHandoff(up, changedFilesOf(up)))
        : undefined
    let effectiveWorkdir = workdir
    let worktree: any
    let worktreeFallbackNote: string | null = null
    const wantWorktree =
      input.extra?.kind !== 'verify' &&
      normalizeMode(member?.mode) !== 'readonly' &&
      (input.worktree === true ||
        (input.worktree !== false && Boolean(team?.worktreeIsolation || config.worktreeIsolation)))
    if (wantWorktree) {
      const wtRes = await createTaskWorktree({
        repoDir: workdir,
        worktreesRoot: join(store.dataDir, 'worktrees'),
        taskId: id,
      })
      if (wtRes.ok) {
        worktree = wtRes.worktree
        effectiveWorkdir = wtRes.worktree.cwd || wtRes.worktree.path
      } else {
        const wtErr = 'error' in wtRes ? wtRes.error : 'unknown'
        trace({
          hook: 'worktree:fallback',
          taskId: id,
          cwd: workdir,
          error: wtErr,
        })
        worktreeFallbackNote = `worktree 隔离未能启用（${wtErr}），已回退到共享工作区运行。`
      }
    }
    const briefWarnings = [
      ...nb.warnings,
      ...(worktreeFallbackNote ? [worktreeFallbackNote] : []),
      ...briefOverlapWarnings(nb.brief, { cwd: effectiveWorkdir, exceptTaskId: id, dispatcherId: dispatcherId0 }),
    ]
    const overlapHits = projectOverlapWarnings({ cwd: effectiveWorkdir, dispatcherId: dispatcherId0, exceptTaskId: id })
    if (overlapHits.length) {
      briefWarnings.push(
        `另一个调度员在同一项目路径下有进行中的任务（${overlapHits
          .slice(0, 3)
          .map((h) => h.taskId)
          .join('、')}）；不拦截，可以继续，但两边可能改同一处。`,
      )
    }
    const capHit = team && role ? atCapacitySync({ team, role, member }) : { hit: false }
    const mode =
      worktree || input.extra?.verifyWorktreeCwd ? 'ephemeral' : member ? memberMode(team, member) : 'resident'
    const base = {
      id,
      goal: input.goal,
      prompt: text,
      teamId: team?.id || null,
      role: role || null,
      provider: input.provider || member?.provider || null,
      model: input.model || member?.model || null,
      workerPreset: input.workerPreset || member?.preset || WORKER_PRESET,
      cwd: effectiveWorkdir,
      ...(worktree ? { worktree } : {}),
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
      ...dagMeta,
      ...(handoffs?.length ? { handoffs } : {}),
      ...(input.extra && typeof input.extra === 'object' ? input.extra : {}),
    }
    if (handoffs?.length) {
      for (const up of depEval.ready) {
        const upFiles = changedFilesOf(up)
        taskEdge(
          base,
          memberNode(up.teamId, up.role),
          memberNode(base.teamId, base.role),
          'handoff',
          `交接 ${up.stepKey || up.role || up.id}${upFiles.length ? ` (${upFiles.length}文件)` : ''}`,
        )
      }
    }
    const warn = {
      ...(briefWarnings.length ? { briefWarnings } : {}),
      ...(verifyNotes.length ? { verifyNotes } : {}),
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
      if (task.kind !== 'verify') {
        taskEdge(
          task,
          actor ? 'dispatcher' : 'user',
          memberNode(task.teamId, task.role),
          'dispatch',
          `排队：${short(task.goal, 34)}`,
        )
      }
      noteProjectOverlap(task, overlapHits)
      return { ok: true, task, queued: true, ...warn }
    }

    store.upsertTask({ ...base, status: 'starting', workerSessionId: null, executionId: null, lastSummary: 'starting' })
    let started: any
    try {
      started = await launchExecution({
        task: base,
        team,
        member,
        actor: parentSessionId,
        prompt: text,
        workdir: effectiveWorkdir,
        provider: base.provider,
        model: base.model,
        workerPreset: base.workerPreset,
      })
    } catch (error) {
      const cur = store.getTask(base.id)
      if (cur && cur.status === 'starting') {
        store.upsertTask({
          ...cur,
          status: 'failed',
          finishedAt: new Date().toISOString(),
          lastSummary: `launch failed: ${String(error).slice(0, 160)}`,
        })
      }
      if (team?.id && role) drainQueue(team.id, role).catch(() => null)
      throw error
    }
    const latest = store.getTask(base.id)
    if (latest && latest.status === 'cancelled') {
      if (started.sessionId) {
        workers
          .dispose(started.sessionId, { mode: started.mode || mode, reason: 'cancelled-during-launch' })
          .catch(() => null)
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
      lastSummary: started.reused
        ? 'started (reused resident session)'
        : started.fallbackReason
          ? `started via session fallback: ${started.fallbackReason}`
          : null,
    })
    notify?.({
      type: 'task',
      kind: 'created',
      task,
      teamId: task.teamId,
      sessionId: task.workerSessionId,
      backend: task.backend,
    })
    if (task.kind !== 'verify') {
      taskEdge(
        task,
        actor ? 'dispatcher' : 'user',
        memberNode(task.teamId, task.role),
        'dispatch',
        short(task.goal, 40),
      )
    }
    noteProjectOverlap(task, overlapHits)
    return { ok: true, task, created: started.created, reused: Boolean(started.reused), backend: task.backend, ...warn }
  }

  async function listTasks({ actor }: { actor?: any } = {}) {
    const items = store.listTasks()
    const live: any[] = []
    let sessions: Map<string, any>
    try {
      sessions = new Map(
        ((await ctx.sessionController.list({}, new AbortController().signal)).items || []).map((x: any) => [
          x.sessionId,
          x,
        ]),
      )
    } catch {
      sessions = new Map()
    }
    for (const raw of items) {
      const task = applyTakeoverIfNeeded(raw)
      if (actor && !allows(actor, taskSubject(task))) continue
      const summary = task.workerSessionId ? sessions.get(task.workerSessionId) || null : null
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

  async function taskStatus(
    taskId: string,
    { actor, sessionId }: { actor?: any; sessionId?: string } = {},
  ): Promise<any> {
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
    return {
      ok: true,
      task,
      session: summary,
      recentEvents: events,
      backendStatus,
      memoryText: task.memoryText || null,
    }
  }

  async function sendNote(
    taskId: string,
    note: string,
    { actor, sessionId }: { actor?: any; sessionId?: string } = {},
  ) {
    if (!note?.trim()) return { ok: false, error: 'note is required' }
    let task = taskId ? store.getTask(taskId) : null
    let target = sessionId || task?.workerSessionId || task?.executionId
    if (sessionId && !task) {
      const subject = await resolveSessionSubject(sessionId)
      if (actor && !allows(actor, subject)) return denyOwner({ sessionId })
      task = subject.task
      target = sessionId
    } else {
      if (!task?.workerSessionId && !task?.executionId && !target) {
        return { ok: false, error: `unknown or unassigned task ${taskId}` }
      }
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
      ? store.upsertTask({
          ...task,
          lastSummary: `note: ${note.slice(0, 200)}`,
          status: task.status === 'queued' ? 'queued' : 'running',
        })
      : null
    notify?.({
      type: 'task',
      kind: 'note',
      task: next,
      note,
      sessionId: target,
      teamId: task?.teamId,
      backend: handle.backend,
    })
    if (next) taskEdge(next, actor ? 'dispatcher' : 'user', memberNode(next.teamId, next.role), 'note', '插话')
    return { ok: true, task: next, sessionId: target, via: sent?.via }
  }

  async function awaitStopped(sessionId: string, capMs = 1500) {
    const t0 = Date.now()
    while (Date.now() - t0 < capMs) {
      let agent: any = null
      try {
        agent = ctx.agents?.get?.(sessionId)
      } catch {
        /* gone */
      }
      if (!agent || agent.status === 'idle') return { confirmed: true, waitedMs: Date.now() - t0 }
      await new Promise((r) => setTimeout(r, 40))
    }
    return { confirmed: false, waitedMs: Date.now() - t0 }
  }

  const settleMs = () => Number(config.snapshotSettleMs ?? 100)

  function previousMemberInfo(task: any, fin: any) {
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

  async function cancelTask(
    taskId: string,
    reason?: string,
    { actor, sessionId, by }: { actor?: any; sessionId?: string; by?: string } = {},
  ) {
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
    if (task?.kind === 'verify' && ['succeeded', 'failed', 'cancelled', 'superseded'].includes(task.status)) {
      return {
        ok: false,
        code: 'already-finished',
        error: `任务 ${task.id} 已经结束（${task.status}），无需取消`,
        task,
      }
    }
    let stopInfo: any = null
    markEnded(task?.workerSessionId || task?.executionId || target)
    if (task && (task.workerSessionId || task.executionId)) {
      const cancelled = await workers.cancel(handleOf(task), { reason })
      if (cancelled?.ok === false && task.status !== 'queued' && task.status !== 'needs-takeover') {
        return { ok: false, error: cancelled.error || 'cancel failed' }
      }
      stopInfo = await awaitStopped(task.workerSessionId || task.executionId)
      if (task.workerMode === 'ephemeral') {
        await workers
          .dispose(task.workerSessionId || task.executionId, { mode: 'ephemeral', reason: reason || 'cancelled' })
          .catch(() => null)
      }
    } else if (target) {
      try {
        ctx.sessionController.cancel({ sessionId: target })
      } catch (error) {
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
      ? store.upsertTask({
          ...(store.getTask(task.id) || task),
          status: 'cancelled',
          needsTakeover: false,
          lastSummary: reason || 'cancelled',
          workerSessionId: task.workerSessionId,
          monitor: undefined,
        })
      : null
    notify?.({ type: 'task', kind: 'cancelled', task: next, sessionId: target, teamId })
    if (next && by !== 'plugin') {
      taskEdge(
        next,
        by === 'user' || !actor ? 'user' : 'dispatcher',
        memberNode(next.teamId, next.role),
        'cancel',
        short(reason || '取消', 40),
      )
    }
    if (next) await core.verify.cascadeVerifyCancel(next, reason)
    if (next) await unlockDependents(next.id).catch(() => null)
    if (teamId && role) await drainQueue(teamId, role)
    const changedCount = fin?.row ? fin.row.added.length + fin.row.modified.length + fin.row.deleted.length : 0
    return {
      ok: true,
      task: next,
      sessionId: target,
      stopConfirmed: stopInfo?.confirmed ?? null,
      changesLine: fin?.row?.line || null,
      memberReportLine:
        (fin?.row && reportLine(reportForSession(store.getTask(task.id) || task, fin.row.sessionId))) || null,
      changes: changedCount ? fin!.row.line : null,
      ...(changedCount
        ? { dispatcherNote: `该成员停止前已实际改动：${fin!.row.line}；没有回滚，向用户汇报时如实说明。` }
        : {}),
    }
  }

  function contextSummary(task: any, previous: string | null, events: any[], { note, goal, member }: any = {}) {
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
    ]
      .filter(Boolean)
      .join('\n')
  }

  async function reassignTask(input: any) {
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
      // user on the board is not limited by ownership
    } else if (crossTeam) {
      if (
        !allows(actor, { teamId: task.teamId, task }) ||
        !allows(actor, { teamId: targetTeamId, project: targetTeam?.project })
      ) {
        return denyOwner({
          from: task.teamId,
          to: targetTeamId,
          reason: 'cross-team reassign requires owning both teams',
        })
      }
    } else if (targetTeamId && !allows(actor, { teamId: targetTeamId, project: targetTeam?.project, task })) {
      return denyOwner({ teamId: targetTeamId })
    }

    let role = input.role || (!crossTeam ? task.role : null) || null
    let member: any = null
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
    const riskyRe = core.teams.riskGate({ actor, op: 'reassign', input: { ...input, goal: input.goal || input.note } })
    if (riskyRe) return riskyRe
    if (task.kind !== 'verify' && task.verification?.status) {
      const vt = task.verification.current ? store.getTask(task.verification.current) : null
      if (vt && ['running', 'queued', 'needs-takeover'].includes(vt.status)) {
        await cancelTask(vt.id, '写手任务被改派，旧的验收作废', { by: 'plugin' })
      }
      const t1 = store.getTask(task.id) || task
      store.upsertTask({
        ...t1,
        verification: null,
        verifications: [
          ...(t1.verifications || []),
          {
            ...t1.verification,
            status: t1.verification?.status === 'passed' ? 'passed' : 'cancelled',
            reason: 'reassigned',
          },
        ].slice(-5),
      })
    }
    const newGoal = String(input.goal || input.note || task.goal || '').trim() || task.goal
    const keepWriterWt =
      task.worktree?.status === 'active' &&
      task.kind !== 'verify' &&
      normalizeMode(member?.mode) !== 'readonly' &&
      !input.cwd &&
      existsSync(task.worktree.cwd || task.worktree.path)
    const keepVerifyWt =
      task.kind === 'verify' && task.verifyWorktreeCwd && !input.cwd && existsSync(task.verifyWorktreeCwd)
    const preservedWtCwd = keepWriterWt
      ? task.worktree.cwd || task.worktree.path
      : keepVerifyWt
        ? task.verifyWorktreeCwd
        : undefined
    const wd = resolveWorkdir({
      cwd: preservedWtCwd || input.cwd,
      team: targetTeam,
      member,
      taskId: task.id,
      current: task,
      allowWorktreeCwd: preservedWtCwd,
    })
    if (!wd.ok) return wd
    const nbr: any = normalizeBrief(input.brief, { cwd: wd.cwd })
    if (!nbr.ok) return { ok: false, code: 'bad-brief', error: nbr.error }
    const nextBrief = nbr.brief || task.brief || null

    const previous = task.workerSessionId || task.executionId
    const previousBackend = task.backend || 'session'
    const events = previous ? recentEvents(ctx, previous, 12) : []
    let context = contextSummary(task, previous, events, { note: input.note, goal: newGoal, member })
    let oldFin: any = null
    let stopInfo: any = null
    if (previous) {
      markEnded(previous)
      await workers.cancel(handleOf(task), { reason: input.note || 'reassign' }).catch(() => null)
      stopInfo = await awaitStopped(previous)
      oldFin = await finishSegment(task.id, 'reassign', { settleMs: settleMs() })
      if (task.workerMode === 'ephemeral') {
        await workers.dispose(previous, { mode: 'ephemeral', reason: input.note || 'reassign' }).catch(() => null)
      }
      const prevInfo = previousMemberInfo(task, oldFin)
      if (prevInfo?.changedFiles.length) {
        context += `\n原成员停止前已经改动了这些文件（插件没有回滚）：${prevInfo.changedFiles.slice(0, 12).join('、')}。先看清它们的现状再继续；是否要还原由用户决定，不要擅自回滚。`
      }
    }

    const workdir = wd.cwd
    const prevTeamId = task.teamId
    const prevRole = task.role
    const parentSessionId = actor || task.sourceSessionId
    const dispatcherId = identityOf(actor || parentSessionId, { ensure: true, sessionId: parentSessionId || actor })
    const capHit = targetTeam && role ? await atCapacity({ team: targetTeam, role, member }) : { hit: false }
    const nextMode = preservedWtCwd ? 'ephemeral' : member ? memberMode(targetTeam, member) : 'resident'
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
        changes: oldFin?.row
          ? { added: oldFin.row.added, modified: oldFin.row.modified, deleted: oldFin.row.deleted }
          : null,
        ...(task.brief ? { brief: task.brief } : {}),
        ...(oldFin?.row?.briefCheck ? { briefCheck: oldFin.row.briefCheck } : {}),
      },
    ]

    let next: any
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
      notify?.({
        type: 'task',
        kind: 'reassigned',
        task: next,
        teamId: next.teamId,
        sessionId: next.workerSessionId,
        backend: next.backend,
      })
    }
    if (prevTeamId && prevRole) await drainQueue(prevTeamId, prevRole)
    taskEdge(
      next,
      input.by === 'user' || !actor ? 'user' : 'dispatcher',
      memberNode(next.teamId, next.role),
      'reassign',
      `改派自 ${prevRole || '—'}`,
    )
    const previousMember = previousMemberInfo(next, oldFin)
    return {
      ok: true,
      task: next,
      previousSessionId: previous,
      previousBackend,
      previousMember,
      stopConfirmed: stopInfo?.confirmed ?? null,
      ...(previousMember?.changedFiles?.length
        ? {
            dispatcherNote: `原成员在被停止前已实际改动 ${previousMember.changedFiles.slice(0, 6).join('、')}${previousMember.hasReport ? '' : '（无成员汇报）'}，没有回滚；向用户汇报时必须如实说明，不要说“没有改动代码”。`,
          }
        : {}),
    }
  }

  async function takeoverTask({ actor, taskId, note }: { actor?: any; taskId: string; note?: string }) {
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

  function onDispatcherUnavailable(sessionId: string, reason = 'offline') {
    const id = String(sessionId || '')
    if (!id) return { ok: false, error: 'sessionId required' }
    store.markUnavailable(id, reason)
    const updated: any[] = []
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

  const reportBrief = (task: any) => reportLine(task?.report)

  async function pushMilestone(task: any, text: string, kind: string) {
    const terminal = new Set(['cancelled', 'superseded', 'needs-takeover'])
    const status = terminal.has(task.status)
      ? task.status
      : kind === 'failed'
        ? 'failed'
        : kind === 'completed'
          ? 'succeeded'
          : task.status
    const finishing = (kind === 'completed' || kind === 'failed') && !terminal.has(task.status)
    const result = finishing && task.workerSessionId ? core.wake.finalTextOf(task.workerSessionId) : ''
    const next = store.upsertTask({
      ...task,
      lastSummary: text,
      status,
      ...(finishing
        ? { result: result || task.result || null, finishedAt: new Date().toISOString(), monitor: undefined }
        : {}),
    })
    notify?.({ type: 'milestone', kind, task: next, text, teamId: next.teamId, sessionId: next.workerSessionId })
    const fin = finishing ? await finishSegment(task.id, 'finish') : null
    if (terminal.has(status) || status === 'succeeded' || status === 'failed') {
      if (
        next.workerMode === 'ephemeral' &&
        (next.workerSessionId || next.executionId) &&
        (status === 'succeeded' || status === 'failed' || terminal.has(status))
      ) {
        await workers
          .dispose(next.workerSessionId || next.executionId, { mode: 'ephemeral', reason: kind })
          .catch(() => null)
      }
      if (next.teamId && next.role) await drainQueue(next.teamId, next.role)
    }
    if (!finishing) return { ok: true, task: next, delivered: false }
    if (next.kind === 'verify') {
      const out = await core.verify.onVerifyFinished(store.getTask(task.id) || next, kind, fin).catch((error: any) => {
        trace({ hook: 'verify:error', taskId: task.id, error: String(error) })
        return null
      })
      return { ok: true, task: store.getTask(task.id) || next, delivered: Boolean(out?.woke), verify: true }
    }
    const plan = await core.verify.afterWriterFinished(store.getTask(task.id) || next, kind).catch((error: any) => {
      trace({ hook: 'verify:plan-error', taskId: task.id, error: String(error) })
      return {}
    })
    if (plan?.suppressWake) return { ok: true, task: store.getTask(task.id) || next, delivered: false, verifying: true }
    const dagStep = await unlockDependents(task.id).catch((error: any) => {
      trace({ hook: 'dag:unlock-error', taskId: task.id, error: String(error) })
      return { unlocked: [] as any[], failed: [] as any[] }
    })
    const dispatcher = dispatcherSessionOfTask(task)
    if (!dispatcher) return { ok: true, task: next, delivered: false }
    const rep = reportBrief(store.getTask(task.id) || next)
    const changed = fin ? [fin.row.line, earlierSegmentsLine(fin.task, fin.row.seg)].filter(Boolean).join('；') : ''
    const rawResult = clipAtBoundary(result || text, 120)
    const resultBit = rawResult ? (/[。．.！？!?]$/.test(rawResult) ? rawResult : `${rawResult}。`) : ''
    const wtBit =
      next.worktree?.status === 'active'
        ? `改动位于隔离分支 ${next.worktree.branch}（主工作区尚未改动），可在看板查看 Diff 后一键合并/导出补丁/丢弃，或用 dispatch_worktree_diff 查看。`
        : ''
    const dagBit = dagStep.unlocked.length
      ? `已自动交接产物并解锁下游任务：${dagStep.unlocked.map((t: any) => `${t.stepKey || t.id}(@${t.role || '—'})`).join('、')}。`
      : dagStep.failed.length
        ? `因本任务未成功，以下下游依赖任务已自动中止：${dagStep.failed.map((t: any) => t.stepKey || t.id).join('、')}。`
        : ''
    const brief = `任务 ${task.id}（${next.role || '—'}）${kind === 'failed' ? '失败' : '完成'}：${resultBit}${rep ? `${rep}。` : ''}${changed ? `${changed}。` : ''}${plan?.line ? plan.line : ''}${wtBit}${dagBit}这是摘要，细节用 dispatch_task_result 查看，不要向用户说被截断。`
    const sent = core.wake.wakeDispatcher(dispatcher, `[dispatch-milestone] ${brief}`, { key: `task:${task.id}` })
    taskEdge(
      next,
      memberNode(next.teamId, next.role),
      'dispatcher',
      kind === 'failed' ? 'failed' : 'done',
      kind === 'failed' ? '失败' : '完成',
    )
    return { ok: true, task: next, delivered: sent.queued, error: sent.error }
  }

  function reportTargetOf(sessionId: string) {
    const sid = String(sessionId || '')
    if (!sid) return null
    if (isEnded(sid)) {
      for (const t of store.listTasks()) {
        const i = (t.reassignChain || []).map((c: any) => c.sessionId).lastIndexOf(sid)
        if (i >= 0 && t.workerSessionId !== sid) return { task: t, index: i }
      }
    }
    const cur = store.findByWorker(sid)
    if (cur) return { task: cur, index: -1 }
    for (const t of store.listTasks()) {
      const i = (t.reassignChain || []).findIndex((c: any) => c.sessionId === sid || c.executionId === sid)
      if (i >= 0) return { task: t, index: i }
    }
    return null
  }

  const lateNoticed = new Set<string>()
  async function lateReportFollowUp(task: any, sid: string, record: any) {
    const row = (task.changes || []).find((c: any) => c.sessionId === sid)
    if (!row) return
    const diff = { added: row.added, modified: row.modified, deleted: row.deleted }
    const cmp = compareWithReport(diff, record)
    const before = { mismatch: row.mismatch, hasReport: row.hasReport }
    const segBrief = (task.reassignChain || []).find((c: any) => c.sessionId === sid)?.brief || task.brief || null
    const bc = segBrief ? checkBrief(segBrief, cmp.actual, record) : null
    const updated = {
      ...row,
      hasReport: true,
      unreported: cmp.unreported,
      reportedUnchanged: cmp.reportedUnchanged,
      mismatch: cmp.mismatch,
      lateReport: true,
      ...(bc?.checked ? { briefCheck: bc } : {}),
      line: [changesLine(cmp), briefCheckLine(bc)].filter(Boolean).join('；'),
    }
    const changes = (store.getTask(task.id)?.changes || []).map((c: any) => (c.seg === row.seg ? updated : c))
    store.upsertTask({ ...store.getTask(task.id), changes })
    const changed =
      cmp.mismatch ||
      (record.outOfScope || []).length > 0 ||
      (!before.hasReport && cmp.actual.length === 0 && (record.filesChanged || []).length > 0)
    if (!changed) return
    const dispatcher = dispatcherSessionOfTask(task)
    if (!dispatcher) return
    const bits = [`${updated.role || '被停成员'}在停止后补交了汇报：${clipAtBoundary(record.summary, 80)}`]
    if (cmp.unreported.length) bits.push(`汇报未提及: ${cmp.unreported.slice(0, 4).join('、')}`)
    if (cmp.reportedUnchanged.length)
      bits.push(`汇报称改了但未发现改动: ${cmp.reportedUnchanged.slice(0, 4).join('、')}`)
    if ((record.outOfScope || []).length) {
      bits.push(
        `自报越界: ${record.outOfScope
          .slice(0, 3)
          .map((x: any) => x.path || x.desc)
          .join('、')}`,
      )
    }
    if (bc?.flagged) bits.push(briefCheckLine(bc))
    bits.push(`以停止时的文件快照为准（实际改动：${cmp.actual.slice(0, 5).join('、') || '无'}）`)
    if (lateNoticed.has(sid)) return
    lateNoticed.add(sid)
    if (lateNoticed.size > 500) lateNoticed.delete(lateNoticed.values().next().value as string)
    await core.wake
      .informDispatcher(
        dispatcher,
        `[dispatch-board] 迟到的成员汇报（任务 ${task.id}）：${bits.join('；')}。只需在合适时用一句话补充给用户，不必重复已说过的内容。`,
        { summary: 'late member report', snapshot: false, wake: true },
      )
      .catch(() => null)
  }

  async function memberReport(args: Record<string, any> = {}) {
    const sid = String(args.sessionId || '')
    const hit = reportTargetOf(sid)
    if (!hit) return { ok: false, code: 'not-a-member', error: '这个会话不是插件托管的成员，没有任务可汇报。' }
    const { task, index } = hit
    // Reject before anything is stored: an over-long summary must not be recorded or change the task.
    const summaryLen = String(args.summary ?? '').trim().length
    if (summaryLen > MEMBER_SUMMARY_MAX_CHARS) {
      return {
        ok: false,
        code: 'summary-too-long',
        error: `summary 现在 ${summaryLen} 字，上限 ${MEMBER_SUMMARY_MAX_CHARS} 字，本次汇报未记录，任务状态不变。请把 summary 精简成一两句话（做了什么、结果如何，含测试结果）后重新调用 member_report；细节放到 unfinished、notes、filesChanged 等字段里。`,
        summaryLength: summaryLen,
        maxChars: MEMBER_SUMMARY_MAX_CHARS,
      }
    }
    const norm: any = normalizeReport(args, { cwd: task.cwd })
    if (!norm.ok) return norm
    const record: Record<string, any> = {
      ...norm.report,
      at: new Date().toISOString(),
      sessionId: sid,
      role: index >= 0 ? task.reassignChain[index].role : task.role,
      dispatcherId: task.dispatcherId || null,
    }
    let next: any
    if (index >= 0) {
      const chain = task.reassignChain.map((c: any, i: number) => (i === index ? { ...c, report: record } : c))
      next = store.upsertTask({ ...store.getTask(task.id), reassignChain: chain })
    } else {
      const t0 = store.getTask(task.id)
      next = store.upsertTask({ ...t0, report: record, reports: [...(t0.reports || []), record].slice(-10) })
    }
    notify?.({ type: 'task', kind: 'report', task: next, teamId: next.teamId, sessionId: sid })
    taskEdge(
      next,
      memberNode(index >= 0 ? task.reassignChain[index].teamId : next.teamId, record.role),
      'dispatcher',
      'report',
      record.verdict ? `验收 ${record.verdict}` : `汇报 ${record.status}`,
    )
    const late = isEnded(sid) || next.status === 'cancelled' || index >= 0
    if (late) await lateReportFollowUp(next, sid, record)
    return { ok: true, taskId: task.id, status: record.status, recorded: true, late }
  }

  async function taskResult(taskId: string, { actor }: { actor?: any } = {}) {
    const task = store.getTask(taskId)
    if (!task) return { ok: false, error: `unknown task ${taskId}` }
    if (actor && !allows(actor, taskSubject(task))) return denyOwner({ taskId })
    const live = task.workerSessionId ? core.wake.finalTextOf(task.workerSessionId) : ''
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
      briefCheck: [...(task.changes || [])].reverse().find((c: any) => c.briefCheck)?.briefCheck || null,
      ...(task.kind === 'verify'
        ? {
            kind: 'verify',
            verifiesTaskId: task.verifiesTaskId,
            round: task.round,
            verdict: task.report?.verdict || null,
            problems: task.report?.problems || [],
          }
        : {}),
      verification: task.verification || null,
      changedFiles: changedFilesOf(task),
      dependsOn: task.dependsOn || [],
      blockedBy: task.blockedBy || [],
      handoffs: task.handoffs || [],
      depFailure: task.depFailure || null,
      workflowId: task.workflowId || null,
      stepKey: task.stepKey || null,
      stage: task.stage || null,
      worktree: task.worktree || null,
      ...(task.worktree?.status === 'active'
        ? { worktreeInspect: await inspectTaskWorktree(task.worktree).catch(() => null) }
        : {}),
      finishedAt: task.finishedAt || null,
    }
  }

  // ---- immediate execution (HTTP or chat), then inform + interrupt ----
  const boardNoticeKeys = new Set<string>()
  async function fastCancel({ taskId, reason, actor, via = 'http', userText }: any) {
    const task = store.getTask(taskId)
    if (!task) return { ok: false, error: `unknown task ${taskId}` }
    const dispatcher = actor && ctx.agents?.get?.(actor) ? actor : dispatcherSessionOfTask(task)
    const act = core.wake.noteUserAction(dispatcher, `用户取消了任务 ${taskId}（${short(task.goal, 30)}）`)
    const res: any = await cancelTask(taskId, reason || `cancelled via ${via}`, { actor, by: 'user' })
    if (!res.ok) {
      core.wake.dropUserAction(dispatcher, act)
      return res
    }
    if (userText) core.wake.recordApplied(dispatcher, `已立即取消任务 ${taskId}（${short(task.goal, 40)}）`)
    const key = `cancel:${taskId}:${task.workerSessionId || task.executionId || ''}`
    if (boardNoticeKeys.has(key)) {
      core.wake.dropUserAction(dispatcher, act)
      return { ...res, executedBy: 'plugin', via, informed: { delivered: false, reason: 'already-notified' } }
    }
    boardNoticeKeys.add(key)
    if (boardNoticeKeys.size > 500) boardNoticeKeys.delete(boardNoticeKeys.values().next().value as string)
    const facts = res.changesLine
      ? `该成员停止前实际改动：${res.changesLine}${res.changes ? '（插件没有回滚），向用户确认时如实说明' : ''}。`
      : ''
    const rep = res.memberReportLine ? `${short(res.memberReportLine, 200)}。` : ''
    const sent = await core.wake.informDispatcher(
      dispatcher,
      `[dispatch-board] 插件已按用户要求（${via}）立即取消任务 ${taskId}（${short(task.goal, 40)}）。已生效，不要再对它派单/改派，只需向用户确认。${facts}${rep}`,
      { interrupt: true, wake: true, summary: 'task cancelled by plugin', action: act },
    )
    return { ...res, executedBy: 'plugin', via, informed: sent }
  }

  async function fastReassign(input: any) {
    const { via = 'http', userText, ...rest } = input
    const task = store.getTask(rest.taskId)
    if (!task) return { ok: false, error: `unknown task ${rest.taskId}` }
    const dispatcher = rest.actor && ctx.agents?.get?.(rest.actor) ? rest.actor : dispatcherSessionOfTask(task)
    const act = core.wake.noteUserAction(dispatcher, `用户改派了任务 ${task.id}（${short(task.goal, 30)}）`)
    const res: any = await reassignTask({ ...rest, by: 'user' })
    if (!res.ok) {
      core.wake.dropUserAction(dispatcher, act)
      return res
    }
    if (userText) {
      core.wake.recordApplied(
        dispatcher,
        `已立即改派任务 ${task.id} 到 ${res.task.teamId || '—'}/${res.task.role || '—'}，新目标：${short(res.task.goal, 60)}`,
      )
    }
    const key = `reassign:${task.id}:${res.previousSessionId || ''}`
    if (boardNoticeKeys.has(key)) {
      core.wake.dropUserAction(dispatcher, act)
      return { ...res, executedBy: 'plugin', via, informed: { delivered: false, reason: 'already-notified' } }
    }
    boardNoticeKeys.add(key)
    if (boardNoticeKeys.size > 500) boardNoticeKeys.delete(boardNoticeKeys.values().next().value as string)
    const pm = res.previousMember
    const facts = pm
      ? `原成员${pm.role || ''}在停止前实际改动：${pm.line}${pm.changedFiles?.length ? '（插件没有回滚），向用户汇报时必须如实包含这一点' : ''}。`
      : ''
    const rep = pm?.report ? `原成员的${short(reportLine(pm.report), 200)}。` : ''
    const sent = await core.wake.informDispatcher(
      dispatcher,
      `[dispatch-board] 插件已按用户要求（${via}）立即改派任务 ${task.id}：${res.task.teamId || '—'}/${res.task.role || '—'}（${res.task.memberMode}），新目标：${short(res.task.goal, 60)}。已生效，不要重复改派。${facts}${rep}`,
      { interrupt: true, wake: true, summary: 'task reassigned by plugin', action: act },
    )
    return { ...res, executedBy: 'plugin', via, informed: sent }
  }

  async function handleChatCommand(sessionId: string, rawText: string) {
    const text = String(rawText || '').trim()
    if (!text) return null
    const owned = ownedTasks(sessionId)
    const active = owned.filter((t: any) => ['running', 'queued', 'needs-takeover'].includes(t.status))
    let m = text.match(/^\/cancel(?:\s+(task-[0-9a-f-]+))?(?:\s+(.*))?$/is)
    if (m) {
      const taskId = m[1] || (active.length === 1 ? active[0].id : null)
      if (!taskId) return { handled: false }
      return {
        handled: true,
        result: await fastCancel({
          taskId,
          reason: (m[2] || '').trim() || 'cancelled via chat',
          actor: sessionId,
          via: 'chat',
          userText: text,
        }),
      }
    }
    m = text.match(/^(?:算了[，,]?\s*)?(?:取消|停止|终止|别做了|停掉)[。.！!\s]*$/)
    if (m && active.length === 1) {
      return {
        handled: true,
        result: await fastCancel({
          taskId: active[0].id,
          reason: 'cancelled via chat',
          actor: sessionId,
          via: 'chat',
          userText: text,
        }),
      }
    }
    m = text.match(/^\/reassign\s+(task-[0-9a-f-]+)((?:\s+(?:team|role|mode)=\S+)*)\s*(?:--\s*(.*))?$/is)
    if (m) {
      const kv = Object.fromEntries([...m[2].matchAll(/(team|role|mode)=(\S+)/g)].map((x) => [x[1], x[2]]))
      const instruction = (m[3] || '').trim()
      return {
        handled: true,
        result: await fastReassign({
          taskId: m[1],
          team: kv.team,
          role: kv.role,
          mode: kv.mode,
          goal: instruction || undefined,
          note: instruction || undefined,
          actor: sessionId,
          via: 'chat',
          userText: text,
        }),
      }
    }
    const slashRes = await executeSlashCommand({
      board: {
        store,
        adapter: core.adapter,
        listTeams: core.teams.listTeams,
        listTasks,
        listApprovals: core.approval.listApprovals,
        decideApproval: core.approval.decideApproval,
        approvalModeOf: core.approval.approvalModeOf,
        setApprovalMode: core.approval.setApprovalMode,
        worktreeStatus,
        dagView,
        budgetSummary: ({ actor }: { actor?: any } = {}) =>
          core.budget?.summary({ dispatcherId: actor ? identityOf(actor) : undefined }),
      },
      adapter: core.adapter,
      sessionId,
      rawText: text,
    })
    if (slashRes) {
      await core.wake.informDispatcher(sessionId, `[dispatch-board]\n${slashRes.text}`, {
        snapshot: false,
        wake: true,
        summary: `/${slashRes.command || 'ensemble'} ${slashRes.subcommand}`,
      })
      return { handled: true, result: slashRes }
    }
    return null
  }

  async function unlockDependents(upstreamTaskId: string): Promise<{ unlocked: any[]; failed: any[] }> {
    const unlocked: any[] = []
    const failed: any[] = []
    const blocked = store
      .listTasks()
      .filter((t: any) => t.status === 'blocked' && Array.isArray(t.dependsOn) && t.dependsOn.includes(upstreamTaskId))
    if (!blocked.length) return { unlocked, failed }
    const tasksById = new Map<string, any>(store.listTasks().map((t: any) => [t.id, t]))

    for (const candidate of blocked) {
      const t = store.getTask(candidate.id)
      if (!t || t.status !== 'blocked') continue
      const ev = evaluateDependencies(t.dependsOn, tasksById)
      if (ev.state === 'failed') {
        const cause = ev.failed[0]
        const next = store.upsertTask({
          ...t,
          status: 'failed',
          blockedBy: [],
          depFailure: cause,
          finishedAt: new Date().toISOString(),
          lastSummary: `前置依赖失败（${cause.taskId}：${cause.reason || cause.status}），任务已自动中止`,
        })
        tasksById.set(next.id, next)
        failed.push(next)
        notify?.({ type: 'task', kind: 'dep-failed', task: next, teamId: next.teamId })
        taskEdge(
          next,
          cause.role ? memberNode(t.teamId, cause.role) : 'dispatcher',
          memberNode(next.teamId, next.role),
          'dep-failed',
          `依赖失败：${short(cause.taskId, 20)}`,
        )
        const sub = await unlockDependents(next.id)
        unlocked.push(...sub.unlocked)
        failed.push(...sub.failed)
        continue
      }
      if (ev.state === 'waiting') {
        const next = store.upsertTask({
          ...t,
          blockedBy: ev.pending,
          lastSummary: `等待前置任务完成：${ev.pending.slice(0, 4).join('、')}`,
        })
        tasksById.set(next.id, next)
        notify?.({ type: 'task', kind: 'blocked-update', task: next, teamId: next.teamId })
        continue
      }

      // All dependencies ready -> extract artifacts, optionally create fresh worktree, unlock & schedule!
      const handoffs = ev.ready.map((up) => extractHandoff(up, changedFilesOf(up)))
      const team = t.teamId ? store.getTeam(t.teamId) : null
      const member = team ? memberOf(team, t.role) : null
      let workdir = t.cwd
      let worktree = t.worktree
      let workerMode = t.workerMode
      const wantWorktree =
        !worktree &&
        t.kind !== 'verify' &&
        normalizeMode(member?.mode) !== 'readonly' &&
        (t.worktreeRequested === true ||
          (t.worktreeRequested !== false && Boolean(team?.worktreeIsolation || config.worktreeIsolation)))
      if (wantWorktree && workdir) {
        const wtRes = await createTaskWorktree({
          repoDir: workdir,
          worktreesRoot: join(store.dataDir, 'worktrees'),
          taskId: t.id,
        })
        if (wtRes.ok) {
          worktree = wtRes.worktree
          workdir = wtRes.worktree.cwd || wtRes.worktree.path
          workerMode = 'ephemeral'
        }
      }
      const readyTask = store.upsertTask({
        ...t,
        status: 'queued',
        blockedBy: [],
        handoffs,
        cwd: workdir,
        ...(worktree ? { worktree } : {}),
        workerMode,
        unlockedAt: new Date().toISOString(),
        queuedAt: new Date().toISOString(),
        lastSummary: '前置任务已完成，已交接产物并进入执行队列',
      })
      tasksById.set(readyTask.id, readyTask)
      unlocked.push(readyTask)
      for (const up of ev.ready) {
        const upFiles = changedFilesOf(up)
        taskEdge(
          readyTask,
          memberNode(up.teamId, up.role),
          memberNode(readyTask.teamId, readyTask.role),
          'handoff',
          `交接 ${up.stepKey || up.role || up.id}${upFiles.length ? ` (${upFiles.length}文件)` : ''}`,
        )
      }
      notify?.({ type: 'task', kind: 'unlocked', task: readyTask, teamId: readyTask.teamId })
      if (readyTask.teamId && readyTask.role) {
        await drainQueue(readyTask.teamId, readyTask.role).catch((error: any) => {
          trace({ hook: 'dag:drain-error', taskId: readyTask.id, error: String(error) })
        })
      } else {
        await startQueuedTask(readyTask).catch((error: any) => {
          trace({ hook: 'dag:start-error', taskId: readyTask.id, error: String(error) })
        })
      }
    }
    return { unlocked, failed }
  }

  async function createWorkflow(input: any = {}) {
    const actor = input.actor
    const existingIds = new Set<string>(store.listTasks().map((t: any) => t.id))
    const spec = validateWorkflowSpec(input.steps, existingIds)
    if (!spec.ok) return spec

    for (const step of spec.steps) {
      const tid = step.team || step.teamId || input.team || input.teamId || null
      if (tid) {
        const team = store.getTeam(tid)
        if (!team) return { ok: false, code: 'bad-workflow', error: `step "${step.key}": unknown team ${tid}` }
        if (actor && !allows(actor, { teamId: tid, project: team.project })) return denyOwner({ teamId: tid })
        if (team.enabled === false) {
          return { ok: false, code: 'bad-workflow', error: `step "${step.key}": team ${tid} is disabled` }
        }
        const picked = pickMember({ actor, team, role: step.role, wantMode: step.mode })
        if (!picked.ok) return { ...picked, stepKey: step.key }
      }
      for (const dep of step.dependsOn) {
        if (existingIds.has(dep)) {
          const up = store.getTask(dep)
          if (actor && up && !allows(actor, taskSubject(up))) return denyOwner({ taskId: dep })
        }
      }
    }

    const workflowId = String(input.workflowId || `wf-${randomUUID().slice(0, 8)}`)
    const keyToTaskId = new Map<string, string>()
    const tasks: any[] = []
    const started: string[] = []
    const blocked: string[] = []
    for (const step of spec.steps) {
      const resolvedDeps = step.dependsOn.map((d) => keyToTaskId.get(d) || d)
      const res: any = await createTask({
        actor,
        sourceSessionId: input.sourceSessionId || actor,
        source: input.source || 'dispatch_create_workflow',
        goal: step.goal,
        prompt: step.prompt,
        team: step.team || step.teamId || input.team || input.teamId,
        role: step.role,
        mode: step.mode,
        workerPreset: step.workerPreset,
        provider: step.provider,
        model: step.model,
        brief: step.brief,
        verifyWith: step.verifyWith,
        verifyTeam: step.verifyTeam,
        verify: step.verify,
        worktree: step.worktree !== undefined ? step.worktree : input.worktree,
        dependsOn: resolvedDeps,
        workflowId,
        stepKey: step.key,
        stage: step.stage,
      })
      if (!res.ok) {
        return {
          ...res,
          workflowId,
          failedStep: step.key,
          createdTasks: tasks,
          keyToTaskId: Object.fromEntries(keyToTaskId),
        }
      }
      keyToTaskId.set(step.key, res.task.id)
      tasks.push(res.task)
      if (res.blocked) blocked.push(res.task.id)
      else started.push(res.task.id)
    }

    const layout = computeDagLayout(tasks)
    return {
      ok: true,
      workflowId,
      name: String(input.name || workflowId),
      tasks,
      keyToTaskId: Object.fromEntries(keyToTaskId),
      started,
      blocked,
      waves: layout.waves.map((w, i) => ({
        wave: i,
        steps: w.map((n) => ({ id: n.id, key: n.stepKey, role: n.role, stage: n.stage, status: n.status })),
      })),
    }
  }

  function dagView({ actor, workflowId }: { actor?: any; workflowId?: string } = {}) {
    const all = actor ? ownedTasks(actor) : store.listTasks()
    const scoped = workflowId ? all.filter((t: any) => t.workflowId === workflowId) : all
    return {
      ok: true,
      ...(workflowId ? { workflowId } : {}),
      ...computeDagLayout(scoped),
    }
  }

  async function startDispatcher({
    sessionId,
    cwd,
    goal,
  }: {
    sessionId?: string | null
    cwd?: string | null
    goal?: string | null
  } = {}) {
    return startDispatcherSess({ adapter: core.adapter, store, sessionId, cwd, goal })
  }

  const USER_MERGE_ASK_RE = /(合并|合入|合进|并入|merge|squash)/i
  const USER_DISCARD_ASK_RE = /(丢弃|放弃|删掉|移除分支|清理分支|discard|drop)/i

  async function worktreeStatus(
    taskId: string,
    { actor, includeDiff = false }: { actor?: any; includeDiff?: boolean } = {},
  ) {
    const task = store.getTask(taskId)
    if (!task) return { ok: false, error: `unknown task ${taskId}` }
    if (actor && !allows(actor, taskSubject(task))) return denyOwner({ taskId })
    if (!task.worktree) return { ok: false, code: 'no-worktree', error: `任务 ${taskId} 未启用 worktree 隔离` }
    if (task.worktree.status !== 'active') {
      return {
        ok: true,
        taskId: task.id,
        role: task.role,
        goal: task.goal,
        active: false,
        worktree: task.worktree,
        verification: task.verification || null,
        files: [],
        dirtyFiles: [],
        diffStat: '',
        commits: [],
        hasChanges: false,
        mergeable: false,
        conflicts: [],
        mainDirty: false,
        diff: '',
      }
    }
    const info = await inspectTaskWorktree(task.worktree, { includeDiff: Boolean(includeDiff) })
    return {
      ...info,
      taskId: task.id,
      role: task.role,
      goal: task.goal,
      active: true,
      verification: task.verification || null,
    }
  }

  async function exportTaskWorktreePatch(taskId: string, { actor, title }: { actor?: any; title?: string } = {}) {
    const task = store.getTask(taskId)
    if (!task) return { ok: false, error: `unknown task ${taskId}` }
    if (actor && !allows(actor, taskSubject(task))) return denyOwner({ taskId })
    if (!task.worktree) return { ok: false, code: 'no-worktree', error: `任务 ${taskId} 未启用 worktree 隔离` }
    if (task.worktree.status !== 'active') {
      return {
        ok: false,
        code: 'worktree-not-active',
        error: `任务 ${taskId} 的 worktree 状态为 ${task.worktree.status}，无法导出补丁`,
      }
    }
    const res = await exportWorktreePatch(task.worktree, {
      patchesDir: join(store.dataDir, 'patches'),
      taskId: task.id,
      title: title || task.goal,
      summary: task.report?.summary || task.lastSummary || '',
    })
    if (!res.ok) return res
    const next = store.upsertTask({
      ...task,
      worktree: { ...task.worktree, patchFile: res.patchFile },
    })
    taskEdge(
      next,
      actor ? 'dispatcher' : 'user',
      memberNode(next.teamId, next.role),
      'worktree-patch',
      `补丁 ${task.worktree.branch}`,
    )
    notify?.({ type: 'task', kind: 'worktree-patch', task: next, teamId: next.teamId })
    return { ok: true, task: next, ...res }
  }

  async function mergeTaskWorktree(
    taskId: string,
    {
      actor,
      commitMessage,
      strategy = 'merge',
      allowDirtyMain = false,
      confirmed = false,
      reason,
    }: {
      actor?: any
      commitMessage?: string
      strategy?: 'merge' | 'squash'
      allowDirtyMain?: boolean
      confirmed?: boolean
      reason?: string
    } = {},
  ) {
    const task = store.getTask(taskId)
    if (!task) return { ok: false, error: `unknown task ${taskId}` }
    if (actor && !allows(actor, taskSubject(task))) return denyOwner({ taskId })
    if (!task.worktree) return { ok: false, code: 'no-worktree', error: `任务 ${taskId} 未启用 worktree 隔离` }
    if (task.worktree.status !== 'active') {
      return {
        ok: false,
        code: 'worktree-not-active',
        error: `任务 ${taskId} 的 worktree 状态为 ${task.worktree.status}，无法重复合并`,
      }
    }
    const cleanStrategy: 'merge' | 'squash' = strategy === 'squash' ? 'squash' : 'merge'
    if (actor && !confirmed) {
      const mode = core.approval.approvalModeOf(actor)
      const lastMsg = core.wake.lastUserMessage(actor)?.text || ''
      const userAsked = USER_MERGE_ASK_RE.test(lastMsg)
      if (mode !== 'auto' && !userAsked) {
        const inspect = await inspectTaskWorktree(task.worktree).catch(() => null)
        return core.teams.requestWorktreeAction({
          actor,
          op: 'merge',
          task,
          strategy: cleanStrategy,
          commitMessage: commitMessage || `ensemble: ${task.goal || task.id}`,
          reason,
          inspect,
        })
      }
    }
    const res = await mergeWt(task.worktree, {
      commitMessage: commitMessage || `ensemble: ${task.goal || task.id}`,
      strategy: cleanStrategy,
      allowDirtyMain: Boolean(allowDirtyMain),
    })
    if (!res.ok) return res
    const next = store.upsertTask({
      ...task,
      worktree: {
        ...task.worktree,
        status: 'merged',
        mergedAt: new Date().toISOString(),
        mergeCommit: res.mergeCommit,
        mergeStrategy: res.strategy || cleanStrategy,
      },
    })
    taskEdge(
      next,
      actor ? 'dispatcher' : 'user',
      memberNode(next.teamId, next.role),
      'worktree-merge',
      `合并 ${task.worktree.branch}`,
    )
    if (actor) {
      store.addAudit({
        dispatcherId: identityOf(actor, { ensure: true, sessionId: actor }),
        actor,
        action: 'worktree_merge',
        summary: `合并隔离分支 ${task.worktree.branch}（${cleanStrategy}，${res.files?.length || 0} 个文件）`,
        detail: {
          taskId: task.id,
          branch: task.worktree.branch,
          strategy: cleanStrategy,
          mergeCommit: res.mergeCommit,
        },
        tier: confirmed ? 3 : 2,
      })
    }
    notify?.({ type: 'task', kind: 'worktree-merged', task: next, teamId: next.teamId })
    return { ok: true, task: next, ...res }
  }

  async function discardTaskWorktree(
    taskId: string,
    { actor, confirmed = false, reason }: { actor?: any; confirmed?: boolean; reason?: string } = {},
  ) {
    const task = store.getTask(taskId)
    if (!task) return { ok: false, error: `unknown task ${taskId}` }
    if (actor && !allows(actor, taskSubject(task))) return denyOwner({ taskId })
    if (!task.worktree) return { ok: false, code: 'no-worktree', error: `任务 ${taskId} 未启用 worktree 隔离` }
    if (task.worktree.status !== 'active') {
      return {
        ok: false,
        code: 'worktree-not-active',
        error: `任务 ${taskId} 的 worktree 状态为 ${task.worktree.status}，无需再次丢弃`,
      }
    }
    if (actor && !confirmed) {
      const mode = core.approval.approvalModeOf(actor)
      const lastMsg = core.wake.lastUserMessage(actor)?.text || ''
      const userAsked = USER_DISCARD_ASK_RE.test(lastMsg)
      if (mode !== 'auto' && !userAsked) {
        const inspect = await inspectTaskWorktree(task.worktree).catch(() => null)
        return core.teams.requestWorktreeAction({
          actor,
          op: 'discard',
          task,
          reason,
          inspect,
        })
      }
    }
    const res = await discardWt(task.worktree)
    if (!res.ok) return res
    const next = store.upsertTask({
      ...task,
      worktree: { ...task.worktree, status: 'discarded', discardedAt: new Date().toISOString() },
    })
    taskEdge(
      next,
      actor ? 'dispatcher' : 'user',
      memberNode(next.teamId, next.role),
      'worktree-discard',
      `丢弃 ${task.worktree.branch}`,
    )
    if (actor) {
      store.addAudit({
        dispatcherId: identityOf(actor, { ensure: true, sessionId: actor }),
        actor,
        action: 'worktree_discard',
        summary: `丢弃隔离分支 ${task.worktree.branch}`,
        detail: {
          taskId: task.id,
          branch: task.worktree.branch,
          reason: reason ? String(reason).slice(0, 200) : undefined,
        },
        tier: confirmed ? 3 : 2,
      })
    }
    notify?.({ type: 'task', kind: 'worktree-discarded', task: next, teamId: next.teamId })
    return { ok: true, task: next }
  }

  function isIdentityOnline(sessionId: string): boolean {
    if (!sessionId) return false
    if (store.isUnavailable(sessionId)) return false
    return Boolean(workers.parentLive(sessionId))
  }

  function bindDispatcher({ sessionId, dispatcherId, actor }: any = {}) {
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
    const takeover = Boolean(current && current !== sid)
    if (takeover) store.clearUnavailable(sid)
    notify?.({ type: 'identity', kind: 'bound', actor: sid, dispatcherId: id, takeover })
    return { ok: true, dispatcherId: id, sessionId: sid, takeover, dispatcher: bound.dispatcher }
  }

  function identityStatus({ actor, sessionId, dispatcherId }: any = {}) {
    const sid = sessionId || actor || null
    const id = dispatcherId || (sid ? store.resolveDispatcher(sid) : null)
    const dispatcher = id ? store.getDispatcher(id) : null
    const bound = sid ? store.bindingOf(sid) : dispatcher?.sessionId ? store.bindingOf(dispatcher.sessionId) : null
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

  return {
    launchExecution,
    startQueuedTask,
    drainQueue,
    createTask,
    createWorkflow,
    unlockDependents,
    dagView,
    listTasks,
    taskStatus,
    sendNote,
    cancelTask,
    reassignTask,
    takeoverTask,
    onDispatcherUnavailable,
    pushMilestone,
    memberReport,
    taskResult,
    fastCancel,
    fastReassign,
    handleChatCommand,
    startDispatcher,
    isIdentityOnline,
    bindDispatcher,
    identityStatus,
    worktreeStatus,
    exportTaskWorktreePatch,
    mergeTaskWorktree,
    discardTaskWorktree,
  }
}
