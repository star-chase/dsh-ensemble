/**
 * Session-only workers, managed by the plugin via ctx.sessionController.
 * ephemeral: a fresh session per task, archived when the task finishes.
 * resident: reuse a named long-lived session on the member.
 * Concurrency (per-member maxConcurrent + a plugin global cap) is counted
 * from running rows in our task table, not from official subagent catalogs.
 */
import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { DEFAULT_MODE, isLifecycle, nativePresetFor, normalizeGlobs, normalizeMode } from './modes.js'

const GLOBAL_LIMIT_DEFAULT = 8

function requestId() {
  return `dispatch-${randomUUID()}`
}

/** Session lifecycle (ephemeral|resident). Not the approval mode. */
export function resolveMemberMode(member, { team } = {}) {
  const l = member?.lifecycle || (isLifecycle(member?.mode) ? member.mode : undefined)
  if (l === 'resident') return 'resident'
  if (l === 'ephemeral') return 'ephemeral'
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

  async function selectModelSafe(sessionId, provider, model, thinking) {
    if (!provider || !model || !ctx.sessionController?.selectModel) return { ok: false, skipped: true }
    try {
      // member.thinking = reasoning-effort id; adapters that do not know it reject, so fall back to the model default
      if (thinking) {
        try {
          const selected = await ctx.sessionController.selectModel({ sessionId, provider, model, reasoningEffort: thinking })
          return { ok: true, selected, thinking }
        } catch { /* fall through */ }
      }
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

  // sessionId -> { mode, writeGlobs, cwd, native, applied, role, teamId }.
  // The mode is pinned at session creation and read by the tools/pre-execute
  // hard check; nothing a worker does can rewrite it.
  const sessionModes = new Map()

  function autoPresetLive() {
    try { ctx.permissionPresets?.optionOf?.('auto'); return true } catch { return false }
  }

  /** Map the member mode to a native DSH preset and pin it on the session. */
  function applyMode(sessionId, { mode, writeGlobs, cwd, role, teamId, agent } = {}) {
    const m = normalizeMode(mode)
    const native = nativePresetFor(m, { autoLive: m === 'auto' && autoPresetLive() })
    const info = {
      mode: m,
      writeGlobs: normalizeGlobs(writeGlobs),
      cwd: cwd || null,
      role: role || null,
      teamId: teamId || null,
      native,
      applied: false,
      autoFallback: m === 'auto' && native !== 'auto',
    }
    try {
      const a = agent || parentAgent(sessionId)
      if (a?.session && ctx.permissionPresets?.set) {
        ctx.permissionPresets.set(a.session, native)
        info.current = ctx.permissionPresets.current?.(a.session)
        info.applied = info.current === native
      }
    } catch (error) {
      info.error = errorText(error)
    }
    sessionModes.set(sessionId, info)
    return info
  }

  const sessionBackend = {
    kind: 'session',
    async start({ cwd, preset, prompt, provider, model, member, mode, memberMode, writeGlobs, role, teamId }) {
      const resolvedMode = mode || resolveMemberMode(member)
      const pin = {
        mode: memberMode || DEFAULT_MODE,
        writeGlobs: writeGlobs || member?.writeGlobs,
        role: role || member?.role,
        teamId,
      }
      if (resolvedMode === 'resident' && member?.sessionId) {
        const live = parentAgent(member.sessionId) || await sessionSummary(member.sessionId)
        if (live) {
          trackOurs(member.sessionId)
          const modeInfo = applyMode(member.sessionId, { ...pin, cwd: live.cwd || live.workingDirectory || cwd, agent: parentAgent(member.sessionId) })
          if (prompt) await sessionPrompt(member.sessionId, prompt, 'queue')
          return {
            backend: 'session',
            executionId: member.sessionId,
            sessionId: member.sessionId,
            reused: true,
            memberMode: modeInfo,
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
      await selectModelSafe(sessionId, provider, model, member?.thinking)
      const modeInfo = applyMode(sessionId, { ...pin, cwd })
      if (prompt) await sessionPrompt(sessionId, prompt, 'queue')
      return {
        backend: 'session',
        executionId: sessionId,
        sessionId,
        reused: false,
        memberMode: modeInfo,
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

  return {
    backends: { session: sessionBackend },
    globalLimit,
    applyMode,
    /** Mode pinned on a managed worker session, or null for any other session. */
    modeOf(sessionId) { return sessionModes.get(String(sessionId)) || null },
    sessionModes() { return [...sessionModes.entries()].map(([id, v]) => ({ id, ...v })) },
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
      sessionModes.delete(String(sessionId))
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
