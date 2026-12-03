/**
 * Read-only verifier state machine: candidate selection, verification dispatch,
 * bounded fix-and-reverify loop, and cascade cancellation.
 */
import { existsSync } from 'node:fs'
import { briefCheckLine } from '../brief.js'
import { DEFAULT_MODE } from '../modes.js'
import { denyOwner } from '../ownership.js'
import { clipAtBoundary, reportLine } from '../report.js'
import {
  canVerify,
  composeFixPrompt,
  composeVerifyPrompt,
  cwdCovers,
  effectivePolicy,
  pickAutoVerifier,
  VERIFY_DEFAULT_ROUNDS,
  VERIFY_MAX_ROUNDS,
  verdictLine,
  verifierCandidates,
} from '../verify.js'
import { inspectTaskWorktree } from '../worktree.js'
import { type BoardCore, memberOf, short } from './core.js'

export function createVerificationLoop(core: BoardCore) {
  const {
    ctx,
    store,
    notify,
    trace,
    allows,
    taskSubject,
    taskEdge,
    memberNode,
    dispatcherSessionOfTask,
    modelKeyOf,
    writerModelKey,
    changedFilesOf,
    lastBriefCheck,
  } = core

  const writerLogicalCwd = (W: any) => W?.worktree?.sourceCwd || W?.worktree?.repoDir || W?.cwd

  function candidatesFor(W: any) {
    const actor = dispatcherSessionOfTask(W)
    const teams = store
      .listTeams()
      .filter((t: any) => t.enabled !== false && (!actor || allows(actor, { teamId: t.id, project: t.project })))
    return verifierCandidates({
      teams,
      writer: { teamId: W.teamId, role: W.role, cwd: writerLogicalCwd(W), modelKey: writerModelKey(W) },
      modelKeyOf,
    })
  }

  function checkVerifier(W: any, team: any, role: string) {
    if (!team) return { ok: false, code: 'unknown-team', error: '未知的验收小队' }
    if (team.enabled === false) return { ok: false, code: 'team-disabled', error: `小队 ${team.id} 已停用` }
    const member = memberOf(team, role)
    if (!member) return { ok: false, code: 'unknown-role', error: `小队 ${team.id} 没有成员 ${role}` }
    if (!canVerify(member)) {
      return {
        ok: false,
        code: 'not-a-verifier',
        error: `成员 ${role} 的模式是 ${member.mode || DEFAULT_MODE}，验收成员必须是只读（readonly）成员。没有合适的成员时，可以用 dispatch_request_member_change 请用户加一个只读的验收成员（kind=verifier），由用户确认。`,
      }
    }
    if (team.id === W.teamId && role === W.role) {
      return { ok: false, code: 'same-member', error: '验收成员不能是写这个改动的成员本身' }
    }
    const vcwd = member.cwd || team.project || null
    const targetCwd = writerLogicalCwd(W)
    if (!cwdCovers(vcwd, targetCwd)) {
      return {
        ok: false,
        code: 'cwd-mismatch',
        error: `验收成员 ${role} 的固定工作目录是 ${vcwd || '（私有工作区）'}，看不到任务目录 ${targetCwd}；请选工作目录覆盖它的成员（成员目录创建时固定，不能临时改）。`,
      }
    }
    return { ok: true, member }
  }

  function setVerification(taskId: string, patch: Record<string, any>) {
    const t = store.getTask(taskId)
    if (!t) return null
    const next = store.upsertTask({
      ...t,
      monitor: undefined,
      verification: { ...(t.verification || {}), ...patch, updatedAt: new Date().toISOString() },
    })
    notify?.({
      type: 'task',
      kind: 'verification',
      task: next,
      teamId: next.teamId,
      sessionId: next.workerSessionId,
      verification: next.verification,
    })
    return next
  }

  async function startVerifyRound(W: any, { teamId, role, round, maxRounds, focus, by, actor }: any) {
    const team = store.getTeam(teamId)
    const chk = checkVerifier(W, team, role)
    if (!chk.ok) return chk
    const activeWt = W.worktree?.status === 'active' && existsSync(W.worktree.path) ? W.worktree : null
    const worktreeInfo = activeWt ? await inspectTaskWorktree(activeWt).catch(() => null) : null
    const verifyCwd = activeWt ? activeWt.cwd || activeWt.path : undefined
    const prompt = composeVerifyPrompt({
      writer: W,
      round,
      maxRounds,
      writerReportLine: reportLine(W.report, { max: 200 }),
      changedFiles: changedFilesOf(W),
      briefCheck: lastBriefCheck(W),
      previous: W.verification?.history || [],
      focus,
      worktreeInfo,
    })
    const dsess = dispatcherSessionOfTask(W)
    const res = await core.tasks.createTask({
      actor: actor || dsess || undefined,
      team: team.id,
      role,
      ...(verifyCwd ? { cwd: verifyCwd } : {}),
      goal: `验收 ${W.id}（第 ${round} 轮）：${short(W.goal, 60)}`,
      prompt,
      sourceSessionId: W.sourceSessionId || W.parentSessionId || dsess || undefined,
      source: 'dispatch_verify',
      confirmedRisk: true,
      extra: {
        kind: 'verify',
        verifiesTaskId: W.id,
        round,
        ...(verifyCwd ? { verifyWorktreeCwd: verifyCwd } : {}),
      },
    })
    if (!res.ok) return res
    const vModel = modelKeyOf(team, chk.member)
    const sameModel = vModel === writerModelKey(W)
    const W1 = store.getTask(W.id) || W
    setVerification(W.id, {
      status: 'verifying',
      round,
      maxRounds,
      policy: by,
      verifierTeamId: team.id,
      verifierRole: role,
      verifierModel: vModel,
      sameModel,
      current: res.task.id,
      history: W1.verification?.history || [],
      candidates: undefined,
      reason: undefined,
    })
    trace({ hook: 'verify:started', taskId: W.id, verifyTaskId: res.task.id, round, role, by })
    taskEdge(
      W,
      by === 'user' ? 'user' : by === 'dispatcher' ? 'dispatcher' : memberNode(W.teamId, W.role),
      memberNode(team.id, role),
      round > 1 ? 'resubmit' : 'verify',
      `验收 第${round}轮`,
    )
    return { ok: true, verifyTask: res.task, sameModel, queued: Boolean(res.queued) }
  }

  async function verifyTask({ actor, taskId, role, team: teamId0, focus, maxRounds, by: byIn }: any = {}) {
    const W = store.getTask(taskId)
    if (!W) return { ok: false, error: `unknown task ${taskId}` }
    if (actor && !allows(actor, taskSubject(W))) return denyOwner({ taskId })
    if (W.kind === 'verify') return { ok: false, code: 'is-verify-task', error: '这是验收任务本身，不能再验收' }
    const cands = candidatesFor(W)
    if (!role)
      return { ok: false, code: 'role-required', error: '请明确指定验收成员 role（插件不代选）', candidates: cands }
    if (W.status !== 'succeeded') {
      return { ok: false, code: 'not-finished', error: `任务状态是 ${W.status}；写手完成（succeeded）后才能验收` }
    }
    if (['verifying', 'fixing'].includes(W.verification?.status)) {
      return {
        ok: false,
        code: 'already-verifying',
        error: '这个任务已经在验收/修复循环里，结果出来插件会通知你',
        verification: W.verification,
      }
    }
    const teamId = teamId0 || W.teamId
    const team = teamId ? store.getTeam(teamId) : null
    if (!team) return { ok: false, code: 'team-required', error: '请指定验收成员所在的小队（team）', candidates: cands }
    if (actor && !allows(actor, { teamId: team.id, project: team.project })) return denyOwner({ teamId: team.id })
    const chk = checkVerifier(W, team, role)
    if (!chk.ok) return { ...chk, candidates: cands }
    const policy = effectivePolicy(W.teamId ? store.getTeam(W.teamId) : null, W.verifyPlan)
    const asked = Math.round(Number(maxRounds))
    const rounds = Math.min(
      VERIFY_MAX_ROUNDS,
      Math.max(1, Number.isFinite(asked) && asked > 0 ? asked : policy.maxRounds || VERIFY_DEFAULT_ROUNDS),
    )
    if (W.verification?.status && W.verification.status !== 'suggested') {
      store.upsertTask({
        ...W,
        verification: null,
        verifications: [...(W.verifications || []), W.verification].slice(-5),
      })
    } else if (W.verification) {
      store.upsertTask({ ...W, verification: null })
    }
    const by = byIn === 'user' || !actor ? 'user' : 'dispatcher'
    const r = await startVerifyRound(store.getTask(W.id), {
      teamId: team.id,
      role,
      round: 1,
      maxRounds: rounds,
      focus,
      by,
      actor,
    })
    if (!r.ok) return { ...r, candidates: cands }
    const warnings: string[] = []
    const better = cands.filter((c: any) => !c.sameModel)
    if (r.sameModel && better.length) {
      warnings.push(
        `${role} 与写手用的是同一个模型；你名下有不同模型的只读成员（${better
          .slice(0, 3)
          .map((c: any) => `${c.teamId}/${c.role}·${c.model}`)
          .join('、')}），交叉验证通常更有效。`,
      )
    }
    if (!changedFilesOf(W).length) warnings.push('文件快照没有发现写手改动文件，验收只能检查说明和现状。')
    if (by === 'user') {
      const dsess = dispatcherSessionOfTask(W)
      if (dsess && ctx.agents?.get?.(dsess)) {
        try {
          core.wake.wakeDispatcher(
            dsess,
            `[dispatch-board] 用户在看板上把任务 ${W.id}（${W.role}）交给 ${role} 验收（第 1 轮，最多 ${rounds} 轮）。不要重复安排验收；结果出来插件会通知你。`,
            { key: `verify:${W.id}`, action: core.wake.noteUserAction(dsess, `用户把任务 ${W.id} 交给 ${role} 验收`) },
          )
        } catch {
          /* gone */
        }
      }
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

  async function afterWriterFinished(W: any, kind: string) {
    if (!W || W.kind === 'verify') return {}
    const ver = W.verification
    if (ver?.status === 'fixing') {
      if (kind === 'failed') {
        setVerification(W.id, { status: 'error', current: null, reason: 'fix round failed' })
        return { line: `（验收修复轮失败，验收循环中止；第 ${ver.round} 轮的问题见 dispatch_task_result。）` }
      }
      const r = await startVerifyRound(W, {
        teamId: ver.verifierTeamId,
        role: ver.verifierRole,
        round: (ver.round || 1) + 1,
        maxRounds: ver.maxRounds,
        by: 'loop',
      })
      if (r.ok) return { suppressWake: true }
      setVerification(W.id, { status: 'error', current: null, reason: r.error || r.code })
      return {
        line: `（修复完成，但自动复验没能派出：${short(r.error || r.code, 60)}；请决定是否手动 dispatch_verify_task。）`,
      }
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
        setVerification(W.id, {
          status: 'unavailable',
          policy: 'auto',
          reason: policy.role ? `verifier ${policy.role} not eligible` : 'no verifier',
        })
        return {
          line: `【验收】这个任务应自动验收，但没有可用的验收成员（${policy.role ? `${policy.role} 不可用：需只读、工作目录覆盖本任务` : '需要只读的 verifier 成员，工作目录覆盖本任务'}）；请告诉用户。`,
        }
      }
      const r = await startVerifyRound(W, {
        teamId: pick.teamId,
        role: pick.role,
        round: 1,
        maxRounds: policy.maxRounds,
        by: policy.source === 'task' ? 'dispatcher' : 'auto',
      })
      if (r.ok) return { suppressWake: true }
      setVerification(W.id, { status: 'error', policy: 'auto', reason: r.error || r.code })
      return {
        line: `【验收】自动验收没能派出（${short(r.error || r.code, 60)}）；请决定是否手动 dispatch_verify_task 或告诉用户。`,
      }
    }
    if (!cands.length) return {}
    setVerification(W.id, {
      status: 'suggested',
      policy: 'suggest',
      maxRounds: policy.maxRounds,
      candidates: cands.slice(0, 4),
    })
    const names = cands
      .slice(0, 3)
      .map(
        (c: any) =>
          `${c.teamId === W.teamId ? '' : `${c.teamId}/`}${c.role}·${c.model}${c.sameModel ? '·与写手同模型' : ''}`,
      )
      .join('、')
    return {
      line: `【待验收】这个小队要求改动先验收：用 dispatch_verify_task 交给只读的验收成员（可选：${names}；优先选与写手模型不同的）。不通过时插件会把问题交回写手修，最多 ${policy.maxRounds} 轮。验收通过前对用户只说“已改完，正在验收”。`,
    }
  }

  async function startFixRound(W0: any, entry: any, history: any[]) {
    const W = store.getTask(W0.id) || W0
    const team = W.teamId ? store.getTeam(W.teamId) : null
    const member = team ? memberOf(team, W.role) : null
    if (!team || team.enabled === false) return { ok: false, error: '写手所在小队已停用' }
    if (!member) return { ok: false, error: `写手 ${W.role} 已不在小队里` }
    if (W.status !== 'succeeded') return { ok: false, error: `写手任务状态是 ${W.status}` }
    const ver = W.verification
    const prompt = composeFixPrompt({
      writer: W,
      round: ver.round,
      maxRounds: ver.maxRounds,
      verifierRole: ver.verifierRole,
      entry,
    })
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
    await core.tasks.drainQueue(team.id, W.role)
    return { ok: true }
  }

  async function onVerifyFinished(V: any, kind: string, fin: any) {
    const W = V?.verifiesTaskId ? store.getTask(V.verifiesTaskId) : null
    const ver = W?.verification
    if (!W || !ver || ver.current !== V.id) {
      trace({ hook: 'verify:stale', verifyTaskId: V?.id, taskId: W?.id })
      return { stale: true }
    }
    const rep = V.report && (!V.report.sessionId || V.report.sessionId === V.workerSessionId) ? V.report : null
    const verdict = kind === 'failed' ? null : rep?.verdict || null
    const verifierChanged = fin?.row ? [...fin.row.added, ...fin.row.modified, ...fin.row.deleted] : []
    const entry = {
      round: ver.round,
      verifyTaskId: V.id,
      verifierRole: V.role,
      verdict: verdict || (kind === 'failed' ? 'error' : 'unknown'),
      problems: (rep?.problems || []).slice(0, 10),
      summary: String(rep?.summary || V.result || '').slice(0, 400),
      ...(rep?.tests ? { tests: String(rep.tests).slice(0, 300) } : {}),
      ...(verifierChanged.length ? { verifierChanged: verifierChanged.slice(0, 10) } : {}),
      at: new Date().toISOString(),
    }
    const history = [...(ver.history || []), entry]
    const dsess = dispatcherSessionOfTask(W)
    const wake = (line: string) => {
      if (!dsess) return { woke: false }
      const sent = core.wake.wakeDispatcher(
        dsess,
        `[dispatch-milestone] ${line}这是摘要，细节用 dispatch_task_result 查看，不要向用户说被截断。`,
        { key: `task:${W.id}` },
      )
      return { woke: Boolean(sent.queued) }
    }
    const edgeBack = (kind2: string, label: string) =>
      taskEdge(
        W,
        memberNode(V.teamId, V.role),
        kind2 === 'problems' ? memberNode(W.teamId, W.role) : 'dispatcher',
        kind2,
        label,
      )
    const files = changedFilesOf(W)
    const filesBit = files.length ? `实际改动 ${files.length} 个文件（${files.slice(0, 5).join('、')}）。` : ''
    const bc = briefCheckLine(lastBriefCheck(W))
    if (verdict === 'pass') {
      setVerification(W.id, { status: 'passed', current: null, history })
      edgeBack('verdict', '验收通过')
      const dagStep = await core.tasks.unlockDependents(W.id).catch(() => ({ unlocked: [], failed: [] }))
      const res = clipAtBoundary(W.result || W.report?.summary || '', 80)
      const wtBit =
        W.worktree?.status === 'active'
          ? `改动位于隔离分支 ${W.worktree.branch}（主工作区尚未改动）；用户可在看板一键合并、导出补丁或丢弃，也可确认后用 dispatch_worktree_merge / dispatch_worktree_patch / dispatch_worktree_discard 处理。`
          : ''
      const dagBit = dagStep.unlocked?.length
        ? `已自动交接产物并解锁下游任务：${dagStep.unlocked.map((t: any) => `${t.stepKey || t.id}(@${t.role || '—'})`).join('、')}。`
        : ''
      return wake(
        `任务 ${W.id}（${W.role}）完成并通过验收（${V.role}${ver.sameModel ? '，与写手同模型' : ''}，第 ${ver.round}/${ver.maxRounds} 轮）：${res ? (/[。．.！？!?]$/.test(res) ? res : `${res}。`) : ''}${verdictLine(entry)}。${filesBit}${bc ? `${bc}。` : ''}${wtBit}${dagBit}`,
      )
    }
    if (verdict === 'fail' && ver.round < ver.maxRounds) {
      edgeBack('problems', `第${ver.round}轮 ${entry.problems.length} 个问题`)
      const r = await startFixRound(W, entry, history)
      if (r.ok) return { woke: false, fixing: true }
      setVerification(W.id, { status: 'failed', current: null, history, reason: r.error })
      await core.tasks.unlockDependents(W.id).catch(() => null)
      return wake(
        `任务 ${W.id}（${W.role}）验收未通过（第 ${ver.round} 轮）：${verdictLine(entry)}。插件没能把问题交回写手（${r.error}）；改动没有回滚，请告诉用户，由用户决定下一步。`,
      )
    }
    if (verdict === 'fail') {
      setVerification(W.id, { status: 'failed', current: null, history })
      edgeBack('verdict', `验收 ${ver.round} 轮未通过`)
      const dagStep = await core.tasks.unlockDependents(W.id).catch(() => ({ unlocked: [], failed: [] }))
      const dagBit = dagStep.failed?.length
        ? `下游依赖任务已自动中止：${dagStep.failed.map((t: any) => t.stepKey || t.id).join('、')}。`
        : ''
      return wake(
        `任务 ${W.id}（${W.role}）验收 ${ver.round} 轮后仍未通过：${verdictLine(entry)}。已达到最多 ${ver.maxRounds} 轮，插件不再自动修；改动没有回滚，请如实告诉用户，由用户决定（再修、改派或接受现状）。${filesBit}${dagBit}`,
      )
    }
    setVerification(W.id, { status: kind === 'failed' ? 'error' : 'unknown', current: null, history })
    edgeBack('verdict', '验收无结论')
    if (kind === 'failed') {
      return wake(
        `任务 ${W.id} 的验收任务 ${V.id}（${V.role}）出错结束，没有结论。可以重新 dispatch_verify_task，或告诉用户。`,
      )
    }
    const said = clipAtBoundary(V.result || rep?.summary || '', 80)
    return wake(
      `任务 ${W.id} 的验收任务 ${V.id}（${V.role}）结束了，但没有用 member_report 给出 verdict${said ? `（它说：${said}）` : ''}。看 dispatch_task_result 后再决定，必要时告诉用户。`,
    )
  }

  async function cascadeVerifyCancel(task: any, reason?: string) {
    if (task.kind === 'verify') {
      const W = task.verifiesTaskId ? store.getTask(task.verifiesTaskId) : null
      if (W?.verification?.current === task.id) {
        setVerification(W.id, { status: 'cancelled', current: null, reason: reason || 'verify task cancelled' })
      }
      return
    }
    const ver = task.verification
    if (!ver || !['verifying', 'fixing', 'suggested'].includes(ver.status)) return
    const V = ver.current ? store.getTask(ver.current) : null
    setVerification(task.id, { status: 'cancelled', current: null, reason: reason || 'writer cancelled' })
    if (V && ['running', 'queued', 'needs-takeover'].includes(V.status)) {
      await core.tasks.cancelTask(V.id, '写手任务已取消，验收一并取消', { by: 'plugin' }).catch(() => null)
    }
  }

  return {
    candidatesFor,
    checkVerifier,
    setVerification,
    startVerifyRound,
    verifyTask,
    afterWriterFinished,
    onVerifyFinished,
    startFixRound,
    cascadeVerifyCancel,
  }
}
