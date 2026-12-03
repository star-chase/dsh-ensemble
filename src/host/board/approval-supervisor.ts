/**
 * Three-mode approval supervisor (`ask` | `dispatcher` | `auto`), deterministic
 * dispatcher-rights verification, pass-notice batching, and pending/settled notifications.
 */
import { isAbsolute, relative, resolve as resolvePath } from 'node:path'
import {
  analyzeBashForDispatcher,
  bashLooksMutating,
  bashWriteTargets,
  DEFAULT_ESCALATE_PATTERNS,
  FILE_WRITE_TOOLS,
  insideCwd,
  matchesGlobs,
  networkInstallIn,
  pathArg,
  realResolve,
} from '../modes.js'
import { denyOwner, subjectFromApproval } from '../ownership.js'
import { type BoardCore, short } from './core.js'

export function createApprovalSupervisor(core: BoardCore) {
  const {
    ctx,
    store,
    approvals,
    notify,
    config,
    trace,
    workers,
    identityOf,
    allows,
    recordInteraction,
    taskEdge,
    memberNode,
    dispatcherSessionOfTask,
    approvalLine,
    quietApprovals,
    storeIsWorker,
  } = core

  function ownerSessionOfApproval(item: any) {
    const task = item?.sessionId ? store.findByWorker(item.sessionId) : null
    return { task, dispatcher: dispatcherSessionOfTask(task) }
  }

  const APPROVAL_MODES = ['ask', 'dispatcher', 'auto']
  const configApprovalMode = () => (APPROVAL_MODES.includes(config.approvalMode) ? config.approvalMode : 'ask')
  const modeOverride = new Map<string, string>()
  const approvalModeOf = (actorOrDispatcher: any) =>
    modeOverride.get(identityOf(actorOrDispatcher)) || configApprovalMode()

  const AUTO_ON =
    /(全自动|自动批准|自动放行|自动审批|自动通过|免审批|不用审批|不要审批|无需审批|不需要审批|full[\s-]?auto|auto[\s-]?(?:approve|approval|mode)|skip (?:all )?approvals?)/i
  const AUTO_OFF =
    /(恢复审批|关闭全自动|退出全自动|取消全自动|不要全自动|别全自动|改回.{0,4}审批|手动审批|需要审批|重新审批|(?:turn|switch) off (?:auto|full[\s-]?auto)|disable auto|ask mode|back to (?:asking|ask))/i
  const DISPATCHER_ON =
    /(调度员(?:来)?(?:监管|把关|审核|代批|代审|审批)|交给调度员(?:审批|审核|把关)|由调度员(?:审批|审核|把关)|dispatcher[\s-]?(?:review|supervis|mode|approv))/i
  const NEG = String.raw`(?:不要|别|不用|不想|不能|don't|do not|never)\s*(?:让|由|交给|叫|开启|开|打开|启用|使用|用|要|切到|切换到)?\s*`

  function userAskedForMode(actor: any, mode: string) {
    const user = core.wake.lastUserMessage(actor)
    if (!user) return { ok: false }
    const text = user.text
    const wantsOff = AUTO_OFF.test(text)
    const negated = (words: string) => new RegExp(`${NEG}(?:${words})`, 'i').test(text)
    let ok = false
    if (mode === 'auto')
      ok = AUTO_ON.test(text) && !negated('全自动|自动批准|自动放行|full[\\s-]?auto|auto') && !wantsOff
    else if (mode === 'dispatcher') ok = DISPATCHER_ON.test(text) && !negated('调度员|dispatcher') && !wantsOff
    else ok = wantsOff
    return { ok, text: text.slice(0, 120), seq: user.seq }
  }

  const MODE_LABEL: Record<string, string> = { ask: '手动审批', dispatcher: '调度员监管', auto: '全自动' }

  function setApprovalMode({
    actor,
    mode,
    via = 'tool',
  }: {
    actor?: any
    mode?: string
    via?: 'tool' | 'slash' | 'http'
  } = {}) {
    if (!actor)
      return { ok: false, code: 'actor-required', error: '只有调度员会话能切换；用户请在 profile 里设置 approvalMode' }
    if (storeIsWorker(actor)) return { ok: false, code: 'worker-forbidden', error: 'worker 会话不能切换审批模式' }
    if (!mode || !APPROVAL_MODES.includes(mode))
      return { ok: false, code: 'bad-mode', error: 'mode 只能是 ask、dispatcher 或 auto' }
    const did = identityOf(actor, { ensure: true, sessionId: actor })
    const prev = approvalModeOf(did)
    if (prev === mode) return { ok: true, mode, unchanged: true, message: `审批模式已经是 ${mode}。` }
    const directUser = via === 'slash' || via === 'http'
    const asked = directUser
      ? { ok: true, text: via === 'slash' ? `/mode ${mode}` : `board:${mode}` }
      : userAskedForMode(actor, mode)
    if (!asked.ok) {
      const how = {
        auto: '开启全自动 / 自动批准所有审批',
        dispatcher: '让调度员监管审批',
        ask: '恢复审批 / 关闭全自动',
      }[mode]
      return {
        ok: false,
        code: 'user-request-required',
        error: `只有用户在对话里明确要求（例如「${how}」）才能切到 ${mode}；没有明确要求不要切，也不要自己决定。`,
      }
    }
    if (mode === configApprovalMode()) modeOverride.delete(did)
    else modeOverride.set(did, mode)
    const viaDesc = via === 'slash' ? '用户通过 /mode 命令切换' : via === 'http' ? '用户在看板切换' : '用户在对话里要求'
    store.addAudit({
      dispatcherId: did,
      actor: did,
      action: 'approval_mode_changed',
      summary: `审批模式：${prev} → ${mode}（${viaDesc}）`,
      detail: { from: prev, to: mode, via, userText: asked.text },
      tier: 1,
      reported: true,
    })
    recordInteraction({
      from: 'user',
      to: 'dispatcher',
      kind: 'confirm',
      dispatcherId: did,
      label: `审批模式：${MODE_LABEL[mode]}`,
    })
    notify?.({ type: 'team', kind: 'approval-mode', dispatcherId: did, mode })
    const warning = {
      auto: '风险提醒：全自动模式下成员的高风险命令（删除、强推等）不再需要你审批，插件会直接放行并在对话里通知调度员（可取消或改派）；只读 / 可写范围这类成员权限检查仍然有效。',
      dispatcher:
        '调度员监管：成员的高风险命令只要没超出调度员自己的权限（调度员工作目录之内、调度员能执行的操作）就由插件按规则审核放行，并在对话里通知调度员（可取消或改派）；越权的仍会交给用户批准或拒绝。放行决定本身是规则判定，不经过调度员模型。',
      ask: '审批已恢复：成员的高风险命令会重新进入审批队列。',
    }[mode]
    return {
      ok: true,
      mode,
      previous: prev,
      mustReport: true,
      warning,
      message: `已切到${MODE_LABEL[mode]}。请在下一条回复里用一句话告诉用户：${warning}`,
    }
  }

  const escalateRegexes = () => {
    const list =
      Array.isArray(config.dispatcherEscalatePatterns) && config.dispatcherEscalatePatterns.length
        ? config.dispatcherEscalatePatterns
        : DEFAULT_ESCALATE_PATTERNS
    return list
      .map((p: string) => {
        try {
          return new RegExp(p, 'i')
        } catch {
          return null
        }
      })
      .filter(Boolean) as RegExp[]
  }

  function dispatcherRights(did: string) {
    const dsid = store.sessionOf(did) || did
    const session = core.adapter.getSession(dsid)
    const { mode, workspaceRoot } = core.adapter.resolveSandboxPolicy(session)
    return { mode, root: workspaceRoot ? resolvePath(workspaceRoot) : null, dispatcherSessionId: dsid }
  }

  function reviewForDispatcher({ did, command, toolName, args, memberCwd }: any) {
    const rights = dispatcherRights(did)
    const out = (allow: boolean, why: string) => ({ allow, why, rights })
    if (rights.mode === 'read-only') return out(false, '调度员自己是只读权限，不能执行这类操作')
    const cmd = String(command || '').trim()
    const hit = cmd && (escalateRegexes().find((re) => re.test(cmd)) || (networkInstallIn(cmd) ? /network/ : null))
    if (hit) {
      return out(
        false,
        `命令涉及联网 / 安装 / 推送 / 提权等调度员自己也需要审批的操作（${String((hit as any).source || hit).slice(0, 40)}）`,
      )
    }
    let targets: string[] = []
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
    const roots = [
      rights.root,
      ...(Array.isArray(config.dispatcherPaths) ? config.dispatcherPaths : []).map((p: any) => resolvePath(String(p))),
    ].filter(Boolean) as string[]
    if (!roots.length) return out(false, '读不到调度员的工作目录，没法判断范围')
    for (const t of targets) {
      if (/[$`~]|\$\(/.test(t)) return out(false, `路径「${t}」含变量或 ~，无法静态确认范围`)
      const abs = isAbsolute(t) ? resolvePath(t) : resolvePath(memberCwd || rights.root || '.', t)
      const realAbs = realResolve(abs)
      const ok = roots.some((r) => insideCwd(r, abs) && realAbs !== realResolve(r))
      if (!ok) return out(false, `路径 ${abs} 在调度员工作目录（${roots.join('、')}）之外`)
    }
    return out(true, `全部目标都在调度员工作目录 ${rights.root} 之内`)
  }

  const supervised = new Map<string, any>()
  const escalations = new Map<string, string>()
  const passBuf = new Map<string, { items: any[]; timer: any }>()

  function dispatcherSessionOf(did: string): string | null {
    const sess = store.sessionOf(did) || (ctx.agents?.get?.(String(did)) ? String(did) : null)
    return sess && ctx.agents?.get?.(sess) ? sess : null
  }

  function passLine({ mode, role, taskId, command, why }: any) {
    const who = `${role || 'worker'}${taskId ? `（任务 ${taskId}）` : ''}`
    const cmd = short(command || '', 200)
    if (mode === 'auto') return `自动放行：成员 ${who} 执行 \`${cmd}\``
    return `调度员放行：成员 ${who} 执行 \`${cmd}\`${why ? `。原因：${short(why, 120)}` : ''}`
  }

  function queuePassNotice({ did, mode, role, taskId, command, why }: any = {}) {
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

  function flushPassNotices(dispatcher: string) {
    const buf = passBuf.get(dispatcher)
    if (!buf?.items.length) return
    const items = buf.items.splice(0)
    const cap = 8
    const shown = items.slice(0, cap)
    const extra = items.length - shown.length
    const act = '若判断有误，用 dispatch_cancel 取消该任务或 dispatch_reassign 改派；已放行的命令不必再向用户请示。'
    let line: string
    if (shown.length === 1) line = `[dispatch-pass] ${passLine(shown[0])}。${act}`
    else {
      const body = shown.map((it, i) => `${i + 1}. ${passLine(it)}`).join('\n')
      const more = extra > 0 ? `\n另有 ${extra} 条同类放行，见动态和审计日志。` : ''
      line = `[dispatch-pass] 连续放行 ${items.length} 条（插件按规则审核，未问用户）：\n${body}${more}\n${act}`
    }
    core.wake.wakeDispatcher(dispatcher, line, { key: `pass:${Date.now()}` })
  }

  function superviseApproval({ sessionId, callId, toolName, command, args, cwd, reason }: any = {}) {
    const task = sessionId ? store.findByWorker(sessionId) : null
    const did = task?.dispatcherId || (sessionId ? store.bindingOf(sessionId)?.dispatcherId : null)
    if (!did) return { allowed: false }
    const mode = approvalModeOf(did)
    if (mode === 'ask') return { allowed: false }
    const key = callId ? `${sessionId}:${callId}` : null
    if (key && supervised.has(key)) return supervised.get(key)
    const remember = (r: any) => {
      if (key) {
        supervised.set(key, r)
        if (supervised.size > 500) supervised.delete(supervised.keys().next().value as string)
      }
      return r
    }
    const cmd = String(
      command || /matched command:\s*([\s\S]+)$/.exec(String(reason || ''))?.[1] || toolName || '',
    ).trim()
    const role = task?.role || 'worker'
    const memberCwd = cwd || ctx.agents?.get?.(sessionId)?.session?.header?.cwd || null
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
        const outside = wt.some((t: string) => {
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
      store.addAudit({
        dispatcherId: did,
        actor: 'auto',
        action: 'auto_approved',
        summary: `自动放行（全自动模式）：${role} 执行 ${short(cmd, 80)}`,
        detail: {
          taskId: task?.id || null,
          teamId: task?.teamId || null,
          role,
          sessionId,
          toolName: toolName || null,
          command: cmd.slice(0, 500),
          reason: reason ? String(reason).slice(0, 200) : undefined,
        },
        tier: 1,
        reported: true,
      })
      if (task) taskEdge(task, memberNode(task.teamId, task.role), 'user', 'auto-approval', short(cmd, 40))
      notify?.({ type: 'approval', status: 'auto-allowed', sessionId, toolName, command: cmd.slice(0, 200) })
      trace({ hook: 'auto-approved', sessionId, toolName, command: cmd.slice(0, 200) })
      queuePassNotice({ did, mode: 'auto', role, taskId: task?.id, command: cmd })
      return remember({ allowed: true })
    }
    const verdict = reviewForDispatcher({ did, command: cmd, toolName, args, memberCwd })
    if (verdict.allow) {
      store.addAudit({
        dispatcherId: did,
        actor: 'dispatcher',
        action: 'dispatcher_approved',
        summary: `调度员放行：${role} 执行 ${short(cmd, 80)}（${verdict.why}）`,
        detail: {
          taskId: task?.id || null,
          teamId: task?.teamId || null,
          role,
          sessionId,
          toolName: toolName || null,
          command: cmd.slice(0, 500),
          why: verdict.why,
          dispatcherSandbox: verdict.rights.mode,
          dispatcherRoot: verdict.rights.root,
        },
        tier: 1,
        reported: true,
      })
      if (task) taskEdge(task, memberNode(task.teamId, task.role), 'dispatcher', 'dispatcher-approval', short(cmd, 40))
      notify?.({ type: 'approval', status: 'dispatcher-allowed', sessionId, toolName, command: cmd.slice(0, 200) })
      trace({ hook: 'dispatcher-approved', sessionId, toolName, command: cmd.slice(0, 200), why: verdict.why })
      queuePassNotice({ did, mode: 'dispatcher', role, taskId: task?.id, command: cmd, why: verdict.why })
      return remember({ allowed: true })
    }
    escalations.set(`${sessionId}\n${cmd}`, verdict.why)
    if (escalations.size > 200) escalations.delete(escalations.keys().next().value as string)
    store.addAudit({
      dispatcherId: did,
      actor: 'dispatcher',
      action: 'dispatcher_escalated',
      summary: `调度员权限不够，升级给用户：${role} 执行 ${short(cmd, 80)}（${verdict.why}）`,
      detail: { taskId: task?.id || null, role, sessionId, command: cmd.slice(0, 500), why: verdict.why },
      tier: 1,
      reported: true,
    })
    trace({ hook: 'dispatcher-escalated', sessionId, toolName, command: cmd.slice(0, 200), why: verdict.why })
    return remember({ allowed: false, escalation: verdict.why })
  }

  const escalationFor = (sessionId: string, command: string) =>
    escalations.get(`${sessionId}\n${String(command || '').trim()}`) || ''
  const approvalCommand = (item: any) =>
    item.command || /matched command:\s*([\s\S]+)$/.exec(String(item.reason || ''))?.[1]?.trim() || ''

  function onApprovalPending(item: any, { delayMs = Number(config.noticeDelayMs ?? 250) } = {}) {
    const { task, dispatcher } = ownerSessionOfApproval(item)
    if (!dispatcher) return
    const timer = setTimeout(
      () => {
        const still = (approvals?.list?.().items || []).some((a: any) => a.id === item.id && a.status === 'pending')
        if (!still) return
        core.wake.wakeDispatcher(
          dispatcher,
          `[dispatch-approval] 待审批 ${approvalLine(item)}（任务 ${task?.id || '?'}，成员 ${item.role || task?.role || 'worker'}）。${approvalCommand(item) ? `命令全文：\`${short(approvalCommand(item), 500)}\`。` : ''}${escalationFor(item.sessionId, approvalCommand(item)) ? `这超出了你（调度员）自己的权限：${escalationFor(item.sessionId, approvalCommand(item))}。` : ''}需要用户决定：请你现在就在对话里告诉用户这是哪个成员、要执行什么命令（原样转述）、会产生什么影响（会改动或删除什么），并请用户回复「批准」或「拒绝」。用户明确回复后，用 dispatch_decide_approval 执行（批准 allow=true，拒绝 allow=false）并告诉用户结果；没有用户的明确回复，不要自己批准或拒绝；不要重复询问同一项。`,
          {
            key: `approval:${item.id}`,
            valid: () => (approvals?.list?.().items || []).some((a: any) => a.id === item.id && a.status === 'pending'),
          },
        )
        if (task)
          taskEdge(
            task,
            memberNode(task.teamId, task.role),
            'user',
            'approval-ask',
            short(item.command || item.toolName, 40),
          )
      },
      Math.max(0, delayMs),
    )
    timer.unref?.()
  }

  const settledNoticeKeys = new Set<string>()
  function onApprovalSettled(item: any) {
    const { task, dispatcher } = ownerSessionOfApproval(item)
    if (!dispatcher) return { delivered: false, reason: 'no-dispatcher' }
    if (item.by !== 'human' && item.by !== 'timeout') return { delivered: false, reason: item.by || 'silent' }
    const key = `${item.id}:${item.status}:${item.by}`
    if (settledNoticeKeys.has(key)) return { delivered: false, reason: 'duplicate' }
    settledNoticeKeys.add(key)
    if (settledNoticeKeys.size > 500) settledNoticeKeys.delete(settledNoticeKeys.values().next().value as string)
    const did = task?.dispatcherId || identityOf(dispatcher)
    const cmdText = short(item.command || item.toolName || '', 120)
    const statusLabel = item.by === 'timeout' ? '超时拒绝' : item.status === 'allowed' ? '用户批准' : '用户拒绝'
    store.addAudit({
      dispatcherId: did,
      actor: item.by || 'human',
      action: 'approval_decided',
      summary: `${statusLabel}：${item.role || task?.role || 'worker'} 执行 ${cmdText}`,
      detail: {
        approvalId: item.id,
        status: item.status,
        by: item.by,
        how: item.how,
        taskId: task?.id || null,
        teamId: task?.teamId || null,
        role: item.role || task?.role || null,
        toolName: item.toolName || null,
        command: String(item.command || '').slice(0, 500),
      },
      tier: 1,
      reported: true,
    })
    if (item.by === 'human') {
      const verb = item.status === 'allowed' ? '批准' : '驳回'
      if (task) taskEdge(task, 'user', memberNode(task.teamId, task.role), 'approval', verb)
      const act = core.wake.noteUserAction(dispatcher, `用户${verb}了审批 ${item.id}`)
      const quiet = quietApprovals()
      core.wake
        .informDispatcher(
          dispatcher,
          `[dispatch-approval] 你${verb}了 ${item.role || task?.role || 'worker'} 的 \`${short(item.command || item.toolName, 80)}\`（审批 ${item.id}，现状：${item.status}，任务 ${task?.id || '?'}）。该项已处理完，不要再向用户求批或重复询问。${quiet ? '用户偏好：批准类事件不单独汇报，只同步状态，不要向用户复述。' : ''}`,
          { summary: `approval ${item.status}`, wake: true, action: act },
        )
        .catch(() => null)
      return { delivered: true }
    }
    core.wake
      .informDispatcher(
        dispatcher,
        `[dispatch-approval] 审批 ${item.id}（${approvalLine(item)}）已超时被拒绝，不要再等待或批准它。`,
        { summary: 'approval timeout', wake: true },
      )
      .catch(() => null)
    return { delivered: true }
  }

  function listApprovals({ actor }: { actor?: any } = {}) {
    const raw = approvals?.list?.() || { items: [] }
    if (!actor) return { items: [] }
    const items = (raw.items || []).filter((item: any) => {
      const task = item.sessionId ? store.findByWorker(item.sessionId) : null
      return allows(actor, subjectFromApproval(item, task))
    })
    return {
      items,
      recentlyResolved: (approvals?.recent?.() || [])
        .filter((item: any) => {
          const task = item.sessionId ? store.findByWorker(item.sessionId) : null
          return actor ? allows(actor, subjectFromApproval(item, task)) : false
        })
        .slice(-50),
    }
  }

  function decideApproval(id: string, allow: boolean, { actor, by = 'dispatcher' }: { actor?: any; by?: string } = {}) {
    const raw = approvals?.list?.() || { items: [] }
    const item = (raw.items || []).find((x: any) => x.id === id)
    if (!item) {
      const done = (approvals?.recent?.() || []).find((x: any) => x.id === id)
      return {
        ok: false,
        error: 'not-found-or-settled',
        id,
        ...(done ? { alreadyResolved: done.status, by: done.by } : {}),
      }
    }
    const task = item.sessionId ? store.findByWorker(item.sessionId) : null
    if (actor && !allows(actor, subjectFromApproval(item, task))) {
      return denyOwner({ approvalId: id, sessionId: item.sessionId })
    }
    const res = approvals?.decide?.(id, allow, by) || { ok: false, error: 'approvals unavailable' }
    return {
      ...res,
      ...(res.ok && by === 'dispatcher' && quietApprovals()
        ? { quiet: true, note: '用户偏好：批准类事件不用逐条汇报' }
        : {}),
    }
  }

  return {
    approvalModeOf,
    setApprovalMode,
    superviseApproval,
    escalationFor,
    onApprovalPending,
    onApprovalSettled,
    listApprovals,
    decideApproval,
  }
}
