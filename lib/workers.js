/**
 * WorkerBackend abstraction: start / send / cancel / status / onEnd.
 * SubagentBackend uses ctx.subagents (dispatcher as parent, spawn + agentPreset).
 * SessionBackend uses sessionController; resident members reuse a persisted sessionId.
 */
import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'

const OFFICIAL_MAX_DEFAULT = 8

function requestId() {
  return `dispatch-${randomUUID()}`
}

export function resolveMemberMode(member, { team } = {}) {
  if (member?.mode === 'resident') return 'resident'
  if (member?.mode === 'ephemeral') return 'ephemeral'
  return team ? 'ephemeral' : 'resident'
}

export function backendKindForMode(mode) {
  return mode === 'ephemeral' ? 'subagent' : 'session'
}

function textBlocks(text) {
  return [{ type: 'text', text: String(text || '') }]
}

function errorText(error) {
  return error?.message ? String(error.message) : String(error)
}

export function createWorkerRegistry({ ctx, store, defaults }) {
  const activations = new Map()
  const endListeners = new Set()
  let testSlotLimit = null
  const ended = new Set()

  function emitEnd(info) {
    const id = info?.executionId
    if (id && ended.has(id)) return
    if (id) ended.add(id)
    for (const fn of endListeners) {
      try { fn(info) } catch { /* listener errors must not break others */ }
    }
  }

  function parentAgent(parentSessionId) {
    if (!parentSessionId || !ctx.agents) return null
    try { return ctx.agents.get(parentSessionId) || null } catch { return null }
  }

  function subagentsAvailable() {
    return !!(ctx.subagents && typeof ctx.subagents.startActivation === 'function')
  }

  function officialMaxSlots() {
    if (testSlotLimit != null) return testSlotLimit
    const cfg = ctx.subagents?.config?.maxActiveSubagents
    try {
      if (cfg && typeof cfg.get === 'function') {
        const n = Number(cfg.get())
        if (Number.isFinite(n) && n > 0) return n
      }
    } catch { /* ignore */ }
    return OFFICIAL_MAX_DEFAULT
  }

  async function listCatalog(parentSessionId) {
    if (!subagentsAvailable() || !parentSessionId) return { ok: false, available: subagentsAvailable(), items: [] }
    const signal = new AbortController().signal
    try {
      if (typeof ctx.subagents.listDescendants === 'function') {
        const items = await ctx.subagents.listDescendants(parentSessionId, signal)
        return { ok: true, available: true, items: items || [], via: 'listDescendants' }
      }
    } catch (error) {
      /* fall through to listChildren */
      const first = errorText(error)
      try {
        const items = await ctx.subagents.listChildren(parentSessionId, signal)
        return { ok: true, available: true, items: items || [], via: 'listChildren', warning: first }
      } catch (error2) {
        return { ok: false, available: true, items: [], error: `${first}; ${errorText(error2)}` }
      }
    }
    try {
      const items = await ctx.subagents.listChildren(parentSessionId, signal)
      return { ok: true, available: true, items: items || [], via: 'listChildren' }
    } catch (error) {
      return { ok: false, available: true, items: [], error: errorText(error) }
    }
  }

  function officialRowActive(row) {
    if (!row || row.kind === 'diagnostic') return false
    // Official listDescendants rows expose activity: 'running' | 'inactive'.
    // Completed one-shot children remain in the parent catalog as inactive and
    // must not occupy maxActiveSubagents. listChildren fallback has no activity
    // field; count those conservatively (treat as active).
    if (row.activity === 'inactive') return false
    return true
  }

  async function officialUsage(parentSessionId) {
    const listed = await listCatalog(parentSessionId)
    const items = (listed.items || []).filter(officialRowActive)
    return { count: items.length, items, listed }
  }

  async function wouldExceedOfficialSlots(parentSessionId) {
    if (!parentSessionId) return { hit: false }
    const cap = officialMaxSlots()
    const { count } = await officialUsage(parentSessionId)
    if (count >= cap) return { hit: true, reason: `official maxActiveSubagents=${cap}`, used: count, cap }
    return { hit: false, used: count, cap }
  }

  async function selectModelSafe(sessionId, provider, model) {
    if (!provider || !model || !ctx.sessionController?.selectModel) return { ok: false, skipped: true }
    try {
      const selected = await ctx.sessionController.selectModel({ sessionId, provider, model })
      return { ok: true, selected }
    } catch (error) {
      return { ok: false, error: errorText(error) }
    }
  }

  async function sessionPrompt(sessionId, text, mode = 'steer') {
    await ctx.sessionController.prompt({
      requestId: requestId(),
      sessionId,
      mode,
      content: textBlocks(text),
    }, new AbortController().signal)
  }

  async function sessionSummary(sessionId) {
    try {
      const listed = await ctx.sessionController.list({}, new AbortController().signal)
      return (listed.items || []).find((s) => s.sessionId === sessionId) || null
    } catch {
      return null
    }
  }

  const sessionBackend = {
    kind: 'session',
    async start({ cwd, preset, prompt, provider, model, member }) {
      if (member?.mode === 'resident' && member.sessionId) {
        const live = parentAgent(member.sessionId) || await sessionSummary(member.sessionId)
        if (live) {
          await sessionPrompt(member.sessionId, prompt, 'queue')
          return {
            backend: 'session',
            executionId: member.sessionId,
            sessionId: member.sessionId,
            reused: true,
            preset: member.preset || preset,
          }
        }
      }
      mkdirSync(cwd, { recursive: true })
      const created = await ctx.sessionController.create(
        { cwd, agentPreset: preset },
        new AbortController().signal,
      )
      const sessionId = created.sessionId
      await selectModelSafe(sessionId, provider, model)
      applyChildAskPolicy(sessionId, { reason: 'session-backend-start', preset })
      if (prompt) await sessionPrompt(sessionId, prompt, 'queue')
      return {
        backend: 'session',
        executionId: sessionId,
        sessionId,
        reused: false,
        preset: created.agentPreset || preset,
        created,
      }
    },
    async send({ executionId, sessionId, text, mode }) {
      const target = sessionId || executionId
      await sessionPrompt(target, text, mode || 'steer')
      return { ok: true, sessionId: target }
    },
    async cancel({ executionId, sessionId }) {
      const target = sessionId || executionId
      if (!target) return { ok: true, skipped: true }
      try { ctx.sessionController.cancel({ sessionId: target }) } catch (error) {
        return { ok: false, error: errorText(error) }
      }
      return { ok: true, sessionId: target }
    },
    async status({ executionId, sessionId }) {
      const target = sessionId || executionId
      const summary = target ? await sessionSummary(target) : null
      const live = !!(target && parentAgent(target))
      return { ok: true, backend: 'session', executionId: target, sessionId: target, live, session: summary }
    },
  }

  const subagentBackend = {
    kind: 'subagent',
    async start(input) {
      if (!subagentsAvailable()) {
        const err = new Error('ctx.subagents is not available in this host')
        err.code = 'subagents-unavailable'
        throw err
      }
      const parentSessionId = input.parentSessionId
      const parent = parentAgent(parentSessionId)
      if (!parent) {
        const err = new Error(`dispatcher parent agent is not live: ${parentSessionId || '(none)'}`)
        err.code = 'parent-offline'
        throw err
      }
      mkdirSync(input.cwd, { recursive: true })
      const slots = await wouldExceedOfficialSlots(parentSessionId)
      if (slots.hit) {
        const err = new Error(slots.reason)
        err.code = 'subagent-capacity'
        err.slots = slots
        throw err
      }
      const label = String(input.label || input.task?.id || 'dispatch-task').slice(0, 80)
      const activation = await ctx.subagents.startActivation({
        provider: 'spawn',
        label,
        request: {
          cwd: input.cwd,
          prompt: textBlocks(input.prompt),
          parent,
          agentPreset: input.preset,
          maxDepth: 1,
        },
        signal: new AbortController().signal,
        delivery: 'caller',
      })
      const childId = activation.childId
      activations.set(childId, { activation, parentSessionId })
      await selectModelSafe(childId, input.provider, input.model)
      applyChildAskPolicy(childId, { reason: 'subagent-backend-start', preset: input.preset, parentSessionId })
      if (activation.result && typeof activation.result.then === 'function') {
        activation.result.then((result) => {
          emitEnd({
            backend: 'subagent',
            executionId: childId,
            sessionId: childId,
            parentSessionId,
            result,
            reason: result?.stopReason || result?.reason || 'completed',
          })
        }, (error) => {
          emitEnd({
            backend: 'subagent',
            executionId: childId,
            sessionId: childId,
            parentSessionId,
            error: errorText(error),
            reason: 'failed',
          })
        })
      }
      return {
        backend: 'subagent',
        executionId: childId,
        sessionId: childId,
        reused: false,
        preset: input.preset,
        parentSessionId,
        messageId: activation.messageId,
      }
    },
    async send({ executionId, sessionId, parentSessionId, text, mode }) {
      const childId = sessionId || executionId
      if (!subagentsAvailable()) {
        await sessionPrompt(childId, text, mode || 'steer')
        return { ok: true, sessionId: childId, via: 'session-fallback' }
      }
      const parent = parentAgent(parentSessionId)
      const signal = new AbortController().signal
      if (parent && typeof ctx.subagents.sendMessage === 'function') {
        try {
          const messageId = await ctx.subagents.sendMessage(parent, childId, textBlocks(text), { signal })
          return { ok: true, sessionId: childId, messageId, via: 'sendMessage' }
        } catch (error) {
          /* try official host prompt next */
          var sendErr = errorText(error)
        }
      }
      if (typeof ctx.subagents.prompt === 'function' && parentSessionId) {
        try {
          const receipt = await ctx.subagents.prompt({
            requestId: requestId(),
            parentSessionId,
            childSessionId: childId,
            mode: 'continuable',
            delivery: mode === 'queue' ? 'queue' : 'steer',
            content: textBlocks(text),
          }, signal)
          return { ok: true, sessionId: childId, receipt, via: 'subagents.prompt', sendError: sendErr }
        } catch (error) {
          var promptErr = errorText(error)
        }
      }
      try {
        await sessionPrompt(childId, text, mode || 'steer')
        return { ok: true, sessionId: childId, via: 'session-fallback', sendError: sendErr, promptError: promptErr }
      } catch (error) {
        return { ok: false, error: errorText(error), sendError: sendErr, promptError: promptErr }
      }
    },
    async cancel({ executionId, sessionId, parentSessionId }) {
      const childId = sessionId || executionId
      const errors = []
      if (subagentsAvailable() && parentSessionId && typeof ctx.subagents.interruptByParent === 'function') {
        try { ctx.subagents.interruptByParent(childId, parentSessionId, 'continuable') } catch (error) { errors.push(errorText(error)) }
      }
      if (subagentsAvailable()) {
        const parent = parentAgent(parentSessionId)
        if (parent && typeof ctx.subagents.drainChildren === 'function') {
          try { await ctx.subagents.drainChildren(parent, [childId]) } catch (error) { errors.push(errorText(error)) }
        }
      }
      const held = activations.get(childId)
      if (held?.activation?.dispose) {
        try { await held.activation.dispose() } catch (error) { errors.push(errorText(error)) }
      }
      activations.delete(childId)
      if (childId && ctx.sessionController?.cancel) {
        try { ctx.sessionController.cancel({ sessionId: childId }) } catch { /* already gone */ }
      }
      return { ok: true, sessionId: childId, warnings: errors }
    },
    async status({ executionId, sessionId, parentSessionId }) {
      const childId = sessionId || executionId
      const summary = childId ? await sessionSummary(childId) : null
      const live = !!(childId && parentAgent(childId))
      const parentLive = !!(parentSessionId && parentAgent(parentSessionId))
      let cataloged = false
      if (parentSessionId) {
        const listed = await listCatalog(parentSessionId)
        cataloged = (listed.items || []).some((row) => row && (row.id === childId || row.childId === childId))
      }
      return {
        ok: true,
        backend: 'subagent',
        executionId: childId,
        sessionId: childId,
        live,
        parentLive,
        cataloged,
        session: summary,
      }
    },
  }

  const backends = {
    session: sessionBackend,
    subagent: subagentBackend,
  }

  function pick(kind) {
    return backends[kind] || sessionBackend
  }

  function onSubagentEnd(info) {
    const childId = info?.id || info?.childId || info?.runId
    if (!childId) return
    emitEnd({
      backend: 'subagent',
      executionId: childId,
      sessionId: childId,
      reason: info?.stopReason || info?.reason || 'completed',
      info,
    })
  }

  const askOverrideLog = []
  function recordAsk(entry) {
    askOverrideLog.push({ at: new Date().toISOString(), ...entry })
    if (askOverrideLog.length > 80) askOverrideLog.shift()
  }

  function readPreset(agent) {
    try { return agent?.session?.header?.agentPreset || null } catch { return null }
  }

  function readParent(agent, childId) {
    try {
      const header = agent?.session?.header
      if (header?.parentSession) return header.parentSession
    } catch { /* ignore */ }
    if (activations.has(childId)) return activations.get(childId).parentSessionId
    return null
  }

  function teamMemberPresets() {
    const set = new Set(['dispatch-worker'])
    try {
      for (const team of store.listTeams?.() || []) {
        for (const m of team.members || []) {
          if (m.preset) set.add(m.preset)
        }
      }
    } catch { /* store may not be ready */ }
    return set
  }

  function shouldOverrideAsk(childId, hint = {}) {
    if (!childId) return { apply: false, reason: 'no-id' }
    if (activations.has(childId)) return { apply: true, reason: 'our-activation' }
    if (store.findByWorker?.(childId)) return { apply: true, reason: 'task-execution' }
    const agent = hint.agent || parentAgent(childId)
    const preset = hint.preset || readPreset(agent)
    if (preset && teamMemberPresets().has(preset)) return { apply: true, reason: 'worker-preset', preset }
    const parentId = hint.parentSessionId || readParent(agent, childId)
    if (parentId && store.isDispatcherSession?.(parentId)) {
      return { apply: true, reason: 'dispatcher-child', parentSessionId: parentId }
    }
    return { apply: false, reason: 'unrelated', preset, parentSessionId: parentId || null }
  }

  function applyChildAskPolicy(childId, hint = {}) {
    const decision = shouldOverrideAsk(childId, hint)
    recordAsk({ id: childId, ...decision, source: hint.reason || hint.source || 'hook' })
    if (!decision.apply) return decision
    try {
      const child = hint.agent || parentAgent(childId)
      if (child && ctx.approval?.setPolicy) ctx.approval.setPolicy(child, 'ask')
    } catch { /* best-effort */ }
    return { ...decision, applied: true }
  }

  if (ctx.on && ctx.subagents) {
    try { ctx.on('subagent/end', onSubagentEnd) } catch { /* optional */ }
    try {
      ctx.on('subagent/start', (info) => {
        const id = info?.id || info?.childId || info?.runId
        applyChildAskPolicy(id, { source: 'subagent/start', parentSessionId: info?.parentId || info?.parentSessionId })
      })
    } catch { /* optional */ }
  }
  if (ctx.on) {
    try {
      ctx.on('agent/created', (payload) => {
        const agent = payload?.agent || payload
        const id = agent?.id
        if (id) applyChildAskPolicy(id, { agent, source: 'agent/created' })
      })
    } catch { /* optional */ }
  }

  return {
    backends,
    subagentsAvailable,
    officialMaxSlots,
    listCatalog,
    officialUsage,
    wouldExceedOfficialSlots,
    shouldOverrideAsk,
    askOverrideFor(sessionId) {
      const id = String(sessionId || '')
      const decision = shouldOverrideAsk(id)
      const log = [...askOverrideLog].reverse().find((row) => row.id === id)
      return { ...decision, log, applied: !!(log && log.apply) }
    },
    askOverrideLog() { return askOverrideLog.slice() },
    setTestSlotLimit(n) {
      testSlotLimit = (n == null || n === '') ? null : Math.max(1, Number(n) || 1)
      return testSlotLimit
    },
    testSlotLimit() { return testSlotLimit },
    onEnd(fn) {
      endListeners.add(fn)
      return () => endListeners.delete(fn)
    },
    async start(input) {
      const kind = input.backend || backendKindForMode(input.mode)
      try {
        return await pick(kind).start(input)
      } catch (error) {
        if (kind === 'subagent' && (error?.code === 'subagents-unavailable' || error?.code === 'parent-offline' || /subagents/.test(errorText(error)))) {
          throw error
        }
        if (kind === 'subagent' && error?.code === 'subagent-capacity') throw error
        throw error
      }
    },
    async send(handle, text, opts = {}) {
      return pick(handle.backend).send({ ...handle, ...opts, text, mode: opts.mode })
    },
    async cancel(handle, opts = {}) {
      return pick(handle.backend).cancel({ ...handle, ...opts })
    },
    async status(handle) {
      return pick(handle.backend).status(handle)
    },
    parentAgent,
    parentLive(sessionId) {
      return !!parentAgent(sessionId)
    },
  }
}
