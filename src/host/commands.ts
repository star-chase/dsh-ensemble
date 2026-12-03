/**
 * First-class slash commands registered via DSH `ctx.commands.register` and shared with
 * the dispatcher chat command router:
 *   - `/ensemble [start|status|worktrees|budget|approvals|mode|help]`
 *   - `/approve [approvalId|all]`
 *   - `/reject [approvalId|all]`
 *   - `/mode [ask|dispatcher|auto]`
 */
import { randomUUID } from 'node:crypto'
import type { DshAdapter } from './dsh-adapter.js'

const DISPATCHER_PRESET = 'dispatch-front'

const HELP_TEXT = [
  '【合奏一等斜杠命令】',
  '- `/ensemble`：在普通会话中一键拉起调度员会话；在调度员/成员会话中查看实时状态',
  '- `/ensemble start [任务目标]`：立即新建并启动一个调度员（dispatch-front）会话',
  '- `/ensemble status`：查看当前小队、运行中任务、隔离分支、待审批与 Token 消耗摘要',
  '- `/ensemble dag`：查看当前任务 DAG 分层波次、等待依赖与产物交接状态',
  '- `/ensemble worktrees`：查看当前隔离中的 Git worktree 分支与合并状态',
  '- `/ensemble budget`：查看 Token 消耗与预算熔断配置',
  '- `/ensemble approvals`：查看当前待审批列表',
  '- `/approve [id|all]`：直接批准待审批项（单条时可省略 id，也支持唯一前缀或 `all`）',
  '- `/reject [id|all]`：直接拒绝待审批项（单条时可省略 id，也支持唯一前缀或 `all`）',
  '- `/mode [ask|dispatcher|auto]`：查看或直接切换当前会话的审批模式',
  '- `/ensemble help`：显示本帮助',
].join('\n')

export async function startDispatcherSession({
  adapter,
  store,
  sessionId,
  cwd,
  goal,
}: {
  adapter?: DshAdapter | null
  store?: any
  sessionId?: string | null
  cwd?: string | null
  goal?: string | null
}): Promise<{
  ok: boolean
  sessionId?: string
  cwd?: string
  preset?: string
  goal?: string | null
  error?: string
}> {
  if (!adapter || typeof adapter.createSession !== 'function') {
    return { ok: false, error: '当前环境不支持自动创建调度员会话，请在新建会话中选择「调度员」。' }
  }
  const resolvedCwd =
    String(cwd || '').trim() ||
    (sessionId ? await adapter.sessionCwd(sessionId) : null) ||
    store?.workspacesDir ||
    process.cwd()
  try {
    const created = await adapter.createSession({ cwd: resolvedCwd, agentPreset: DISPATCHER_PRESET })
    const newId = created?.sessionId
    if (!newId) return { ok: false, error: '创建调度员会话未返回 sessionId' }
    const cleanGoal = String(goal || '').trim()
    if (cleanGoal) {
      await adapter
        .promptSession({
          requestId: randomUUID(),
          sessionId: newId,
          mode: 'queue',
          content: [{ type: 'text', text: cleanGoal }],
        })
        .catch(() => null)
    }
    return {
      ok: true,
      sessionId: newId,
      cwd: resolvedCwd,
      preset: created.agentPreset || DISPATCHER_PRESET,
      goal: cleanGoal || null,
    }
  } catch (error) {
    return { ok: false, error: `启动调度员会话失败：${String(error)}` }
  }
}

export async function executeApproveCommand({
  board,
  sessionId,
  argsText,
  allow,
}: {
  board: any
  sessionId?: string | null
  argsText?: string
  allow: boolean
}): Promise<{ ok: boolean; command: string; subcommand: string; text: string; data?: any }> {
  const cmd = allow ? 'approve' : 'reject'
  const verb = allow ? '批准' : '拒绝'
  const actor = sessionId || undefined
  const target =
    String(argsText || '')
      .trim()
      .split(/\s+/)[0] || ''
  const listRes = board.listApprovals?.({ actor }) || { items: [] }
  const items: any[] = listRes.items || []

  if (!items.length) {
    return { ok: true, command: cmd, subcommand: cmd, text: `【/${cmd}】当前没有待审批项。`, data: { decided: [] } }
  }

  if (target.toLowerCase() === 'all') {
    const decided: any[] = []
    const failed: any[] = []
    for (const item of items) {
      const r = board.decideApproval(item.id, allow, { actor, by: 'human' })
      if (r?.ok !== false) decided.push({ id: item.id, role: item.role, command: item.command })
      else failed.push({ id: item.id, error: r?.error || 'failed' })
    }
    const text = `【/${cmd} all】已${verb} ${decided.length} 条待审批${failed.length ? `（${failed.length} 条失败）` : ''}。`
    return { ok: failed.length === 0, command: cmd, subcommand: cmd, text, data: { decided, failed } }
  }

  let pick: any = null
  if (!target) {
    if (items.length === 1) {
      pick = items[0]
    } else {
      const lines = [
        `【/${cmd}】当前有 ${items.length} 条待审批，请指定 \`/${cmd} <id>\` 或 \`/${cmd} all\`：`,
        ...items.map(
          (a: any) =>
            `- \`${a.id}\` [${a.role || 'worker'}] ${a.toolName || ''}${a.command ? ` \`${String(a.command).slice(0, 72)}\`` : ''}`,
        ),
      ]
      return {
        ok: false,
        command: cmd,
        subcommand: cmd,
        text: lines.join('\n'),
        data: { code: 'ambiguous-approval', pending: items },
      }
    }
  } else {
    pick = items.find((a: any) => a.id === target)
    if (!pick) {
      const prefixHits = items.filter((a: any) => String(a.id || '').startsWith(target))
      if (prefixHits.length === 1) pick = prefixHits[0]
      else if (prefixHits.length > 1) {
        return {
          ok: false,
          command: cmd,
          subcommand: cmd,
          text: `【/${cmd}】前缀 \`${target}\` 匹配到 ${prefixHits.length} 条待审批，请提供更长的 id。`,
          data: { code: 'ambiguous-prefix', matches: prefixHits.map((x: any) => x.id) },
        }
      }
    }
  }

  const targetId = pick ? pick.id : target
  const res = board.decideApproval(targetId, allow, { actor, by: 'human' })
  if (res?.ok === false) {
    return {
      ok: false,
      command: cmd,
      subcommand: cmd,
      text: `【/${cmd}】${verb}失败（${targetId}）：${res.error || 'not-found-or-settled'}`,
      data: res,
    }
  }
  const cmdHint = pick?.command ? `（${pick.role || 'worker'}: \`${String(pick.command).slice(0, 80)}\`）` : ''
  return {
    ok: true,
    command: cmd,
    subcommand: cmd,
    text: `【/${cmd}】已${verb}审批 \`${targetId}\`${cmdHint}。`,
    data: { id: targetId, allow, result: res },
  }
}

export async function executeModeCommand({
  board,
  sessionId,
  argsText,
}: {
  board: any
  sessionId?: string | null
  argsText?: string
}): Promise<{ ok: boolean; command: string; subcommand: string; text: string; data?: any }> {
  const actor = sessionId || undefined
  const target =
    String(argsText || '')
      .trim()
      .split(/\s+/)[0]
      ?.toLowerCase() || ''
  const current = actor && board.approvalModeOf ? board.approvalModeOf(actor) : 'ask'
  if (!target) {
    return {
      ok: true,
      command: 'mode',
      subcommand: 'mode',
      text: [
        `【审批模式】当前：\`${current}\``,
        '- `/mode ask`：手动审批（默认，成员高风险命令等待你批准）',
        '- `/mode dispatcher`：调度员监管（未超出调度员权限边界的自动放行并记录，越权仍问你）',
        '- `/mode auto`：全自动（高风险命令直接放行并记录；只读/writeGlobs 边界仍硬拦截）',
      ].join('\n'),
      data: { mode: current },
    }
  }
  if (!['ask', 'dispatcher', 'auto'].includes(target)) {
    return {
      ok: false,
      command: 'mode',
      subcommand: 'mode',
      text: `未知审批模式 \`${target}\`；请使用 \`/mode ask\`、\`/mode dispatcher\` 或 \`/mode auto\`。`,
    }
  }
  const res = board.setApprovalMode({ actor, mode: target, via: 'slash' })
  return {
    ok: Boolean(res?.ok),
    command: 'mode',
    subcommand: 'mode',
    text: res?.ok
      ? `【/mode】已切换审批模式：\`${res.previous || current}\` → \`${target}\`。${res.warning ? `\n${res.warning}` : ''}`
      : `【/mode】无法切换审批模式：${res?.error || 'unknown error'}`,
    data: res,
  }
}

export async function executeEnsembleCommand({
  board,
  adapter,
  sessionId,
  argsText,
  cwd,
}: {
  board: any
  adapter?: DshAdapter | null
  sessionId?: string | null
  argsText?: string
  cwd?: string | null
}): Promise<{ ok: boolean; command?: string; subcommand: string; text: string; data?: any }> {
  const raw = String(argsText || '').trim()
  const parts = raw ? raw.split(/\s+/).filter(Boolean) : []
  const explicitSub = parts[0]?.toLowerCase() || ''
  const restText = explicitSub ? raw.slice(parts[0].length).trim() : ''
  const actor = sessionId || undefined
  const effAdapter = adapter || board?.adapter || null

  if (explicitSub === 'help' || explicitSub === '-h' || explicitSub === '--help') {
    return { ok: true, command: 'ensemble', subcommand: 'help', text: HELP_TEXT }
  }

  if (explicitSub === 'start' || explicitSub === 'new') {
    const started = await startDispatcherSession({
      adapter: effAdapter,
      store: board?.store,
      sessionId,
      cwd,
      goal: restText || null,
    })
    if (!started.ok) {
      return { ok: false, command: 'ensemble', subcommand: 'start', text: started.error || '启动失败', data: started }
    }
    return {
      ok: true,
      command: 'ensemble',
      subcommand: 'start',
      text: `【合奏】已启动新的调度员会话 \`${started.sessionId}\`（目录：\`${started.cwd}\`）${started.goal ? `，并已投递初始目标：「${started.goal.slice(0, 80)}」` : ''}。请切换到该会话并在「合奏」页签查看小队看板。`,
      data: started,
    }
  }

  if (explicitSub === 'approve' || explicitSub === 'reject') {
    return executeApproveCommand({ board, sessionId, argsText: restText, allow: explicitSub === 'approve' })
  }

  if (explicitSub === 'mode') {
    return executeModeCommand({ board, sessionId, argsText: restText })
  }

  if (explicitSub === 'dag' || explicitSub === 'workflow') {
    const dag = board.dagView ? board.dagView({ actor }) : { ok: true, waves: [], nodes: [], edges: [] }
    if (!dag.nodes?.length) {
      return { ok: true, command: 'ensemble', subcommand: 'dag', text: '【工作流 DAG】当前还没有任务节点。', data: dag }
    }
    const lines = [
      `【工作流 DAG】共 ${dag.nodes.length} 个任务 · ${dag.edges.length} 条依赖边 · ${dag.waves.length} 个阶段`,
    ]
    dag.waves.forEach((w: any[], idx: number) => {
      const items = w.map(
        (n: any) =>
          `${n.stepKey || n.id}[${n.role || '—'}/${n.status}${n.blockedBy?.length ? `←${n.blockedBy.length}前置` : ''}]`,
      )
      lines.push(`- 阶段 ${idx + 1}：${items.join(' · ')}`)
    })
    return { ok: true, command: 'ensemble', subcommand: 'dag', text: lines.join('\n'), data: dag }
  }

  if (explicitSub === 'worktrees' || explicitSub === 'wt') {
    const tasksRes = await board.listTasks({ actor })
    const wtTasks = (tasksRes?.items || []).filter((t: any) => t.worktree?.status === 'active')
    if (!wtTasks.length) {
      return {
        ok: true,
        command: 'ensemble',
        subcommand: 'worktrees',
        text: '【隔离工作树】当前没有待处理的活跃 worktree 分支。',
        data: { items: [] },
      }
    }
    const items: any[] = []
    const lines = [`【隔离工作树（${wtTasks.length}）】`]
    for (const t of wtTasks.slice(0, 12)) {
      const info = board.worktreeStatus ? await board.worktreeStatus(t.id, { actor }).catch(() => null) : null
      const stateTag =
        info?.conflicts?.length > 0
          ? `冲突(${info.conflicts.length})`
          : info?.mainDirty
            ? '主工作区有改动'
            : info?.hasChanges
              ? `可合并(${info.files?.length || 0}文件)`
              : '无改动'
      const vTag = t.verification?.status ? ` · 验收:${t.verification.status}` : ''
      lines.push(
        `- ${t.id} [${t.role || '—'}] \`${t.worktree.branch}\` · ${stateTag}${vTag} — ${String(t.goal || '').slice(0, 48)}`,
      )
      items.push({ taskId: t.id, role: t.role, branch: t.worktree.branch, goal: t.goal, inspect: info })
    }
    return { ok: true, command: 'ensemble', subcommand: 'worktrees', text: lines.join('\n'), data: { items } }
  }

  if (explicitSub === 'budget') {
    const summary = board.budgetSummary?.({ actor }) || {
      ok: true,
      totalTokens: 0,
      surfaceTokens: 0,
      taskTokenBudget: 0,
      dispatcherTokenBudget: 0,
      taskCount: 0,
      exceededTasks: [],
    }
    const lines = [
      '【合奏 Token 预算】',
      `- 累计消耗：${summary.totalTokens} tokens（涉及 ${summary.taskCount} 个任务）`,
      `- 单任务熔断上限：${summary.taskTokenBudget ? `${summary.taskTokenBudget} tokens` : '未限制'}`,
      `- 调度员总预算上限：${summary.dispatcherTokenBudget ? `${summary.dispatcherTokenBudget} tokens` : '未限制'}`,
      ...(summary.exceededTasks?.length ? [`- 已触发熔断的任务：${summary.exceededTasks.join('、')}`] : []),
    ]
    return { ok: true, command: 'ensemble', subcommand: 'budget', text: lines.join('\n'), data: summary }
  }

  if (explicitSub === 'approvals') {
    const res = board.listApprovals({ actor })
    const items = res?.items || []
    const histCount = (res?.recentlyResolved || []).length
    if (!items.length) {
      return {
        ok: true,
        command: 'ensemble',
        subcommand: 'approvals',
        text: `【待审批】当前没有待审批项${histCount ? `（近期已处理 ${histCount} 条，可在看板「审计」页查看）` : ''}。`,
        data: res,
      }
    }
    const lines = [
      `【待审批（${items.length}）】使用 \`/approve <id>\` 或 \`/reject <id>\` 快速处理：`,
      ...items.map(
        (a: any) =>
          `- \`${a.id}\` [${a.role || 'worker'}] ${a.toolName || ''}${a.command ? ` \`${String(a.command).slice(0, 80)}\`` : ''}`,
      ),
    ]
    return { ok: true, command: 'ensemble', subcommand: 'approvals', text: lines.join('\n'), data: res }
  }

  // Default: if `/ensemble` is invoked with no args from a non-dispatcher session with no teams/tasks,
  // start a new dispatcher session in one step (Roadmap UX). Otherwise show status.
  const [teamsRes, tasksRes] = await Promise.all([board.listTeams({ actor }), board.listTasks({ actor })])
  const teams = teamsRes?.items || []
  const tasks = tasksRes?.items || []
  const curPreset = sessionId ? effAdapter?.getSession?.(sessionId)?.header?.agentPreset : null
  const inEnsembleContext = curPreset === DISPATCHER_PRESET || teams.length > 0 || tasks.length > 0
  if (!explicitSub && !inEnsembleContext && effAdapter?.createSession) {
    const started = await startDispatcherSession({ adapter: effAdapter, store: board?.store, sessionId, cwd })
    if (started.ok) {
      return {
        ok: true,
        command: 'ensemble',
        subcommand: 'start',
        text: `【合奏】当前会话未绑定调度员，已一键启动新的调度员会话 \`${started.sessionId}\`（目录：\`${started.cwd}\`）。请切换到该会话开始派活。`,
        data: started,
      }
    }
  }

  const active = tasks.filter((t: any) =>
    ['running', 'starting', 'queued', 'blocked', 'needs-takeover'].includes(t.status),
  )
  const activeWorktrees = tasks.filter((t: any) => t.worktree?.status === 'active')
  const approvals = board.listApprovals({ actor })?.items || []
  const budget = board.budgetSummary?.({ actor })
  const mode = actor ? board.approvalModeOf(actor) : 'ask'
  const lines = [
    `【合奏状态】小队 ${teams.length} 个 · 进行中任务 ${active.length}/${tasks.length}${activeWorktrees.length ? ` · 隔离分支 ${activeWorktrees.length}` : ''} · 待审批 ${approvals.length} · 审批模式 ${mode}`,
    ...(budget?.totalTokens
      ? [
          `- Token 消耗：${budget.totalTokens}${budget.dispatcherTokenBudget ? ` / ${budget.dispatcherTokenBudget}` : ''}`,
        ]
      : []),
    ...(active.length
      ? active
          .slice(0, 6)
          .map((t: any) => `- ${t.id} [${t.role || '—'}/${t.status}] ${String(t.goal || '').slice(0, 60)}`)
      : ['- 当前无运行中任务']),
  ]
  return {
    ok: true,
    command: 'ensemble',
    subcommand: 'status',
    text: lines.join('\n'),
    data: {
      teams: teams.length,
      tasks: tasks.length,
      active: active.length,
      activeWorktrees: activeWorktrees.length,
      approvals: approvals.length,
      mode,
      budget,
    },
  }
}

export async function executeSlashCommand({
  board,
  adapter,
  sessionId,
  rawText,
  cwd,
}: {
  board: any
  adapter?: DshAdapter | null
  sessionId?: string | null
  rawText: string
  cwd?: string | null
}) {
  const text = String(rawText || '').trim()
  const m = text.match(/^\/(ensemble|approve|reject|mode)(?:\s+([\s\S]*))?$/i)
  if (!m) return null
  const cmd = m[1].toLowerCase()
  const argsText = (m[2] || '').trim()
  if (cmd === 'ensemble') return executeEnsembleCommand({ board, adapter, sessionId, argsText, cwd })
  if (cmd === 'approve') return executeApproveCommand({ board, sessionId, argsText, allow: true })
  if (cmd === 'reject') return executeApproveCommand({ board, sessionId, argsText, allow: false })
  return executeModeCommand({ board, sessionId, argsText })
}

function parseCommandInput(input: any = {}) {
  if (typeof input === 'string') return { sessionId: null, argsText: input, cwd: null }
  const sessionId = input?.sessionId || input?.actor || input?.agent?.id || input?.session?.id || null
  const rawArgs = input?.args ?? input?.rawArgs ?? input?.text ?? ''
  const argsText = Array.isArray(rawArgs) ? rawArgs.join(' ') : String(rawArgs || '')
  const cwd = input?.cwd || input?.session?.header?.cwd || null
  return { sessionId: sessionId ? String(sessionId) : null, argsText, cwd }
}

export function registerEnsembleCommands({
  adapter,
  board,
  registry,
}: {
  adapter: DshAdapter
  board: any
  /** DSH `commands` service (from a child context that injects it); defaults to the adapter's ctx. */
  registry?: any
}): () => void {
  const disposers = [
    adapter.registerCommand(
      {
        name: 'ensemble',
        description:
          '启动调度员会话或查看合奏小队状态（start | status | dag | worktrees | budget | approvals | mode | help）',
        usage: '/ensemble [start [目标] | status | dag | worktrees | budget | approvals | mode | help]',
        async execute(input: any = {}) {
          const { sessionId, argsText, cwd } = parseCommandInput(input)
          return executeEnsembleCommand({ board, adapter, sessionId, argsText, cwd })
        },
      },
      registry,
    ),
    adapter.registerCommand(
      {
        name: 'approve',
        description: '批准一条或全部待审批的成员高风险命令（/approve [id|all]）',
        usage: '/approve [approvalId|all]',
        async execute(input: any = {}) {
          const { sessionId, argsText } = parseCommandInput(input)
          return executeApproveCommand({ board, sessionId, argsText, allow: true })
        },
      },
      registry,
    ),
    adapter.registerCommand(
      {
        name: 'reject',
        description: '拒绝一条或全部待审批的成员高风险命令（/reject [id|all]）',
        usage: '/reject [approvalId|all]',
        async execute(input: any = {}) {
          const { sessionId, argsText } = parseCommandInput(input)
          return executeApproveCommand({ board, sessionId, argsText, allow: false })
        },
      },
      registry,
    ),
    adapter.registerCommand(
      {
        name: 'mode',
        description: '查看或切换当前会话的审批模式（ask | dispatcher | auto）',
        usage: '/mode [ask|dispatcher|auto]',
        async execute(input: any = {}) {
          const { sessionId, argsText } = parseCommandInput(input)
          return executeModeCommand({ board, sessionId, argsText })
        },
      },
      registry,
    ),
  ]
  return () => {
    for (const fn of disposers) {
      try {
        fn?.()
      } catch {
        /* ignore */
      }
    }
  }
}

/** Backwards-compatible alias for `registerEnsembleCommands`. */
export const registerEnsembleCommand = registerEnsembleCommands
