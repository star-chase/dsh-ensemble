/**
 * Member-only tools. Registered from the dispatch-worker preset composition so the
 * dispatcher (and every other session) never sees them.
 */
import { defineTool } from '@deepseek-ai/dsh-tools'

export const name = 'dsh-ensemble/worker-tools'
export const inject = ['tools', 'dispatchBoard']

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

const fileItem = {
  type: 'object',
  additionalProperties: false,
  properties: {
    path: { type: 'string', required: true, description: '文件路径（相对工作目录）。' },
    why: { type: 'string', description: '为什么改它。' },
  },
}
const scopeItem = {
  type: 'object',
  additionalProperties: false,
  properties: {
    path: { type: 'string', description: '任务范围之外被改动的文件路径，或对这项改动的描述。' },
    desc: { type: 'string', description: '改动描述（没有具体路径时填）。' },
    why: { type: 'string', required: true, description: '为什么要改它。' },
  },
}

const problemItem = {
  type: 'object',
  additionalProperties: false,
  properties: {
    path: { type: 'string', description: '问题所在文件（相对工作目录），没有就留空。' },
    desc: { type: 'string', required: true, description: '问题描述：怎么复现、期望什么。' },
  },
}

export function apply(ctx) {
  ctx.tools.register(defineTool({
    name: 'member_report',
    description: '向看板汇报这项任务的进展或结果。任务完成、无法继续（blocked）或被要求汇报时必须调用。如实写：改了哪些文件（filesChanged）、哪些改动超出了任务说明的范围（outOfScope，没有就留空）、哪些没做完（unfinished）。插件会拿真实的文件改动与你的汇报对照，汇报没提到的改动会被标出来。',
    parameters: {
      status: { type: 'string', required: true, description: 'done 完成 | blocked 卡住了 | cancelled 被要求停下 | progress 阶段性进展。' },
      summary: { type: 'string', required: true, description: '一两句话：做了什么、结果如何（含测试结果）。最多 200 字，超出会被拒绝、需要精简后重新提交；细节写进 unfinished、notes、filesChanged。' },
      filesChanged: { type: 'array', items: fileItem, description: '你改动（新建/修改/删除）的文件及原因。没改文件就留空。' },
      outOfScope: { type: 'array', items: scopeItem, description: '任务说明没要求、但你还是做了的改动（含顺手修的别的问题、额外加的测试）。如实列出，没有就留空。' },
      unfinished: { type: 'string', description: '没做完或需要用户/调度员决定的事。' },
      notes: { type: 'string', description: '其它需要交代的情况。' },
      verdict: { type: 'string', description: '只有验收任务（【验收任务】）才填：pass 达标 | fail 有必须修的问题。' },
      problems: { type: 'array', items: problemItem, description: '验收任务填：每个必须修的问题（path + desc，写清怎么复现、期望什么）。' },
      tests: { type: 'string', description: '验收任务填：跑了哪些测试命令、结果如何。' },
    },
    output,
    async execute(args, exec) {
      const board = ctx.dispatchBoard
      if (!board) return { ok: false, summary: 'dispatchBoard service is not available' }
      const sessionId = exec?.agent?.id ? String(exec.agent.id) : undefined
      const res = await board.memberReport({ sessionId, ...args })
      return { ok: res?.ok !== false, summary: JSON.stringify(res, (_k, v) => (typeof v === 'function' ? undefined : v)) }
    },
  }))
}
