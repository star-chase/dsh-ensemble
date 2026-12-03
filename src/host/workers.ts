/**
 * Session-only workers, managed by the plugin via `dsh-adapter`.
 * ephemeral: a fresh session per task, archived when the task finishes.
 * resident: reuse a named long-lived session on the member.
 */
import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import type { DshContext } from '../types/dsh.d.ts'
import { createDshAdapter, type DshAdapter } from './dsh-adapter.js'
import { DEFAULT_MODE, isLifecycle, nativePresetFor, normalizeGlobs, normalizeMode } from './modes.js'

const GLOBAL_LIMIT_DEFAULT = 8

function requestId(): string {
  return `dispatch-${randomUUID()}`
}

/** Session lifecycle (ephemeral|resident). Not the approval mode. */
export function resolveMemberMode(member: any, { team }: { team?: any } = {}): 'ephemeral' | 'resident' {
  const l = member?.lifecycle || (isLifecycle(member?.mode) ? member.mode : undefined)
  if (l === 'resident') return 'resident'
  if (l === 'ephemeral') return 'ephemeral'
  return team ? 'ephemeral' : 'resident'
}

/** @deprecated All workers are standalone sessions. Kept so callers stay stable. */
export function backendKindForMode(_mode?: string): 'session' {
  return 'session'
}

function textBlocks(text: unknown) {
  return [{ type: 'text', text: String(text || '') }]
}

export function createWorkerRegistry({
  ctx,
  adapter: passedAdapter,
  defaults,
}: {
  ctx: DshContext
  adapter?: DshAdapter
  store?: any
  defaults?: Record<string, any>
}) {
  const adapter = passedAdapter || createDshAdapter(ctx)
  const endListeners = new Set<(info: any) => void>()
  const ourSessions = new Set<string>()
  const ended = new Set<string>()
  let testGlobalLimit: number | null = null
  const defaultGlobal = Number(defaults?.maxConcurrentGlobal)
  const configuredGlobal = Number.isFinite(defaultGlobal) && defaultGlobal > 0 ? defaultGlobal : GLOBAL_LIMIT_DEFAULT

  function emitEnd(info: any) {
    const id = info?.executionId
    if (id && ended.has(id)) return
    if (id) ended.add(id)
    for (const fn of endListeners) {
      try {
        fn(info)
      } catch {
        /* listener errors must not break others */
      }
    }
  }

  function parentAgent(sessionId?: string | null) {
    return adapter.getAgent(sessionId)
  }

  function globalLimit(): number {
    if (testGlobalLimit != null) return testGlobalLimit
    return configuredGlobal
  }

  function trackOurs(sessionId?: string | null) {
    if (sessionId) ourSessions.add(sessionId)
  }

  async function selectModelSafe(sessionId: string, provider?: string, model?: string, thinking?: string) {
    return adapter.selectModel({ sessionId, provider, model, reasoningEffort: thinking })
  }

  async function sessionPrompt(sessionId: string, text: string, mode = 'steer') {
    await adapter.promptSession({
      requestId: requestId(),
      sessionId,
      mode,
      content: textBlocks(text),
    })
  }

  async function sessionSummary(sessionId: string) {
    return adapter.findSession(sessionId)
  }

  const sessionModes = new Map<string, any>()

  function applyMode(sessionId: string, { mode, writeGlobs, cwd, role, teamId, agent }: Record<string, any> = {}) {
    const m = normalizeMode(mode)
    const native = nativePresetFor(m, { autoLive: m === 'auto' && adapter.autoPresetLive() })
    const info: Record<string, any> = {
      mode: m,
      writeGlobs: normalizeGlobs(writeGlobs),
      cwd: cwd || null,
      role: role || null,
      teamId: teamId || null,
      native,
      applied: false,
      autoFallback: m === 'auto' && native !== 'auto',
    }
    const a = agent || parentAgent(sessionId)
    if (a?.session) {
      const res = adapter.setPreset(a.session, native)
      if (res.current !== undefined) info.current = res.current
      info.applied = res.ok
      if (res.error) info.error = res.error
    }
    sessionModes.set(sessionId, info)
    return info
  }

  const sessionBackend = {
    kind: 'session',
    async start({ cwd, preset, prompt, provider, model, member, mode, memberMode, writeGlobs, role, teamId }: any) {
      const resolvedMode = mode || resolveMemberMode(member)
      const pin = {
        mode: memberMode || DEFAULT_MODE,
        writeGlobs: writeGlobs || member?.writeGlobs,
        role: role || member?.role,
        teamId,
      }
      if (resolvedMode === 'resident' && member?.sessionId) {
        const live = parentAgent(member.sessionId) || (await sessionSummary(member.sessionId))
        if (live) {
          trackOurs(member.sessionId)
          const modeInfo = applyMode(member.sessionId, {
            ...pin,
            cwd: live.cwd || live.workingDirectory || cwd,
            agent: parentAgent(member.sessionId),
          })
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
        const err: any = new Error('worker session requires an explicit cwd')
        err.code = 'cwd-required'
        throw err
      }
      mkdirSync(cwd, { recursive: true })
      const created = await adapter.createSession({ cwd, agentPreset: preset })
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
    async send({ executionId, sessionId, text, mode }: any) {
      const target = sessionId || executionId
      await sessionPrompt(target, text, mode || 'steer')
      return { ok: true, sessionId: target, via: 'sessionController.prompt' }
    },
    async cancel({ executionId, sessionId }: any) {
      const target = sessionId || executionId
      if (!target) return { ok: true, skipped: true }
      const res = adapter.cancelSession(target)
      if (!res.ok) return { ok: false, error: res.error }
      return { ok: true, sessionId: target }
    },
    async status({ executionId, sessionId }: any) {
      const target = sessionId || executionId
      const summary = target ? await sessionSummary(target) : null
      const live = Boolean(target && parentAgent(target))
      const cwd = summary?.cwd || summary?.workingDirectory || summary?.projections?.values?.cwd || null
      return { ok: true, backend: 'session', executionId: target, sessionId: target, live, session: summary, cwd }
    },
  }

  return {
    adapter,
    backends: { session: sessionBackend },
    globalLimit,
    applyMode,
    modeOf(sessionId: string) {
      return sessionModes.get(String(sessionId)) || null
    },
    sessionModes() {
      return [...sessionModes.entries()].map(([id, v]) => ({ id, ...v }))
    },
    setTestSlotLimit(n: any) {
      testGlobalLimit = n == null || n === '' ? null : Math.max(1, Number(n) || 1)
      return testGlobalLimit
    },
    testSlotLimit() {
      return testGlobalLimit
    },
    onEnd(fn: (info: any) => void) {
      endListeners.add(fn)
      return () => endListeners.delete(fn)
    },
    async start(input: any) {
      return sessionBackend.start(input)
    },
    async send(handle: any, text: string, opts: Record<string, any> = {}) {
      return sessionBackend.send({ ...handle, ...opts, text, mode: opts.mode })
    },
    async cancel(handle: any, opts: Record<string, any> = {}) {
      return sessionBackend.cancel({ ...handle, ...opts })
    },
    async status(handle: any) {
      return sessionBackend.status(handle)
    },
    async dispose(sessionId: string, { mode, reason }: { mode?: string; reason?: string } = {}) {
      emitEnd({ backend: 'session', executionId: sessionId, sessionId, reason: reason || 'dispose', mode })
      if (mode === 'resident') return { ok: true, skipped: true, reason: 'resident' }
      sessionModes.delete(String(sessionId))
      return adapter.archiveSession(sessionId)
    },
    parentAgent,
    parentLive(sessionId?: string | null) {
      return Boolean(parentAgent(sessionId))
    },
    isOurs(sessionId: string) {
      return ourSessions.has(sessionId)
    },
  }
}
