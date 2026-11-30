/**
 * `/ensemble` slash command handler + optional DSH `ctx.commands` registration.
 * Works both through DSH's native command registry (when available) and through the
 * dispatcher chat fast-path so users can inspect status, budget, approvals, or approval mode.
 */
import type { DshAdapter } from './dsh-adapter.js'

const HELP_TEXT = [
  '【/ensemble 命令】',
  '- `/ensemble status`：查看当前小队、运行中任务、待审批与 Token 消耗摘要',
  '- `/ensemble budget`：查看 Token 消耗与预算熔断配置',
  '- `/ensemble approvals`：查看当前待审批列表',
  '- `/ensemble mode <ask|dispatcher|auto>`：查看或说明审批模式切换',
  '- `/ensemble help`：显示本帮助',
].join('\n')

export async function executeEnsembleCommand({
  board,
  sessionId,
  argsText,
}: {
  board: any
  sessionId?: string | null
  argsText?: string
}): Promise<{ ok: boolean; subcommand: string; text: string; data?: any }> {
  const parts = String(argsText || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
  const sub = (parts[0] || 'status').toLowerCase()
  const actor = sessionId || undefined

  if (sub === 'help' || sub === '-h' || sub === '--help') {
    return { ok: true, subcommand: 'help', text: HELP_TEXT }
  }

  if (sub === 'budget') {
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
    return { ok: true, subcommand: 'budget', text: lines.join('\n'), data: summary }
  }

  if (sub === 'approvals') {
    const res = board.listApprovals({ actor })
    const items = res?.items || []
    if (!items.length) {
      return { ok: true, subcommand: 'approvals', text: '【待审批】当前没有待审批项。', data: res }
    }
    const lines = [
      `【待审批（${items.length}）】`,
      ...items.map(
        (a: any) =>
          `- ${a.id} [${a.role || 'worker'}] ${a.toolName || ''}${a.command ? ` \`${String(a.command).slice(0, 80)}\`` : ''}`,
      ),
    ]
    return { ok: true, subcommand: 'approvals', text: lines.join('\n'), data: res }
  }

  if (sub === 'mode') {
    const target = parts[1]?.toLowerCase()
    const current = actor ? board.approvalModeOf(actor) : 'ask'
    if (!target) {
      return {
        ok: true,
        subcommand: 'mode',
        text: `当前审批模式：${current}（可选：ask | dispatcher | auto）。在对话里直接说「开启全自动」「让调度员监管审批」或「恢复审批」即可切换。`,
        data: { mode: current },
      }
    }
    if (!['ask', 'dispatcher', 'auto'].includes(target)) {
      return { ok: false, subcommand: 'mode', text: `未知审批模式 ${target}；请使用 ask | dispatcher | auto。` }
    }
    const res = board.setApprovalMode({ actor, mode: target })
    return {
      ok: Boolean(res?.ok),
      subcommand: 'mode',
      text: res?.ok ? res.message || `审批模式已切换为 ${target}` : res?.error || '无法切换审批模式',
      data: res,
    }
  }

  // Default: status
  const [teamsRes, tasksRes] = await Promise.all([board.listTeams({ actor }), board.listTasks({ actor })])
  const teams = teamsRes?.items || []
  const tasks = tasksRes?.items || []
  const active = tasks.filter((t: any) => ['running', 'starting', 'queued', 'needs-takeover'].includes(t.status))
  const approvals = board.listApprovals({ actor })?.items || []
  const budget = board.budgetSummary?.({ actor })
  const mode = actor ? board.approvalModeOf(actor) : 'ask'
  const lines = [
    `【合奏状态】小队 ${teams.length} 个 · 进行中任务 ${active.length}/${tasks.length} · 待审批 ${approvals.length} · 审批模式 ${mode}`,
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
    subcommand: 'status',
    text: lines.join('\n'),
    data: {
      teams: teams.length,
      tasks: tasks.length,
      active: active.length,
      approvals: approvals.length,
      mode,
      budget,
    },
  }
}

export function registerEnsembleCommand({ adapter, board }: { adapter: DshAdapter; board: any }): () => void {
  return adapter.registerCommand({
    name: 'ensemble',
    description: '查看或管理合奏小队状态（status | budget | approvals | mode | help）',
    async execute(input: any = {}) {
      const sessionId = input?.sessionId || input?.actor || null
      const argsText = typeof input === 'string' ? input : input?.args || input?.text || ''
      return executeEnsembleCommand({ board, sessionId, argsText })
    },
  })
}
