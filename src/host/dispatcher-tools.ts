/**
 * Dispatcher-only tools. Registered from the dispatch-front preset composition
 * so worker sessions do not see dispatch_* tools.
 */
import { defineTool } from '@deepseek-ai/dsh-tools'

export const name = 'dsh-ensemble/dispatcher-tools'
export const inject = ['tools', 'sessionController', 'dispatchBoard']

function boardOf(ctx: any) {
  const board = ctx.dispatchBoard
  if (!board) throw new Error('dispatchBoard service is not available')
  return board
}

function sourceSessionId(exec: any): string | undefined {
  return exec?.agent?.id ? String(exec.agent.id) : undefined
}

function pack(value: any) {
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
  } as const,
  render(_args: any, value: any) {
    return [{ type: 'text' as const, text: value.summary }]
  },
}

const memberItems: any = {
  type: 'object',
  additionalProperties: false,
  properties: {
    role: { type: 'string', required: true, description: '角色名，例如 fixer、reviewer。' },
    preset: { type: 'string', description: 'agent preset，默认 dispatch-worker。' },
    model: { type: 'string', description: '模型 id。' },
    provider: { type: 'string', description: '模型 provider。' },
    description: { type: 'string', description: '这个成员擅长/负责什么（调度员据此自己挑人，插件不做关键词路由）。' },
    cwd: {
      type: 'string',
      description: '成员的固定工作目录，创建成员时定死；调度员派单时不能指定或更改。缺省用团队 project。',
    },
    thinking: { type: 'string', description: '思考档位（推理强度 id，如 low/medium/high），缺省用模型默认。' },
    maxConcurrent: { type: 'integer', description: '该角色同时运行的任务上限，默认 1。' },
    lifecycle: {
      type: 'string',
      description:
        'ephemeral（默认，插件为每任务新建独立会话，结束后归档）或 resident（常驻会话，复用 member.sessionId）。',
    },
    mode: {
      type: 'string',
      description:
        '成员的固定审批模式：readonly（只读，禁止改文件）、write（默认，可在任务目录内读写）、auto（自动批准通过硬检查的升级请求）。创建会话时定死，worker 自己改不了。',
    },
    writeGlobs: {
      type: 'array',
      items: { type: 'string' },
      description: "可选：该成员只能写这些路径，例如 ['**/*.md']。",
    },
    kind: {
      type: 'string',
      description:
        '可选：verifier = 验收成员（检查别人完成的改动、跑测试、给出 pass/fail），只能是只读；最好用与写代码成员不同的模型。',
    },
  },
}

const verifySchema: any = {
  type: 'object',
  additionalProperties: false,
  description:
    '可选：小队的验收策略（由用户在确认卡上决定）。off 不验收；suggest 写手完成后提醒你安排验收；auto 写手完成后插件自动交给验收成员（有验收成员时的默认；验收结束前不会中途叫醒你）。',
  properties: {
    policy: { type: 'string', required: true, description: 'off | suggest | auto' },
    role: { type: 'string', description: 'auto 时固定用哪个验收成员（缺省：优先与写手模型不同的 verifier）。' },
    maxRounds: { type: 'integer', description: '验收→修复最多几轮（1~3，默认 2）。' },
  },
}

// Public task brief (shown on the board and to the member; checked against the file snapshot, never blocks a write).
const briefSchema: any = {
  type: 'object',
  additionalProperties: false,
  description:
    '可选的公开任务简报：负责什么、不要碰什么、怎样算完成。会显示在看板上并写进成员的任务说明；完成后插件用文件快照核对，改了 mustNotTouch 或超出 owns 的文件会被标出来（不会拦截写入）。路径写相对成员工作目录，例如 shopkit/pricing.py、tests/、**/*.md。',
  properties: {
    owns: {
      type: 'array',
      items: { type: 'string' },
      description: '这个任务负责（预计会改）的文件/目录/通配，1~3 项即可。',
    },
    mustNotTouch: {
      type: 'array',
      items: { type: 'string' },
      description: '不要碰的文件/目录（例如别的成员正在改的、用户说不要动的）。',
    },
    done: { type: 'string', description: '怎样算完成，一句话（例如“pytest 全过，并在 README 写清公式”）。' },
  },
}

export function apply(ctx: any) {
  const actorOf = (exec: any) => sourceSessionId(exec)

  ctx.tools.register(
    defineTool({
      name: 'dispatch_create_task',
      description:
        '把一项工作派给 worker。先用 dispatch_team_list 看你名下每个成员的职责、模式、生命周期、工作目录和忙闲，再由你明确指定 team 和 role（插件不做关键词路由，也不会替你改选）；插件只校验该团队是你的、角色存在、模式符合你的要求（mode），不合适会返回清楚的错误和成员名单。工作目录由成员定义固定，不能在这里指定。信息基本够用时立刻调用。若用户还没有提出具体任务，不要调用本工具去发明一项工作。',
      parameters: {
        goal: { type: 'string', required: true, description: '给用户看的任务目标，一句话。' },
        prompt: { type: 'string', description: '写给 worker 的完整说明；缺省则使用 goal。' },
        team: { type: 'string', description: '团队 id（你名下有团队时必填）。' },
        role: { type: 'string', description: '成员角色（有团队时必填，由你根据成员职责选择）。' },
        mode: {
          type: 'string',
          description:
            '可选：这项工作需要的权限模式 readonly|write|auto；所选成员模式不符时被拒绝（例如要改文件却选了只读成员）。',
        },
        workerPreset: { type: 'string', description: '无团队时的 worker preset，默认 dispatch-worker。' },
        risk: {
          type: 'boolean',
          description:
            '这项工作涉及重写整个仓库、批量改名、更换语言或框架等大范围操作时置 true（删除/清空文件不用置 true，直接派出，危险命令由成员执行时的审批把关）。插件本身也会检测这类意图；命中就不会派出，而是生成待用户确认的请求，你会拿到 needs-user-confirm，必须马上告诉用户。',
        },
        riskReason: { type: 'string', description: '置 risk 时说明为什么高风险。' },
        brief: briefSchema,
        verifyWith: {
          type: 'string',
          description:
            '可选：完成后自动交给这个只读成员验收（role）。不通过时插件会把问题交回写手修，最多 2 轮（小队可设 1~3）。优先选与写手模型不同的成员。',
        },
        verifyTeam: { type: 'string', description: '可选：verifyWith 所在的小队（缺省同一小队）。' },
        verify: {
          type: 'boolean',
          description:
            '可选：false = 这项小改动不需要验收（小队有效策略为自动验收时无效，包括有验收成员时的默认 auto）。',
        },
        worktree: {
          type: 'boolean',
          description:
            '可选：是否为本次写入任务启用独立 Git worktree 隔离分支（避免并行踩文件；验收成员会自动在该 worktree 中跑测试，完成后由用户决定合并/导出补丁/丢弃）。缺省跟随小队或全局配置。',
        },
        dependsOn: {
          type: 'array',
          items: { type: 'string' },
          description:
            '可选：前置依赖任务 id 列表（DAG 编排）。前置任务全部完成（含自动验收通过）前本任务处于 blocked 状态；前置全部就绪后插件会自动把它们的 changedFiles 与 report.summary 注入本任务上下文并自动派发；若前置失败或取消则自动级联中止。',
        },
        stage: {
          type: 'string',
          description:
            '可选：工作流阶段名（例如 调研、设计、实现、集成测试、文档），会在看板 DAG 与乐团舞台上分组展示。',
        },
        stepKey: { type: 'string', description: '可选：步骤短键名（例如 research、design、impl-a）。' },
        workflowId: { type: 'string', description: '可选：所属工作流 id（将多个任务归组到同一工作流）。' },
      } as any,
      output,
      async execute(args: any, exec: any) {
        const actor = actorOf(exec)
        return pack(
          await boardOf(ctx).createTask({
            brief: args.brief,
            verifyWith: args.verifyWith,
            verifyTeam: args.verifyTeam,
            verify: args.verify,
            worktree: args.worktree,
            dependsOn: args.dependsOn,
            stage: args.stage,
            stepKey: args.stepKey,
            workflowId: args.workflowId,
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
          }),
        )
      },
    }),
  )

  ctx.tools.register(
    defineTool({
      name: 'dispatch_create_workflow',
      description:
        '一次性编排多阶段 DAG 工作流（例如「调研 → 设计 → 并行实现模块 A/B → 集成测试 → 文档更新」）。插件自动做环检测与拓扑排序：无前置依赖的根步骤立刻并行启动，有 dependsOn 的步骤进入 blocked 状态，等前置全部完成（含自动验收通过）后自动注入上游 changedFiles / report.summary 产物交接并解锁派发。',
      parameters: {
        name: { type: 'string', description: '工作流名称（例如「支付模块重构」）。' },
        team: { type: 'string', description: '默认小队 id（各步骤可单独覆盖 team）。' },
        worktree: { type: 'boolean', description: '可选：默认给写入步骤开启 Git worktree 隔离（各步骤可覆盖）。' },
        steps: {
          type: 'array',
          required: true,
          description:
            'DAG 步骤列表，每步带唯一 key、goal、role 及可选 dependsOn（引用同工作流其他步骤的 key 或已有 taskId）。',
          items: {
            type: 'object',
            additionalProperties: false,
            properties: {
              key: {
                type: 'string',
                required: true,
                description: '步骤唯一键（供下游 dependsOn 引用，如 research、impl-a）。',
              },
              goal: { type: 'string', required: true, description: '本步骤目标。' },
              prompt: { type: 'string', description: '写给 worker 的完整说明，缺省用 goal。' },
              stage: { type: 'string', description: '阶段名（如 调研、设计、实现、测试、文档）。' },
              team: { type: 'string', description: '可选：本步骤小队 id，缺省沿用工作流 team。' },
              role: { type: 'string', description: '成员 role。' },
              mode: { type: 'string', description: '可选：要求权限模式 readonly|write|auto。' },
              dependsOn: { type: 'array', items: { type: 'string' }, description: '前置步骤 key 或已有 taskId 列表。' },
              brief: briefSchema,
              verifyWith: { type: 'string', description: '可选：指定验收成员 role。' },
              verifyTeam: { type: 'string', description: '可选：验收成员小队 id。' },
              verify: { type: 'boolean', description: '可选：false 跳过 suggest 验收。' },
              worktree: { type: 'boolean', description: '可选：覆盖本步骤 worktree 隔离。' },
            },
          },
        },
      } as any,
      output,
      async execute(args: any, exec: any) {
        const actor = actorOf(exec)
        return pack(
          await boardOf(ctx).createWorkflow({
            actor,
            sourceSessionId: actor,
            source: 'dispatch_create_workflow',
            name: args.name,
            team: args.team,
            worktree: args.worktree,
            steps: args.steps,
          }),
        )
      },
    }),
  )

  ctx.tools.register(
    defineTool({
      name: 'dispatch_dag_status',
      description: '查看当前任务依赖图（DAG）的分层波次（waves）、阻塞等待关系、依赖边与产物交接状态。',
      parameters: {
        workflowId: { type: 'string', description: '可选：只看某个工作流 id。' },
      } as any,
      output,
      async execute(args: any, exec: any) {
        return pack(boardOf(ctx).dagView({ actor: actorOf(exec), workflowId: args.workflowId }))
      },
    }),
  )

  ctx.tools.register(
    defineTool({
      name: 'dispatch_verify_task',
      description:
        '把一项已完成（succeeded）的改动交给只读成员验收（第一档：你自己决定）。验收成员读改动、跑测试，用 member_report 给出 pass/fail 和问题；不通过时插件会自动把问题交回原写手修，再复验，最多 2 轮（小队可设 1~3），有最终结果才通知你。验收成员必须是只读成员、工作目录覆盖任务目录、不能是写手本人；优先选与写手模型不同的（dispatch_team_list 里有每个成员的 model）。验收通过前对用户只说“已改完，正在验收”。',
      parameters: {
        taskId: { type: 'string', required: true, description: '要验收的任务 id（写手的任务）。' },
        role: { type: 'string', required: true, description: '验收成员的 role（由你选，插件不代选）。' },
        team: { type: 'string', description: '验收成员所在小队（缺省同一小队）。' },
        focus: { type: 'string', description: '可选：希望重点检查什么（例如用户最在意的行为）。' },
        maxRounds: { type: 'integer', description: '可选：验收→修复最多几轮（1~3）。' },
      } as any,
      output,
      async execute(args: any, exec: any) {
        return pack(
          await boardOf(ctx).verifyTask({
            actor: actorOf(exec),
            taskId: args.taskId,
            role: args.role,
            team: args.team,
            focus: args.focus,
            maxRounds: args.maxRounds,
          }),
        )
      },
    }),
  )

  ctx.tools.register(
    defineTool({
      name: 'dispatch_list_tasks',
      description: '列出你自己创建的任务及 worker 状态。不是你创建的任务不会出现。',
      parameters: {},
      output,
      async execute(_args: any, exec: any) {
        return pack(await boardOf(ctx).listTasks({ actor: actorOf(exec) }))
      },
    }),
  )

  ctx.tools.register(
    defineTool({
      name: 'dispatch_task_status',
      description: '查看你创建的单个任务或已纳管会话的状态与最近事件。不是你创建的返回 not-owner。',
      parameters: {
        taskId: { type: 'string', description: '任务 id。' },
        sessionId: { type: 'string', description: '已纳管的会话 id（含外部自建会话）。' },
      } as any,
      output,
      async execute(args: any, exec: any) {
        return pack(await boardOf(ctx).taskStatus(args.taskId, { actor: actorOf(exec), sessionId: args.sessionId }))
      },
    }),
  )

  ctx.tools.register(
    defineTool({
      name: 'dispatch_send_note',
      description: '向你创建的正在执行的 worker 或已纳管会话插话（steer）。',
      parameters: {
        taskId: { type: 'string', description: '任务 id。' },
        sessionId: { type: 'string', description: '已纳管的会话 id。' },
        note: { type: 'string', required: true, description: '插话内容。' },
      } as any,
      output,
      async execute(args: any, exec: any) {
        return pack(
          await boardOf(ctx).sendNote(args.taskId, args.note, { actor: actorOf(exec), sessionId: args.sessionId }),
        )
      },
    }),
  )

  ctx.tools.register(
    defineTool({
      name: 'dispatch_cancel',
      description: '取消你创建的任务或已纳管会话。',
      parameters: {
        taskId: { type: 'string', description: '任务 id。' },
        sessionId: { type: 'string', description: '已纳管的会话 id。' },
        reason: { type: 'string', description: '取消原因。' },
      } as any,
      output,
      async execute(args: any, exec: any) {
        return pack(
          await boardOf(ctx).cancelTask(args.taskId, args.reason, { actor: actorOf(exec), sessionId: args.sessionId }),
        )
      },
    }),
  )

  ctx.tools.register(
    defineTool({
      name: 'dispatch_reassign',
      description:
        '改派你创建的任务。可换角色或团队；跨团队时两边小队都必须是你的。不会改动原会话的模式：要换权限就换到模式合适的成员（role 或 mode）。任务目标会更新为 goal，用户的约束原话放在 note，会写进新 worker 的任务说明。',
      parameters: {
        taskId: { type: 'string', required: true, description: '任务 id。' },
        goal: { type: 'string', description: '改派后的新目标（一句话，用户的新指令）；缺省用 note。' },
        note: {
          type: 'string',
          description: '用户的约束原话，例如“不要改代码，只在 README 写清公式”。会逐字传给新 worker。',
        },
        mode: {
          type: 'string',
          description: '要求新成员的模式 readonly|write|auto；所选 role 的模式不符则拒绝（不会代选）。',
        },
        team: { type: 'string', description: '目标团队 id；跨团队需两边小队都是你的。' },
        role: { type: 'string', description: '目标角色（跨团队时必填；同团队缺省保持原角色）。由你根据成员职责选。' },
        workerPreset: { type: 'string', description: '无团队时的新 preset。' },
        provider: { type: 'string', description: '可选模型 provider。' },
        model: { type: 'string', description: '可选模型 id。' },
        risk: {
          type: 'boolean',
          description:
            '改派后的工作涉及重写整个仓库、批量改名、换语言/框架等大范围操作时置 true（删除/清空不用置 true）；插件也会检测，命中则返回 needs-user-confirm，不会改派，必须告诉用户。',
        },
        brief: { ...briefSchema, description: '可选：改派后的新简报；缺省沿用原任务的简报。' },
      } as any,
      output,
      async execute(args: any, exec: any) {
        return pack(await boardOf(ctx).reassignTask({ ...args, actor: actorOf(exec) }))
      },
    }),
  )

  ctx.tools.register(
    defineTool({
      name: 'dispatch_list_approvals',
      description: '查看你自己创建的待审批队列。不是你创建的任务的审批不会出现，仍走官方流程。',
      parameters: {},
      output,
      async execute(_args: any, exec: any) {
        return pack(boardOf(ctx).listApprovals({ actor: actorOf(exec) }))
      },
    }),
  )

  ctx.tools.register(
    defineTool({
      name: 'dispatch_decide_approval',
      description:
        '批准或拒绝一条属于你的待审批请求（成员执行高风险命令时进入的审批队列）。仅在用户明确说「批准」或「拒绝」后调用，用户没表态前绝不自己决定。不是你创建的返回 not-owner；已处理的审批返回 not-found-or-settled。用户偏好“不用逐条汇报”时，结果带 quiet:true，不要再对用户逐条播报。',
      parameters: {
        approvalId: { type: 'string', required: true, description: '审批项 id。' },
        allow: { type: 'boolean', required: true, description: 'true 批准，false 拒绝。' },
      } as any,
      output,
      async execute(args: any, exec: any) {
        return pack(boardOf(ctx).decideApproval(args.approvalId, args.allow, { actor: actorOf(exec) }))
      },
    }),
  )

  ctx.tools.register(
    defineTool({
      name: 'dispatch_remember_preference',
      description:
        '把用户的稳定偏好（语言、目录等）写入调度员本地 KV（JSON 文件）。注意：这只是备忘，永远不会放宽任何权限或汇报要求；要放宽第二档操作的汇报，只能由用户在看板上设置。',
      parameters: {
        key: { type: 'string', required: true, description: '偏好键，例如 language、cwd。' },
        value: { type: 'string', required: true, description: '偏好值。' },
        note: { type: 'string', description: '可选备注。' },
      } as any,
      output,
      async execute(args: any, exec: any) {
        const saved = boardOf(ctx).remember(args.key, args.value, args.note, actorOf(exec))
        return pack({ ok: true, saved })
      },
    }),
  )

  ctx.tools.register(
    defineTool({
      name: 'dispatch_remember_convention',
      description: '记住某个项目的约定，之后派给任何后端的 worker 开工时都会注入。',
      parameters: {
        project: { type: 'string', description: '项目路径，缺省为通配。' },
        text: { type: 'string', required: true, description: '约定正文。' },
        note: { type: 'string', description: '可选备注。' },
      } as any,
      output,
      async execute(args: any, exec: any) {
        const saved = boardOf(ctx).setConvention(args.project, args.text, args.note, actorOf(exec))
        return pack({ ok: true, saved })
      },
    }),
  )

  ctx.tools.register(
    defineTool({
      name: 'dispatch_takeover',
      description: '接管一条 needs-takeover 的任务：取消旧后端，在当前调度员下带上下文摘要续跑或改派。',
      parameters: {
        taskId: { type: 'string', required: true, description: '任务 id。' },
        note: { type: 'string', description: '可选说明。' },
      } as any,
      output,
      async execute(args: any, exec: any) {
        return pack(await boardOf(ctx).takeoverTask({ taskId: args.taskId, note: args.note, actor: actorOf(exec) }))
      },
    }),
  )

  ctx.tools.register(
    defineTool({
      name: 'dispatch_draft_team',
      description:
        '根据用户的自然语言需求起草一支小队（名字、简介、成员：名字/职责/权限/可写范围/工作目录/模型/生命周期）。这只是草稿，不会创建任何东西：草稿会作为确认卡出现在看板「智能体小队」页，并把摘要返回给你，由你转告用户；只有用户在看板上确认后才会创建，小队归你所有。权限只能是默认（write）或更严（readonly），请求 auto 会被收紧；工作目录必须在允许的工作区内；不确定的地方在草稿里写清，让用户在卡上改。',
      parameters: {
        name: { type: 'string', required: true, description: '小队名字。' },
        description: { type: 'string', description: '小队简介（负责什么）。' },
        project: {
          type: 'string',
          description: '小队工作区（必须在允许的工作区内）；缺省会在插件默认工作区下新建一个子目录。',
        },
        prompt: { type: 'string', description: '用户的原话（用于在卡上留痕）。' },
        members: {
          type: 'array',
          required: true,
          description: '成员列表，至少一个；每个成员写清 description，方便之后由你按职责选人。',
          items: memberItems,
        },
        verify: verifySchema,
        worktreeIsolation: {
          type: 'boolean',
          description:
            '可选：true = 开启 Git worktree 级真隔离（每个写手任务在独立分支工作树执行，彻底避免多成员并行冲突）。',
        },
      } as any,
      output,
      async execute(args: any, exec: any) {
        const result = await boardOf(ctx).draftTeam({
          actor: actorOf(exec),
          prompt: args.prompt,
          name: args.name,
          description: args.description,
          project: args.project,
          members: args.members,
          verify: args.verify,
          worktreeIsolation: args.worktreeIsolation,
        })
        if (!result.ok) return pack(result)
        return pack({
          ok: true,
          draftId: result.draft.id,
          status: 'pending',
          message: result.message,
          draft: result.draft.team,
          notes: result.draft.notes,
        })
      },
    }),
  )

  ctx.tools.register(
    defineTool({
      name: 'dispatch_team_disable',
      description:
        '停用你的团队，或重新启用你自己停用过的团队（第二档：先做、后汇报——可恢复，会写入看板审计，结果带 mustReport，你必须在下一条回复里告诉用户）。停用后不能再向该团队派单。用户停用的团队你不能启用。',
      parameters: {
        teamId: { type: 'string', required: true, description: '团队 id。' },
        enabled: { type: 'boolean', description: 'true 表示重新启用（仅限你自己停用的），默认 false（停用）。' },
      } as any,
      output,
      async execute(args: any, exec: any) {
        return pack(
          await boardOf(ctx).disableTeam({
            teamId: args.teamId,
            enabled: args.enabled === true,
            actor: actorOf(exec),
          }),
        )
      },
    }),
  )

  ctx.tools.register(
    defineTool({
      name: 'dispatch_member_add',
      description:
        '给你的团队新增一个成员（你的子 agent）。不用问用户（第二档：先做、后汇报——写入看板审计和动态流，结果带 mustReport，你要在下一条回复里告诉用户）。护栏：新成员默认只读；要让它改文件必须同时给 writeGlobs（此时是 write，只能写这些路径）；请求 auto 会被收紧；验收成员（kind: verifier）固定只读。想要 auto 或更大的写范围，用 dispatch_request_member_change 请用户决定。',
      parameters: {
        teamId: { type: 'string', required: true, description: '团队 id（必须是你的小队）。' },
        member: {
          ...memberItems,
          description: '要新增的成员：{role, description, writeGlobs?, mode?, lifecycle?, cwd?, kind?, model?, …}。',
        },
        reason: { type: 'string', description: '为什么需要这个成员（会写在动态流里）。' },
      } as any,
      output,
      async execute(args: any, exec: any) {
        return pack(
          await boardOf(ctx).addMember({
            actor: actorOf(exec),
            teamId: args.teamId,
            member: args.member,
            reason: args.reason,
          }),
        )
      },
    }),
  )

  ctx.tools.register(
    defineTool({
      name: 'dispatch_member_remove',
      description:
        '移除你的团队的一个成员。不用问用户（第二档：先做、后汇报，写入看板审计和动态流，结果带 mustReport）。该成员有进行中或排队的任务时，会先取消这些任务（停稳之后才移除，过期回复照常标记），再归档它的常驻会话；它的历史任务记录保留。',
      parameters: {
        teamId: { type: 'string', required: true, description: '团队 id。' },
        role: { type: 'string', required: true, description: '要移除的成员名。' },
        reason: { type: 'string', description: '为什么移除（会写在动态流里）。' },
      } as any,
      output,
      async execute(args: any, exec: any) {
        return pack(
          await boardOf(ctx).removeMember({
            actor: actorOf(exec),
            teamId: args.teamId,
            role: args.role,
            reason: args.reason,
          }),
        )
      },
    }),
  )

  ctx.tools.register(
    defineTool({
      name: 'dispatch_request_team_delete',
      description:
        '请求删除你的团队（第三档：只有用户能决定）。默认只会生成一张待确认请求卡，显示在看板「智能体小队」页，不会删除任何东西，把请求内容转告用户，由用户在看板上确认或放弃。例外：用户已开启全自动审批模式时，会直接删除并记录，结果带 auto:true，请在回复里告诉用户。',
      parameters: {
        teamId: { type: 'string', required: true, description: '团队 id。' },
        reason: { type: 'string', description: '为什么要删（会显示在卡上）。' },
      } as any,
      output,
      async execute(args: any, exec: any) {
        return pack(
          await boardOf(ctx).requestTeamDelete({ actor: actorOf(exec), teamId: args.teamId, reason: args.reason }),
        )
      },
    }),
  )

  ctx.tools.register(
    defineTool({
      name: 'dispatch_set_approval_mode',
      description:
        '切换你这个会话的审批模式：ask = 手动审批（默认，成员的高风险命令等用户批准）；dispatcher = 调度员监管（成员的高风险命令只要没超出你自己的权限——你的工作目录之内、你自己也能执行的操作——就由插件按你的权限审核放行并记录，越权的仍交给用户批准或拒绝）；auto = 全自动（所有审批自动放行并记录，删除整个小队也不再要确认）。只有用户在对话里明确要求时才能切（例如「开启全自动」「让调度员监管审批」「恢复审批」），插件会核对用户最新一条消息，没有明确要求会被拒绝（user-request-required）；绝不要自己决定。切换成功后，下一条回复里用一句话告诉用户新模式和风险（auto：高风险命令将直接执行、不再审批，每次放行都会记录；dispatcher：越出你权限的才会来问用户），用户随时可以说「恢复审批」。成员的只读 / 可写范围权限检查在任何模式下都不受影响。',
      parameters: {
        mode: { type: 'string', required: true, description: 'ask、dispatcher 或 auto。' },
      } as any,
      output,
      async execute(args: any, exec: any) {
        return pack(boardOf(ctx).setApprovalMode({ actor: actorOf(exec), mode: args.mode }))
      },
    }),
  )

  ctx.tools.register(
    defineTool({
      name: 'dispatch_request_member_change',
      description:
        '请求提高某个成员的权限、改验收策略，或加一个需要用户点头的成员（第三档：只有用户能决定）。只生成待确认请求卡，不会生效。普通的新增成员（只读，或带 writeGlobs 的 write）不要走这里，直接用 dispatch_member_add。把请求内容转告用户。',
      parameters: {
        teamId: { type: 'string', required: true, description: '团队 id。' },
        addMembers: { type: 'array', description: '要新增的成员。', items: memberItems },
        setModes: {
          type: 'array',
          description: '要改权限的成员：[{role, mode, writeGlobs?}]。',
          items: {
            type: 'object',
            additionalProperties: false,
            properties: {
              role: { type: 'string', required: true },
              mode: { type: 'string', required: true },
              writeGlobs: { type: 'array', items: { type: 'string' } },
            },
          },
        },
        reason: { type: 'string', description: '为什么需要（会显示在卡上）。' },
        verify: verifySchema,
      } as any,
      output,
      async execute(args: any, exec: any) {
        return pack(
          await boardOf(ctx).requestMemberChange({
            actor: actorOf(exec),
            teamId: args.teamId,
            addMembers: args.addMembers,
            setModes: args.setModes,
            reason: args.reason,
            verify: args.verify,
          }),
        )
      },
    }),
  )

  ctx.tools.register(
    defineTool({
      name: 'dispatch_team_list',
      description:
        '列出你自己创建的团队，以及每个成员的职责描述、模式（含 writeGlobs）、生命周期、固定工作目录和忙闲（running/queued/free）。派单前用它挑 team 和 role。',
      parameters: {},
      output,
      async execute(_args: any, exec: any) {
        return pack(await boardOf(ctx).listTeams({ actor: actorOf(exec) }))
      },
    }),
  )

  ctx.tools.register(
    defineTool({
      name: 'dispatch_team_status',
      description: '查看你的一个团队的成员与负载。不是你创建的返回 not-owner。',
      parameters: {
        teamId: { type: 'string', required: true, description: '团队 id。' },
      } as any,
      output,
      async execute(args: any, exec: any) {
        return pack(await boardOf(ctx).teamStatus(args.teamId, { actor: actorOf(exec) }))
      },
    }),
  )

  ctx.tools.register(
    defineTool({
      name: 'dispatch_task_result',
      description:
        '按需查看一个任务的详情和 worker 的最终结论。完成时推送的 [dispatch-milestone] 只是摘要（可能在句读处截短），细节在这里查；不要向用户说摘要被截断了。',
      parameters: {
        taskId: { type: 'string', required: true, description: '任务 id。' },
      } as any,
      output,
      async execute(args: any, exec: any) {
        return pack(await boardOf(ctx).taskResult(args.taskId, { actor: actorOf(exec) }))
      },
    }),
  )

  ctx.tools.register(
    defineTool({
      name: 'dispatch_worktree_diff',
      description:
        '查看隔离 worktree 任务的改动文件清单、diff 统计、与当前主分支的三方合并冲突预检（mergeable / conflicts / mainDirty），以及可选的完整 unified diff（含未跟踪的新文件，只读不改动任何工作区）。',
      parameters: {
        taskId: { type: 'string', required: true, description: '启用了 worktree 隔离的任务 id。' },
        includeDiff: {
          type: 'boolean',
          description: 'true 时返回完整 unified diff 文本（过大时自动截断）；默认 false 只看统计与冲突预检。',
        },
      } as any,
      output,
      async execute(args: any, exec: any) {
        return pack(
          await boardOf(ctx).worktreeStatus(args.taskId, {
            actor: actorOf(exec),
            includeDiff: args.includeDiff === true,
          }),
        )
      },
    }),
  )

  ctx.tools.register(
    defineTool({
      name: 'dispatch_worktree_patch',
      description:
        '将隔离 worktree 分支的改动导出为可直接 `git apply` 的 .patch 补丁文件，并生成 PR 标题、摘要和推送命令（只读导出，不修改主工作区）。',
      parameters: {
        taskId: { type: 'string', required: true, description: '启用了 worktree 隔离的任务 id。' },
        title: { type: 'string', description: '可选：PR / 补丁标题，缺省用任务目标。' },
      } as any,
      output,
      async execute(args: any, exec: any) {
        return pack(
          await boardOf(ctx).exportTaskWorktreePatch(args.taskId, {
            actor: actorOf(exec),
            title: args.title,
          }),
        )
      },
    }),
  )

  ctx.tools.register(
    defineTool({
      name: 'dispatch_worktree_merge',
      description:
        '将隔离 worktree 分支合并回主分支并清理工作树（支持 merge 或 squash）。合并前会自动检查主工作区是否干净及是否存在冲突；若发生冲突会安全回滚。除非用户已在对话中明确要求合并或已开启全自动模式，否则会生成第三档待确认卡（needs-user-confirm），由用户在看板审查 Diff 后一键确认。',
      parameters: {
        taskId: { type: 'string', required: true, description: '启用了 worktree 隔离的任务 id。' },
        strategy: { type: 'string', description: '合并策略：merge（默认）或 squash（压缩为单次提交）。' },
        commitMessage: { type: 'string', description: '可选：提交说明。' },
        reason: { type: 'string', description: '可选：申请合并时的说明（会显示在确认卡上）。' },
      } as any,
      output,
      async execute(args: any, exec: any) {
        return pack(
          await boardOf(ctx).mergeTaskWorktree(args.taskId, {
            actor: actorOf(exec),
            strategy: args.strategy === 'squash' ? 'squash' : 'merge',
            commitMessage: args.commitMessage,
            reason: args.reason,
          }),
        )
      },
    }),
  )

  ctx.tools.register(
    defineTool({
      name: 'dispatch_worktree_discard',
      description:
        '丢弃隔离 worktree 工作树及对应分支（主工作区不受影响）。除非用户已在对话中明确要求丢弃或已开启全自动模式，否则会生成第三档待确认卡（needs-user-confirm），由用户在看板确认后再删除。',
      parameters: {
        taskId: { type: 'string', required: true, description: '启用了 worktree 隔离的任务 id。' },
        reason: { type: 'string', description: '可选：丢弃原因（会显示在确认卡上）。' },
      } as any,
      output,
      async execute(args: any, exec: any) {
        return pack(
          await boardOf(ctx).discardTaskWorktree(args.taskId, {
            actor: actorOf(exec),
            reason: args.reason,
          }),
        )
      },
    }),
  )

  ctx.tools.register(
    defineTool({
      name: 'dispatch_bind_identity',
      description:
        '把当前调度员会话绑定到固定身份 dispatcherId。偏好、小队与任务的归属都跟着该身份。同一身份同时只能有一个在线会话；原会话离线后，新会话绑定即接管。',
      parameters: {
        dispatcherId: { type: 'string', required: true, description: '调度员身份 id。' },
      } as any,
      output,
      async execute(args: any, exec: any) {
        return pack(
          boardOf(ctx).bindDispatcher({
            sessionId: actorOf(exec),
            dispatcherId: args.dispatcherId,
            actor: actorOf(exec),
          }),
        )
      },
    }),
  )

  ctx.tools.register(
    defineTool({
      name: 'dispatch_identity_status',
      description: '查看当前会话绑定的调度员身份、是否在线、以及它名下的归属信息。',
      parameters: {},
      output,
      async execute(_args: any, exec: any) {
        return pack(boardOf(ctx).identityStatus({ actor: actorOf(exec), sessionId: actorOf(exec) }))
      },
    }),
  )
}
