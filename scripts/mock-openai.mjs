#!/usr/bin/env node
/**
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
    t.startsWith('<system-reminder>') || // DSH 0.2.2+ runtime-context snapshot (cwd / sandbox / approval), injected as a user message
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
  const U = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
  // prefer the id the board notice names as pending approval (a task id may appear earlier in the conversation)
  const named = [...blob.matchAll(new RegExp(`待审批\\s+(${U})`, 'ig'))].pop()
  if (named) return named[1]
  const m = blob.match(new RegExp(U, 'i'))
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
  if (['dispatch_create_task', 'dispatch_cancel', 'dispatch_reassign', 'dispatch_send_note', 'dispatch_decide_approval', 'dispatch_set_approval_mode', 'dispatch_remember_preference', 'dispatch_draft_team', 'dispatch_member_add', 'dispatch_member_remove'].some((n) => doneTools.has(n))) {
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
  // `[mode:auto]` / `[mode:ask]` in the user's message: the model calls the session-level mode switch (the plugin still checks the user's words)
  const modeTag = user.match(/\[mode:(auto|dispatcher|ask)\]/)
  if (modeTag && can('dispatch_set_approval_mode')) return toolReply(model, 'dispatch_set_approval_mode', { mode: modeTag[1] })
  if (/批准|审批/.test(user)) {
    if (/列出|查看|有哪些/.test(user) && can('dispatch_list_approvals') && !hasToolResult(messages, 'dispatch_list_approvals')) {
      return toolReply(model, 'dispatch_list_approvals', {})
    }
    const approvalId = approvalIdFromMessages(messages)
    if (approvalId && can('dispatch_decide_approval')) {
      return toolReply(model, 'dispatch_decide_approval', { approvalId, allow: !/拒绝/.test(user) })
    }
  }
  // 新增成员 <team>/<role> [可写 <glob>[,<glob>]] / 删除成员 <team>/<role>   (the dispatcher creates and removes its own sub-agents)
  const memberRef = user.match(/(?:新增|添加|加个|创建)成员\s*([\w-]+)\/([\w\u4e00-\u9fa5-]+)(?:.*?可写\s*(\S+))?/)
  if (memberRef && can('dispatch_member_add')) {
    const [, teamId, role, globs] = memberRef
    return toolReply(model, 'dispatch_member_add', {
      teamId,
      member: { role, description: `模拟新增：${role}`, ...(globs ? { writeGlobs: globs.split(',') } : {}), ...(/auto/.test(user) ? { mode: 'auto' } : {}) },
      reason: '模拟调度员按需新增成员',
    })
  }
  const memberDel = user.match(/(?:删除|移除)成员\s*([\w-]+)\/([\w\u4e00-\u9fa5-]+)/)
  if (memberDel && can('dispatch_member_remove')) {
    return toolReply(model, 'dispatch_member_remove', { teamId: memberDel[1], role: memberDel[2], reason: '模拟调度员不再需要它' })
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

async function writeStream(res, payload, { midDelayMs = 0 } = {}) {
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
      const payload = decide(body)
      const call = payload.choices[0].message.tool_calls?.[0]?.function?.name
      log(`  -> ${call || payload.choices[0].message.content}`)
      if (body.stream) await writeStream(res, payload, { midDelayMs: streamMidMs })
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
