function errorText(error) {
  return error?.message ? String(error.message) : String(error);
}
function createDshAdapter(ctx) {
  function getAgent(sessionId) {
    if (!sessionId || !ctx?.agents?.get) return null;
    try {
      return ctx.agents.get(String(sessionId)) || null;
    } catch {
      return null;
    }
  }
  function getSession(sessionId) {
    return getAgent(sessionId)?.session || null;
  }
  async function listSessions() {
    try {
      const res = await ctx.sessionController?.list?.({}, new AbortController().signal);
      return Array.isArray(res?.items) ? res.items : [];
    } catch {
      return [];
    }
  }
  async function findSession(sessionId) {
    if (!sessionId) return null;
    const items = await listSessions();
    return items.find((s) => s.sessionId === sessionId) || null;
  }
  async function sessionCwd(sessionId) {
    const item = await findSession(sessionId);
    return item?.cwd || item?.workingDirectory || item?.projections?.values?.cwd || null;
  }
  async function createSession({ cwd, agentPreset }) {
    return ctx.sessionController.create({ cwd, agentPreset }, new AbortController().signal);
  }
  async function promptSession({
    requestId,
    sessionId,
    mode = "queue",
    content
  }) {
    return ctx.sessionController.prompt({ requestId, sessionId, mode, content }, new AbortController().signal);
  }
  function cancelSession(sessionId) {
    if (!sessionId) return { ok: true };
    try {
      ctx.sessionController?.cancel?.({ sessionId });
      return { ok: true };
    } catch (error) {
      return { ok: false, error: errorText(error) };
    }
  }
  async function selectModel({
    sessionId,
    provider,
    model,
    reasoningEffort
  }) {
    if (!provider || !model || typeof ctx.sessionController?.selectModel !== "function") {
      return { ok: false, skipped: true };
    }
    try {
      if (reasoningEffort) {
        try {
          const selected2 = await ctx.sessionController.selectModel({ sessionId, provider, model, reasoningEffort });
          return { ok: true, selected: selected2, thinking: reasoningEffort };
        } catch {
        }
      }
      const selected = await ctx.sessionController.selectModel({ sessionId, provider, model });
      return { ok: true, selected };
    } catch (error) {
      return { ok: false, error: errorText(error) };
    }
  }
  function autoPresetLive() {
    try {
      if (typeof ctx.permissionPresets?.optionOf !== "function") return false;
      return Boolean(ctx.permissionPresets.optionOf("auto"));
    } catch {
      return false;
    }
  }
  function currentPreset(session) {
    try {
      return session ? ctx.permissionPresets?.current?.(session) : void 0;
    } catch {
      return void 0;
    }
  }
  function setPreset(session, preset) {
    if (!session || typeof ctx.permissionPresets?.set !== "function") {
      return { ok: false };
    }
    try {
      ctx.permissionPresets.set(session, preset);
      const current = currentPreset(session);
      return { ok: current === preset, current };
    } catch (error) {
      return { ok: false, error: errorText(error) };
    }
  }
  function resolveSandboxPolicy(session) {
    let mode = null;
    let workspaceRoot = null;
    try {
      const r = ctx.sandboxPolicy?.resolve?.({ session });
      mode = r?.mode || null;
      workspaceRoot = r?.workspaceRoot || null;
    } catch {
    }
    if (!workspaceRoot) workspaceRoot = session?.header?.cwd || null;
    if (!mode) {
      if (!session) {
        mode = "read-only";
      } else {
        try {
          const preset = currentPreset(session);
          if (preset === "read-only") mode = "read-only";
          else if (preset === "danger-full-access") mode = "danger-full-access";
          else if (preset === "workspace-write" || preset === "auto" || preset === "default" || preset == null) {
            mode = "workspace-write";
          } else mode = "read-only";
        } catch {
          mode = "read-only";
        }
      }
    }
    return { mode, workspaceRoot };
  }
  function measureTokens(sessionOrId) {
    const session = typeof sessionOrId === "string" ? getSession(sessionOrId) : sessionOrId;
    if (!session || typeof ctx.tokenMeter?.measure !== "function") return null;
    try {
      const m = ctx.tokenMeter.measure(session);
      if (!m || typeof m !== "object") return null;
      const inputTokens = Math.max(0, Number(m.inputTokens ?? m.promptTokens ?? 0) || 0);
      const outputTokens = Math.max(0, Number(m.outputTokens ?? m.completionTokens ?? 0) || 0);
      const totalTokens = Math.max(0, Number(m.totalTokens ?? inputTokens + outputTokens) || 0);
      const surfaceTokens = Math.max(0, Number(m.surfaceTokens ?? totalTokens) || 0);
      return { totalTokens, surfaceTokens, inputTokens, outputTokens };
    } catch {
      return null;
    }
  }
  async function archiveSession(sessionId) {
    if (!sessionId) return { ok: true, skipped: true };
    const warnings = [];
    const cancelled = cancelSession(sessionId);
    if (!cancelled.ok && cancelled.error) warnings.push(cancelled.error);
    try {
      if (typeof ctx.workspaceController?.archiveSession === "function") {
        const archived = await ctx.workspaceController.archiveSession({ sessionId, stopActivity: true });
        return { ok: true, sessionId, via: "workspaceController", archived, warnings };
      }
    } catch (error) {
      warnings.push(`workspaceController: ${errorText(error)}`);
    }
    try {
      if (typeof ctx.workspaceRegistry?.archiveSession === "function") {
        await ctx.workspaceRegistry.archiveSession(sessionId, { stopActivity: true });
        return { ok: true, sessionId, via: "workspaceRegistry", warnings };
      }
    } catch (error) {
      warnings.push(`workspaceRegistry: ${errorText(error)}`);
    }
    return { ok: warnings.length === 0, sessionId, via: "cancel-only", warnings };
  }
  function admitRequest(req) {
    try {
      const admission = ctx.connection?.admit?.(req);
      return admission?.peer?.principal?.kind === "owner" ? "dsh-session" : null;
    } catch {
      return null;
    }
  }
  function registerCommand(spec, registry) {
    try {
      const reg = registry ?? ctx.commands;
      if (typeof reg?.register !== "function") return () => {
      };
      const execute = spec.execute;
      const definition = typeof execute === "function" && typeof spec.handler !== "function" ? {
        name: spec.name,
        description: spec.description,
        ...spec.usage ? { input: { hint: String(spec.usage).replace(/^\/\S+\s*/, "") || spec.usage } } : {},
        async handler(invocation) {
          try {
            const sessionId = invocation?.agent?.session?.id ?? invocation?.agent?.id ?? null;
            const cwd = invocation?.agent?.session?.header?.cwd ?? null;
            const res = await execute({ sessionId, cwd, args: String(invocation?.rawInput ?? "").trim() });
            const text = String(res?.text ?? res?.error ?? "");
            return res && res.ok === false ? { kind: "error", text: text || "failed" } : { kind: "success", text };
          } catch (error) {
            return { kind: "error", text: String(error?.message || error) };
          }
        }
      } : spec;
      const dispose = reg.register(definition);
      return typeof dispose === "function" ? dispose : () => {
      };
    } catch {
      return () => {
      };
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
    registerCommand
  };
}
export {
  createDshAdapter
};
