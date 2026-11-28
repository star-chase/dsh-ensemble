/**
 * Dispatcher-only tools. Registered from the dispatch-front preset composition
 * so worker sessions do not see dispatch_* tools.
 */
import { defineTool } from '@deepseek-ai/dsh-tools'

export const name = 'dsh-ensemble/dispatcher-tools'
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
    description: { type: 'string', description: '这个成员擅长/负责什么（调度员据此自己挑人，插件不做关键词路由）。' },
    cwd: { type: 'string', description: '成员的固定工作目录，创建成员时定死；调度员派单时不能指定或更改。缺省用团队 project。' },
    thinking: { type: 'string', description: '思考档位（推理强度 id，如 low/medium/high），缺省用模型默认。' },
    maxConcurrent: { type: 'integer', description: '该角色同时运行的任务上限，默认 1。' },
    lifecycle: { type: 'string', description: "ephemeral（默认，插件为每任务新建独立会话，结束后归档）或 resident（常驻会话，复用 member.sessionId）。" },
    mode: { type: 'string', description: '成员的固定审批模式：readonly（只读，禁止改文件）、write（默认，可在任务目录内读写）、auto（自动批准通过硬检查的升级请求）。创建会话时定死，worker 自己改不了。' },
    writeGlobs: { type: 'array', items: { type: 'string' }, description: "可选：该成员只能写这些路径，例如 ['**/*.md']。" },
    kind: { type: 'string', description: "可选：verifier = 验收成员（检查别人完成的改动、跑测试、给出 pass/fail），只能是只读；最好用与写代码成员不同的模型。" },
  },
}

const verifySchema = {
  type: 'object',
  additionalProperties: false,
  description: '可选：小队的验收策略（由用户在确认卡上决定）。off 不验收；suggest 写手完成后提醒你安排验收；auto 写手完成后插件自动交给验收成员（有验收成员时的默认；验收结束前不会中途叫醒你）。',
  properties: {
    policy: { type: 'string', required: true, description: 'off | suggest | auto' },
    role: { type: 'string', description: 'auto 时固定用哪个验收成员（缺省：优先与写手模型不同的 verifier）。' },
    maxRounds: { type: 'integer', description: '验收→修复最多几轮（1~3，默认 2）。' },
  },
}

// Public task brief (shown on the board and to the member; checked against the file snapshot, never blocks a write).
const briefSchema = {
  type: 'object',
  additionalProperties: false,
  description: '可选的公开任务简报：负责什么、不要碰什么、怎样算完成。会显示在看板上并写进成员的任务说明；完成后插件用文件快照核对，改了 mustNotTouch 或超出 owns 的文件会被标出来（不会拦截写入）。路径写相对成员工作目录，例如 shopkit/pricing.py、tests/、**/*.md。',
  properties: {
    owns: { type: 'array', items: { type: 'string' }, description: '这个任务负责（预计会改）的文件/目录/通配，1~3 项即可。' },
    mustNotTouch: { type: 'array', items: { type: 'string' }, description: '不要碰的文件/目录（例如别的成员正在改的、用户说不要动的）。' },
    done: { type: 'string', description: '怎样算完成，一句话（例如“pytest 全过，并在 README 写清公式”）。' },
  },
}

export function apply(ctx) {
  const actorOf = (exec) => sourceSessionId(exec)

  ctx.tools.register(defineTool({
    name: 'dispatch_create_task',
    description: '把一项工作派给 worker。先用 dispatch_team_list 看范围内每个成员的职责、模式、生命周期、工作目录和忙闲，再由你明确指定 team 和 role（插件不做关键词路由，也不会替你改选）；插件只校验该团队在范围内、角色存在、模式符合你的要求（mode），不合适会返回清楚的错误和成员名单。工作目录由成员定义固定，不能在这里指定。信息基本够用时立刻调用。若用户还没有提出具体任务，不要调用本工具去发明一项工作。',
    parameters: {
      goal: { type: 'string', required: true, description: '给用户看的任务目标，一句话。' },
      prompt: { type: 'string', description: '写给 worker 的完整说明；缺省则使用 goal。' },
      team: { type: 'string', description: '团队 id（范围内有团队时必填）。' },
      role: { type: 'string', description: '成员角色（有团队时必填，由你根据成员职责选择）。' },
      mode: { type: 'string', description: '可选：这项工作需要的权限模式 readonly|write|auto；所选成员模式不符时被拒绝（例如要改文件却选了只读成员）。' },
      workerPreset: { type: 'string', description: '无团队时的 worker preset，默认 dispatch-worker。' },
      risk: { type: 'boolean', description: '这项工作涉及删除/清空数据或文件、重写整个仓库、批量改名、更换语言或框架等破坏性或大范围操作时置 true。插件本身也会检测这类意图；命中就不会派出，而是生成待用户确认的请求，你会拿到 needs-user-confirm，必须马上告诉用户。' },
      riskReason: { type: 'string', description: '置 risk 时说明为什么高风险。' },
      brief: briefSchema,
      verifyWith: { type: 'string', description: '可选：完成后自动交给这个只读成员验收（role）。不通过时插件会把问题交回写手修，最多 2 轮（小队可设 1~3）。优先选与写手模型不同的成员。' },
      verifyTeam: { type: 'string', description: '可选：verifyWith 所在的小队（缺省同一小队）。' },
      verify: { type: 'boolean', description: '可选：false = 这项小改动不需要验收（小队有效策略为自动验收时无效，包括有验收成员时的默认 auto）。' },
    },
    output,
    async execute(args, exec) {
      const actor = actorOf(exec)
      return pack(await boardOf(ctx).createTask({
        brief: args.brief,
        verifyWith: args.verifyWith,
        verifyTeam: args.verifyTeam,
        verify: args.verify,
        goal: args.goal,
        prompt: args.prompt,
        team: args.team,
        mode: args.mode,
        role: args.role,
        workerPreset: args.workerPreset,
        risk: args.risk === true,
        riskReason: args.riskReason,
        sourceSessionId: actor,
        actor,
        source: 'dispatch_create_task',
      }))
    },
  }))

  ctx.tools.register(defineTool({
    name: 'dispatch_verify_task',
    description: '把一项已完成（succeeded）的改动交给只读成员验收（第一档：你自己决定）。验收成员读改动、跑测试，用 member_report 给出 pass/fail 和问题；不通过时插件会自动把问题交回原写手修，再复验，最多 2 轮（小队可设 1~3），有最终结果才通知你。验收成员必须是只读成员、工作目录覆盖任务目录、不能是写手本人；优先选与写手模型不同的（dispatch_team_list 里有每个成员的 model）。验收通过前对用户只说“已改完，正在验收”。',
    parameters: {
      taskId: { type: 'string', required: true, description: '要验收的任务 id（写手的任务）。' },
      role: { type: 'string', required: true, description: '验收成员的 role（由你选，插件不代选）。' },
      team: { type: 'string', description: '验收成员所在小队（缺省同一小队）。' },
      focus: { type: 'string', description: '可选：希望重点检查什么（例如用户最在意的行为）。' },
      maxRounds: { type: 'integer', description: '可选：验收→修复最多几轮（1~3）。' },
    },
    output,
    async execute(args, exec) {
      return pack(await boardOf(ctx).verifyTask({ actor: actorOf(exec), taskId: args.taskId, role: args.role, team: args.team, focus: args.focus, maxRounds: args.maxRounds }))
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
    description: '改派范围内的任务。可换角色或团队；跨团队时两边都必须在当前调度员范围内。不会改动原会话的模式：要换权限就换到模式合适的成员（role 或 mode）。任务目标会更新为 goal，用户的约束原话放在 note，会写进新 worker 的任务说明。',
    parameters: {
      taskId: { type: 'string', required: true, description: '任务 id。' },
      goal: { type: 'string', description: '改派后的新目标（一句话，用户的新指令）；缺省用 note。' },
      note: { type: 'string', description: '用户的约束原话，例如“不要改代码，只在 README 写清公式”。会逐字传给新 worker。' },
      mode: { type: 'string', description: '要求新成员的模式 readonly|write|auto；所选 role 的模式不符则拒绝（不会代选）。' },
      team: { type: 'string', description: '目标团队 id；跨团队需两边都在范围内。' },
      role: { type: 'string', description: '目标角色（跨团队时必填；同团队缺省保持原角色）。由你根据成员职责选。' },
      workerPreset: { type: 'string', description: '无团队时的新 preset。' },
      provider: { type: 'string', description: '可选模型 provider。' },
      model: { type: 'string', description: '可选模型 id。' },
      risk: { type: 'boolean', description: '改派后的工作涉及删除/清空、重写整个仓库、批量改名、换语言/框架等破坏性或大范围操作时置 true；插件也会检测，命中则返回 needs-user-confirm，不会改派，必须告诉用户。' },
      brief: { ...briefSchema, description: '可选：改派后的新简报；缺省沿用原任务的简报。' },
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
    description: '批准或拒绝一条范围内的待审批请求。仅在用户明确表态后调用。范围外返回 not-in-scope；已处理的审批返回 not-found-or-settled。用户偏好“不用逐条汇报”时，结果带 quiet:true，不要再对用户逐条播报。',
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
    description: '把用户的稳定偏好（语言、目录等）写入调度员本地 KV（JSON 文件）。注意：这只是备忘，永远不会放宽任何权限或汇报要求；要放宽第二档操作的汇报，只能由用户在看板上设置。',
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
    name: 'dispatch_draft_team',
    description: '根据用户的自然语言需求起草一支小队（名字、简介、成员：名字/职责/权限/可写范围/工作目录/模型/生命周期）。这只是草稿，不会创建任何东西：草稿会作为确认卡出现在看板「智能体小队」页，并把摘要返回给你，由你转告用户；只有用户在看板上确认后才会创建，并自动加入你的范围。权限只能是默认（write）或更严（readonly），请求 auto 会被收紧；工作目录必须在允许的工作区内；不确定的地方在草稿里写清，让用户在卡上改。',
    parameters: {
      name: { type: 'string', required: true, description: '小队名字。' },
      description: { type: 'string', description: '小队简介（负责什么）。' },
      project: { type: 'string', description: '小队工作区（必须在允许的工作区内）；缺省会在插件默认工作区下新建一个子目录。' },
      prompt: { type: 'string', description: '用户的原话（用于在卡上留痕）。' },
      members: { type: 'array', required: true, description: '成员列表，至少一个；每个成员写清 description，方便之后由你按职责选人。', items: memberItems },
      verify: verifySchema,
    },
    output,
    async execute(args, exec) {
      const result = await boardOf(ctx).draftTeam({
        actor: actorOf(exec),
        prompt: args.prompt,
        name: args.name,
        description: args.description,
        project: args.project,
        members: args.members,
        verify: args.verify,
      })
      if (!result.ok) return pack(result)
      return pack({ ok: true, draftId: result.draft.id, status: 'pending', message: result.message, draft: result.draft.team, notes: result.draft.notes })
    },
  }))

  ctx.tools.register(defineTool({
    name: 'dispatch_team_disable',
    description: '停用范围内的团队，或重新启用你自己停用过的团队（第二档：先做、后汇报——可恢复，会写入看板审计，结果带 mustReport，你必须在下一条回复里告诉用户）。停用后不能再向该团队派单。用户停用的团队你不能启用。',
    parameters: {
      teamId: { type: 'string', required: true, description: '团队 id。' },
      enabled: { type: 'boolean', description: 'true 表示重新启用（仅限你自己停用的），默认 false（停用）。' },
    },
    output,
    async execute(args, exec) {
      return pack(await boardOf(ctx).disableTeam({
        teamId: args.teamId,
        enabled: args.enabled === true,
        actor: actorOf(exec),
      }))
    },
  }))

  ctx.tools.register(defineTool({
    name: 'dispatch_member_add',
    description: '给范围内的团队新增一个成员（你的子 agent）。不用问用户（第二档：先做、后汇报——写入看板审计和动态流，结果带 mustReport，你要在下一条回复里告诉用户）。护栏：新成员默认只读；要让它改文件必须同时给 writeGlobs（此时是 write，只能写这些路径）；请求 auto 会被收紧；验收成员（kind: verifier）固定只读。想要 auto 或更大的写范围，用 dispatch_request_member_change 请用户决定。',
    parameters: {
      teamId: { type: 'string', required: true, description: '团队 id（必须在你的范围内）。' },
      member: { ...memberItems, description: '要新增的成员：{role, description, writeGlobs?, mode?, lifecycle?, cwd?, kind?, model?, …}。' },
      reason: { type: 'string', description: '为什么需要这个成员（会写在动态流里）。' },
    },
    output,
    async execute(args, exec) {
      return pack(await boardOf(ctx).addMember({ actor: actorOf(exec), teamId: args.teamId, member: args.member, reason: args.reason }))
    },
  }))

  ctx.tools.register(defineTool({
    name: 'dispatch_member_remove',
    description: '移除范围内团队的一个成员。不用问用户（第二档：先做、后汇报，写入看板审计和动态流，结果带 mustReport）。该成员有进行中或排队的任务时，会先取消这些任务（停稳之后才移除，过期回复照常标记），再归档它的常驻会话；它的历史任务记录保留。',
    parameters: {
      teamId: { type: 'string', required: true, description: '团队 id。' },
      role: { type: 'string', required: true, description: '要移除的成员名。' },
      reason: { type: 'string', description: '为什么移除（会写在动态流里）。' },
    },
    output,
    async execute(args, exec) {
      return pack(await boardOf(ctx).removeMember({ actor: actorOf(exec), teamId: args.teamId, role: args.role, reason: args.reason }))
    },
  }))

  ctx.tools.register(defineTool({
    name: 'dispatch_request_team_delete',
    description: '请求删除范围内的团队（第三档：只有用户能决定）。这只会生成一张待确认请求卡，显示在看板「智能体小队」页；不会删除任何东西。把请求内容转告用户，由用户在看板上确认或放弃。',
    parameters: {
      teamId: { type: 'string', required: true, description: '团队 id。' },
      reason: { type: 'string', description: '为什么要删（会显示在卡上）。' },
    },
    output,
    async execute(args, exec) {
      return pack(await boardOf(ctx).requestTeamDelete({ actor: actorOf(exec), teamId: args.teamId, reason: args.reason }))
    },
  }))

  ctx.tools.register(defineTool({
    name: 'dispatch_request_member_change',
    description: '请求提高某个成员的权限、改验收策略，或加一个需要用户点头的成员（第三档：只有用户能决定）。只生成待确认请求卡，不会生效。普通的新增成员（只读，或带 writeGlobs 的 write）不要走这里，直接用 dispatch_member_add。把请求内容转告用户。',
    parameters: {
      teamId: { type: 'string', required: true, description: '团队 id。' },
      addMembers: { type: 'array', description: '要新增的成员。', items: memberItems },
      setModes: { type: 'array', description: '要改权限的成员：[{role, mode, writeGlobs?}]。', items: { type: 'object', additionalProperties: false, properties: { role: { type: 'string', required: true }, mode: { type: 'string', required: true }, writeGlobs: { type: 'array', items: { type: 'string' } } } } },
      reason: { type: 'string', description: '为什么需要（会显示在卡上）。' },
      verify: verifySchema,
    },
    output,
    async execute(args, exec) {
      return pack(await boardOf(ctx).requestMemberChange({ actor: actorOf(exec), teamId: args.teamId, addMembers: args.addMembers, setModes: args.setModes, reason: args.reason, verify: args.verify }))
    },
  }))

  ctx.tools.register(defineTool({
    name: 'dispatch_request_scope_transfer',
    description: '请求接管已归其它调度员的团队/项目/会话（第三档：只有用户能决定）。只生成待确认请求卡；用户确认时才会让原调度员释放并转给你。把请求内容转告用户。',
    parameters: {
      teams: { type: 'array', items: { type: 'string' }, description: '要接管的团队 id。' },
      projects: { type: 'array', items: { type: 'string' }, description: '要接管的项目目录。' },
      sessions: { type: 'array', items: { type: 'string' }, description: '要接管的会话 id。' },
      reason: { type: 'string', description: '为什么需要（会显示在卡上）。' },
    },
    output,
    async execute(args, exec) {
      return pack(await boardOf(ctx).requestScopeTransfer({ actor: actorOf(exec), teams: args.teams, projects: args.projects, sessions: args.sessions, reason: args.reason }))
    },
  }))

  ctx.tools.register(defineTool({
    name: 'dispatch_team_list',
    description: '列出当前调度员范围内的团队，以及每个成员的职责描述、模式（含 writeGlobs）、生命周期、固定工作目录和忙闲（running/queued/free）。派单前用它挑 team 和 role。',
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
    description: '把无主的团队、项目目录或会话加入当前调度员的管理范围（第二档：先做、后汇报——会写入看板审计，结果带 mustReport，你必须在下一条回复里告诉用户）。同一团队/项目/会话同一时间只能归属一个调度员；已被他人纳管会返回冲突（含归属调度员 id），你不能抢：需对方先 remove，或用 dispatch_request_scope_transfer 发起用户确认卡。项目与其下会话/团队视为重叠。',
    parameters: {
      teams: { type: 'array', items: { type: 'string' }, description: '要加入的团队 id。' },
      projects: { type: 'array', items: { type: 'string' }, description: '要加入的项目目录。' },
      sessions: { type: 'array', items: { type: 'string' }, description: '要加入的会话 id（可纳管外部自建会话）。' },
    },
    output,
    async execute(args, exec) {
      return pack(await boardOf(ctx).addScope({
        actor: actorOf(exec),
        teams: args.teams,
        projects: args.projects,
        sessions: args.sessions,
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
    name: 'dispatch_task_result',
    description: '按需查看一个任务的详情和 worker 的最终结论。完成时推送的 [dispatch-milestone] 只是摘要（可能在句读处截短），细节在这里查；不要向用户说摘要被截断了。',
    parameters: {
      taskId: { type: 'string', required: true, description: '任务 id。' },
    },
    output,
    async execute(args, exec) {
      return pack(await boardOf(ctx).taskResult(args.taskId, { actor: actorOf(exec) }))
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
