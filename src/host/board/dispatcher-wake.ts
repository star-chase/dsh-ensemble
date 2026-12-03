/**
 * Dispatcher wake / notice coordination: coalesced wakes, snapshot summaries,
 * stale-reply tracking, interrupt-for-newer-user-message, and MALFORMED_RESPONSE single retry.
 */
import { randomUUID } from 'node:crypto'
import { briefLine } from '../brief.js'
import { isInterruptIntent as interruptIntent } from '../intent.js'
import { MONITOR_KIND_TEXT } from '../monitor.js'
import { isBriefingOrSystemMessage, isSetupOrNoticeMessage } from '../risk.js'
import { verificationLabel } from '../verify.js'
import { type BoardCore, requestId, short } from './core.js'

let createUserMessage: (input: any) => any = (input: any) => ({ role: 'user', ...input })
try {
  const llm = await import('@deepseek-ai/dsh-llm')
  if (typeof llm?.createUserMessage === 'function') createUserMessage = llm.createUserMessage
} catch {
  // Standalone environment without @deepseek-ai/dsh-llm
}

export function createDispatcherWake(core: BoardCore) {
  const {
    ctx,
    store,
    approvals,
    notify,
    config,
    trace,
    workers,
    identityOf,
    recordInteraction,
    ownedTasks,
    approvalLine,
    quietApprovals,
    isEnded,
  } = core

  function summarizeAudits(rows: any[]) {
    const uniq = (xs: any[]) => [...new Set(xs.filter(Boolean))]
    const parts: string[] = []
    const dis = rows.filter((r) => r.action === 'disable_team')
    if (dis.length) {
      const off = uniq(
        dis.filter((r) => r.detail?.enabled === false).map((r) => r.detail?.teamName || r.detail?.teamId),
      )
      const on = uniq(dis.filter((r) => r.detail?.enabled === true).map((r) => r.detail?.teamName || r.detail?.teamId))
      if (off.length) parts.push(`停用了小队${off.map((n) => `「${n}」`).join('')}（可恢复）`)
      if (on.length) parts.push(`重新启用了小队${on.map((n) => `「${n}」`).join('')}`)
    }
    const rest = rows.filter((r) => !['disable_team'].includes(r.action))
    for (const r of rest) parts.push(r.summary)
    return parts.join('；')
  }

  function taskFlags(t: any, live: boolean) {
    const bits: string[] = []
    if (live && t.brief) bits.push(`简报：${briefLine(t.brief, { max: 50 })}`)
    if (live && t.monitor?.kind) bits.push(`监控：${MONITOR_KIND_TEXT[t.monitor.kind] || t.monitor.kind}`)
    const last = (t.changes || [])[t.changes?.length - 1]
    if (last?.briefCheck?.flagged) bits.push('简报核对有问题')
    if (t.verification?.status) bits.push(verificationLabel(t.verification))
    return bits.length ? `（${bits.join('；')}）` : ''
  }

  function snapshotText(sessionId: string) {
    const tasks = ownedTasks(sessionId)
    const active = tasks.filter((t: any) => ['running', 'starting', 'queued', 'needs-takeover'].includes(t.status))
    const done = tasks
      .filter((t: any) => !active.includes(t))
      .sort((a: any, b: any) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')))
      .slice(0, 3)
    const lines = ['【看板现状】']
    for (const t of [...active, ...done]) {
      lines.push(`- ${t.id} [${t.role || '—'}/${t.status}] ${short(t.goal, 40)}${taskFlags(t, active.includes(t))}`)
    }
    if (!active.length && !done.length) lines.push('- (无任务)')
    const owned = new Set(tasks.map((t: any) => t.workerSessionId).filter(Boolean))
    const pend = (approvals?.list?.().items || []).filter((a: any) => owned.has(a.sessionId))
    lines.push(pend.length ? `待审批：\n${pend.map((a: any) => `- ${approvalLine(a)}`).join('\n')}` : '待审批：无')
    const rec = (approvals?.recent?.() || []).filter((a: any) => owned.has(a.sessionId)).slice(-5)
    if (rec.length) {
      lines.push(
        `刚处理完（不要再问）：\n${rec.map((a: any) => `- ${approvalLine(a)} → ${a.status}（${a.by || a.how}）`).join('\n')}`,
      )
    }
    if (quietApprovals()) lines.push('偏好：批准类事件不用逐条向用户汇报。')
    const did = identityOf(sessionId)
    const unreported = store.listAudit().filter((r: any) => r.dispatcherId === did && !r.reported && !r.silent)
    if (unreported.length) {
      lines.push(
        `【须向用户汇报】你已自行执行以下操作（已记入看板审计，共 ${unreported.length} 条），请在下一条回复里用一句话告诉用户：\n- ${summarizeAudits(unreported)}（${unreported.map((r: any) => r.id).join('、')}）`,
      )
      store.markAuditReported(unreported.map((r: any) => r.id))
    }
    const reqs = store.listDrafts().filter((d: any) => d.status === 'pending' && d.dispatcherId === did)
    if (reqs.length) {
      lines.push(
        `等待用户确认的请求：\n${reqs.map((d: any) => `- ${d.id} ${d.kind || 'team'} ${short(d.summary || d.team?.name || '', 40)}`).join('\n')}`,
      )
    }
    return lines.join('\n')
  }

  function hasOpenTurn(session: any): boolean {
    for (let seq = Number(session.seq) - 1; seq >= 0; seq -= 1) {
      const type = session.eventAt(seq)?.type
      if (type === 'turn/start') return true
      if (type === 'turn/end') return false
    }
    return false
  }

  function hasOpenTurnBefore(session: any, seq: number): boolean {
    let sawUser = false
    for (let i = Number(seq) - 1; i >= 0; i -= 1) {
      const type = session.eventAt(i)?.type
      if (type === 'user/message') sawUser = true
      else if (type === 'turn/start') return sawUser
      else if (type === 'turn/end') return false
    }
    return false
  }

  const userLedger = new Map<string, any>()
  function noteUserMessage(sessionId: string, text: string, seq: number, { claimed = false } = {}) {
    const t = String(text || '').trim()
    if (!sessionId || !t) return
    recordInteraction({
      from: 'user',
      to: 'dispatcher',
      kind: 'message',
      dispatcherId: identityOf(sessionId) || String(sessionId),
      label: '用户消息',
    })
    userLedger.set(String(sessionId), {
      seq,
      text: t,
      at: new Date().toISOString(),
      applied: null,
      surfaced: false,
      claimed,
    })
    if (userLedger.size > 200) userLedger.delete(userLedger.keys().next().value as string)
  }
  function noteUserClaimed(sessionId: string, text: string) {
    const e = userLedger.get(String(sessionId))
    if (e && e.text === String(text || '').trim()) e.claimed = true
  }
  function recordApplied(sessionId: string | null, summary: string) {
    if (!sessionId) return
    const e = userLedger.get(String(sessionId))
    if (e) {
      e.applied = summary
      e.surfaced = false
    }
  }
  function userFirstText(sessionId: string) {
    const e = userLedger.get(String(sessionId))
    if (!e || e.surfaced) return ''
    const session = ctx.agents?.get?.(sessionId)?.session
    let open = false
    try {
      open = Boolean(session && hasOpenTurn(session))
    } catch {
      open = false
    }
    if (!e.applied && (e.claimed || !open)) return ''
    e.surfaced = true
    return `【用户最新指令——请先回应这条，再汇报其它事项（含上一轮没说完的）】\n用户说：「${short(e.text, 200)}」${e.applied ? `\n插件已执行：${e.applied}` : '\n（还没有回应）'}`
  }

  const staleReplies = new Map<string, Map<number, any>>()
  function markStaleReply(sessionId: string, seq: number, supersededBy: string, cause = 'chat') {
    const sid = String(sessionId || '')
    if (!sid || seq == null) return
    const m = staleReplies.get(sid) || new Map()
    m.set(Number(seq), { supersededBy: String(supersededBy || '').slice(0, 200), cause, at: new Date().toISOString() })
    staleReplies.set(sid, m)
    if (m.size > 200) m.delete(m.keys().next().value as number)
  }
  const staleReplyOf = (sessionId: string, seq: number) => staleReplies.get(String(sessionId))?.get(Number(seq)) || null

  const userActions = new Map<string, any[]>()
  const ACTION_TTL_MS = 600000
  function turnOfEvent(event: any): number | null {
    const n = event?.data?.turn ?? event?.turn
    const t = Number(n)
    return Number.isFinite(t) ? t : null
  }
  function openTurnNumber(session: any): number | null {
    for (let seq = Number(session?.seq || 0) - 1; seq >= 0; seq -= 1) {
      const ev = session.eventAt(seq)
      if (ev?.type === 'turn/end') return null
      if (ev?.type === 'turn/start') return turnOfEvent(ev)
    }
    return null
  }
  function noteUserAction(sessionId: string | null, summary: string) {
    const sid = String(sessionId || '')
    const session = sid ? ctx.agents?.get?.(sid)?.session : null
    if (!session) return null
    let turn: number | null = null
    try {
      turn = openTurnNumber(session)
    } catch {
      turn = null
    }
    if (turn == null) return null
    const act = {
      id: `act-${randomUUID().slice(0, 8)}`,
      at: Date.now(),
      summary: String(summary || '').slice(0, 160),
      turn,
      noticeHead: null as string | null,
      consumed: false,
    }
    const list = (userActions.get(sid) || []).filter((a) => Date.now() - a.at < ACTION_TTL_MS)
    list.push(act)
    userActions.set(sid, list.slice(-20))
    trace({ hook: 'user-action:noted', sessionId: sid, turn, summary: act.summary })
    return act
  }
  function dropUserAction(sessionId: string | null, act: any) {
    if (!act || !sessionId) return
    const sid = String(sessionId)
    userActions.set(
      sid,
      (userActions.get(sid) || []).filter((a) => a !== act),
    )
  }
  function attachActionNotice(act: any, body: string) {
    if (act) act.noticeHead = String(body || '').slice(0, 100)
  }
  function noteNoticeLogged(sessionId: string, text: string) {
    const list = userActions.get(String(sessionId || ''))
    if (!list?.length) return
    const t = String(text || '')
    for (const a of list) if (a.noticeHead && t.startsWith(a.noticeHead)) a.consumed = true
  }
  function staleByUserAction(sessionId: string, turnNo: any) {
    const sid = String(sessionId || '')
    const list = (userActions.get(sid) || []).filter((a) => Date.now() - a.at < ACTION_TTL_MS)
    if (turnNo == null || !Number.isFinite(Number(turnNo))) {
      userActions.set(sid, list)
      return null
    }
    const turn = Number(turnNo)
    const live = list.filter((a) => turn <= a.turn)
    userActions.set(sid, live)
    return live[live.length - 1] || null
  }

  const isInterruptIntent = (text: string) => interruptIntent(text)

  const eventTextOf = (data: any) => {
    const c = data?.content ?? data?.message?.content ?? data?.text
    if (typeof c === 'string') return c
    if (Array.isArray(c))
      return c
        .map((b: any) => (typeof b === 'string' ? b : b?.text || ''))
        .filter(Boolean)
        .join('\n')
    return ''
  }

  function userMessageClaimedSince(session: any, text: string, seq0: number): boolean {
    const want = String(text || '').trim()
    for (let i = Number(seq0); i < Number(session?.seq || 0); i += 1) {
      let ev: any
      try {
        ev = session.eventAt(i)
      } catch {
        continue
      }
      if (ev?.type !== 'user/message') continue
      const src = ev.data?.source || ev.data?.message?.source
      if (src && src.kind !== 'user') continue
      if (eventTextOf(ev.data).trim() === want) return true
    }
    return false
  }

  const sleepMs = (ms: number) =>
    new Promise((r) => {
      const t = setTimeout(r, ms)
      t.unref?.()
    })

  async function interruptForUserMessage(sessionId: string, userText: string) {
    if (!sessionId) return { delivered: false, error: 'no session' }
    const text =
      '[dispatch-board] 用户刚发来新消息，你上一轮还没说完的内容已被中断。请先回应用户的最新消息，再补充其它事项。'
    const agent = ctx.agents?.get?.(sessionId)
    const session = agent?.session
    if (!agent?.inject) return { delivered: false, error: 'no live dispatcher agent' }
    if (!(session && hasOpenTurn(session))) {
      return informDispatcher(sessionId, text, { interrupt: true, summary: 'user message first' })
    }
    const seq0 = Number(session.seq || 0)
    try {
      ctx.sessionController.cancel({ sessionId })
    } catch (error) {
      return { delivered: false, error: String(error) }
    }
    const waitMs = Number(config.interruptClaimWaitMs ?? 1500)
    const until = Date.now() + waitMs
    const pendingInInbox = () => {
      try {
        return (agent.inbox?.nextTurn || []).some((m: any) => eventTextOf(m).trim() === String(userText || '').trim())
      } catch {
        return false
      }
    }
    let kicked = false
    while (userText && Date.now() < until) {
      if (userMessageClaimedSince(session, userText, seq0)) {
        trace({
          hook: 'interrupt-notice:skipped',
          sessionId,
          reason: kicked ? 'woke-retained-message' : 'user-message-survived',
          text: String(userText).slice(0, 60),
        })
        return {
          delivered: true,
          interrupted: true,
          skipped: kicked ? 'woke-retained-message' : 'user-message-survived',
        }
      }
      if (agent.status === 'idle') {
        if (!pendingInInbox()) break
        if (!kicked && typeof agent.wakeDriver === 'function') {
          kicked = true
          try {
            agent.wakeDriver(false)
          } catch (error) {
            trace({ hook: 'interrupt-notice:wake-failed', sessionId, error: String(error) })
            break
          }
        }
      }
      await sleepMs(40)
    }
    if (userText && userMessageClaimedSince(session, userText, seq0)) {
      trace({
        hook: 'interrupt-notice:skipped',
        sessionId,
        reason: 'claimed-late',
        text: String(userText).slice(0, 60),
      })
      return { delivered: true, interrupted: true, skipped: 'claimed-late' }
    }
    return informDispatcher(sessionId, text, { interrupt: true, interrupted: true, summary: 'user message first' })
  }

  const noticeLog: any[] = []
  async function informDispatcher(
    sessionId: string | null,
    text: string,
    {
      interrupt = false,
      interrupted: alreadyInterrupted = false,
      snapshot = true,
      summary,
      wake = false,
      action = null,
    }: any = {},
  ) {
    if (!sessionId) return { delivered: false, error: 'no dispatcher session' }
    const agent = ctx.agents?.get?.(sessionId)
    if (!agent?.inject) return { delivered: false, error: 'no live dispatcher agent' }
    const top = userFirstText(sessionId)
    const body0 = snapshot ? `${text}\n${snapshotText(sessionId)}` : text
    const body = top ? `${top}\n${body0}` : body0
    attachActionNotice(action, body)
    try {
      let interrupted = Boolean(alreadyInterrupted)
      if (interrupt && !alreadyInterrupted && agent.session && hasOpenTurn(agent.session)) {
        try {
          ctx.sessionController.cancel({ sessionId })
          interrupted = true
        } catch {
          /* best effort */
        }
      }
      const idleWake = !interrupted && wake && !(agent.session && hasOpenTurn(agent.session))
      if (interrupted || idleWake) {
        await ctx.sessionController.prompt(
          { requestId: requestId(), sessionId, mode: 'queue', content: [{ type: 'text', text: body }] },
          new AbortController().signal,
        )
      } else {
        agent.inject(
          createUserMessage({
            content: [{ type: 'text', text: body }],
            source: { kind: 'dispatch-board', form: 'notice', summary: String(summary || text).slice(0, 120) },
          }),
        )
      }
      noticeLog.push({
        at: new Date().toISOString(),
        sessionId,
        text: String(body).slice(0, 1200),
        head: String(text).slice(0, 300),
        interrupted,
        woke: idleWake,
      })
      if (noticeLog.length > 100) noticeLog.shift()
      return { delivered: true, interrupted, woke: idleWake }
    } catch (error) {
      return { delivered: false, error: String(error) }
    }
  }

  const wakeBuf = new Map<string, any>()
  const wakeDebounceMs = () => Number(config.wakeDebounceMs ?? 300)
  const wakeBusyPollMs = () => Number(config.wakeBusyPollMs ?? 400)

  function wakeDispatcher(sessionId: string | null, line: string, { key, valid, action = null }: any = {}) {
    if (!sessionId) return { queued: false, error: 'no dispatcher session' }
    if (!ctx.agents?.get?.(sessionId)) return { queued: false, error: 'no live dispatcher agent' }
    const buf = wakeBuf.get(sessionId) || { items: [], timer: null, fails: 0 }
    if (key) buf.items = buf.items.filter((i: any) => i.key !== key)
    buf.items.push({ key, line, valid, action, at: new Date().toISOString() })
    wakeBuf.set(sessionId, buf)
    scheduleWake(sessionId, wakeDebounceMs())
    return { queued: true }
  }

  function scheduleWake(sessionId: string, delay: number) {
    const buf = wakeBuf.get(sessionId)
    if (!buf) return
    clearTimeout(buf.timer)
    buf.timer = setTimeout(
      () => {
        flushWake(sessionId).catch(() => null)
      },
      Math.max(0, delay),
    )
    buf.timer.unref?.()
  }

  async function flushWake(sessionId: string) {
    const buf = wakeBuf.get(sessionId)
    if (!buf || !buf.items.length) return
    const agent = ctx.agents?.get?.(sessionId)
    if (!agent) {
      wakeBuf.delete(sessionId)
      return
    }
    if (agent.status !== 'idle') {
      buf.coalescing = true
      scheduleWake(sessionId, wakeBusyPollMs())
      return
    }
    const items = buf.items.splice(0).filter((i: any) => !i.valid || i.valid())
    if (!items.length) return
    const coalesced = Boolean(buf.coalescing)
    buf.coalescing = false
    const top = userFirstText(sessionId)
    const body = [
      ...(top ? [top] : []),
      ...items.map((i: any) => i.line),
      snapshotText(sessionId),
      '（看板状态更新。请向用户简要汇报已结束任务的结果；已处理的审批不要再问，不要重复派单。详情用 dispatch_task_result 查看。）',
    ].join('\n')
    for (const i of items) attachActionNotice(i.action, body)
    try {
      await ctx.sessionController.prompt(
        { requestId: requestId(), sessionId, mode: 'queue', content: [{ type: 'text', text: body }] },
        new AbortController().signal,
      )
      noticeLog.push({
        at: new Date().toISOString(),
        sessionId,
        text: body.slice(0, 1200),
        head: items
          .map((i: any) => i.line)
          .join(' | ')
          .slice(0, 400),
        wake: true,
        items: items.length,
        coalesced,
      })
      if (noticeLog.length > 100) noticeLog.shift()
      buf.fails = 0
    } catch {
      buf.fails += 1
      if (buf.fails < 5) {
        buf.items.unshift(...items)
        scheduleWake(sessionId, 1000)
      }
    }
  }

  function finalTextOf(sessionId: string): string {
    const session = ctx.agents?.get?.(sessionId)?.session
    if (!session) return ''
    for (let seq = Number(session.seq || 0) - 1; seq >= 0 && seq > Number(session.seq || 0) - 400; seq -= 1) {
      let ev: any
      try {
        ev = session.eventAt(seq)
      } catch {
        continue
      }
      if (ev?.type === 'assistant/message') {
        const t = eventTextOf(ev.data)
        if (t.trim()) return t.trim().slice(0, 3000)
      }
    }
    return ''
  }

  function lastUserMessage(sessionId: string) {
    const session = ctx.agents?.get?.(sessionId)?.session
    if (!session) return null
    const top = Number(session.seq || 0)
    for (let seq = top - 1; seq >= 0 && seq > top - 600; seq -= 1) {
      let ev: any
      try {
        ev = session.eventAt(seq)
      } catch {
        continue
      }
      if (ev?.type !== 'user/message') continue
      const src = ev.data?.source || ev.data?.message?.source
      const text = eventTextOf(ev.data).trim()
      if (!text) continue
      if (isSetupOrNoticeMessage(text, src)) continue
      return { seq, text }
    }
    return null
  }

  function onlySetupSinceBriefing(sessionId: string): boolean {
    const session = ctx.agents?.get?.(sessionId)?.session
    if (!session) return false
    let sawSetup = false
    const top = Number(session.seq || 0)
    for (let seq = 0; seq < top; seq += 1) {
      let ev: any
      try {
        ev = session.eventAt(seq)
      } catch {
        continue
      }
      if (ev?.type !== 'user/message') continue
      const src = ev.data?.source || ev.data?.message?.source
      const text = eventTextOf(ev.data).trim()
      if (!text) continue
      if (isBriefingOrSystemMessage(text, src)) {
        sawSetup = true
        continue
      }
      if (isSetupOrNoticeMessage(text, src)) continue
      return false
    }
    return sawSetup
  }

  const MALFORMED_RE = /MALFORMED_RESPONSE|tool input is invalid JSON/i
  const malformedState = new Map<string, { pending: boolean }>()
  const MALFORMED_RETRY_TEXT =
    '[dispatch-board 自动重试] 你上一步的回复被服务端判为 MALFORMED_RESPONSE（工具调用的参数不是合法 JSON），那次工具调用没有执行。请接着刚才的进度继续：重新发出那次工具调用，参数必须是合法 JSON（字符串里的引号、换行要转义，内容尽量精简）。不要重复已经完成的步骤。'

  const malformedOf = (event: any) => {
    const reason = event?.data?.reason
    if (!reason || typeof reason !== 'object' || reason.kind !== 'error') return false
    return MALFORMED_RE.test(`${reason.error?.code || ''} ${reason.error?.message || ''}`)
  }

  function recordMalformed(task: any, entry: Record<string, any>) {
    if (!task) return
    const t0 = store.getTask(task.id) || task
    const list = [...(t0.malformedRetries || []), { at: new Date().toISOString(), ...entry }].slice(-10)
    const next = store.upsertTask({ ...t0, malformedRetries: list })
    notify?.({ type: 'task', kind: 'malformed-retry', task: next, teamId: next.teamId, sessionId: entry.sessionId })
  }

  function onTurnEnd(sessionId: string, event: any, { front = false } = {}) {
    const sid = String(sessionId || '')
    if (!sid) return { action: 'none' }
    const reason = event?.data?.reason
    const rk = reason && typeof reason === 'object' ? reason.kind : reason
    const prev = malformedState.get(sid)
    const turn = event?.data?.turn ?? null
    const malformed = malformedOf(event)
    const task = store.findByWorker(sid)
    if (prev && !malformed) {
      malformedState.delete(sid)
      if (rk === 'completed' || rk === undefined) {
        recordMalformed(task, { sessionId: sid, turn, outcome: 'recovered' })
        trace({ hook: 'malformed-retry:recovered', sessionId: sid, taskId: task?.id })
      }
      return { action: 'none' }
    }
    if (!malformed) return { action: 'none' }
    const errInfo = String(reason.error?.message || reason.error?.code || '').slice(0, 120)
    if (config.malformedRetry === false) return { action: 'skip' }
    if (isEnded(sid)) {
      trace({ hook: 'malformed-retry:skip-ended', sessionId: sid })
      return { action: 'skip' }
    }
    const isWorker = Boolean(task && workers.isOurs(sid))
    const isDispatcher = !isWorker && (front || Boolean(store.bindingOf(sid)))
    if (!isWorker && !isDispatcher) return { action: 'skip' }
    if (isWorker && ['cancelled', 'superseded', 'needs-takeover', 'succeeded', 'failed'].includes(task.status)) {
      trace({ hook: 'malformed-retry:skip-terminal', sessionId: sid, taskId: task.id, status: task.status })
      return { action: 'skip' }
    }
    if (prev) {
      malformedState.delete(sid)
      recordMalformed(task, { sessionId: sid, turn, outcome: 'failed', error: errInfo })
      trace({
        hook: 'malformed-retry:gave-up',
        sessionId: sid,
        taskId: task?.id,
        kind: isWorker ? 'worker' : 'dispatcher',
      })
      return { action: 'give-up', note: 'MALFORMED_RESPONSE，已自动重试 1 次仍失败' }
    }
    malformedState.set(sid, { pending: true })
    recordMalformed(task, {
      sessionId: sid,
      turn,
      outcome: 'retrying',
      error: errInfo,
      kind: isWorker ? 'worker' : 'dispatcher',
    })
    trace({
      hook: 'malformed-retry:retrying',
      sessionId: sid,
      taskId: task?.id,
      kind: isWorker ? 'worker' : 'dispatcher',
      turn,
    })
    const delay = Number(config.malformedRetryDelayMs ?? 200)
    const timer = setTimeout(
      async () => {
        const failNow = async (why: any) => {
          malformedState.delete(sid)
          trace({ hook: 'malformed-retry:send-failed', sessionId: sid, taskId: task?.id, error: String(why) })
          recordMalformed(task, {
            sessionId: sid,
            turn,
            outcome: 'failed',
            error: `retry not sent: ${String(why).slice(0, 80)}`,
          })
          if (isWorker) {
            const t = store.getTask(task.id)
            if (t && t.status === 'running') {
              await core.tasks.pushMilestone(t, 'worker 结束（error，MALFORMED_RESPONSE 且自动重试未能发出）', 'failed')
            }
          }
        }
        try {
          if (isEnded(sid)) {
            malformedState.delete(sid)
            return
          }
          if (isWorker) {
            const t = store.getTask(task.id)
            if (!t || t.status !== 'running') {
              malformedState.delete(sid)
              trace({ hook: 'malformed-retry:skip-terminal', sessionId: sid, taskId: task.id, status: t?.status })
              return
            }
          }
          if (!ctx.agents?.get?.(sid)) return await failNow('session gone')
          await ctx.sessionController.prompt(
            {
              requestId: requestId(),
              sessionId: sid,
              mode: 'queue',
              content: [{ type: 'text', text: MALFORMED_RETRY_TEXT }],
            },
            new AbortController().signal,
          )
          trace({ hook: 'malformed-retry:sent', sessionId: sid, taskId: task?.id })
        } catch (error) {
          await failNow(error)
        }
      },
      Math.max(0, delay),
    )
    timer.unref?.()
    return { action: 'retry' }
  }

  return {
    snapshotText,
    hasOpenTurn,
    hasOpenTurnBefore,
    hasOpenTurnBeforeFor: (sessionId: string, seq?: number) => {
      try {
        const sn = ctx.agents?.get?.(sessionId)?.session
        return Boolean(sn && (seq == null ? hasOpenTurn(sn) : hasOpenTurnBefore(sn, seq)))
      } catch {
        return false
      }
    },
    hasOpenTurnFor: (sessionId: string) => {
      try {
        const sn = ctx.agents?.get?.(sessionId)?.session
        return Boolean(sn && hasOpenTurn(sn))
      } catch {
        return false
      }
    },
    noteUserMessage,
    noteUserClaimed,
    recordApplied,
    markStaleReply,
    staleReplyOf,
    turnOfEvent,
    openTurnNumber,
    noteUserAction,
    dropUserAction,
    noteNoticeLogged,
    staleByUserAction,
    isInterruptIntent,
    interruptForUserMessage,
    informDispatcher,
    wakeDispatcher,
    finalTextOf,
    lastUserMessage,
    onlySetupSinceBriefing,
    onTurnEnd,
    noticeLog: () => noticeLog.slice(),
  }
}
