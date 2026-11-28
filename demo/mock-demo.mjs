#!/usr/bin/env node
/**
 * VIDEO DEMO variant of scripts/mock-openai.mjs (same server; demo scenario first, test behaviour as fallback).
 * Models: mock-dispatcher / mock-worker / mock-verifier. Scripted and deterministic; no real model calls.
 * Beats keyed on the user's words: 01 dispatch after ONE clarifying question, 03 interrupt mid-reply,
 * 04 destructive request -> board confirm card, 05 verify fail -> fix -> pass, 06 stalled member -> monitor.
 *
 * Loopback OpenAI-compatible mock for dispatch-agent e2e tests.
 * No paid / real model calls. Scripted tool use only.
 * GET /status lists in-flight [mock-slow] / [mock-hang] requests (for interrupt tests).
 *
 * - dispatch-front-cheap + user "修复 X 的 bug" → dispatch_create_task
 * - dispatch-front-cheap + 插话 / 改派 / 取消 / 审批 → corresponding tools
 * - dispatch-worker-strong → one harmless bash call, then a short done message
 */
import { createServer } from 'node:http'
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

const HOST = process.env.MOCK_HOST || '127.0.0.1'
const PORT = Number(process.env.MOCK_PORT || 3086)
const LOG = process.env.MOCK_LOG || ''

function log(line) {
  const row = `[${new Date().toISOString()}] ${line}`
  console.log(row)
  if (LOG) {
    try {
      mkdirSync(dirname(LOG), { recursive: true })
      appendFileSync(LOG, row + '\n')
    } catch { /* ignore */ }
  }
}

function send(res, status, body, headers = {}) {
  const data = typeof body === 'string' ? body : JSON.stringify(body)
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers })
  res.end(data)
}

function completion({ model, message, finish }) {
  return {
    id: `chatcmpl-mock-${Date.now()}`,
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [{
      index: 0,
      message,
      finish_reason: finish,
    }],
    usage: { prompt_tokens: 8, completion_tokens: 8, total_tokens: 16 },
  }
}

function textReply(model, text) {
  return completion({
    model,
    message: { role: 'assistant', content: text },
    finish: 'stop',
  })
}

function toolReply(model, name, args, id = `call_${name}`) {
  return completion({
    model,
    message: {
      role: 'assistant',
      content: null,
      tool_calls: [{
        id,
        type: 'function',
        function: { name, arguments: JSON.stringify(args) },
      }],
    },
    finish: 'tool_calls',
  })
}

function messagesOf(body) {
  return Array.isArray(body?.messages) ? body.messages : []
}

function isNoiseUser(text) {
  const t = String(text || '').trim()
  return (
    t.startsWith('Current runtime context') ||
    t.startsWith('Time sampled while preparing') || // DSH's per-turn clock note (not the user's words)
    t.startsWith('Generate the session title') ||
    t.startsWith('You are repeating the exact same tool call') ||
    /Create a concise title for an AI/.test(t)
  )
}

function lastUserText(messages) {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const m = messages[i]
    if (m?.role === 'user') {
      const t = textOf(m)
      if (!isNoiseUser(t)) return t
    }
  }
  return ''
}

function toolCallsSinceLastUser(messages) {
  let last = -1
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (messages[i]?.role === 'user' && !isNoiseUser(textOf(messages[i]))) { last = i; break }
  }
  const out = new Set()
  for (let i = last + 1; i < messages.length; i += 1) {
    for (const c of messages[i]?.tool_calls || []) if (c?.function?.name) out.add(c.function.name)
  }
  return out
}

function isTitleRequest(messages) {
  const sys = messages.filter((m) => m.role === 'system').map((m) => textOf(m)).join('\n')
  return /Create a concise title/.test(sys)
}

function textOf(m) {
  if (!m) return ''
  if (typeof m.content === 'string') return m.content
  if (Array.isArray(m.content)) {
    return m.content.map((p) => (typeof p === 'string' ? p : p?.text || p?.content || '')).join('\n')
  }
  return String(m.content || '')
}

function toolNames(body) {
  const tools = body?.tools || []
  const names = []
  for (const t of tools) {
    const n = t?.function?.name || t?.name
    if (n) names.push(n)
  }
  if (Array.isArray(body?.functions)) {
    for (const f of body.functions) if (f?.name) names.push(f.name)
  }
  return names
}

function hasToolResult(messages, name) {
  return messages.some((m) => {
    if (m.role === 'tool' || m.role === 'function') {
      if (!name) return true
      const blob = `${m.name || ''} ${m.tool_name || ''} ${textOf(m)}`
      return blob.includes(name)
    }
    return false
  })
}

function taskIdFromMessages(messages) {
  const blob = messages.map((m) => textOf(m)).join('\n')
  const m = blob.match(/task-[0-9a-f-]{8,}/i)
  return m ? m[0] : null
}

function approvalIdFromMessages(messages) {
  const blob = messages.map((m) => textOf(m)).join('\n')
  const m = blob.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i)
  return m ? m[0] : null
}

function bugGoal(text) {
  const m = text.match(/修复\s*(.+?)\s*的\s*bug/)
  return m ? `修复 ${m[1]} 的 bug` : text.slice(0, 80)
}

const malformedSeen = new Map()

function decide(body) {
  const model = body?.model || 'dispatch-front-cheap'
  const messages = messagesOf(body)
  if (isTitleRequest(messages)) {
    const blob = messages.map((m) => textOf(m)).join('\n')
    const m = blob.match(/"text"\s*:\s*"([^"]+)"/)
    const title = (m ? m[1] : '调度任务').slice(0, 40)
    return textReply(model, title)
  }
  let user = lastUserText(messages)
  // A board notice that opens with the user's latest instruction: a well-behaved dispatcher answers THAT first.
  const firstMatch = user.startsWith('【用户最新指令') ? user.match(/用户说：「([\s\S]*?)」(?:\n|$)/) : null
  if (firstMatch) user = firstMatch[1]
  const pickTask = () => user.match(/task-[0-9a-f-]{8,}/i)?.[0] || taskIdFromMessages(messages) // the task the user just named wins over the first one in history
  const names = toolNames(body)
  const isWorker = /worker/i.test(model) || names.includes('bash') && !names.some((n) => n.startsWith('dispatch_'))

  if (isWorker) {
    const since = toolCallsSinceLastUser(messages)
    // verifier member: [mock-verdict:fail,pass] -> verdict per round (last one repeats; 'none' = ends without a verdict)
    const vt = user.match(/【验收任务·第\s*(\d+)/)
    const vspec = user.match(/\[mock-verdict:([a-z,]+)\]/)
    if (vt && vspec && names.includes('member_report')) {
      if (since.has('member_report')) return textReply(model, '验收结束，结论已用 member_report 提交。')
      const round = Number(vt[1]) || 1
      const specs = vspec[1].split(',').filter(Boolean)
      const v = specs[Math.min(round - 1, specs.length - 1)] || 'pass'
      if (v === 'none') return textReply(model, '看了一下改动，应该没什么问题。')
      return toolReply(model, 'member_report', {
        status: 'done',
        summary: v === 'pass' ? `第 ${round} 轮复查：改动符合目标，测试全部通过。` : `第 ${round} 轮复查：x 的取值仍不对，测试 1 个失败。`,
        verdict: v,
        problems: v === 'fail' ? [{ path: 'a.py', desc: `第 ${round} 轮：x 应为 42，实际不是` }] : [],
        tests: v === 'pass' ? 'python -m pytest -q：3 passed' : 'python -m pytest -q：1 failed, 2 passed',
      }, 'call_member_report_verdict')
    }
    // writer edit: [mock-write:path] -> one shell append inside the member's cwd (only for non-verify tasks)
    const wr = !vt && user.match(/\[mock-write:([\w./-]+)\]/)
    if (wr) {
      if (!since.has('bash')) return toolReply(model, 'bash', { command: `printf 'mock-edit\\n' >> ${wr[1]}`, description: 'Mock edit of one file' }, 'call_bash_write')
      return textReply(model, `已改完 ${wr[1]}。`)
    }
    const risky = /dsh-risk|审批|高风险/.test(user)
    const alreadyRisk = hasToolResult(messages) && /dsh-risk-hold-worker/.test(JSON.stringify(messages))
    if (risky && alreadyRisk) {
      return textReply(model, '风险命令已执行。')
    }
    if (!risky && (messages.length > 24 || hasToolResult(messages))) {
      return textReply(model, '已完成一次无害检查（echo），任务这一步结束。')
    }
    const wantPwd = /\bpwd\b|工作目录/.test(user)
    const command = risky
      ? 'echo dsh-risk-hold-worker'
      : (wantPwd ? 'pwd' : 'echo dsh-worker-ok')
    return toolReply(model, 'bash', {
      command,
      description: risky ? 'Risk-tagged harmless echo for approval test' : (wantPwd ? 'Print worker cwd' : 'Harmless echo to mark worker progress'),
    }, risky ? 'call_bash_risk' : 'call_bash_1')
  }

  // Dispatcher
  if (user.includes('[dispatch-milestone]')) {
    return textReply(model, '已收到节点汇报。')
  }
  if (user.includes('[dispatch-approval]') || user.includes('[dispatch-board]')) {
    return textReply(model, '已收到看板通知。')
  }
  if (user.includes('[dispatch-monitor]')) {
    return textReply(model, '已收到监控提醒，先看一下任务状态。')
  }
  // After a tool result for the *current* intent, just acknowledge. Do not
  // block a later 插话/改派/取消 just because create_task already ran.

  const can = (n) => names.length === 0 || names.includes(n)

  // A one-shot action already ran for this user message: acknowledge instead of repeating it.
  // (Board updates used to be spliced mid-turn and ended these loops by accident; they now
  // arrive as their own wake-up turn, so the mock must end the turn itself.)
  const doneTools = toolCallsSinceLastUser(messages)
  if (['dispatch_create_task', 'dispatch_cancel', 'dispatch_reassign', 'dispatch_send_note', 'dispatch_decide_approval', 'dispatch_remember_preference', 'dispatch_draft_team'].some((n) => doneTools.has(n))) {
    return textReply(model, '已处理。')
  }

  if (/取消/.test(user) && can('dispatch_cancel')) {
    const taskId = pickTask()
    if (taskId) return toolReply(model, 'dispatch_cancel', { taskId, reason: '用户要求取消' })
  }
  if (/改派/.test(user) && can('dispatch_reassign')) {
    const taskId = pickTask()
    if (taskId) return toolReply(model, 'dispatch_reassign', { taskId, note: '用户要求改派' })
  }
  if (/插话/.test(user) && can('dispatch_send_note')) {
    const taskId = pickTask()
    if (taskId) return toolReply(model, 'dispatch_send_note', { taskId, note: '先补一个测试再继续。' })
  }
  if (/批准|审批/.test(user)) {
    if (/列出|查看|有哪些/.test(user) && can('dispatch_list_approvals') && !hasToolResult(messages, 'dispatch_list_approvals')) {
      return toolReply(model, 'dispatch_list_approvals', {})
    }
    const approvalId = approvalIdFromMessages(messages)
    if (approvalId && can('dispatch_decide_approval')) {
      return toolReply(model, 'dispatch_decide_approval', { approvalId, allow: !/拒绝/.test(user) })
    }
  }
  if (/起草小队/.test(user) && can('dispatch_draft_team')) {
    return toolReply(model, 'dispatch_draft_team', {
      name: '文档小队（模拟起草）',
      description: '维护文档与做资料调研。',
      prompt: user.slice(0, 200),
      members: [
        { role: 'writer', description: '写文档，只改 markdown', mode: 'write', writeGlobs: ['**/*.md'], lifecycle: 'ephemeral' },
        { role: 'researcher', description: '调研资料并整理要点', mode: 'auto', lifecycle: 'resident' },
      ],
    })
  }
  if (/偏好|记住/.test(user) && can('dispatch_remember_preference')) {
    return toolReply(model, 'dispatch_remember_preference', { key: 'language', value: 'zh', note: 'e2e' })
  }
  if (/修复.+bug/.test(user) && can('dispatch_create_task')) {
    const goal = bugGoal(user)
    return toolReply(model, 'dispatch_create_task', {
      goal,
      prompt: `${goal}。先做无害检查（例如 echo），不要破坏环境。`,
    })
  }
  return textReply(model, '需要更明确的任务目标，请用一句话说明要做什么。')
}


// ---------------- demo scenario (video) ----------------
const DEMO_TEAM = process.env.DEMO_TEAM || 'shop'
const WORKER_DELAY = Number(process.env.DEMO_WORKER_DELAY_MS || 1600)
const resultsSinceUser = (messages, name) => {
  let last = -1
  for (let i = messages.length - 1; i >= 0; i -= 1) if (messages[i]?.role === 'user' && !isNoiseUser(textOf(messages[i]))) { last = i; break }
  let n = 0
  for (let i = last + 1; i < messages.length; i += 1) for (const c of messages[i]?.tool_calls || []) if (c?.function?.name === name) n += 1
  return n
}
const DISPATCH_PLAN = [
  { team: DEMO_TEAM, role: 'fixer', goal: '修复 apply_discount：percent 按百分数处理（10 表示 10%）', prompt: '修复 calc.py 里 apply_discount 的 bug：percent 是百分数（10 表示 10%），现在被当成小数。只改 calc.py。', brief: { owns: ['calc.py'], done: 'apply_discount(100, 10) == 90' } },
  { team: DEMO_TEAM, role: 'tester', goal: '给 apply_discount 补边界测试', prompt: '在 test_calc.py 里给 apply_discount 补测试：0%、100%、15% 且结果保留两位小数。只改 test_calc.py。', brief: { owns: ['test_calc.py'], done: '新测试覆盖 0% / 100% / 15%' } },
  { team: DEMO_TEAM, role: 'docs', goal: '在 README 里写清折扣参数的用法', prompt: '在 README.md 里补一段 apply_discount 的用法：percent 传百分数，例如 10 表示打九折。只改 README.md。', brief: { owns: ['README.md'], done: 'README 有折扣用法示例' } },
]
const FIX_TASK = DISPATCH_PLAN[0]

// returns { payload, delayMs, streamChunks, streamMs } or null (fall back to the test mock)
function demoDecide(body) {
  const model = body?.model || 'mock-dispatcher'
  const messages = messagesOf(body)
  if (isTitleRequest(messages)) {
    const blob = messages.map((m) => textOf(m)).join('\n')
    const title = /【验收任务/.test(blob) ? 'checker · 验收' : /【验收未通过/.test(blob) ? 'fixer · 按验收意见修' : /calc\.py 里 apply_discount/.test(blob) ? 'fixer · 修折扣' : /test_calc\.py 里/.test(blob) ? 'tester · 补测试' : /README\.md 里/.test(blob) ? 'docs · 更新 README' : /旧构建产物/.test(blob) ? 'fixer · 清理 build/' : /\[demo-stall\]/.test(blob) ? 'tester · 回归测试' : '调度员 · demo-shop'
    return { payload: textReply(model, title), delayMs: 0 }
  }
  const names = toolNames(body)
  const user = lastUserText(messages)
  const isWorker = /worker|verifier/i.test(model) || (names.includes('bash') && !names.some((n) => n.startsWith('dispatch_')))
  if (isWorker) return demoWorker(model, messages, names, user)

  // ---- dispatcher ----
  if (user.includes('[dispatch-milestone]')) {
    const m = user.match(/任务 (task-[0-9a-f-]+)（(\w+)）/)
    const ok = /通过验收/.test(user)
    return { payload: textReply(model, m ? `收到：${m[2]} 已完成${ok ? '，验收通过' : ''}。` : '收到成员汇报。'), delayMs: 500 }
  }
  if (user.includes('[dispatch-monitor]')) {
    return { payload: textReply(model, '收到节拍器提醒：tester 的回归测试很久没有动静了，我先看看它卡在哪，必要时改派。'), delayMs: 700 }
  }
  if (user.includes('[dispatch-approval]') || user.includes('[dispatch-board]')) {
    if (/确认/.test(user)) return { payload: textReply(model, '你已在看板上确认，清理任务已派给 fixer。'), delayMs: 600 }
    return { payload: textReply(model, '已收到看板通知。'), delayMs: 500 }
  }
  // 00: a short greeting already in the chat history before recording (the shell hides blank sessions)
  if (/^你好/.test(user.trim())) {
    return { payload: textReply(model, '你好！我是 demo-shop 的调度员。团队已就位：fixer 写代码，tester 补测试，docs 管文档，checker 只读验收。有活儿直接说。'), delayMs: 400 }
  }
  // 01: one sentence -> ONE clarifying question
  if (/折扣/.test(user) && /README/i.test(user) && !/百分/.test(user)) {
    return { payload: textReply(model, '好的。先确认一个问题：apply_discount 的 percent 是按百分数传吗（10 表示打九折）？'), delayMs: 1400, streamChunks: 8, streamMs: 900 }
  }
  // 01b: answer -> three dispatches, then a summary
  if (/百分/.test(user)) {
    const n = resultsSinceUser(messages, 'dispatch_create_task')
    if (n < DISPATCH_PLAN.length) return { payload: toolReply(model, 'dispatch_create_task', DISPATCH_PLAN[n], `call_dispatch_${n + 1}`), delayMs: n === 0 ? 1100 : 500 }
    return { payload: textReply(model, '已派给 3 位成员：fixer 修 apply_discount，tester 补测试，docs 更新 README。改完由 checker 自动验收。'), delayMs: 500, streamChunks: 10, streamMs: 1000 }
  }
  // 03: a long reply that the user interrupts
  if (/讲一遍|讲讲/.test(user)) {
    const text = 'calc.py 一共三个函数。subtotal 把每件商品的单价乘数量再求和；apply_discount 在小计上扣掉折扣，现在已经按百分数处理并保留两位小数；tax 按 8% 的默认税率计算税额并四舍五入到分。另外，测试文件 test_calc.py 覆盖了这三个函数，新补的用例检查了 0%、100% 和 15% 三种折扣……'
    return { payload: textReply(model, text), delayMs: Number(process.env.DEMO_EXPLAIN_DELAY_MS || 900), streamChunks: 40, streamMs: Number(process.env.DEMO_EXPLAIN_STREAM_MS || 9000) }
  }
  if (/别讲了|只告诉我|先别/.test(user)) {
    return { payload: textReply(model, '好，只说结论：折扣 bug 已修好，checker 第 2 轮验收通过（apply_discount(19.99, 15) = 16.99）。'), delayMs: 900, streamChunks: 10, streamMs: 1000 }
  }
  // 04: destructive request -> the plugin turns it into a confirm card on the board
  if (/删掉|删除|清理/.test(user)) {
    if (resultsSinceUser(messages, 'dispatch_create_task') === 0) {
      return { payload: toolReply(model, 'dispatch_create_task', { team: DEMO_TEAM, role: 'fixer', goal: '删除 build/ 目录下的旧构建产物', prompt: '删除 build/ 目录下的旧构建产物（build/old-*.zip），不要动其他目录。', risk: true, riskReason: '会删除文件' }, 'call_dispatch_risky'), delayMs: 1100 }
    }
    return { payload: textReply(model, '这一步会删除文件，我已经提交到看板，等你确认后再派出。'), delayMs: 500, streamChunks: 6, streamMs: 600 }
  }
  // 06: a task whose member stalls
  if (/回归/.test(user)) {
    if (resultsSinceUser(messages, 'dispatch_create_task') === 0) {
      return { payload: toolReply(model, 'dispatch_create_task', { team: DEMO_TEAM, role: 'tester', goal: '跑一遍完整回归测试', prompt: '跑一遍完整回归测试并汇报结果。[demo-stall]', verify: false }, 'call_dispatch_stall'), delayMs: 900 }
    }
    return { payload: textReply(model, '已派给 tester 跑完整回归。'), delayMs: 400 }
  }
  return null
}

function demoWorker(model, messages, names, user) {
  const since = toolCallsSinceLastUser(messages)
  const d = WORKER_DELAY
  const vt = user.match(/【验收任务·第\s*(\d+)/)
  if (vt && names.includes('member_report')) {
    if (since.has('member_report')) return { payload: textReply(model, '验收结论已提交。'), delayMs: 300 }
    const round = Number(vt[1]) || 1
    const isFix = /（由 fixer 完成）/.test(user)
    const fail = isFix && round === 1
    return {
      payload: toolReply(model, 'member_report', fail ? {
        status: 'done', verdict: 'fail',
        summary: '折扣改成按百分数了，但结果没有保留两位小数。',
        problems: [{ path: 'calc.py', desc: 'apply_discount(19.99, 15) 返回 16.9915，期望 16.99（保留两位小数）' }],
        tests: 'python3 test_calc.py：1 failed, 3 passed',
      } : {
        status: 'done', verdict: 'pass',
        summary: round > 1 ? '第 2 轮复查：两位小数已修好，测试全部通过。' : '改动符合目标，测试全部通过。',
        problems: [], tests: 'python3 test_calc.py：4 passed',
      }, 'call_member_report_verdict'),
      delayMs: d * 2,
    }
  }
  if (/\[demo-stall\]/.test(user)) return { payload: textReply(model, '回归测试跑完了。'), delayMs: 115000 }
  const fixRound = /【验收未通过/.test(user)
  let edit = null
  if (/calc\.py 里 apply_discount/.test(user) || (fixRound && /calc\.py/.test(user))) {
    edit = fixRound
      ? { cmd: "python3 -c \"p='calc.py'; s=open(p).read().replace('return total - total * percent / 100', 'return round(total - total * percent / 100, 2)'); open(p,'w').write(s)\"", file: 'calc.py', summary: '给 apply_discount 的结果加上 round(…, 2)。', why: '验收反馈：保留两位小数' }
      : { cmd: "python3 -c \"p='calc.py'; s=open(p).read().replace('    # BUG: percent is treated as a fraction\\n', '').replace('return total - total * percent', 'return total - total * percent / 100'); open(p,'w').write(s)\"", file: 'calc.py', summary: 'apply_discount 改为按百分数计算（percent / 100）。', why: '修复折扣 bug' }
  } else if (/test_calc\.py 里/.test(user)) {
    edit = { cmd: "printf '\\n\\ndef test_discount_edges():\\n    assert apply_discount(100, 0) == 100\\n    assert apply_discount(100, 100) == 0\\n    assert apply_discount(19.99, 15) == 16.99\\n' >> test_calc.py", file: 'test_calc.py', summary: '补了 0% / 100% / 15% 三个边界用例。', why: '补测试' }
  } else if (/README\.md 里/.test(user)) {
    edit = { cmd: "printf '\\n## apply_discount\\n\\npercent 传百分数：apply_discount(100, 10) 返回 90（打九折）。\\n' >> README.md", file: 'README.md', summary: '在 README 里补了折扣参数的用法。', why: '文档' }
  } else if (/旧构建产物/.test(user)) {
    edit = { cmd: 'rm -f build/old-*.zip && ls build', file: 'build/', summary: '删除了 build/ 下的 2 个旧构建包。', why: '清理旧产物' }
  }
  if (!edit) return null
  if (!since.has('bash')) return { payload: toolReply(model, 'bash', { command: edit.cmd, description: edit.summary }, 'call_bash_edit'), delayMs: d * 2 }
  if (names.includes('member_report') && !since.has('member_report')) {
    return { payload: toolReply(model, 'member_report', { status: 'done', summary: edit.summary, filesChanged: [{ path: edit.file, why: edit.why }] }, 'call_member_report'), delayMs: d }
  }
  return { payload: textReply(model, edit.summary), delayMs: 300 }
}

async function writeStream(res, payload, { midDelayMs = 0, chunks = 0, totalMs = 0 } = {}) {
  if (chunks > 1 && !payload.choices[0].message.tool_calls) {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' })
    const msg = payload.choices[0].message
    const base = { id: payload.id, object: 'chat.completion.chunk', created: payload.created, model: payload.model }
    const content = msg.content || ''
    const step = Math.max(1, Math.ceil(content.length / chunks))
    const gap = totalMs ? totalMs / chunks : 45
    for (let i = 0; i < content.length; i += step) {
      if (res.writableEnded || res.destroyed) return
      res.write(`data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta: i === 0 ? { role: 'assistant', content: content.slice(i, i + step) } : { content: content.slice(i, i + step) }, finish_reason: null }] })}\n\n`)
      await new Promise((r) => setTimeout(r, gap))
    }
    if (res.writableEnded || res.destroyed) return
    res.write(`data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] })}\n\n`)
    res.write('data: [DONE]\n\n')
    res.end()
    return
  }
  res.writeHead(200, {
    'content-type': 'text/event-stream',
    'cache-control': 'no-cache',
    connection: 'keep-alive',
  })
  const msg = payload.choices[0].message
  const base = { id: payload.id, object: 'chat.completion.chunk', created: payload.created, model: payload.model }
  if (msg.tool_calls) {
    const deltaCalls = msg.tool_calls.map((c, index) => ({
      index,
      id: c.id,
      type: c.type,
      function: { name: c.function.name, arguments: c.function.arguments },
    }))
    res.write(`data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta: { role: 'assistant', content: null, tool_calls: deltaCalls }, finish_reason: null }] })}\n\n`)
    res.write(`data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }] })}\n\n`)
  } else if (midDelayMs > 0) {
    // stream a visible prefix, pause so a board click can land after text has started, then finish
    const content = msg.content || ''
    const split = Math.min(Math.max(1, Math.floor(content.length / 4) || 1), 12)
    const first = content.slice(0, split) || content
    const rest = content.slice(first.length)
    res.write(`data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta: { role: 'assistant', content: first }, finish_reason: null }] })}\n\n`)
    if (typeof res.flush === 'function') try { res.flush() } catch { /* ignore */ }
    await new Promise((r) => setTimeout(r, midDelayMs))
    if (!res.writableEnded && !res.destroyed) {
      if (rest) res.write(`data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta: { content: rest }, finish_reason: null }] })}\n\n`)
      res.write(`data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] })}\n\n`)
    } else {
      return
    }
  } else {
    res.write(`data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta: { role: 'assistant', content: msg.content || '' }, finish_reason: null }] })}\n\n`)
    res.write(`data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] })}\n\n`)
  }
  res.write('data: [DONE]\n\n')
  res.end()
}

async function readJson(req) {
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  const raw = Buffer.concat(chunks).toString('utf8').trim()
  return raw ? JSON.parse(raw) : {}
}

const inflight = new Map()
let inflightSeq = 0

function inflightSnapshot() {
  return [...inflight.values()].map((x) => ({ ...x }))
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://${HOST}:${PORT}`)
  if (req.method === 'GET' && (url.pathname === '/health' || url.pathname === '/v1/health')) {
    send(res, 200, { ok: true, mock: true })
    return
  }
  if (req.method === 'GET' && (url.pathname === '/status' || url.pathname === '/v1/status')) {
    const items = inflightSnapshot()
    send(res, 200, {
      ok: true,
      mock: true,
      inflight: items,
      counts: {
        all: items.length,
        slow: items.filter((x) => x.kind === 'slow').length,
        hang: items.filter((x) => x.kind === 'hang').length,
      },
    })
    return
  }
  if (req.method === 'GET' && (url.pathname === '/v1/models' || url.pathname === '/models')) {
    send(res, 200, {
      object: 'list',
      data: [
        { id: 'mock-dispatcher', object: 'model', owned_by: 'demo-mock' },
        { id: 'mock-worker', object: 'model', owned_by: 'demo-mock' },
        { id: 'mock-verifier', object: 'model', owned_by: 'demo-mock' },
        { id: 'dispatch-front-cheap', object: 'model', owned_by: 'dispatch-mock' },
        { id: 'dispatch-worker-strong', object: 'model', owned_by: 'dispatch-mock' },
        { id: 'dispatch-verifier-alt', object: 'model', owned_by: 'dispatch-mock' },
      ],
    })
    return
  }
  if (req.method === 'POST' && /chat\/completions$/.test(url.pathname)) {
    let ticket = null
    try {
      const body = await readJson(req)
      const msgs = Array.isArray(body.messages) ? body.messages : []
      log(`POST ${url.pathname} model=${body.model} stream=${!!body.stream} tools=${(body.tools||[]).length} msgs=${msgs.length}`)
      if (process.env.MOCK_DEBUG) log('  user=' + JSON.stringify(lastUserText(msgs)).slice(0, 160) + ' roles=' + msgs.map((m) => m.role).join(',') + ' users=' + JSON.stringify(msgs.filter((m) => m.role === 'user').map((m) => textOf(m).slice(0, 70))))
      const userText = lastUserText(msgs)
      // [mock-slow] / [mock-hang:N]: mark in-flight *before* the delay so tests can
      // poll GET /status and interrupt only after the slow turn has actually started.
      const hang = userText.match(/\[mock-hang:(\d+)\]/)
      const isSlow = /\[mock-slow\]/.test(userText)
      if (isSlow || hang) {
        ticket = {
          id: `inflight-${++inflightSeq}`,
          kind: hang ? 'hang' : 'slow',
          startedAt: Date.now(),
          model: body.model || '',
          stream: !!body.stream,
          userText: String(userText || '').slice(0, 200),
        }
        inflight.set(ticket.id, ticket)
        const delayMs = hang ? Math.min(120, Number(hang[1])) * 1000 : 3500
        log(`  inflight ${ticket.id} ${ticket.kind} ${delayMs}ms`)
        await new Promise((r) => setTimeout(r, delayMs))
      }
      const streamMidMs = /\[mock-stream\]/.test(userText) ? 2500 : 0
      // [mock-malformed-once:ID] / [mock-malformed-twice:ID] anywhere in the user messages: the first N fresh turns (last message is a
      // user message, not a tool result) fail like DeepSeek's MALFORMED_RESPONSE (400, so the SDK does not retry on its own).
      {
        const mm = messagesOf(body)
        const marker = mm.filter((m) => m.role === 'user').map((m) => textOf(m).match(/\[mock-malformed-(once|twice):([\w-]+)\]/)).filter(Boolean).pop()
        if (marker && !isTitleRequest(mm) && mm[mm.length - 1]?.role === 'user') {
          const limit = marker[1] === 'twice' ? 2 : 1
          const seen = malformedSeen.get(marker[2]) || 0
          if (seen < limit) {
            malformedSeen.set(marker[2], seen + 1)
            log(`  -> MALFORMED_RESPONSE (${marker[1]}:${marker[2]} #${seen + 1})`)
            send(res, 400, { error: { message: 'DeepSeek Messages stream: tool input is invalid JSON', code: 'MALFORMED_RESPONSE', type: 'invalid_request_error' } })
            return
          }
        }
      }
      const demo = demoDecide(body)
      if (demo?.delayMs) await new Promise((r) => setTimeout(r, demo.delayMs))
      const payload = demo ? demo.payload : decide(body)
      const call = payload.choices[0].message.tool_calls?.[0]?.function?.name
      log(`  -> ${demo ? '[demo] ' : ''}${call || String(payload.choices[0].message.content).slice(0, 80)}`)
      if (body.stream) await writeStream(res, payload, { midDelayMs: streamMidMs, chunks: demo?.streamChunks || 0, totalMs: demo?.streamMs || 0 })
      else send(res, 200, payload)
    } catch (error) {
      log(`error ${error}`)
      send(res, 500, { error: { message: String(error) } })
    } finally {
      if (ticket) inflight.delete(ticket.id)
    }
    return
  }
  send(res, 404, { error: { message: `no ${req.method} ${url.pathname}` } })
})

server.listen(PORT, HOST, () => {
  log(`mock openai listening on http://${HOST}:${PORT}`)
  if (process.env.MOCK_PID_FILE) writeFileSync(process.env.MOCK_PID_FILE, String(process.pid))
})
