import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { createDshAdapter } from "./dsh-adapter.js";
import { DEFAULT_MODE, isLifecycle, nativePresetFor, normalizeGlobs, normalizeMode } from "./modes.js";
const GLOBAL_LIMIT_DEFAULT = 8;
function requestId() {
  return `dispatch-${randomUUID()}`;
}
function resolveMemberMode(member, { team } = {}) {
  const l = member?.lifecycle || (isLifecycle(member?.mode) ? member.mode : void 0);
  if (l === "resident") return "resident";
  if (l === "ephemeral") return "ephemeral";
  return team ? "ephemeral" : "resident";
}
function backendKindForMode(_mode) {
  return "session";
}
function textBlocks(text) {
  return [{ type: "text", text: String(text || "") }];
}
function createWorkerRegistry({
  ctx,
  adapter: passedAdapter,
  defaults
}) {
  const adapter = passedAdapter || createDshAdapter(ctx);
  const endListeners = /* @__PURE__ */ new Set();
  const ourSessions = /* @__PURE__ */ new Set();
  const ended = /* @__PURE__ */ new Set();
  let testGlobalLimit = null;
  const defaultGlobal = Number(defaults?.maxConcurrentGlobal);
  const configuredGlobal = Number.isFinite(defaultGlobal) && defaultGlobal > 0 ? defaultGlobal : GLOBAL_LIMIT_DEFAULT;
  function emitEnd(info) {
    const id = info?.executionId;
    if (id && ended.has(id)) return;
    if (id) ended.add(id);
    for (const fn of endListeners) {
      try {
        fn(info);
      } catch {
      }
    }
  }
  function parentAgent(sessionId) {
    return adapter.getAgent(sessionId);
  }
  function globalLimit() {
    if (testGlobalLimit != null) return testGlobalLimit;
    return configuredGlobal;
  }
  function trackOurs(sessionId) {
    if (sessionId) ourSessions.add(sessionId);
  }
  async function selectModelSafe(sessionId, provider, model, thinking) {
    return adapter.selectModel({ sessionId, provider, model, reasoningEffort: thinking });
  }
  async function sessionPrompt(sessionId, text, mode = "steer") {
    await adapter.promptSession({
      requestId: requestId(),
      sessionId,
      mode,
      content: textBlocks(text)
    });
  }
  async function sessionSummary(sessionId) {
    return adapter.findSession(sessionId);
  }
  const sessionModes = /* @__PURE__ */ new Map();
  function applyMode(sessionId, { mode, writeGlobs, cwd, role, teamId, agent } = {}) {
    const m = normalizeMode(mode);
    const native = nativePresetFor(m, { autoLive: m === "auto" && adapter.autoPresetLive() });
    const info = {
      mode: m,
      writeGlobs: normalizeGlobs(writeGlobs),
      cwd: cwd || null,
      role: role || null,
      teamId: teamId || null,
      native,
      applied: false,
      autoFallback: m === "auto" && native !== "auto"
    };
    const a = agent || parentAgent(sessionId);
    if (a?.session) {
      const res = adapter.setPreset(a.session, native);
      if (res.current !== void 0) info.current = res.current;
      info.applied = res.ok;
      if (res.error) info.error = res.error;
    }
    sessionModes.set(sessionId, info);
    return info;
  }
  const sessionBackend = {
    kind: "session",
    async start({ cwd, preset, prompt, provider, model, member, mode, memberMode, writeGlobs, role, teamId }) {
      const resolvedMode = mode || resolveMemberMode(member);
      const pin = {
        mode: memberMode || DEFAULT_MODE,
        writeGlobs: writeGlobs || member?.writeGlobs,
        role: role || member?.role,
        teamId
      };
      if (resolvedMode === "resident" && member?.sessionId) {
        const live = parentAgent(member.sessionId) || await sessionSummary(member.sessionId);
        if (live) {
          trackOurs(member.sessionId);
          const modeInfo2 = applyMode(member.sessionId, {
            ...pin,
            cwd: live.cwd || live.workingDirectory || cwd,
            agent: parentAgent(member.sessionId)
          });
          if (prompt) await sessionPrompt(member.sessionId, prompt, "queue");
          return {
            backend: "session",
            executionId: member.sessionId,
            sessionId: member.sessionId,
            reused: true,
            memberMode: modeInfo2,
            preset: member.preset || preset,
            cwd: live.cwd || live.workingDirectory || cwd
          };
        }
      }
      if (!cwd) {
        const err = new Error("worker session requires an explicit cwd");
        err.code = "cwd-required";
        throw err;
      }
      mkdirSync(cwd, { recursive: true });
      const created = await adapter.createSession({ cwd, agentPreset: preset });
      const sessionId = created.sessionId;
      trackOurs(sessionId);
      await selectModelSafe(sessionId, provider, model, member?.thinking);
      const modeInfo = applyMode(sessionId, { ...pin, cwd });
      if (prompt) await sessionPrompt(sessionId, prompt, "queue");
      return {
        backend: "session",
        executionId: sessionId,
        sessionId,
        reused: false,
        memberMode: modeInfo,
        preset: created.agentPreset || preset,
        created,
        cwd
      };
    },
    async send({ executionId, sessionId, text, mode }) {
      const target = sessionId || executionId;
      await sessionPrompt(target, text, mode || "steer");
      return { ok: true, sessionId: target, via: "sessionController.prompt" };
    },
    async cancel({ executionId, sessionId }) {
      const target = sessionId || executionId;
      if (!target) return { ok: true, skipped: true };
      const res = adapter.cancelSession(target);
      if (!res.ok) return { ok: false, error: res.error };
      return { ok: true, sessionId: target };
    },
    async status({ executionId, sessionId }) {
      const target = sessionId || executionId;
      const summary = target ? await sessionSummary(target) : null;
      const live = Boolean(target && parentAgent(target));
      const cwd = summary?.cwd || summary?.workingDirectory || summary?.projections?.values?.cwd || null;
      return { ok: true, backend: "session", executionId: target, sessionId: target, live, session: summary, cwd };
    }
  };
  return {
    adapter,
    backends: { session: sessionBackend },
    globalLimit,
    applyMode,
    modeOf(sessionId) {
      return sessionModes.get(String(sessionId)) || null;
    },
    sessionModes() {
      return [...sessionModes.entries()].map(([id, v]) => ({ id, ...v }));
    },
    setTestSlotLimit(n) {
      testGlobalLimit = n == null || n === "" ? null : Math.max(1, Number(n) || 1);
      return testGlobalLimit;
    },
    testSlotLimit() {
      return testGlobalLimit;
    },
    onEnd(fn) {
      endListeners.add(fn);
      return () => endListeners.delete(fn);
    },
    async start(input) {
      return sessionBackend.start(input);
    },
    async send(handle, text, opts = {}) {
      return sessionBackend.send({ ...handle, ...opts, text, mode: opts.mode });
    },
    async cancel(handle, opts = {}) {
      return sessionBackend.cancel({ ...handle, ...opts });
    },
    async status(handle) {
      return sessionBackend.status(handle);
    },
    async dispose(sessionId, { mode, reason } = {}) {
      emitEnd({ backend: "session", executionId: sessionId, sessionId, reason: reason || "dispose", mode });
      if (mode === "resident") return { ok: true, skipped: true, reason: "resident" };
      sessionModes.delete(String(sessionId));
      return adapter.archiveSession(sessionId);
    },
    parentAgent,
    parentLive(sessionId) {
      return Boolean(parentAgent(sessionId));
    },
    isOurs(sessionId) {
      return ourSessions.has(sessionId);
    }
  };
}
export {
  backendKindForMode,
  createWorkerRegistry,
  resolveMemberMode
};
