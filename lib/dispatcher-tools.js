/**
 * Dispatcher-only tools. Registered from the dispatch-front preset composition
 * so worker sessions do not see dispatch_* tools.
 */
import { defineTool } from '@deepseek-ai/dsh-tools'

export const name = 'dsh-dispatch-board/dispatcher-tools'
export const inject = ['tools', 'sessionController', 'dispatchBoard']

function boardOf(ctx) {
  const board = ctx.dispatchBoard
  if (!board) throw new Error('dispatchBoard service is not available')
  return board
}

function sourceSessionId(exec) {
  return exec?.agent?.id ? String(exec.agent.id) : undefined
}

function pack(value) {
  return {
    ok: value?.ok !== false,
    summary: JSON.stringify(value, (_k, v) => (typeof v === 'function' ? undefined : v)),
  }
}

const output = {
  schema: {
    type: 'object',
    additionalProperties: false,
    properties: {
      ok: { type: 'boolean', required: true },
      summary: { type: 'string', required: true },
    },
  },
  render(_args, value) {
    return [{ type: 'text', text: value.summary }]
  },
}

const memberItems = {
  type: 'object',
  additionalProperties: false,
  properties: {
    role: { type: 'string', required: true, description: '角色名，例如 fixer、reviewer。' },
    preset: { type: 'string', description: 'agent preset，默认 dispatch-worker。' },
    model: { type: 'string', description: '模型 id。' },
    provider: { type: 'string', description: '模型 provider。' },
    maxConcurrent: { type: 'integer', description: '该角色同时运行的任务上限，默认 1。' },
    mode: { type: 'string', description: "ephemeral（默认，插件为每任务新建独立会话，结束后归档）或 resident（常驻会话，复用 member.sessionId）。" },
  },
}

export function apply(ctx) {
  const actorOf = (exec) => sourceSessionId(exec)

  ctx.tools.register(defineTool({
    name: 'dispatch_create_task',
    description: '把一项工作派给 worker。若指定 team，按团队 routing 选角色并尊重 maxConcurrent 排队。信息基本够用时立刻调用，不要先空谈计划。团队必须已在当前调度员范围内。',
    parameters: {
      goal: { type: 'string', required: true, description: '给用户看的任务目标，一句话。' },
      prompt: { type: 'string', description: '写给 worker 的完整说明；缺省则使用 goal。' },
      team: { type: 'string', description: '团队 id。指定后由 routing 选角色，工作目录默认用团队 project。' },
      type: { type: 'string', description: '任务类型，供 routing 使用，例如 bug、review。' },
      role: { type: 'string', description: '可选，强制指定角色，跳过 routing。' },
      workerPreset: { type: 'string', description: '无团队时的 worker preset，默认 dispatch-worker。' },
    },
    output,
    async execute(args, exec) {
      const actor = actorOf(exec)
      return pack(await boardOf(ctx).createTask({
        goal: args.goal,
        prompt: args.prompt,
        team: args.team,
        type: args.type,
        role: args.role,
        workerPreset: args.workerPreset,
        sourceSessionId: actor,
        actor,
        source: 'dispatch_create_task',
      }))
    },
  }))

  ctx.tools.register(defineTool({
    name: 'dispatch_list_tasks',
    description: '列出当前调度员范围内的任务及 worker 状态。范围外的任务不会出现。',
    parameters: {},
    output,
    async execute(_args, exec) {
      return pack(await boardOf(ctx).listTasks({ actor: actorOf(exec) }))
    },
  }))

  ctx.tools.register(defineTool({
    name: 'dispatch_task_status',
    description: '查看范围内单个任务或已纳管会话的状态与最近事件。范围外返回 not-in-scope。',
    parameters: {
      taskId: { type: 'string', description: '任务 id。' },
      sessionId: { type: 'string', description: '已纳管的会话 id（含外部自建会话）。' },
    },
    output,
    async execute(args, exec) {
      return pack(await boardOf(ctx).taskStatus(args.taskId, { actor: actorOf(exec), sessionId: args.sessionId }))
    },
  }))

  ctx.tools.register(defineTool({
    name: 'dispatch_send_note',
    description: '向范围内正在执行的 worker 或已纳管会话插话（steer）。',
    parameters: {
      taskId: { type: 'string', description: '任务 id。' },
      sessionId: { type: 'string', description: '已纳管的会话 id。' },
      note: { type: 'string', required: true, description: '插话内容。' },
    },
    output,
    async execute(args, exec) {
      return pack(await boardOf(ctx).sendNote(args.taskId, args.note, { actor: actorOf(exec), sessionId: args.sessionId }))
    },
  }))

  ctx.tools.register(defineTool({
    name: 'dispatch_cancel',
    description: '取消范围内的任务或已纳管会话。',
    parameters: {
      taskId: { type: 'string', description: '任务 id。' },
      sessionId: { type: 'string', description: '已纳管的会话 id。' },
      reason: { type: 'string', description: '取消原因。' },
    },
    output,
    async execute(args, exec) {
      return pack(await boardOf(ctx).cancelTask(args.taskId, args.reason, { actor: actorOf(exec), sessionId: args.sessionId }))
    },
  }))

  ctx.tools.register(defineTool({
    name: 'dispatch_reassign',
    description: '改派范围内的任务。可换角色或团队；跨团队时两边都必须在当前调度员范围内。',
    parameters: {
      taskId: { type: 'string', required: true, description: '任务 id。' },
      note: { type: 'string', description: '改派说明。' },
      team: { type: 'string', description: '目标团队 id；跨团队需两边都在范围内。' },
      role: { type: 'string', description: '目标角色。' },
      type: { type: 'string', description: '可选任务类型，供目标团队 routing 使用。' },
      workerPreset: { type: 'string', description: '无团队时的新 preset。' },
      provider: { type: 'string', description: '可选模型 provider。' },
      model: { type: 'string', description: '可选模型 id。' },
    },
    output,
    async execute(args, exec) {
      return pack(await boardOf(ctx).reassignTask({ ...args, actor: actorOf(exec) }))
    },
  }))

  ctx.tools.register(defineTool({
    name: 'dispatch_list_approvals',
    description: '查看当前调度员范围内的待审批队列。范围外的审批不会出现，仍走官方流程。',
    parameters: {},
    output,
    async execute(_args, exec) {
      return pack(boardOf(ctx).listApprovals({ actor: actorOf(exec) }))
    },
  }))

  ctx.tools.register(defineTool({
    name: 'dispatch_decide_approval',
    description: '批准或拒绝一条范围内的待审批请求。仅在用户明确表态后调用。范围外返回 not-in-scope。',
    parameters: {
      approvalId: { type: 'string', required: true, description: '审批项 id。' },
      allow: { type: 'boolean', required: true, description: 'true 批准，false 拒绝。' },
    },
    output,
    async execute(args, exec) {
      return pack(boardOf(ctx).decideApproval(args.approvalId, args.allow, { actor: actorOf(exec) }))
    },
  }))

  ctx.tools.register(defineTool({
    name: 'dispatch_remember_preference',
    description: '把用户的稳定偏好写入调度员本地 KV（JSON 文件）。',
    parameters: {
      key: { type: 'string', required: true, description: '偏好键，例如 language、cwd。' },
      value: { type: 'string', required: true, description: '偏好值。' },
      note: { type: 'string', description: '可选备注。' },
    },
    output,
    async execute(args) {
      const saved = boardOf(ctx).remember(args.key, args.value, args.note)
      return pack({ ok: true, saved })
    },
  }))

  ctx.tools.register(defineTool({
    name: 'dispatch_remember_convention',
    description: '记住某个项目的约定，之后派给任何后端的 worker 开工时都会注入。',
    parameters: {
      project: { type: 'string', description: '项目路径，缺省为通配。' },
      text: { type: 'string', required: true, description: '约定正文。' },
      note: { type: 'string', description: '可选备注。' },
    },
    output,
    async execute(args) {
      const saved = boardOf(ctx).setConvention(args.project, args.text, args.note)
      return pack({ ok: true, saved })
    },
  }))

  ctx.tools.register(defineTool({
    name: 'dispatch_takeover',
    description: '接管一条 needs-takeover 的任务：取消旧后端，在当前调度员下带上下文摘要续跑或改派。',
    parameters: {
      taskId: { type: 'string', required: true, description: '任务 id。' },
      note: { type: 'string', description: '可选说明。' },
    },
    output,
    async execute(args, exec) {
      return pack(await boardOf(ctx).takeoverTask({ taskId: args.taskId, note: args.note, actor: actorOf(exec) }))
    },
  }))

  ctx.tools.register(defineTool({
    name: 'dispatch_team_create',
    description: '创建一个调度团队（目录项）。创建后默认不在范围内，需再用 dispatch_scope_add 并经用户确认后才能派单。',
    parameters: {
      id: { type: 'string', description: '团队 id，缺省自动生成。' },
      name: { type: 'string', required: true, description: '团队显示名。' },
      project: { type: 'string', description: '工作目录或仓库路径。' },
      members: { type: 'array', description: '成员列表。', items: memberItems },
      defaultRole: { type: 'string', description: 'routing 默认角色。' },
      approvalPolicy: {
        type: 'object',
        description: '本团队审批策略（只能在全局规则上收紧：增加风险规则或缩短超时）。',
        additionalProperties: false,
        properties: {
          riskTools: { type: 'array', items: { type: 'string' }, description: '额外或并列的风险工具名。' },
          riskPatterns: { type: 'array', items: { type: 'string' }, description: '额外风险命令模式。' },
          holdTimeoutMs: { type: 'integer', description: '本团队超时（毫秒），不得长于全局。' },
          holdMode: { type: 'string', description: 'approval-seam 或 pre-execute-bypass。' },
        },
      },
      routingRules: {
        type: 'array',
        description: 'routing 规则。',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            type: { type: 'string', description: '匹配的任务类型。' },
            keywords: { type: 'array', items: { type: 'string' }, description: '匹配 goal/prompt 的关键词。' },
            role: { type: 'string', required: true, description: '命中后使用的角色。' },
          },
        },
      },
    },
    output,
    async execute(args, exec) {
      return pack(await boardOf(ctx).createTeam({
        id: args.id,
        name: args.name,
        project: args.project,
        members: args.members,
        routing: { defaultRole: args.defaultRole, rules: args.routingRules || [] },
        approvalPolicy: args.approvalPolicy,
        actor: actorOf(exec),
      }))
    },
  }))

  ctx.tools.register(defineTool({
    name: 'dispatch_team_update',
    description: '修改范围内一个团队的名称、项目、成员或 routing。',
    parameters: {
      teamId: { type: 'string', required: true, description: '团队 id。' },
      name: { type: 'string', description: '新的显示名。' },
      project: { type: 'string', description: '新的工作目录。' },
      members: { type: 'array', items: memberItems, description: '替换成员列表。' },
      defaultRole: { type: 'string', description: 'routing 默认角色。' },
      approvalPolicy: {
        type: 'object',
        description: '本团队审批策略（只能收紧全局规则）。文件团队的修改会写成 overlay，不回写声明文件。',
        additionalProperties: false,
        properties: {
          riskTools: { type: 'array', items: { type: 'string' } },
          riskPatterns: { type: 'array', items: { type: 'string' } },
          holdTimeoutMs: { type: 'integer' },
          holdMode: { type: 'string' },
        },
      },
    },
    output,
    async execute(args, exec) {
      return pack(await boardOf(ctx).updateTeam({
        id: args.teamId,
        name: args.name,
        project: args.project,
        members: args.members,
        routing: args.defaultRole ? { defaultRole: args.defaultRole } : undefined,
        approvalPolicy: args.approvalPolicy,
        actor: actorOf(exec),
      }))
    },
  }))

  ctx.tools.register(defineTool({
    name: 'dispatch_team_disable',
    description: '停用或重新启用范围内的团队（高风险：必须在用户确认后将 confirm 设为 true）。停用后不能再向该团队派单。',
    parameters: {
      teamId: { type: 'string', required: true, description: '团队 id。' },
      enabled: { type: 'boolean', description: 'true 表示重新启用，默认 false（停用）。' },
      confirm: { type: 'boolean', required: true, description: '用户明确确认后为 true。' },
    },
    output,
    async execute(args, exec) {
      return pack(await boardOf(ctx).disableTeam({
        teamId: args.teamId,
        enabled: args.enabled === true,
        confirm: args.confirm,
        actor: actorOf(exec),
      }))
    },
  }))

  ctx.tools.register(defineTool({
    name: 'dispatch_team_delete',
    description: '删除范围内的团队（高风险：必须在用户确认后将 confirm 设为 true）。文件声明的团队会写入屏蔽并停用，需编辑或删除声明文件后才会真正移除。',
    parameters: {
      teamId: { type: 'string', required: true, description: '团队 id。' },
      confirm: { type: 'boolean', required: true, description: '用户明确确认后为 true。' },
    },
    output,
    async execute(args, exec) {
      return pack(await boardOf(ctx).deleteTeam({
        teamId: args.teamId,
        confirm: args.confirm,
        actor: actorOf(exec),
      }))
    },
  }))

  ctx.tools.register(defineTool({
    name: 'dispatch_team_list',
    description: '列出当前调度员范围内的团队及成员负载（运行中/排队）。',
    parameters: {},
    output,
    async execute(_args, exec) {
      return pack(await boardOf(ctx).listTeams({ actor: actorOf(exec) }))
    },
  }))

  ctx.tools.register(defineTool({
    name: 'dispatch_team_status',
    description: '查看范围内一个团队的成员与负载。范围外返回 not-in-scope。',
    parameters: {
      teamId: { type: 'string', required: true, description: '团队 id。' },
    },
    output,
    async execute(args, exec) {
      return pack(await boardOf(ctx).teamStatus(args.teamId, { actor: actorOf(exec) }))
    },
  }))

  ctx.tools.register(defineTool({
    name: 'dispatch_scope_add',
    description: '把团队、项目目录或会话加入当前调度员的管理范围（敏感操作：必须在用户确认后将 confirm 设为 true）。默认不管任何东西。同一团队/项目/会话同一时间只能归属一个调度员；若已被他人纳管会返回冲突（含归属调度员 id），需对方先 remove。项目与其下会话/团队视为重叠。',
    parameters: {
      teams: { type: 'array', items: { type: 'string' }, description: '要加入的团队 id。' },
      projects: { type: 'array', items: { type: 'string' }, description: '要加入的项目目录。' },
      sessions: { type: 'array', items: { type: 'string' }, description: '要加入的会话 id（可纳管外部自建会话）。' },
      confirm: { type: 'boolean', required: true, description: '用户明确确认后为 true。' },
    },
    output,
    async execute(args, exec) {
      return pack(await boardOf(ctx).addScope({
        actor: actorOf(exec),
        teams: args.teams,
        projects: args.projects,
        sessions: args.sessions,
        confirm: args.confirm,
      }))
    },
  }))

  ctx.tools.register(defineTool({
    name: 'dispatch_scope_remove',
    description: '从当前调度员范围中移除团队、项目或会话。',
    parameters: {
      teams: { type: 'array', items: { type: 'string' }, description: '要移除的团队 id。' },
      projects: { type: 'array', items: { type: 'string' }, description: '要移除的项目目录。' },
      sessions: { type: 'array', items: { type: 'string' }, description: '要移除的会话 id。' },
    },
    output,
    async execute(args, exec) {
      return pack(boardOf(ctx).removeScope({
        actor: actorOf(exec),
        teams: args.teams,
        projects: args.projects,
        sessions: args.sessions,
      }))
    },
  }))

  ctx.tools.register(defineTool({
    name: 'dispatch_scope_list',
    description: '查看当前调度员的管理范围（teams / projects / sessions）。默认为空，不管任何东西。',
    parameters: {},
    output,
    async execute(_args, exec) {
      return pack(boardOf(ctx).listScope({ actor: actorOf(exec) }))
    },
  }))


  ctx.tools.register(defineTool({
    name: 'dispatch_bind_identity',
    description: '把当前调度员会话绑定到固定身份 dispatcherId。范围、偏好与任务所有权归该身份。同一身份同时只能有一个在线会话；原会话离线后，新会话绑定即接管，无需再转移范围。',
    parameters: {
      dispatcherId: { type: 'string', required: true, description: '调度员身份 id。' },
    },
    output,
    async execute(args, exec) {
      return pack(boardOf(ctx).bindDispatcher({
        sessionId: actorOf(exec),
        dispatcherId: args.dispatcherId,
        actor: actorOf(exec),
      }))
    },
  }))

  ctx.tools.register(defineTool({
    name: 'dispatch_identity_status',
    description: '查看当前会话绑定的调度员身份、是否在线、以及该身份的范围。',
    parameters: {},
    output,
    async execute(_args, exec) {
      return pack(boardOf(ctx).identityStatus({ actor: actorOf(exec), sessionId: actorOf(exec) }))
    },
  }))
}
