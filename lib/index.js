/**
 * Host plugin: dispatch front-agent service + minimal board + approval-hold.
 */
import { randomUUID } from 'node:crypto'
import Schema from '@deepseek-ai/schemastery'
import { AVATAR_IDS, AVATAR_LABELS, describeAvatarSet, readAvatar, resolveAvatarDir } from './avatars.js'
import { ToolCallId } from '@deepseek-ai/dsh-llm/brand'
import { createStore } from './store.js'
import { createAuth, isClientAllowed, parseTrustedCidrs } from './auth.js'
import { buildSwarmBoard } from './swarm-view.js'
import { createBoard, FRONT_PRESET, FRONT_MODEL, MOCK_PROVIDER } from './board.js'
import { DEFAULT_RISK_PATTERNS, checkToolCall } from './modes.js'
import { createStreamTextTracker } from './stream-text.js'

const DEFAULT_HOLD_TIMEOUT_MS = 10 * 60 * 1000
const MAX_JSON_BODY_BYTES = 1024 * 1024


/** DSH 0.2.2-rc.5: ctx.tools.execute takes a batch of tool-call blocks, not a single ToolExecutionInput. */
async function executeRegisteredTool(ctx, { callId, name, arguments: args, agent, signal }) {
  const id = ToolCallId(callId || `dispatch-tool-${randomUUID()}`)
  const batch = await ctx.tools.execute({
    calls: [{
      type: 'tool-call',
      id,
      name,
      arguments: typeof args === 'string' ? args : JSON.stringify(args ?? {}),
    }],
    agent,
    signal,
  })
  return batch?.results?.[0]?.result
}

export const name = 'dsh-ensemble'

export const inject = [
  'webServer',
  'connection',
  'tools',
  'agents',
  'sessionController',
  'skills',
  'approval',
  'tokenMeter',
  'permissionPresets',
]

export const Config = Schema.object({
  riskTools: Schema.array(Schema.string()).default(['bash']),
  riskPatterns: Schema.array(Schema.string()).default(DEFAULT_RISK_PATTERNS),
  ssePath: Schema.string().default('/dispatch-board/events'),
  holdRiskTools: Schema.boolean().default(true),
  holdMode: Schema.union(['approval-seam', 'pre-execute-bypass']).default('approval-seam'),
  holdTimeoutMs: Schema.number().default(DEFAULT_HOLD_TIMEOUT_MS),
  // Extra client IPs / IPv4 CIDRs allowed besides loopback (e.g. Docker bridge subnet). Also reads DSH_ENSEMBLE_TRUSTED_CIDRS.
  trustedCidrs: Schema.array(Schema.string()).default([]),
  // 'ask' (default): risky commands wait for the user. 'dispatcher': a command inside the dispatcher's own rights is reviewed and
  // let through by the plugin (recorded), anything beyond goes to the user. 'auto': every approval is let through and recorded;
  // deleting a whole team skips its confirm card. Member modes (read-only / writeGlobs) are not approvals and stay on.
  approvalMode: Schema.union(['ask', 'dispatcher', 'auto']).default('ask'),
  // dispatcher mode: extra writable roots besides the dispatcher's own workspace, and the commands the dispatcher itself would
  // have to ask about (regex strings; empty = the built-in list: push / network / sudo / disk tools ...)
  dispatcherPaths: Schema.array(Schema.string()).default([]),
  dispatcherEscalatePatterns: Schema.array(Schema.string()).default([]),
  maxConcurrentGlobal: Schema.number().default(8),
  noticeDelayMs: Schema.number().default(250),
  // debounce before telling the dispatcher about a rule-based pass (dispatcher / auto modes); rapid passes batch into one wake
  passNoticeDelayMs: Schema.number().default(800),
  wakeDebounceMs: Schema.number().default(300),
  wakeBusyPollMs: Schema.number().default(400),
  workspaces: Schema.array(Schema.string()).default([]),
  // Off by default: /api/test/* can create sessions, run tools and act as any actor. Only the regression script turns it on.
  testRoutes: Schema.boolean().default(false),
  interruptStaleTurn: Schema.boolean().default(true),
  // provider MALFORMED_RESPONSE (tool input is not valid JSON): re-send a continue prompt once before a task counts as failed
  malformedRetry: Schema.boolean().default(true),
  malformedRetryDelayMs: Schema.number().default(200),
  // let in-flight tool calls land before the end-of-work file snapshot on cancel/reassign
  snapshotSettleMs: Schema.number().default(100),
  pairTtlMs: Schema.number().default(15 * 60 * 1000),
  // stall monitor (plugin-side watchdog, no model calls): see lib/monitor.js
  monitor: Schema.boolean().default(true),
  monitorIntervalMs: Schema.number().default(15000),
  monitorStallMs: Schema.number().default(240000),
  monitorQuietMs: Schema.number().default(120000),
  monitorCooldownMs: Schema.number().default(120000),
  monitorMaxPerTask: Schema.number().default(3),
  // interaction graph ring buffer (rows kept for the board replay)
  graphMaxRows: Schema.number().default(5000),
  // Avatar set: 'neon' (default, bundled PNG + animated WebP/GIF) or 'builtin'
  // (bundled hand-drawn SVG), or a folder of 8 files named
  // baton, violin, cello, flute, trumpet, piano, tuning-fork, metronome
  // (each .png/.svg, optionally with .webp / .gif companions).
  avatarSet: Schema.string().default('neon'),
})

class EventHub {
  constructor(visible) {
    this.clients = new Set()
    this.visible = visible
  }
  subscribe(res, actor) {
    const client = { res, actor: actor || null }
    this.clients.add(client)
    return () => { this.clients.delete(client) }
  }
  publish(event) {
    const type = event.type || 'message'
    const frame = `event: ${type}\ndata: ${JSON.stringify(event)}\n\n`
    for (const client of this.clients) {
      const allow = type === 'heartbeat' || (this.visible ? this.visible(client.actor, event) : !!client.actor)
      if (!allow) continue
      try { client.res.write(frame) } catch { this.clients.delete(client) }
    }
  }
  heartbeat() {
    this.publish({ type: 'heartbeat', at: new Date().toISOString() })
  }
}

function actorOf(req, body) {
  try {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    return url.searchParams.get('actor')
      || req.headers['x-dispatch-actor']
      || body?.actor
      || ''
  } catch {
    return body?.actor || ''
  }
}

function statusOf(body) {
  if (!body || body.ok !== false) return 200
  if (body.code === 'not-owner') return 403
  if (body.code === 'dispatcher-online') return 409
  if (body.code === 'needs-confirm') return 400
  if (body.code === 'needs-user-confirm') return 409
  if (body.code === 'policy-loosen') return 400
  if (body.code === 'user-only') return 403
  if (['workspace-not-allowed', 'cwd-not-allowed', 'name-required', 'members-required', 'role-required', 'duplicate-role', 'bad-team-id'].includes(body.code)) return 400
  return 200
}

function json(res, body, status = 200) {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' })
  res.end(JSON.stringify(body))
}

function reqToSignal(req) {
  const c = new AbortController()
  req.on('close', () => c.abort())
  return c.signal
}

function pathnameOf(req) {
  return new URL(req.url ?? '/', 'http://127.0.0.1').pathname
}

async function readJson(req, { maxBytes = MAX_JSON_BODY_BYTES } = {}) {
  const chunks = []
  let total = 0
  for await (const chunk of req) {
    total += chunk.length
    if (total > maxBytes) {
      const err = new Error(`request body exceeds ${maxBytes} bytes`)
      err.status = 413
      throw err
    }
    chunks.push(chunk)
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim()
  if (!raw) return {}
  return JSON.parse(raw)
}

function bodyErrorStatus(err) {
  return err && Number(err.status) === 413 ? 413 : 400
}

function commandOf(exec) {
  const args = exec?.arguments
  if (args && typeof args === 'object' && typeof args.command === 'string') return args.command
  return ''
}

function matchesRisk(exec, config) {
  if (!config.holdRiskTools) return false
  if (Array.isArray(config.riskTools) && config.riskTools.length > 0 && !config.riskTools.includes(exec.name)) {
    return false
  }
  const patterns = config.riskPatterns ?? []
  if (patterns.length === 0) return true
  const cmd = commandOf(exec)
  return patterns.some((p) => {
    try { return new RegExp(p, 'i').test(cmd) } catch { return cmd.toLowerCase().includes(String(p).toLowerCase()) }
  })
}

function sessionIdOf(agentOrSession) {
  if (!agentOrSession) return undefined
  if (typeof agentOrSession === 'string') return agentOrSession
  if (agentOrSession.id && agentOrSession.session) return String(agentOrSession.id)
  if (agentOrSession.id) return String(agentOrSession.id)
  return undefined
}

function nextTurnNumber(session) {
  let turn = 0
  const end = Number(session.seq ?? 0)
  for (let seq = 0; seq < end; seq += 1) {
    const ev = session.eventAt(seq)
    if (ev?.type === 'turn/start') {
      const n = Number(ev.data?.turn)
      if (Number.isFinite(n) && n > turn) turn = n
    }
  }
  return turn + 1
}

function hasOpenTurn(session) {
  for (let seq = Number(session.seq) - 1; seq >= 0; seq -= 1) {
    const type = session.eventAt(seq)?.type
    if (type === 'turn/start') return true
    if (type === 'turn/end') return false
  }
  return false
}

function ensureOpenTurn(session) {
  if (hasOpenTurn(session)) return { opened: false }
  const turn = nextTurnNumber(session)
  session.append('turn/start', { turn })
  return { opened: true, turn }
}

function closeOpenedTurn(session, opened) {
  if (!opened?.opened) return
  try { session.append('turn/end', { turn: opened.turn, reason: { kind: 'completed' } }) } catch { /* ignore */ }
}

export function apply(ctx, config) {
  let board = null
  let store = null
  const hub = new EventHub((actor, event) => {
    if (!actor || !board) return false
    return board.eventVisibleTo(actor, event)
  })
  const pending = new Map()
  const traces = []
  const sessionOverrides = new Map() // sessionId -> { holdMode, holdTimeoutMs }

  const pushTrace = (entry) => {
    const row = { at: new Date().toISOString(), ...entry }
    traces.push(row)
    if (traces.length > 200) traces.shift()
    return row
  }

  // Global hold policy only (plus test-endpoint per-session overrides that can
  // shorten the timeout). There is no per-team rule layer any more: what a
  // member may do is its fixed mode (see lib/modes.js).
  const policyOf = (sessionId) => {
    const over = sessionId ? sessionOverrides.get(String(sessionId)) : null
    let timeout = Math.max(200, Number(config.holdTimeoutMs) || DEFAULT_HOLD_TIMEOUT_MS)
    if (over?.holdTimeoutMs != null && Number.isFinite(Number(over.holdTimeoutMs))) {
      timeout = Math.min(timeout, Math.max(200, Number(over.holdTimeoutMs)))
    }
    let holdRiskTools = !!config.holdRiskTools
    if (over && over.holdRiskTools !== undefined) {
      if (over.holdRiskTools) holdRiskTools = true
      else if (!config.holdRiskTools) holdRiskTools = false
    }
    return {
      holdRiskTools,
      riskTools: config.riskTools || [],
      riskPatterns: config.riskPatterns || [],
      holdTimeoutMs: timeout,
      holdMode: over?.holdMode || config.holdMode || 'approval-seam',
    }
  }
  // callId -> what the tool call was, so an escalation ask can be shown with its command.
  const execInfo = new Map()
  const rememberExec = (exec, sessionId, info) => {
    if (!exec?.callId) return
    execInfo.set(String(exec.callId), { sessionId, toolName: exec.name, command: commandOf(exec), ...info })
    if (execInfo.size > 300) execInfo.delete(execInfo.keys().next().value)
  }
  const resolvedLog = [] // recently settled approvals (state the dispatcher can rely on)
  const autoLog = []     // auto-approved: never messaged to anyone
  const holdModeOf = (sessionId) => policyOf(sessionId).holdMode
  const holdEnabledOf = (sessionId) => policyOf(sessionId).holdRiskTools
  const timeoutOf = (sessionId) => policyOf(sessionId).holdTimeoutMs

  const enqueue = ({ source, toolName, command, reason, sessionId, callId, signal, timeoutMs }) => {
    const id = randomUUID()
    const task = store && sessionId ? store.findByWorker(sessionId) : null
    const item = {
      taskId: task?.id,
      role: task?.role || undefined,
      memberMode: board?.workers?.modeOf?.(sessionId)?.mode,
      id,
      status: 'pending',
      source,
      toolName,
      command,
      reason,
      sessionId,
      callId: callId ? String(callId) : undefined,
      timeoutMs,
      createdAt: new Date().toISOString(),
    }
    pending.set(id, item)
    hub.publish({
      type: 'approval',
      at: item.createdAt,
      status: 'pending',
      id,
      source,
      toolName,
      command,
      reason,
      sessionId,
    })
    pushTrace({ hook: 'queue:pending', id, source, toolName, command, sessionId })

    return new Promise((resolve) => {
      const finish = (decision, how, by) => {
        if (item.settled) return
        item.settled = true
        item.status = decision === 'allow' ? 'allowed' : 'denied'
        item.how = how
        item.by = by || (how === 'timeout' ? 'timeout' : (how === 'aborted' ? 'aborted' : 'dispatcher'))
        item.resolvedAt = new Date().toISOString()
        clearTimeout(timer)
        try { signal?.removeEventListener?.('abort', onAbort) } catch { /* ignore */ }
        pending.delete(id)
        hub.publish({
          type: 'approval',
          at: item.resolvedAt,
          status: item.status,
          id,
          source,
          toolName,
          command,
          how,
          sessionId,
        })
        pushTrace({ hook: 'queue:settled', id, decision, how, by: item.by, toolName, sessionId })
        const { resolve: _r, ...plain } = item
        resolvedLog.push(plain)
        if (resolvedLog.length > 50) resolvedLog.shift()
        // Dispatcher notice: human/timeout only; dispatcher-made and auto items are silent.
        try { board?.onApprovalSettled?.(plain) } catch (error) { pushTrace({ hook: 'approval:notify-error', error: String(error) }) }
        resolve({ decision, how, id })
      }
      item.resolve = finish
      try { board?.onApprovalPending?.(item) } catch { /* notice is best effort */ }
      const onAbort = () => finish('deny', 'aborted')
      const timer = setTimeout(() => finish('deny', 'timeout'), timeoutMs)
      timer.unref?.()
      if (signal) {
        if (signal.aborted) onAbort()
        else signal.addEventListener('abort', onAbort, { once: true })
      }
    })
  }

  // --- tools/pre-execute: run inner hooks first, then maybe hold or ask ---
  ctx.on('tools/pre-execute', async (exec, next) => {
    const sessionId = sessionIdOf(exec.agent)
    const cmd = commandOf(exec)
    // Hard-coded member-mode check (readonly / writeGlobs / global floor).
    // A member the plugin just cancelled/reassigned must not keep working: deny everything but its late report.
    if (board?.isEndedByPlugin?.(sessionId) && exec.name !== 'member_report') {
      pushTrace({ hook: 'tools/pre-execute:stopped-member-deny', toolName: exec.name, sessionId })
      return { kind: 'deny', reason: 'dispatch-board: this member was stopped by the plugin (cancel/reassign); its tool calls are ignored' }
    }
    const pinned = board?.workers?.modeOf?.(sessionId)
    rememberExec(exec, sessionId, { args: exec.arguments, cwd: pinned?.cwd })
    if (pinned) {
      const denied = checkToolCall({ mode: pinned.mode, writeGlobs: pinned.writeGlobs, cwd: pinned.cwd, toolName: exec.name, args: exec.arguments })
      if (denied) {
        pushTrace({ hook: 'tools/pre-execute:hard-deny', code: denied.code, toolName: exec.name, command: cmd, sessionId, mode: pinned.mode })
        return { kind: 'deny', reason: `dispatch-board hard check (${denied.code}, member mode ${pinned.mode}): ${denied.reason}` }
      }
      rememberExec(exec, sessionId, { mode: pinned.mode, args: exec.arguments, cwd: pinned.cwd })
    }
    const inner = await next()
    const policy = policyOf(sessionId)
    const risk = policy.holdRiskTools && matchesRisk(exec, { ...policy, holdRiskTools: true })
    const mode = policy.holdMode
    pushTrace({
      hook: 'tools/pre-execute:after-next',
      toolName: exec.name,
      command: cmd,
      innerKind: inner?.kind,
      risk,
      holdMode: mode,
      sessionId,
    })
    if (inner?.kind === 'deny' || inner?.kind === 'cancel') return inner
    if (!risk) return inner
    if (board && sessionId && !(await board.isOwnedSessionAsync(sessionId))) {
      pushTrace({ hook: 'tools/pre-execute:not-owned', toolName: exec.name, command: cmd, sessionId })
      return inner
    }
    if (mode === 'approval-seam') {
      // Let the official seam (approval.request + policy + answerers) decide.
      return {
        kind: 'ask',
        reason: `dispatch-board risk rule matched command: ${cmd || exec.name}`,
      }
    }
    // Bypass: wait here and return allow/deny, skipping official policy.
    const sup = board?.superviseApproval?.({ sessionId, callId: exec.callId, toolName: exec.name, command: cmd, args: exec.arguments, reason: 'bypass hold' })
    if (sup?.allowed) return { kind: 'allow' }
    const { decision, how, id } = await enqueue({
      source: 'pre-execute-bypass',
      toolName: exec.name,
      command: cmd,
      reason: `bypass hold (${howOrMode(mode)})${sup?.escalation ? `；超出调度员权限：${sup.escalation}` : ''}`,
      sessionId,
      callId: exec.callId,
      signal: exec.signal,
      timeoutMs: policy.holdTimeoutMs,
    })
    if (decision === 'allow') return { kind: 'allow' }
    return { kind: 'deny', reason: `Denied by dispatch-board (${how}, id=${id})` }
  })

  function howOrMode(mode) { return mode }

  // --- preferred: official approval answerer ---
  // Agent-scoped dispatch uses the Agent as the filter carrier, which can
  // exclude unscoped sibling plugins. { global: true } admits this host
  // answerer; prepend so we decide before a browser remotes forwarder waits.
  ctx.on('approval/request', async (req, next) => {
    const sessionId = sessionIdOf(req.agent)
    const policy = (() => {
      try { return ctx.approval.overrideOf(req.agent.session) ?? ctx.approval.config?.policy ?? 'ask' } catch { return 'unknown' }
    })()
    pushTrace({
      hook: 'approval/request',
      toolName: req.toolName,
      reason: req.reason,
      sessionId,
      policy,
    })
    if (board && sessionId && !(await board.isOwnedSessionAsync(sessionId))) {
      pushTrace({ hook: 'approval/request:not-owned', sessionId, toolName: req.toolName })
      return next()
    }
    const policyHold = policyOf(sessionId)
    const ex = req.callId ? execInfo.get(String(req.callId)) : null
    const pinned = board?.workers?.modeOf?.(sessionId)
    if (pinned?.mode === 'auto' && pinned.autoFallback && ex) {
      // auto member, native Auto review not live: the hard floor already
      // passed in pre-execute, so this escalation ask is approved silently.
      autoLog.push({ at: new Date().toISOString(), sessionId, toolName: req.toolName, command: ex.command, reason: req.reason })
      if (autoLog.length > 100) autoLog.shift()
      pushTrace({ hook: 'approval/request:auto-approved', sessionId, toolName: req.toolName, command: ex.command })
      return 'allowed-once'
    }
    const sup = board?.superviseApproval?.({ sessionId, callId: req.callId, toolName: req.toolName, command: ex?.command, args: ex?.args, cwd: ex?.cwd, reason: req.reason })
    if (sup?.allowed) return 'allowed-once'
    const { decision, how } = await enqueue({
      source: 'approval-seam',
      toolName: req.toolName,
      command: ex?.command,
      reason: sup?.escalation ? `${req.reason}；超出调度员权限：${sup.escalation}` : req.reason,
      sessionId,
      callId: req.callId,
      signal: req.signal,
      timeoutMs: policyHold.holdTimeoutMs,
    })
    if (decision === 'allow') return 'allowed-once'
    // 'unavailable' would also fail closed; rejected is the explicit deny.
    void next
    return how === 'aborted' ? 'cancelled' : 'rejected'
  }, { global: true, prepend: true })

  ctx.on('session/created', (session) => {
    hub.publish({ type: 'session', at: new Date().toISOString(), sessionId: String(session.id), kind: 'created' })
  })
  ctx.on('session/event', (session, event) => {
    hub.publish({
      type: 'session',
      at: new Date().toISOString(),
      sessionId: String(session.id),
      kind: 'event',
      eventType: event?.type,
    })
    try { board?.noteActivity?.(session.id, event?.type) } catch { /* monitor bookkeeping is best effort */ }
    try { milestoneFromEvent(session, event) } catch (error) {
      pushTrace({ hook: 'milestone:throw', error: String(error) })
    }
    try { chatFastPath(session, event) } catch (error) {
      pushTrace({ hook: 'chat-fastpath:throw', error: String(error) })
    }
  })

  const heartbeat = setInterval(() => hub.heartbeat(), 5000)
  heartbeat.unref?.()
  ctx.effect(() => () => clearInterval(heartbeat), 'dsh-ensemble: heartbeat')
  // stall monitor tick (no-op when config.monitor is false)
  const monitorTimer = setInterval(() => { board?.monitorTick?.().catch((error) => pushTrace({ hook: 'monitor:error', error: String(error) })) }, Math.max(1000, Number(config.monitorIntervalMs) || 15000))
  monitorTimer.unref?.()
  ctx.effect(() => () => { clearInterval(monitorTimer); try { board?.flushGraph?.() } catch { /* ignore */ } }, 'dsh-ensemble: monitor')

  const listApprovals = () => ({
    items: [...pending.values()].map(({ resolve, ...rest }) => rest),
  })
  const recentApprovals = () => resolvedLog.slice()

  const decideApproval = (id, allow, how, by) => {
    const item = pending.get(id)
    if (!item || item.settled || typeof item.resolve !== 'function') return { ok: false, error: 'not-found-or-settled', id }
    const tag = how || (allow ? 'http-approve' : 'http-reject')
    item.resolve(allow ? 'allow' : 'deny', tag, by)
    return { ok: true, id, decision: allow ? 'allow' : 'deny', by: by || 'dispatcher' }
  }

  store = createStore()
  const auth = createAuth({ pairTtlMs: config.pairTtlMs })
  board = createBoard({
    ctx,
    store,
    config,
    trace: (e) => pushTrace(e),
    defaults: { maxConcurrentGlobal: config.maxConcurrentGlobal },
    approvals: {
      list: listApprovals,
      recent: recentApprovals,
      decide: (id, allow, by = 'dispatcher') => decideApproval(id, allow, by === 'human' ? (allow ? 'http-approve' : 'http-reject') : (allow ? 'dispatch-tool-approve' : 'dispatch-tool-reject'), by),
    },
    notify: (event) => {
      hub.publish({ ...event, at: new Date().toISOString() })
    },
  })
  ctx.provide('dispatchBoard', board)
  store.reloadDeclared().catch((error) => pushTrace({ hook: 'declared:load', error: String(error) }))
  try {
    ctx.on('agent/disposed', (payload) => {
      const id = payload?.agent?.id || payload?.id
      if (id) board.onDispatcherUnavailable(String(id), 'disposed')
    })
  } catch (error) {
    pushTrace({ hook: 'agent/disposed:listen', error: String(error) })
  }

  // First visible assistant text-delta of a dispatcher turn (process-local stream). Used by the eval
  // harness --busy-after-text phase to click after reply text has started streaming, before the turn ends.
  // Live chunk frames (dsh 0.2.x) have no `turn`; only the `start` frame does, keyed by attemptId.
  const streamText = createStreamTextTracker({
    isFront: (agent) => {
      let preset = null
      try { preset = agent?.session?.header?.agentPreset ?? agent?.header?.agentPreset ?? null } catch { /* ignore */ }
      return !preset || preset === FRONT_PRESET
    },
    openTurn: (agent) => {
      try { return board.openTurnNumber?.(agent?.session) } catch { return undefined }
    },
  })
  try {
    ctx.on('agent/assistant-stream', (payload) => {
      const row = streamText.onFrame(payload)
      if (row) pushTrace(row)
    })
  } catch (error) {
    pushTrace({ hook: 'assistant-stream:listen', error: String(error) })
  }

  // Chat fast path: a user message to a dispatcher session that is a cancel /
  // reassign command is executed by the plugin immediately (deterministic
  // syntax only, see board.handleChatCommand), then the dispatcher is told.
  const chatSeen = new Set()
  const userTextOf = (data) => {
    const c = data?.content ?? data?.message?.content ?? data?.text
    if (typeof c === 'string') return c
    if (Array.isArray(c)) return c.map((b) => (typeof b === 'string' ? b : b?.text || '')).join('\n')
    return ''
  }
  // A prompt sent while a turn runs is only logged as user/message when the turn ends (DSH claims the inbox at the
  // next turn boundary), but it is logged at once as agent/inbox/spliced. React to the splice so a cancel/reassign/
  // interrupt can act while the older turn is still running; the later user/message for the same text is skipped.
  const earlyText = new Map() // session id -> [{text, at}] queued user prompts already handled from an inbox splice (not yet claimed)
  const PENDING_TTL_MS = 120000
  const pendingUser = (sid) => {
    const now = Date.now()
    const live = (earlyText.get(sid) || []).filter((e) => now - e.at < PENDING_TTL_MS)
    earlyText.set(sid, live)
    return live
  }
  // A reply from a turn that began before the newest queued user message was answered: the user has already moved on.
  // DSH cannot annotate or drop an assistant message once it streams, so the plugin flags it (session_view `stale`, SSE
  // `stale-reply`, trace); the cancel/reassign interrupt (above) is what stops most of them from being produced at all.
  const staleReplyWatch = (session, event) => {
    if (event?.type !== 'assistant/message') return
    let preset = null
    try { preset = session.header?.agentPreset ?? null } catch { /* ignore */ }
    if (preset !== FRONT_PRESET) return
    const sid = String(session.id)
    try { board.noteDispatcherReply(sid, event) } catch { /* graph is best effort */ }
    const pend = pendingUser(sid)
    // (1) a queued chat message the turn has not taken yet; (2) a board action (cancel / reassign / approval click / confirm card)
    // the user took while this turn was running. The in-flight reply of that turn is stale even if the notice was injected and
    // logged first; the wake reply that reports the action comes from a LATER turn, so it is never flagged.
    let supersededBy = pend.length ? pend[pend.length - 1].text : null
    let cause = 'chat'
    if (!supersededBy) {
      let act = null
      try {
        const turnNo = board.turnOfEvent(event) ?? board.openTurnNumber(session)
        act = board.staleByUserAction(sid, turnNo)
      } catch { act = null }
      if (act) { supersededBy = act.summary; cause = 'board-action' }
    }
    if (!supersededBy) return
    board.markStaleReply(sid, event.seq, supersededBy, cause)
    pushTrace({ hook: 'stale-reply:marked', sessionId: sid, seq: event.seq, cause, supersededBy: supersededBy.slice(0, 60) })
    hub.publish({ type: 'session', at: new Date().toISOString(), sessionId: sid, kind: 'stale-reply', seq: event.seq, cause, supersededBy: supersededBy.slice(0, 200) })
  }
  const chatFastPath = (session, event) => {
    if (!board) return
    const type = event?.type
    if (type === 'assistant/message') { staleReplyWatch(session, event); return }
    if (type !== 'user/message' && type !== 'agent/inbox/spliced') return
    let preset = null
    try { preset = session.header?.agentPreset ?? null } catch { /* ignore */ }
    if (preset !== FRONT_PRESET) return
    const sid = String(session.id)
    const items = []
    if (type === 'user/message') {
      const data = event.data || {}
      const src = data.source || data.message?.source
      const text = userTextOf(data)
      board.noteNoticeLogged(sid, text) // a board notice reaching the dispatcher accounts for the user action it reports
      if (src && src.kind !== 'user') return // injected notices / system text (real user prompts carry source.kind 'user')
      const early = pendingUser(sid)
      const at = early.findIndex((e) => e.text === text)
      if (at >= 0) { early.splice(at, 1); board.noteUserClaimed(sid, text); return } // already handled when it was queued
      items.push({ text, early: false })
    } else {
      const data = event.data || {}
      if (data.target && data.target !== 'next-turn') return
      for (const m of data.inserted || []) {
        const src = m?.source
        if ((m?.role && m.role !== 'user') || (src && src.kind !== 'user')) continue
        const text = userTextOf(m)
        if (text) items.push({ text, early: true })
      }
    }
    for (const item of items) {
      const text = item.text
      const key = `${sid}:${item.early ? 'q' : 'm'}:${event.seq ?? text}`
      if (chatSeen.has(key)) continue
      chatSeen.add(key)
      if (chatSeen.size > 500) chatSeen.delete(chatSeen.values().next().value)
      // Board-generated wake/notice prompts arrive as user messages too (sessionController.prompt): they are not the user's words.
      const boardText = /^\s*(\[dispatch-[a-z]+\]|【用户最新指令)/.test(text)
      if (item.early && !boardText) { const l = pendingUser(sid); l.push({ text, at: Date.now() }); earlyText.set(sid, l.slice(-20)) }
      pushTrace({ hook: 'chat-fastpath:seen', sessionId: sid, text: text.slice(0, 80), early: item.early })
      // For a queued prompt the turn that is open right now is the stale one; for a logged user/message it is the one before it.
      let stale = false
      try { stale = item.early ? board.hasOpenTurnFor(sid) : board.hasOpenTurnBefore(sid, event.seq) } catch { stale = false }
      if (!boardText) board.noteUserMessage(sid, text, event.seq, { claimed: !item.early })
      board.handleChatCommand(sid, text).then((out) => {
        if (out?.handled) { earlyText.set(sid, pendingUser(sid).filter((e) => e.text !== text)); pushTrace({ hook: 'chat-fastpath:handled', sessionId: sid, ok: out.result?.ok, text: text.slice(0, 80) }); return }
        // Not a deterministic command, but an explicit cancel/reassign/interrupt while an older turn still runs:
        // stop the stale turn so the queued message is the next thing the dispatcher answers (config.interruptStaleTurn).
        if (config.interruptStaleTurn && !boardText && stale && board.isInterruptIntent(text)) {
          earlyText.set(sid, pendingUser(sid).filter((e) => e.text !== text))
          board.interruptForUserMessage(sid, text).then((r) => pushTrace({ hook: 'chat-fastpath:interrupted-stale-turn', sessionId: sid, delivered: r?.delivered, interrupted: r?.interrupted, text: text.slice(0, 80) })).catch((error) => pushTrace({ hook: 'chat-fastpath:interrupt-failed', error: String(error) }))
        }
      }).catch((error) => pushTrace({ hook: 'chat-fastpath:error', error: String(error) }))
    }
  }

  const milestoneThrottle = new Map()
  const THROTTLE_MS = 1600
  const milestoneFromEvent = (session, event) => {
    const sessionId = String(session.id)
    // provider MALFORMED_RESPONSE: retry the turn once (worker or dispatcher) before anything counts as a failure
    let giveUpNote = ''
    if (event?.type === 'turn/end') {
      let front = false
      try { front = session.header?.agentPreset === FRONT_PRESET } catch { /* ignore */ }
      const r = board.onTurnEnd(sessionId, event, { front })
      if (r.action === 'retry') return
      if (r.action === 'give-up') giveUpNote = r.note
    }
    const task = store.findByWorker(sessionId)
    if (!task) return
    // A session the plugin itself cancelled/reassigned: its closing 'aborted' turn is not a task outcome (would wake the dispatcher with a bogus failure).
    if (board.isEndedByPlugin(sessionId)) { if (event?.type === 'turn/end') pushTrace({ hook: 'milestone:suppressed-plugin-ended', sessionId, taskId: task.id }); return }
    const type = event?.type
    let kind
    let text
    if (type === 'turn/start') {
      kind = 'started'
      text = 'worker 已开工'
    } else if (type === 'turn/end') {
      const reason = event?.data?.reason
      const rk = (reason && typeof reason === 'object') ? reason.kind : reason
      if (rk === 'error' || rk === 'failed' || rk === 'aborted') {
        kind = 'failed'
        text = `worker 结束（${rk}${giveUpNote ? `，${giveUpNote}` : ''}）`
      } else {
        kind = 'completed'
        text = `worker 一轮结束（${rk || 'completed'}）`
      }
    } else {
      return
    }
    const key = `${sessionId}:${kind}`
    const now = Date.now()
    const prev = milestoneThrottle.get(key) || 0
    if (kind !== 'approval' && kind !== 'failed' && now - prev < THROTTLE_MS) return
    milestoneThrottle.set(key, now)
    board.pushMilestone(task, text, kind).catch((error) => {
      pushTrace({ hook: 'milestone:error', taskId: task.id, error: String(error) })
    })
  }

  /** Which part of the ensemble is this DSH session? Dispatcher session -> its own team; member (worker) session -> the
   *  dispatcher that owns its task; anything else -> 'none'. Drives the per-session 「合奏」 tab. */
  async function sessionContextOf(sid, req) {
    const bound = store.bindingOf(sid)
    if (bound || store.getDispatcher(sid)) return { ok: true, kind: 'dispatcher', sessionId: sid, actor: bound?.dispatcherId || sid }
    const task = store.findByWorker(sid)
    if (task) {
      const owner = task.dispatcherId || store.bindingOf(task.sourceSessionId)?.dispatcherId || task.sourceSessionId || ''
      return { ok: true, kind: 'member', sessionId: sid, actor: owner, dispatcherSessionId: store.sessionOf(owner) || owner, taskId: task.id, teamId: task.teamId || null, role: task.role || null }
    }
    let preset = null
    try {
      const listed = await ctx.sessionController.list({}, reqToSignal(req))
      const hit = (listed.items || []).find((x) => x.sessionId === sid)
      preset = hit?.agentPreset || hit?.projections?.values?.agentPreset || null
    } catch { /* ignore */ }
    if (preset === FRONT_PRESET) return { ok: true, kind: 'dispatcher', sessionId: sid, actor: sid, fresh: true }
    return { ok: true, kind: 'none', sessionId: sid }
  }

  /** 'dsh-session' when DSH's own owner authentication (browser cookie / API cookie) admits this request, else null. */
  function dshOwnerOf(req) {
    try {
      const admission = ctx.connection?.admit?.(req)
      return admission && admission.peer && admission.peer.principal?.kind === 'owner' ? 'dsh-session' : null
    } catch { return null }
  }

  const trustedRules = parseTrustedCidrs([
    ...(Array.isArray(config.trustedCidrs) ? config.trustedCidrs : []),
    ...String(process.env.DSH_ENSEMBLE_TRUSTED_CIDRS || '').split(','),
  ])

  ctx.effect(() => ctx.webServer.register({
    kind: 'prefix',
    path: '/dispatch-board',
    handler: async (req, res) => {
      if (!isClientAllowed(req, trustedRules)) {
        res.writeHead(403)
        res.end('loopback only')
        return
      }
      const pathname = pathnameOf(req)

      // ---- identity gate (see lib/auth.js) ----
      if (!auth.hostOk(req) || !auth.originOk(req)) {
        json(res, { ok: false, code: 'bad-origin', error: 'Host/Origin not allowed' }, 403)
        return
      }
      if (pathname.startsWith('/dispatch-board/api/test/') && !config.testRoutes) {
        json(res, { ok: false, code: 'test-routes-disabled', error: 'test routes are disabled' }, 404)
        return
      }
      // bundled (or configured) avatar files; 8 fixed names only, no auth (the teams page itself is public)
      // /ui/avatars/:id          -> static PNG or SVG
      // /ui/avatars/:id.webp|gif -> animated companions (404 if this set has none)
      const avMatch = pathname.match(/^\/dispatch-board\/ui\/avatars\/([a-z0-9-]+)(?:\.(png|svg|webp|gif))?$/)
      if (avMatch && req.method === 'GET') {
        const set = resolveAvatarDir(config.avatarSet)
        const ext = avMatch[2]
        const variant = ext === 'webp' ? 'webp' : ext === 'gif' ? 'gif' : 'static'
        const file = readAvatar(set.dir, avMatch[1], { variant, builtinFallback: variant === 'static' })
        if (!file || (variant !== 'static' && file.variant !== variant) || (ext && file.ext !== '.' + ext)) {
          res.writeHead(404, { 'content-type': 'text/plain', 'cache-control': 'no-cache' })
          res.end('not found')
          return
        }
        res.writeHead(200, { 'content-type': file.type, 'cache-control': 'no-cache', 'x-avatar-set': set.id })
        res.end(file.body)
        return
      }
      if (pathname === '/dispatch-board/api/pair' && req.method === 'POST') {
        const body = await readJson(req).catch(() => ({}))
        if (!auth.consumePairing(body?.code)) { json(res, { ok: false, code: 'bad-pairing-code', error: 'invalid, used or expired pairing code' }, 403); return }
        res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store', 'set-cookie': auth.cookieHeader() })
        res.end(JSON.stringify({ ok: true, token: auth.tokenForPairedClient() }))
        return
      }
      // Who is this request? (1) the board's own token/cookie (pairing), or (2) the DSH owner session: the signed
      // HttpOnly browser cookie DSH itself issues for the web shell (checked by DSH's own `connection.admit`, which
      // also re-applies its Host/Origin/Sec-Fetch fence). (2) is what makes the embedded 「合奏」 session tab need no pairing.
      const identify = () => auth.verify(req) || dshOwnerOf(req)
      if (pathname === '/dispatch-board/api/health') {
        // unauthenticated callers get liveness only
        if (!identify()) { json(res, { ok: true, plugin: 'dsh-ensemble', paired: false }); return }
      } else {
        const via = identify()
        if (!via) { json(res, { ok: false, code: 'user-token-required', error: '需要身份：在 DSH 里打开会话的「合奏」页签（跟随 DSH 登录），脚本用 X-Board-User-Token' }, 401); return }
        // cookie-authenticated writes must come from our own page (CSRF); header-token scripts are exempt
        if ((via === 'cookie' || via === 'dsh-session') && !['GET', 'HEAD'].includes(req.method) && !req.headers.origin) {
          json(res, { ok: false, code: 'bad-origin', error: 'Origin required for cookie-authenticated writes' }, 403)
          return
        }
      }

      if (pathname === (config.ssePath || '/dispatch-board/events') || pathname === '/dispatch-board/events') {
        res.writeHead(200, {
          'content-type': 'text/event-stream',
          'cache-control': 'no-cache',
          connection: 'keep-alive',
          'x-accel-buffering': 'no',
        })
        res.write(': connected\n\n')
        const off = hub.subscribe(res, actorOf(req))
        hub.heartbeat()
        req.on('close', off)
        return
      }

      if ((pathname === '/dispatch-board/api/team-drafts' || pathname === '/dispatch-board/api/requests') && req.method === 'GET') {
        json(res, board.listDrafts({ actor: actorOf(req) }))
        return
      }
      const draftAct = pathname.match(/^\/dispatch-board\/api\/(?:team-drafts|requests)\/([^/]+)\/(confirm|reject)$/)
      if (draftAct && req.method === 'POST') {
        const body = await readJson(req).catch((e) => ({ __error: String(e), __status: bodyErrorStatus(e) }))
        if (body.__error) { json(res, { ok: false, error: body.__error }, body.__status || 400); return }
        const id = decodeURIComponent(draftAct[1])
        // user token already proven; an actor (dispatcher/worker identity) is still refused as defense in depth
        const result = draftAct[2] === 'confirm'
          ? await board.confirmDraft({ id, edits: body.team || body.edits, actor: actorOf(req, body) || undefined })
          : await board.rejectDraft({ id, actor: actorOf(req, body) || undefined })
        json(res, result, statusOf(result))
        return
      }
      if (pathname === '/dispatch-board/api/pair/new' && req.method === 'POST') {
        // a token holder (the user, already paired) mints a one-time code for another browser/device; never printed
        json(res, { ok: true, code: auth.issuePairing({ silent: true }), ttlMs: config.pairTtlMs })
        return
      }
      if (pathname === '/dispatch-board/api/permission-prefs' && req.method === 'GET') {
        json(res, board.getPermissionPrefs())
        return
      }
      if (pathname === '/dispatch-board/api/permission-prefs' && req.method === 'POST') {
        const body = await readJson(req).catch((e) => ({ __error: String(e), __status: bodyErrorStatus(e) }))
        if (body.__error) { json(res, { ok: false, error: body.__error }, body.__status || 400); return }
        const result = board.setPermissionPrefs({ silent: body.silent, actor: actorOf(req, body) || undefined })
        json(res, result, result.ok ? 200 : (result.code === 'not-relaxable' ? 400 : statusOf(result)))
        return
      }
      if (pathname === '/dispatch-board/api/audit' && req.method === 'GET') {
        json(res, board.listAudit({ actor: actorOf(req) }))
        return
      }
      if (pathname === '/dispatch-board/api/options' && req.method === 'GET') {
        const teams = store.listTeams()
        const presets = new Set(['dispatch-worker'])
        const models = new Map()
        for (const t of teams) for (const m of t.members || []) {
          if (m.preset) presets.add(m.preset)
          if (m.provider && m.model) models.set(`${m.provider}|${m.model}`, { provider: m.provider, model: m.model })
        }
        json(res, { ok: true, options: { workspaces: board.workspaceChoices(), presets: [...presets], models: [...models.values()], avatars: describeAvatarSet(config.avatarSet) } })
        return
      }
      if (pathname === '/dispatch-board/api/health') {
        json(res, {
          ok: true,
          plugin: 'dsh-ensemble',
          pendingApprovals: pending.size,
          tasks: store.listTasks().length,
          dataDir: store.dataDir,
          holdRiskTools: config.holdRiskTools,
          holdMode: config.holdMode,
          holdTimeoutMs: config.holdTimeoutMs,
          workers: {
            maxConcurrentGlobal: board?.workers?.globalLimit?.() ?? null,
            testSlotLimit: board?.workers?.testSlotLimit?.() ?? null,
            running: store.listTasks().filter((t) => t.status === 'running' && !t.needsTakeover).length,
          },
        })
        return
      }

      if (pathname === '/dispatch-board/api/approvals' && req.method === 'GET') {
        const actor = actorOf(req)
        json(res, actor ? board.listApprovals({ actor }) : { items: [] })
        return
      }

      const approveMatch = pathname.match(/^\/dispatch-board\/api\/approvals\/([^/]+)\/(approve|reject)$/)
      if (approveMatch && req.method === 'POST') {
        const [, id, action] = approveMatch
        const body = await readJson(req).catch(() => ({}))
        const actor = actorOf(req, body)
        const result = board.decideApproval(id, action === 'approve', { actor, by: 'human' })
        json(res, result, statusOf(result))
        return
      }

      // Which part of the ensemble is this DSH session? Drives the per-session 「合奏」 tab: a dispatcher session shows its own
      // team board; a member (worker) session shows the board of the dispatcher that owns its task; anything else gets 'none'.
      if (pathname === '/dispatch-board/api/session-context' && req.method === 'GET') {
        const sid = new URL(req.url ?? '/', 'http://127.0.0.1').searchParams.get('sessionId') || ''
        if (!sid) { json(res, { ok: false, error: 'sessionId required' }, 400); return }
        json(res, await sessionContextOf(sid, req))
        return
      }
      // The per-session 「合奏」 tab: goal, posts (feed) built from the dispatcher conversation + interaction log + task content.
      if (pathname === '/dispatch-board/api/session-board' && req.method === 'GET') {
        const sid = new URL(req.url ?? '/', 'http://127.0.0.1').searchParams.get('sessionId') || ''
        if (!sid) { json(res, { ok: false, error: 'sessionId required' }, 400); return }
        const sctx = await sessionContextOf(sid, req)
        if (sctx.kind === 'none') { json(res, { ...sctx, goal: null, posts: [] }); return }
        const actor = sctx.actor
        const dispatcherSessionId = sctx.kind === 'dispatcher' ? sid : (sctx.dispatcherSessionId || actor)
        const events = []
        let dispatcherModel = ''
        try {
          const session = ctx.agents.get(dispatcherSessionId)?.session
          if (session) {
            const h = session.header || {}
            dispatcherModel = String(h.model?.id || h.modelId || (typeof h.model === 'string' ? h.model : '') || h.llm?.model || '')
            const end = Number(session.seq || 0)
            // the model rides on request-header events, not on the session header: newest one wins
            for (let seq = end - 1; seq >= Math.max(0, end - 400) && !dispatcherModel; seq -= 1) {
              let ev
              try { ev = session.eventAt(seq) } catch { continue }
              const d1 = ev?.data || {}
              const m = d1.model || d1.header?.model || d1.requestHeader?.model || d1.request?.model
              const mid = typeof m === 'string' ? m : (m?.id || m?.model || '')
              if (mid) dispatcherModel = String(mid)
            }
            for (let seq = Math.max(0, end - 4000); seq < end; seq += 1) {
              let ev
              try { ev = session.eventAt(seq) } catch { continue }
              if (!ev || (ev.type !== 'user/message' && ev.type !== 'assistant/message')) continue
              const d0 = ev.data || {}
              const c = d0.content || d0.message?.content || d0.text
              const text = typeof c === 'string' ? c : Array.isArray(c) ? c.map((b) => b?.text || b?.content || '').filter(Boolean).join('\n') : ''
              const t = ev.time ?? ev.at ?? d0.time
              const at = typeof t === 'number' ? new Date(t).toISOString() : (t ? new Date(t).toISOString() : null)
              events.push({ type: ev.type, text, at })
            }
          }
        } catch { /* conversation is best effort */ }
        const rows = board.graphView({ actor, limit: 2000 }).rows || []
        const [teamsRes, tasksRes] = await Promise.all([
          board.listTeams({ actor }),
          board.listTasks({ actor }),
        ])
        const teams = teamsRes.items || []
        const tasks = tasksRes.items || []
        const approvals = board.listApprovals({ actor }).items || []
        const drafts = board.listDrafts({ actor }).items || []
        const built = buildSwarmBoard({ rows, tasks, events })
        json(res, {
          ok: true,
          kind: sctx.kind,
          actor,
          dispatcherSessionId,
          dispatcherModel,
          approvalMode: board.approvalModeOf(actor),
          teamId: sctx.teamId || null,
          role: sctx.role || null,
          taskId: sctx.taskId || null,
          ...built,
          teams,
          tasks,
          approvals,
          drafts,
        })
        return
      }

      if (pathname === '/dispatch-board/api/test/malformed-decision' && req.method === 'POST') {
        const body = await readJson(req).catch(() => ({}))
        const r = board.onTurnEnd(String(body.sessionId || ''), { type: 'turn/end', data: { turn: 99, reason: { kind: 'error', error: { code: 'MALFORMED_RESPONSE', message: 'DeepSeek Messages stream: tool input is invalid JSON' } } } })
        json(res, { ok: true, ...r })
        return
      }

      if (pathname === '/dispatch-board/api/test/trace' && req.method === 'GET') {
        const hookPrefix = new URL(req.url, 'http://x').searchParams.get('hook')
        json(res, { items: (hookPrefix ? traces.filter((x) => String(x.hook || '').startsWith(hookPrefix)) : traces).slice(-80) })
        return
      }

      if (pathname === '/dispatch-board/api/test/session' && req.method === 'POST') {
        const body = await readJson(req).catch((e) => ({ __error: String(e), __status: bodyErrorStatus(e) }))
        if (body.__error) { json(res, { ok: false, error: body.__error }, body.__status || 400); return }
        const cwd = body.cwd || process.cwd()
        try {
          const created = await ctx.sessionController.create({ cwd }, reqToSignal(req))
          const agent = ctx.agents.get(created.sessionId)
          const preset = body.preset
          let applied
          if (preset && agent?.session) {
            ctx.permissionPresets.set(agent.session, preset)
            applied = ctx.permissionPresets.current(agent.session)
          } else if (agent?.session) {
            applied = ctx.permissionPresets.current(agent.session)
          }
          const policy = agent?.session ? (ctx.approval.overrideOf(agent.session) ?? ctx.approval.config?.policy) : undefined
          if (body.holdMode || body.holdTimeoutMs || 'holdRiskTools' in body) {
            sessionOverrides.set(String(created.sessionId), {
              holdMode: body.holdMode,
              holdTimeoutMs: body.holdTimeoutMs,
              holdRiskTools: body.holdRiskTools,
            })
          }
          json(res, { ok: true, created, preset: applied, policy, sandboxHint: agent ? 'ok' : 'no-live-agent' })
        } catch (error) {
          json(res, { ok: false, error: String(error) }, 500)
        }
        return
      }

      if (pathname === '/dispatch-board/api/test/tool' && req.method === 'POST') {
        const body = await readJson(req).catch((e) => ({ __error: String(e), __status: bodyErrorStatus(e) }))
        if (body.__error) { json(res, { ok: false, error: body.__error }, body.__status || 400); return }
        const sessionId = body.sessionId
        const agent = ctx.agents.get(sessionId)
        if (!agent) { json(res, { ok: false, error: `no live agent for ${sessionId}` }, 404); return }
        if (body.holdMode || body.holdTimeoutMs || 'holdRiskTools' in body) {
          const prev = sessionOverrides.get(String(sessionId)) || {}
          sessionOverrides.set(String(sessionId), {
            holdMode: body.holdMode ?? prev.holdMode,
            holdTimeoutMs: body.holdTimeoutMs ?? prev.holdTimeoutMs,
            holdRiskTools: 'holdRiskTools' in body ? body.holdRiskTools : prev.holdRiskTools,
          })
        }
        const opened = (() => {
          try { return ensureOpenTurn(agent.session) } catch (error) { return { error: String(error) } }
        })()
        if (opened.error) { json(res, { ok: false, error: `open turn failed: ${opened.error}` }, 500); return }
        const ac = new AbortController()
        const onClose = () => { try { ac.abort() } catch { /* already aborted */ } }
        req.on('close', onClose)
        req.on('aborted', onClose)
        res.on('close', onClose)
        req.socket?.on('close', onClose)
        req.socket?.on('end', onClose)
        const startedAt = Date.now()
        try {
          const result = await executeRegisteredTool(ctx, {
            callId: body.callId || `dispatch-test-${randomUUID()}`,
            name: body.name || 'bash',
            arguments: body.arguments,
            agent,
            signal: ac.signal,
          })
          const preset = ctx.permissionPresets.current(agent.session)
          const policy = ctx.approval.overrideOf(agent.session) ?? ctx.approval.config?.policy
          json(res, {
            ok: true,
            result,
            elapsedMs: Date.now() - startedAt,
            preset,
            policy,
            holdMode: holdModeOf(String(sessionId)),
            openedTurn: opened,
          })
        } catch (error) {
          json(res, { ok: false, error: String(error), elapsedMs: Date.now() - startedAt }, 500)
        } finally {
          req.off('close', onClose)
          req.off('aborted', onClose)
          res.off('close', onClose)
          req.socket?.off('close', onClose)
          req.socket?.off('end', onClose)
          closeOpenedTurn(agent.session, opened)
        }
        return
      }

      // --- immediate user actions: executed by the plugin now, dispatcher informed (and interrupted) ---
      const taskAct = pathname.match(/^\/dispatch-board\/api\/tasks\/([^/]+)\/(cancel|reassign|result|verify)$/)
      if (taskAct && (req.method === 'POST' || (req.method === 'GET' && taskAct[2] === 'result'))) {
        const body = req.method === 'POST' ? await readJson(req).catch((e) => ({ __error: String(e), __status: bodyErrorStatus(e) })) : {}
        if (body.__error) { json(res, { ok: false, error: body.__error }, body.__status || 400); return }
        const tid = decodeURIComponent(taskAct[1])
        const actor = actorOf(req, body) || undefined
        let result
        try {
          if (taskAct[2] === 'cancel') result = await board.fastCancel({ taskId: tid, reason: body.reason, actor, via: 'http' })
          else if (taskAct[2] === 'reassign') result = await board.fastReassign({ ...body, taskId: tid, actor, via: 'http' })
          else if (taskAct[2] === 'verify') result = await board.verifyTask({ taskId: tid, role: body.role, team: body.team, focus: body.focus, maxRounds: body.maxRounds, actor, by: actor ? undefined : 'user' })
          else result = await board.taskResult(tid, { actor })
        } catch (error) { result = { ok: false, error: String(error) } }
        json(res, result, statusOf(result))
        return
      }
      const memberMode = pathname.match(/^\/dispatch-board\/api\/teams\/([^/]+)\/members\/([^/]+)\/mode$/)
      if (memberMode && req.method === 'POST') {
        const body = await readJson(req).catch((e) => ({ __error: String(e), __status: bodyErrorStatus(e) }))
        if (body.__error) { json(res, { ok: false, error: body.__error }, body.__status || 400); return }
        const result = await board.setMemberMode({
          actor: actorOf(req, body) || undefined,
          teamId: decodeURIComponent(memberMode[1]),
          role: decodeURIComponent(memberMode[2]),
          mode: body.mode,
          writeGlobs: body.writeGlobs,
          confirm: body.confirm,
        })
        json(res, result, statusOf(result))
        return
      }
      if (pathname === '/dispatch-board/api/monitor' && req.method === 'GET') {
        json(res, board.monitorView({ actor: actorOf(req) || undefined }))
        return
      }
      if (pathname === '/dispatch-board/api/graph' && req.method === 'GET') {
        const u = new URL(req.url ?? '/', 'http://127.0.0.1')
        json(res, board.graphView({ actor: actorOf(req) || undefined, since: Number(u.searchParams.get('since') || 0), limit: Number(u.searchParams.get('limit') || 500) }))
        return
      }
      if (pathname === '/dispatch-board/api/test/monitor-tick' && req.method === 'POST') {
        const body = await readJson(req).catch(() => ({}))
        // regression only: run one monitor tick now, optionally with smaller thresholds / a shifted clock
        const overrides = {}
        for (const k of ['stallMs', 'quietMs', 'cooldownMs', 'maxPerTask', 'enabled']) if (body?.[k] !== undefined) overrides[k] = body[k]
        if (body?.floor !== undefined) overrides.floor = Number(body.floor)
        const out = await board.monitorTick({ now: Date.now() + Number(body?.shiftMs || 0), overrides })
        json(res, out)
        return
      }
      if (pathname === '/dispatch-board/api/test/notices' && req.method === 'GET') {
        json(res, { notices: board.noticeLog(), auto: autoLog.slice(-30), resolved: resolvedLog.slice(-30) })
        return
      }

      if (pathname === '/dispatch-board/api/tasks' && req.method === 'GET') {
        try { json(res, await board.listTasks({ actor: actorOf(req) })) }
        catch (error) { json(res, { ok: false, error: String(error) }, 500) }
        return
      }

      const taskMatch = pathname.match(/^\/dispatch-board\/api\/tasks\/([^/]+)$/)
      if (taskMatch && req.method === 'GET') {
        try {
          const result = await board.taskStatus(decodeURIComponent(taskMatch[1]), { actor: actorOf(req) })
          json(res, result, statusOf(result))
        } catch (error) { json(res, { ok: false, error: String(error) }, 500) }
        return
      }

      if (pathname === '/dispatch-board/api/teams' && req.method === 'GET') {
        json(res, await board.listTeams({ actor: actorOf(req) }))
        return
      }
      if (pathname === '/dispatch-board/api/teams' && req.method === 'POST') {
        const body = await readJson(req).catch((e) => ({ __error: String(e), __status: bodyErrorStatus(e) }))
        if (body.__error) { json(res, { ok: false, error: body.__error }, body.__status || 400); return }
        const result = await board.createTeam({ ...body, actor: actorOf(req, body) })
        json(res, result, statusOf(result))
        return
      }
      const teamDisable = pathname.match(/^\/dispatch-board\/api\/teams\/([^/]+)\/disable$/)
      if (teamDisable && req.method === 'POST') {
        const body = await readJson(req).catch((e) => ({ __error: String(e), __status: bodyErrorStatus(e) }))
        if (body.__error) { json(res, { ok: false, error: body.__error }, body.__status || 400); return }
        const result = await board.disableTeam({ teamId: decodeURIComponent(teamDisable[1]), enabled: body.enabled, actor: actorOf(req, body) || undefined })
        json(res, result, statusOf(result))
        return
      }
      const teamOne = pathname.match(/^\/dispatch-board\/api\/teams\/([^/]+)$/)
      if (teamOne && req.method === 'GET') {
        const result = await board.teamStatus(decodeURIComponent(teamOne[1]), { actor: actorOf(req) })
        json(res, result, statusOf(result))
        return
      }
      if (teamOne && req.method === 'PATCH') {
        const body = await readJson(req).catch((e) => ({ __error: String(e), __status: bodyErrorStatus(e) }))
        if (body.__error) { json(res, { ok: false, error: body.__error }, body.__status || 400); return }
        const result = await board.updateTeam({ ...body, id: decodeURIComponent(teamOne[1]), actor: actorOf(req, body) })
        json(res, result, statusOf(result))
        return
      }
      if (teamOne && req.method === 'DELETE') {
        const body = await readJson(req).catch(() => ({}))
        const result = await board.deleteTeam({ teamId: decodeURIComponent(teamOne[1]), confirm: body.confirm, actor: actorOf(req, body) })
        json(res, result, statusOf(result))
        return
      }

      if (pathname === '/dispatch-board/api/preferences' && req.method === 'GET') {
        const actor = actorOf(req)
        json(res, { items: board.preferences(actor || undefined) })
        return
      }

      if (pathname === '/dispatch-board/api/test/dispatch' && req.method === 'POST') {
        const body = await readJson(req).catch((e) => ({ __error: String(e), __status: bodyErrorStatus(e) }))
        if (body.__error) { json(res, { ok: false, error: body.__error }, body.__status || 400); return }
        const action = body.action
        try {
          if (action === 'create_front') {
            const cwd = body.cwd || store.workspacesDir
            const created = await ctx.sessionController.create(
              { cwd, agentPreset: body.agentPreset || FRONT_PRESET },
              reqToSignal(req),
            )
            const selected = await board.selectModelSafe(
              ctx,
              created.sessionId,
              body.provider || MOCK_PROVIDER,
              body.model || FRONT_MODEL,
            )
            json(res, { ok: true, created, selected })
            return
          }
          if (action === 'prompt') {
            const form = String(body.tag || body.form || body.promptKind || '')
            const setup = form === 'briefing' || form === 'eval-setup' || form === 'system'
            let text = String(body.text || '')
            if (setup && text.trim() && !/^(【调度说明】|【评测说明】|【系统说明】)/.test(text.trim())) {
              text = `【调度说明】${text}`
            }
            const result = await ctx.sessionController.prompt({
              requestId: body.requestId || `dispatch-${randomUUID()}`,
              sessionId: body.sessionId,
              mode: body.mode || 'queue',
              content: [{ type: 'text', text }],
            }, reqToSignal(req))
            json(res, { ok: true, result, tagged: setup ? form : undefined })
            return
          }
          const actor = actorOf(req, body)
          const reply = (result) => json(res, result, statusOf(result))
          if (action === 'create') reply(await board.createTask({ ...body, source: body.source || 'http-test', actor: body.actor || body.sourceSessionId || actor }))
          else if (action === 'list') reply(await board.listTasks({ actor: body.actor || actor }))
          else if (action === 'status') reply(await board.taskStatus(body.taskId, { actor: body.actor || actor, sessionId: body.sessionId }))
          else if (action === 'note') reply(await board.sendNote(body.taskId, body.note, { actor: body.actor || actor, sessionId: body.sessionId }))
          else if (action === 'cancel') reply(await board.cancelTask(body.taskId, body.reason, { actor: body.actor || actor, sessionId: body.sessionId }))
          else if (action === 'reassign') reply(await board.reassignTask({ ...body, actor: body.actor || actor }))
          else if (action === 'list_approvals') reply(board.listApprovals({ actor: body.actor || actor }))
          else if (action === 'decide_approval') reply(board.decideApproval(body.approvalId || body.id, !!body.allow, { actor: body.actor || actor, by: body.by || 'dispatcher' }))
          else if (action === 'remember') reply({ ok: true, saved: board.remember(body.key, body.value, body.note, body.actor || actor || undefined) })
          // Fixture entry: team creation/edit is user-side, so the actor is dropped unless `asActor` asks to test the rejection.
          else if (action === 'team_create') reply(await board.createTeam({ ...body, actor: body.asActor ? (body.actor || actor) : undefined }))
          else if (action === 'team_update') reply(await board.updateTeam({ ...body, actor: body.asActor ? (body.actor || actor) : undefined }))
          else if (action === 'member_add') reply(await board.addMember({ ...body, actor: body.actor || actor }))
          else if (action === 'member_remove') reply(await board.removeMember({ ...body, actor: body.actor || actor }))
          else if (action === 'team_disable') reply(await board.disableTeam({ ...body, actor: body.actor || actor }))
          else if (action === 'team_delete') reply(await board.deleteTeam({ ...body, actor: body.actor || actor }))
          else if (action === 'draft_team') reply(await board.draftTeam({ ...body, actor: body.actor || actor }))
          else if (action === 'request_team_delete') reply(await board.requestTeamDelete({ ...body, actor: body.actor || actor }))
          else if (action === 'request_member_change') reply(await board.requestMemberChange({ ...body, actor: body.actor || actor }))
          else if (action === 'perm_prefs_set') reply(board.setPermissionPrefs({ silent: body.silent, actor: body.actor || actor || undefined }))
          else if (action === 'audit') reply(board.listAudit({ actor: body.actor || actor }))
          else if (action === 'snapshot_text') reply({ ok: true, text: board.snapshotTextFor?.(body.actor || actor) })
          else if (action === 'team_list') reply(await board.listTeams({ actor: body.actor || actor }))
          else if (action === 'team_status') reply(await board.teamStatus(body.teamId || body.id, { actor: body.actor || actor }))
          else if (action === 'takeover') reply(await board.takeoverTask({ ...body, actor: body.actor || actor }))
          else if (action === 'task_patch') {
            // regression only (testRoutes): put a task into a state that is hard to reach with the mock (e.g. a running task whose member already went idle)
            const t = store.getTask(body.taskId)
            const allowed = ['status', 'startedAt', 'finishedAt', 'queuedAt', 'workerSessionId', 'verification', 'needsTakeover']
            const patch = Object.fromEntries(Object.entries(body.patch || {}).filter(([k]) => allowed.includes(k)))
            reply(t ? { ok: true, task: store.upsertTask({ ...t, ...patch }) } : { ok: false, error: 'unknown task' })
          }
          else if (action === 'dispatcher_offline') reply(board.onDispatcherUnavailable(body.sessionId || body.actor || actor, body.reason || 'offline'))
          else if (action === 'set_convention') reply({ ok: true, saved: board.setConvention(body.project, body.text || body.value, body.note, body.actor || actor || undefined) })
          else if (action === 'list_subagents' || action === 'list_workers') {
            // Plugin-managed worker sessions only (no official subagent catalog).
            const items = (await board.listTasks({ actor: body.actor || actor })).items || []
            reply({
              ok: true,
              via: 'task-table',
              items: items
                .filter((t) => t.workerSessionId || t.executionId)
                .map((t) => ({
                  id: t.workerSessionId || t.executionId,
                  taskId: t.id,
                  status: t.status,
                  workerMode: t.workerMode,
                  cwd: t.cwd,
                  role: t.role,
                  teamId: t.teamId,
                })),
            })
          }
          else if (action === 'configure_workers') {
            const n = body.maxConcurrentGlobal != null ? body.maxConcurrentGlobal : body.maxActiveSubagents
            const limit = board.workers.setTestSlotLimit(n)
            reply({ ok: true, testSlotLimit: limit, maxConcurrentGlobal: board.workers.globalLimit() })
          }
          else if (action === 'bind' || action === 'bind_identity') {
            reply(board.bindDispatcher({ sessionId: body.sessionId || body.actor || actor, dispatcherId: body.dispatcherId, actor: body.actor || actor }))
          }
          else if (action === 'team_set_owner') reply(board.setTeamOwner({ teamId: body.teamId, owner: body.owner || body.actor || actor }))
          else if (action === 'identity_status') {
            reply(board.identityStatus({ actor: body.actor || actor, sessionId: body.sessionId, dispatcherId: body.dispatcherId }))
          }
          else if (action === 'get_policy') {
            const sessionId = body.sessionId
            const agent = sessionId ? ctx.agents.get(sessionId) : null
            let policy = 'unknown'
            try { policy = agent?.session ? (ctx.approval.overrideOf(agent.session) ?? ctx.approval.config?.policy) : 'no-agent' } catch (error) { policy = String(error) }
            reply({
              ok: true,
              sessionId,
              policy,
              member: board.workers.modeOf(sessionId),
              preset: agent?.session ? (() => { try { return ctx.permissionPresets.current(agent.session) } catch { return null } })() : null,
              hold: policyOf(sessionId),
              live: !!agent,
            })
          }
          else if (action === 'set_policy') {
            const sessionId = body.sessionId
            const agent = sessionId ? ctx.agents.get(sessionId) : null
            if (!agent) { json(res, { ok: false, error: `no live agent for ${sessionId}` }, 404); return }
            if (body.preset && ctx.permissionPresets?.set) ctx.permissionPresets.set(agent.session, body.preset)
            if (body.policy && ctx.approval?.setPolicy) ctx.approval.setPolicy(agent, body.policy)
            const policy = ctx.approval.overrideOf(agent.session) ?? ctx.approval.config?.policy
            reply({ ok: true, sessionId, policy })
          }
          else if (action === 'reload_declared') {
            const declared = await store.reloadDeclared()
            reply({ ok: true, ids: Object.keys(declared), teams: store.listTeams().map((t) => ({ id: t.id, source: t.source, enabled: t.enabled, blocked: !!t.blocked })) })
          }
          else if (action === 'session_view') {
            const sessionId = body.sessionId
            const since = Number(body.since || 0) || 0
            const textOf = (data) => {
              const c = data?.content || data?.message?.content || data?.text
              if (typeof c === 'string') return c
              if (Array.isArray(c)) return c.map((b) => b?.text || b?.content || '').filter(Boolean).join('\n')
              return typeof c === 'object' && c ? JSON.stringify(c).slice(0, 2000) : ''
            }
            const fold = (ev, seq) => {
              const type = ev?.type
              const data = ev?.data || {}
              const u = data.usage || data
              let usageItem = null
              if (type === 'assistant/message' && data.usage) usageItem = { seq, type, ...data.usage }
              else if (u && (u.inputTokens != null || u.outputTokens != null || u.prompt_tokens != null)) {
                usageItem = { seq, type, inputTokens: u.inputTokens ?? u.prompt_tokens, outputTokens: u.outputTokens ?? u.completion_tokens, cacheReadTokens: u.cacheReadTokens ?? u.prompt_cache_hit_tokens, cacheWriteTokens: u.cacheWriteTokens }
              }
              const keep = ['assistant/message', 'tool/call', 'tool/result', 'user/message', 'turn/start', 'turn/end'].includes(type)
              const stale = type === 'assistant/message' ? board.staleReplyOf(sessionId, seq) : null
              return {
                type,
                usageItem,
                event: keep ? {
                  seq,
                  type,
                  turn: data.turn,
                  name: data.name || data.toolName || data.call?.name,
                  // a reply that was overtaken by a newer user message is labelled, never shown as if it answered the latest one
                  text: (stale ? '【过期回复·已被用户的新消息取代】' : '') + textOf(data).slice(0, 2000),
                  reason: data.reason,
                  ...(stale ? { stale: true, supersededBy: stale.supersededBy, staleCause: stale.cause || 'chat' } : {}),
                } : null,
              }
            }
            const events = []
            const usage = []
            let turns = 0
            let end = 0
            let source = 'live'
            let meter = null
            const agent = sessionId ? ctx.agents.get(sessionId) : null
            const session = agent?.session
            if (session) {
              end = Number(session.seq || 0)
              for (let seq = Math.max(0, since); seq < end; seq += 1) {
                let ev
                try { ev = session.eventAt(seq) } catch { continue }
                if (!ev) continue
                if (ev.type === 'turn/start') turns += 1
                const folded = fold(ev, seq)
                if (folded.usageItem) usage.push(folded.usageItem)
                if (folded.event) events.push(folded.event)
              }
              try { meter = ctx.tokenMeter?.measure?.(session) || null } catch (error) { meter = { error: String(error) } }
            } else if (sessionId && typeof ctx.sessionController?.inspect === 'function') {
              source = 'inspect'
              let inspection
              try { inspection = await ctx.sessionController.inspect(sessionId, new AbortController().signal) } catch (error) {
                json(res, { ok: false, error: `no live session ${sessionId}; inspect failed: ${error}` }, 404)
                return
              }
              const evs = inspection?.events || inspection?.log || []
              end = evs.length
              evs.forEach((ev, seq) => {
                if (seq < since) return
                if (ev?.type === 'turn/start') turns += 1
                const folded = fold(ev, ev?.seq != null ? ev.seq : seq)
                if (folded.usageItem) usage.push(folded.usageItem)
                if (folded.event) events.push(folded.event)
              })
            } else {
              json(res, { ok: false, error: `no live session ${sessionId}` }, 404)
              return
            }
            reply({
              ok: true,
              sessionId,
              seq: end,
              turns,
              events,
              usage,
              source,
              meter: meter && typeof meter === 'object' ? {
                totalTokens: meter.totalTokens,
                surfaceTokens: meter.surfaceTokens,
              } : meter,
            })
          }
          else if (action === 'tool') {
            const sessionId = body.sessionId
            const agent = ctx.agents.get(sessionId)
            if (!agent) { json(res, { ok: false, error: `no live agent for ${sessionId}` }, 404); return }
            const opened = (() => { try { return ensureOpenTurn(agent.session) } catch (error) { return { error: String(error) } } })()
            if (opened.error) { json(res, { ok: false, error: `open turn failed: ${opened.error}` }, 500); return }
            try {
              const result = await executeRegisteredTool(ctx, {
                callId: body.callId || `dispatch-tool-${randomUUID()}`,
                name: body.name,
                arguments: body.arguments || {},
                agent,
                signal: reqToSignal(req),
              })
              json(res, { ok: true, result, openedTurn: opened })
            } finally {
              closeOpenedTurn(agent.session, opened)
            }
          } else {
            json(res, { ok: false, error: `unknown action ${action}` }, 400)
          }
        } catch (error) {
          json(res, { ok: false, error: String(error) }, 500)
        }
        return
      }

      res.writeHead(404)
      res.end()
    },
  }), 'dsh-ensemble: http')

  ctx.logger.info('dsh-ensemble host apply ok (dispatch-agent hybrid workers)')
}
