/**
 * Session-only workers, managed by the plugin via ctx.sessionController.
 * ephemeral: a fresh session per task, archived when the task finishes.
 * resident: reuse a named long-lived session on the member.
 * Concurrency (per-member maxConcurrent + a plugin global cap) is counted
 * from running rows in our task table, not from official subagent catalogs.
 */
import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'

const GLOBAL_LIMIT_DEFAULT = 8

function requestId() {
  return `dispatch-${randomUUID()}`
}

export function resolveMemberMode(member, { team } = {}) {
  if (member?.mode === 'resident') return 'resident'
  if (member?.mode === 'ephemeral') return 'ephemeral'
  return team ? 'ephemeral' : 'resident'
}

/** @deprecated All workers are standalone sessions. Kept so callers stay stable. */
export function backendKindForMode(_mode) {
  return 'session'
}

function textBlocks(text) {
  return [{ type: 'text', text: String(text || '') }]
}

function errorText(error) {
  return error?.message ? String(error.message) : String(error)
}

export function createWorkerRegistry({ ctx, store, defaults }) {
  const endListeners = new Set()
  const ourSessions = new Set()
  const ended = new Set()
  let testGlobalLimit = null
  const defaultGlobal = Number(defaults?.maxConcurrentGlobal)
  const configuredGlobal = Number.isFinite(defaultGlobal) && defaultGlobal > 0
    ? defaultGlobal
    : GLOBAL_LIMIT_DEFAULT

  function emitEnd(info) {
    const id = info?.executionId
    if (id && ended.has(id)) return
    if (id) ended.add(id)
    for (const fn of endListeners) {
      try { fn(info) } catch { /* listener errors must not break others */ }
    }
  }

  function parentAgent(sessionId) {
    if (!sessionId || !ctx.agents) return null
    try { return ctx.agents.get(sessionId) || null } catch { return null }
  }

  function globalLimit() {
    if (testGlobalLimit != null) return testGlobalLimit
    return configuredGlobal
  }

  function trackOurs(sessionId) {
    if (sessionId) ourSessions.add(sessionId)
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

  async function applyAsk(sessionId, hint = {}) {
    const decision = shouldOverrideAsk(sessionId, hint)
    recordAsk({ id: sessionId, ...decision, source: hint.reason || hint.source || 'hook' })
    if (!decision.apply) return decision
    try {
      const agent = hint.agent || parentAgent(sessionId)
      if (agent && ctx.approval?.setPolicy) ctx.approval.setPolicy(agent, 'ask')
      return { ...decision, applied: true }
    } catch (error) {
      return { ...decision, applied: false, error: errorText(error) }
    }
  }

  const sessionBackend = {
    kind: 'session',
    async start({ cwd, preset, prompt, provider, model, member, mode }) {
      const resolvedMode = mode || resolveMemberMode(member)
      if (resolvedMode === 'resident' && member?.sessionId) {
        const live = parentAgent(member.sessionId) || await sessionSummary(member.sessionId)
        if (live) {
          trackOurs(member.sessionId)
          await applyAsk(member.sessionId, { reason: 'resident-reuse', preset: member.preset || preset, agent: parentAgent(member.sessionId) })
          if (prompt) await sessionPrompt(member.sessionId, prompt, 'queue')
          return {
            backend: 'session',
            executionId: member.sessionId,
            sessionId: member.sessionId,
            reused: true,
            preset: member.preset || preset,
            cwd: live.cwd || live.workingDirectory || cwd,
          }
        }
      }
      if (!cwd) {
        const err = new Error('worker session requires an explicit cwd')
        err.code = 'cwd-required'
        throw err
      }
      mkdirSync(cwd, { recursive: true })
      const created = await ctx.sessionController.create(
        { cwd, agentPreset: preset },
        new AbortController().signal,
      )
      const sessionId = created.sessionId
      trackOurs(sessionId)
      await selectModelSafe(sessionId, provider, model)
      await applyAsk(sessionId, { reason: 'session-create', preset })
      if (prompt) await sessionPrompt(sessionId, prompt, 'queue')
      return {
        backend: 'session',
        executionId: sessionId,
        sessionId,
        reused: false,
        preset: created.agentPreset || preset,
        created,
        cwd,
      }
    },
    async send({ executionId, sessionId, text, mode }) {
      const target = sessionId || executionId
      await sessionPrompt(target, text, mode || 'steer')
      return { ok: true, sessionId: target, via: 'sessionController.prompt' }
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
      const cwd = summary?.cwd || summary?.workingDirectory || summary?.projections?.values?.cwd || null
      return { ok: true, backend: 'session', executionId: target, sessionId: target, live, session: summary, cwd }
    },
  }

  async function archiveSession(sessionId) {
    if (!sessionId) return { ok: true, skipped: true }
    const errors = []
    try { ctx.sessionController?.cancel?.({ sessionId }) } catch (error) { errors.push(errorText(error)) }
    try {
      if (typeof ctx.workspaceController?.archiveSession === 'function') {
        const archived = await ctx.workspaceController.archiveSession({ sessionId, stopActivity: true })
        return { ok: true, sessionId, via: 'workspaceController', archived, warnings: errors }
      }
    } catch (error) {
      errors.push(`workspaceController: ${errorText(error)}`)
    }
    try {
      if (typeof ctx.workspaceRegistry?.archiveSession === 'function') {
        await ctx.workspaceRegistry.archiveSession(sessionId, { stopActivity: true })
        return { ok: true, sessionId, via: 'workspaceRegistry', warnings: errors }
      }
    } catch (error) {
      errors.push(`workspaceRegistry: ${errorText(error)}`)
    }
    return { ok: errors.length === 0, sessionId, via: 'cancel-only', warnings: errors }
  }

  const askOverrideLog = []
  function recordAsk(entry) {
    askOverrideLog.push({ at: new Date().toISOString(), ...entry })
    if (askOverrideLog.length > 80) askOverrideLog.shift()
  }

  function readPreset(agent) {
    try { return agent?.session?.header?.agentPreset || null } catch { return null }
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

  function shouldOverrideAsk(sessionId, hint = {}) {
    if (!sessionId) return { apply: false, reason: 'no-id' }
    if (ourSessions.has(sessionId)) return { apply: true, reason: 'our-session' }
    if (store.findByWorker?.(sessionId)) return { apply: true, reason: 'task-execution' }
    const agent = hint.agent || parentAgent(sessionId)
    const preset = hint.preset || readPreset(agent)
    if (preset && teamMemberPresets().has(preset)) return { apply: true, reason: 'worker-preset', preset }
    return { apply: false, reason: 'unrelated', preset: preset || null }
  }

  if (ctx.on) {
    try {
      ctx.on('agent/created', (payload) => {
        const agent = payload?.agent || payload
        const id = agent?.id
        if (!id) return
        // Only our worker sessions (tracked at create, or already on a task,
        // or started with a worker preset). Never blanket-override children
        // just because a dispatcher parent exists.
        const decision = shouldOverrideAsk(id, { agent, source: 'agent/created' })
        if (decision.apply) applyAsk(id, { agent, reason: 'agent/created' })
      })
    } catch { /* optional */ }
  }

  return {
    backends: { session: sessionBackend },
    globalLimit,
    shouldOverrideAsk,
    askOverrideFor(sessionId) {
      const id = String(sessionId || '')
      const decision = shouldOverrideAsk(id)
      const log = [...askOverrideLog].reverse().find((row) => row.id === id)
      return { ...decision, log, applied: !!(log && log.apply) }
    },
    askOverrideLog() { return askOverrideLog.slice() },
    setTestSlotLimit(n) {
      testGlobalLimit = (n == null || n === '') ? null : Math.max(1, Number(n) || 1)
      return testGlobalLimit
    },
    testSlotLimit() { return testGlobalLimit },
    onEnd(fn) {
      endListeners.add(fn)
      return () => endListeners.delete(fn)
    },
    async start(input) {
      return sessionBackend.start(input)
    },
    async send(handle, text, opts = {}) {
      return sessionBackend.send({ ...handle, ...opts, text, mode: opts.mode })
    },
    async cancel(handle, opts = {}) {
      return sessionBackend.cancel({ ...handle, ...opts })
    },
    async status(handle) {
      return sessionBackend.status(handle)
    },
    async dispose(sessionId, { mode, reason } = {}) {
      emitEnd({ backend: 'session', executionId: sessionId, sessionId, reason: reason || 'dispose', mode })
      if (mode === 'resident') return { ok: true, skipped: true, reason: 'resident' }
      return archiveSession(sessionId)
    },
    parentAgent,
    parentLive(sessionId) {
      return !!parentAgent(sessionId)
    },
    isOurs(sessionId) {
      return ourSessions.has(sessionId)
    },
  }
}
