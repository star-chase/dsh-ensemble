/**
 * DSH host adapter: isolates all `@deepseek-ai/dsh` version-specific APIs behind one cohesive,
 * fail-safe boundary so host/board/worker modules never scatter fragile optional chains.
 */
import type { DshContext } from '../types/dsh.d.ts'

export interface TokenMeasurement {
  totalTokens: number
  surfaceTokens: number
  inputTokens: number
  outputTokens: number
}

export interface SandboxResolution {
  mode: string | null
  workspaceRoot: string | null
}

function errorText(error: unknown): string {
  return (error as any)?.message ? String((error as any).message) : String(error)
}

export function createDshAdapter(ctx: DshContext) {
  function getAgent(sessionId?: string | null): any {
    if (!sessionId || !ctx?.agents?.get) return null
    try {
      return ctx.agents.get(String(sessionId)) || null
    } catch {
      return null
    }
  }

  function getSession(sessionId?: string | null): any {
    return getAgent(sessionId)?.session || null
  }

  async function listSessions(): Promise<any[]> {
    try {
      const res = await ctx.sessionController?.list?.({}, new AbortController().signal)
      return Array.isArray(res?.items) ? res.items : []
    } catch {
      return []
    }
  }

  async function findSession(sessionId: string): Promise<any | null> {
    if (!sessionId) return null
    const items = await listSessions()
    return items.find((s: any) => s.sessionId === sessionId) || null
  }

  async function sessionCwd(sessionId: string): Promise<string | null> {
    const item = await findSession(sessionId)
    return item?.cwd || item?.workingDirectory || item?.projections?.values?.cwd || null
  }

  async function createSession({ cwd, agentPreset }: { cwd: string; agentPreset: string }) {
    return ctx.sessionController.create({ cwd, agentPreset }, new AbortController().signal)
  }

  async function promptSession({
    requestId,
    sessionId,
    mode = 'queue',
    content,
  }: {
    requestId: string
    sessionId: string
    mode?: string
    content: Array<{ type: string; text: string }>
  }) {
    return ctx.sessionController.prompt({ requestId, sessionId, mode, content }, new AbortController().signal)
  }

  function cancelSession(sessionId: string): { ok: boolean; error?: string } {
    if (!sessionId) return { ok: true }
    try {
      ctx.sessionController?.cancel?.({ sessionId })
      return { ok: true }
    } catch (error) {
      return { ok: false, error: errorText(error) }
    }
  }

  async function selectModel({
    sessionId,
    provider,
    model,
    reasoningEffort,
  }: {
    sessionId: string
    provider?: string
    model?: string
    reasoningEffort?: string
  }) {
    if (!provider || !model || typeof ctx.sessionController?.selectModel !== 'function') {
      return { ok: false, skipped: true }
    }
    try {
      if (reasoningEffort) {
        try {
          const selected = await ctx.sessionController.selectModel({ sessionId, provider, model, reasoningEffort })
          return { ok: true, selected, thinking: reasoningEffort }
        } catch {
          /* adapter does not accept reasoningEffort; fall back */
        }
      }
      const selected = await ctx.sessionController.selectModel({ sessionId, provider, model })
      return { ok: true, selected }
    } catch (error) {
      return { ok: false, error: errorText(error) }
    }
  }

  /** True only when DSH actually exposes `permissionPresets.optionOf` and reports `auto` as enabled. */
  function autoPresetLive(): boolean {
    try {
      if (typeof ctx.permissionPresets?.optionOf !== 'function') return false
      return Boolean(ctx.permissionPresets.optionOf('auto'))
    } catch {
      return false
    }
  }

  function currentPreset(session: any): string | undefined {
    try {
      return session ? ctx.permissionPresets?.current?.(session) : undefined
    } catch {
      return undefined
    }
  }

  function setPreset(session: any, preset: string): { ok: boolean; current?: string; error?: string } {
    if (!session || typeof ctx.permissionPresets?.set !== 'function') {
      return { ok: false }
    }
    try {
      ctx.permissionPresets.set(session, preset)
      const current = currentPreset(session)
      return { ok: current === preset, current }
    } catch (error) {
      return { ok: false, error: errorText(error) }
    }
  }

  function resolveSandboxPolicy(session: any): SandboxResolution {
    let mode: string | null = null
    let workspaceRoot: string | null = null
    try {
      const r = ctx.sandboxPolicy?.resolve?.({ session })
      mode = r?.mode || null
      workspaceRoot = r?.workspaceRoot || null
    } catch {
      /* fall through */
    }
    if (!workspaceRoot) workspaceRoot = session?.header?.cwd || null
    if (!mode) {
      if (!session) {
        mode = 'read-only'
      } else {
        try {
          const preset = currentPreset(session)
          if (preset === 'read-only') mode = 'read-only'
          else if (preset === 'danger-full-access') mode = 'danger-full-access'
          else if (preset === 'workspace-write' || preset === 'auto' || preset === 'default' || preset == null) {
            mode = 'workspace-write'
          } else mode = 'read-only'
        } catch {
          mode = 'read-only'
        }
      }
    }
    return { mode, workspaceRoot }
  }

  function measureTokens(sessionOrId: any): TokenMeasurement | null {
    const session = typeof sessionOrId === 'string' ? getSession(sessionOrId) : sessionOrId
    if (!session || typeof ctx.tokenMeter?.measure !== 'function') return null
    try {
      const m: any = ctx.tokenMeter.measure(session)
      if (!m || typeof m !== 'object') return null
      const inputTokens = Math.max(0, Number(m.inputTokens ?? m.promptTokens ?? 0) || 0)
      const outputTokens = Math.max(0, Number(m.outputTokens ?? m.completionTokens ?? 0) || 0)
      const totalTokens = Math.max(0, Number(m.totalTokens ?? inputTokens + outputTokens) || 0)
      const surfaceTokens = Math.max(0, Number(m.surfaceTokens ?? totalTokens) || 0)
      return { totalTokens, surfaceTokens, inputTokens, outputTokens }
    } catch {
      return null
    }
  }

  async function archiveSession(sessionId: string) {
    if (!sessionId) return { ok: true, skipped: true }
    const warnings: string[] = []
    const cancelled = cancelSession(sessionId)
    if (!cancelled.ok && cancelled.error) warnings.push(cancelled.error)
    try {
      if (typeof ctx.workspaceController?.archiveSession === 'function') {
        const archived = await ctx.workspaceController.archiveSession({ sessionId, stopActivity: true })
        return { ok: true, sessionId, via: 'workspaceController', archived, warnings }
      }
    } catch (error) {
      warnings.push(`workspaceController: ${errorText(error)}`)
    }
    try {
      if (typeof ctx.workspaceRegistry?.archiveSession === 'function') {
        await ctx.workspaceRegistry.archiveSession(sessionId, { stopActivity: true })
        return { ok: true, sessionId, via: 'workspaceRegistry', warnings }
      }
    } catch (error) {
      warnings.push(`workspaceRegistry: ${errorText(error)}`)
    }
    return { ok: warnings.length === 0, sessionId, via: 'cancel-only', warnings }
  }

  function admitRequest(req: any): string | null {
    try {
      const admission = ctx.connection?.admit?.(req)
      return admission?.peer?.principal?.kind === 'owner' ? 'dsh-session' : null
    } catch {
      return null
    }
  }

  /**
   * Register a slash command with DSH's `commands` registry. The real registry takes
   * `{ name, description, input: { hint }, handler({ agent, rawInput }) => { kind, text } }`;
   * our specs are written as `{ name, description, usage, execute(input) }` and translated here.
   * `registry` is the `commands` service from a child context that injects it (the plugin's own
   * context does not inject it, so reading `ctx.commands` there throws in cordis).
   */
  function registerCommand(spec: Record<string, any>, registry?: any): () => void {
    try {
      const reg = registry ?? ctx.commands // property access must stay inside try
      if (typeof reg?.register !== 'function') return () => {}
      const execute = spec.execute
      const definition =
        typeof execute === 'function' && typeof spec.handler !== 'function'
          ? {
              name: spec.name,
              description: spec.description,
              ...(spec.usage ? { input: { hint: String(spec.usage).replace(/^\/\S+\s*/, '') || spec.usage } } : {}),
              async handler(invocation: any) {
                try {
                  const sessionId = invocation?.agent?.session?.id ?? invocation?.agent?.id ?? null
                  const cwd = invocation?.agent?.session?.header?.cwd ?? null
                  const res: any = await execute({ sessionId, cwd, args: String(invocation?.rawInput ?? '').trim() })
                  const text = String(res?.text ?? res?.error ?? '')
                  return res && res.ok === false ? { kind: 'error', text: text || 'failed' } : { kind: 'success', text }
                } catch (error) {
                  return { kind: 'error', text: String((error as any)?.message || error) }
                }
              },
            }
          : spec
      const dispose = reg.register(definition)
      return typeof dispose === 'function' ? dispose : () => {}
    } catch {
      return () => {}
    }
  }

  return {
    ctx,
    getAgent,
    getSession,
    listSessions,
    findSession,
    sessionCwd,
    createSession,
    promptSession,
    cancelSession,
    selectModel,
    autoPresetLive,
    currentPreset,
    setPreset,
    resolveSandboxPolicy,
    measureTokens,
    archiveSession,
    admitRequest,
    registerCommand,
  }
}

export type DshAdapter = ReturnType<typeof createDshAdapter>
