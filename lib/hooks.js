import { randomUUID } from "node:crypto";
import { FRONT_PRESET } from "./board.js";
import { commandOf, DEFAULT_HOLD_TIMEOUT_MS, matchesRisk, sessionIdOf } from "./http-utils.js";
import { checkToolCall } from "./modes.js";
import { createStreamTextTracker } from "./stream-text.js";
function registerHostHooks({
  ctx,
  config,
  hub
}) {
  let board = null;
  let store = null;
  const pending = /* @__PURE__ */ new Map();
  const traces = [];
  const sessionOverrides = /* @__PURE__ */ new Map();
  const execInfo = /* @__PURE__ */ new Map();
  const resolvedLog = [];
  const autoLog = [];
  const pushTrace = (entry) => {
    const row = { at: (/* @__PURE__ */ new Date()).toISOString(), ...entry };
    traces.push(row);
    if (traces.length > 200) traces.shift();
    return row;
  };
  const policyOf = (sessionId) => {
    const over = sessionId ? sessionOverrides.get(String(sessionId)) : null;
    let timeout = Math.max(200, Number(config.holdTimeoutMs) || DEFAULT_HOLD_TIMEOUT_MS);
    if (over?.holdTimeoutMs != null && Number.isFinite(Number(over.holdTimeoutMs))) {
      timeout = Math.min(timeout, Math.max(200, Number(over.holdTimeoutMs)));
    }
    let holdRiskTools = Boolean(config.holdRiskTools);
    if (over && over.holdRiskTools !== void 0) {
      if (over.holdRiskTools) holdRiskTools = true;
      else if (!config.holdRiskTools) holdRiskTools = false;
    }
    return {
      holdRiskTools,
      riskTools: config.riskTools || [],
      riskPatterns: config.riskPatterns || [],
      holdTimeoutMs: timeout,
      holdMode: over?.holdMode || config.holdMode || "approval-seam"
    };
  };
  const rememberExec = (exec, sessionId, info) => {
    if (!exec?.callId) return;
    execInfo.set(String(exec.callId), { sessionId, toolName: exec.name, command: commandOf(exec), ...info });
    if (execInfo.size > 300) execInfo.delete(execInfo.keys().next().value);
  };
  const holdModeOf = (sessionId) => policyOf(sessionId).holdMode;
  const enqueue = ({ source, toolName, command, reason, sessionId, callId, signal, timeoutMs }) => {
    const id = randomUUID();
    const task = store && sessionId ? store.findByWorker(sessionId) : null;
    const item = {
      taskId: task?.id,
      role: task?.role || void 0,
      memberMode: board?.workers?.modeOf?.(sessionId)?.mode,
      id,
      status: "pending",
      source,
      toolName,
      command,
      reason,
      sessionId,
      callId: callId ? String(callId) : void 0,
      timeoutMs,
      createdAt: (/* @__PURE__ */ new Date()).toISOString()
    };
    pending.set(id, item);
    hub.publish({
      type: "approval",
      at: item.createdAt,
      status: "pending",
      id,
      source,
      toolName,
      command,
      reason,
      sessionId
    });
    pushTrace({ hook: "queue:pending", id, source, toolName, command, sessionId });
    return new Promise((resolve) => {
      const finish = (decision, how, by) => {
        if (item.settled) return;
        item.settled = true;
        item.status = decision === "allow" ? "allowed" : "denied";
        item.how = how;
        item.by = by || (how === "timeout" ? "timeout" : how === "aborted" ? "aborted" : "dispatcher");
        item.resolvedAt = (/* @__PURE__ */ new Date()).toISOString();
        clearTimeout(timer);
        try {
          signal?.removeEventListener?.("abort", onAbort);
        } catch {
        }
        pending.delete(id);
        hub.publish({
          type: "approval",
          at: item.resolvedAt,
          status: item.status,
          id,
          source,
          toolName,
          command,
          how,
          sessionId
        });
        pushTrace({ hook: "queue:settled", id, decision, how, by: item.by, toolName, sessionId });
        const { resolve: _r, ...plain } = item;
        resolvedLog.push(plain);
        if (resolvedLog.length > 50) resolvedLog.shift();
        try {
          board?.onApprovalSettled?.(plain);
        } catch (error) {
          pushTrace({ hook: "approval:notify-error", error: String(error) });
        }
        resolve({ decision, how, id });
      };
      item.resolve = finish;
      try {
        board?.onApprovalPending?.(item);
      } catch {
      }
      const onAbort = () => finish("deny", "aborted");
      const timer = setTimeout(() => finish("deny", "timeout"), timeoutMs);
      timer.unref?.();
      if (signal) {
        if (signal.aborted) onAbort();
        else signal.addEventListener("abort", onAbort, { once: true });
      }
    });
  };
  ctx.on("tools/pre-execute", async (exec, next) => {
    const sessionId = sessionIdOf(exec.agent);
    const cmd = commandOf(exec);
    if (board?.isEndedByPlugin?.(sessionId) && exec.name !== "member_report") {
      pushTrace({ hook: "tools/pre-execute:stopped-member-deny", toolName: exec.name, sessionId });
      return {
        kind: "deny",
        reason: "dispatch-board: this member was stopped by the plugin (cancel/reassign); its tool calls are ignored"
      };
    }
    const pinned = board?.workers?.modeOf?.(sessionId);
    rememberExec(exec, sessionId, { args: exec.arguments, cwd: pinned?.cwd });
    if (pinned) {
      const denied = checkToolCall({
        mode: pinned.mode,
        writeGlobs: pinned.writeGlobs,
        cwd: pinned.cwd,
        toolName: exec.name,
        args: exec.arguments
      });
      if (denied) {
        pushTrace({
          hook: "tools/pre-execute:hard-deny",
          code: denied.code,
          toolName: exec.name,
          command: cmd,
          sessionId,
          mode: pinned.mode
        });
        return {
          kind: "deny",
          reason: `dispatch-board hard check (${denied.code}, member mode ${pinned.mode}): ${denied.reason}`
        };
      }
      rememberExec(exec, sessionId, { mode: pinned.mode, args: exec.arguments, cwd: pinned.cwd });
    }
    const inner = await next();
    const policy = policyOf(sessionId);
    const risk = policy.holdRiskTools && matchesRisk(exec, { ...policy, holdRiskTools: true });
    const mode = policy.holdMode;
    pushTrace({
      hook: "tools/pre-execute:after-next",
      toolName: exec.name,
      command: cmd,
      innerKind: inner?.kind,
      risk,
      holdMode: mode,
      sessionId
    });
    if (inner?.kind === "deny" || inner?.kind === "cancel") return inner;
    if (!risk) return inner;
    if (board && sessionId && !await board.isOwnedSessionAsync(sessionId)) {
      pushTrace({ hook: "tools/pre-execute:not-owned", toolName: exec.name, command: cmd, sessionId });
      return inner;
    }
    if (mode === "approval-seam") {
      return { kind: "ask", reason: `dispatch-board risk rule matched command: ${cmd || exec.name}` };
    }
    const sup = board?.superviseApproval?.({
      sessionId,
      callId: exec.callId,
      toolName: exec.name,
      command: cmd,
      args: exec.arguments,
      reason: "bypass hold"
    });
    if (sup?.allowed) return { kind: "allow" };
    const { decision, how, id } = await enqueue({
      source: "pre-execute-bypass",
      toolName: exec.name,
      command: cmd,
      reason: `bypass hold (${mode})${sup?.escalation ? `；超出调度员权限：${sup.escalation}` : ""}`,
      sessionId,
      callId: exec.callId,
      signal: exec.signal,
      timeoutMs: policy.holdTimeoutMs
    });
    if (decision === "allow") return { kind: "allow" };
    return { kind: "deny", reason: `Denied by dispatch-board (${how}, id=${id})` };
  });
  ctx.on(
    "approval/request",
    async (req, next) => {
      const sessionId = sessionIdOf(req.agent);
      const policy = (() => {
        try {
          return ctx.approval?.overrideOf?.(req.agent.session) ?? ctx.approval?.config?.policy ?? "ask";
        } catch {
          return "unknown";
        }
      })();
      pushTrace({ hook: "approval/request", toolName: req.toolName, reason: req.reason, sessionId, policy });
      if (board && sessionId && !await board.isOwnedSessionAsync(sessionId)) {
        pushTrace({ hook: "approval/request:not-owned", sessionId, toolName: req.toolName });
        return next();
      }
      const policyHold = policyOf(sessionId);
      const ex = req.callId ? execInfo.get(String(req.callId)) : null;
      const pinned = board?.workers?.modeOf?.(sessionId);
      if (pinned?.mode === "auto" && pinned.autoFallback && ex) {
        autoLog.push({
          at: (/* @__PURE__ */ new Date()).toISOString(),
          sessionId,
          toolName: req.toolName,
          command: ex.command,
          reason: req.reason
        });
        if (autoLog.length > 100) autoLog.shift();
        pushTrace({ hook: "approval/request:auto-approved", sessionId, toolName: req.toolName, command: ex.command });
        return "allowed-once";
      }
      const sup = board?.superviseApproval?.({
        sessionId,
        callId: req.callId,
        toolName: req.toolName,
        command: ex?.command,
        args: ex?.args,
        cwd: ex?.cwd,
        reason: req.reason
      });
      if (sup?.allowed) return "allowed-once";
      const { decision, how } = await enqueue({
        source: "approval-seam",
        toolName: req.toolName,
        command: ex?.command,
        reason: sup?.escalation ? `${req.reason}；超出调度员权限：${sup.escalation}` : req.reason,
        sessionId,
        callId: req.callId,
        signal: req.signal,
        timeoutMs: policyHold.holdTimeoutMs
      });
      if (decision === "allow") return "allowed-once";
      void next;
      return how === "aborted" ? "cancelled" : "rejected";
    },
    { global: true, prepend: true }
  );
  const chatSeen = /* @__PURE__ */ new Set();
  const userTextOf = (data) => {
    const c = data?.content ?? data?.message?.content ?? data?.text;
    if (typeof c === "string") return c;
    if (Array.isArray(c)) return c.map((b) => typeof b === "string" ? b : b?.text || "").join("\n");
    return "";
  };
  const earlyText = /* @__PURE__ */ new Map();
  const PENDING_TTL_MS = 12e4;
  const pendingUser = (sid) => {
    const now = Date.now();
    const live = (earlyText.get(sid) || []).filter((e) => now - e.at < PENDING_TTL_MS);
    earlyText.set(sid, live);
    return live;
  };
  const staleReplyWatch = (session, event) => {
    if (event?.type !== "assistant/message") return;
    let preset = null;
    try {
      preset = session.header?.agentPreset ?? null;
    } catch {
    }
    if (preset !== FRONT_PRESET) return;
    const sid = String(session.id);
    try {
      board.noteDispatcherReply(sid, event);
    } catch {
    }
    const pend = pendingUser(sid);
    let supersededBy = pend.length ? pend[pend.length - 1].text : null;
    let cause = "chat";
    if (!supersededBy) {
      let act = null;
      try {
        const turnNo = board.turnOfEvent(event) ?? board.openTurnNumber(session);
        act = board.staleByUserAction(sid, turnNo);
      } catch {
        act = null;
      }
      if (act) {
        supersededBy = act.summary;
        cause = "board-action";
      }
    }
    if (!supersededBy) return;
    board.markStaleReply(sid, event.seq, supersededBy, cause);
    pushTrace({
      hook: "stale-reply:marked",
      sessionId: sid,
      seq: event.seq,
      cause,
      supersededBy: supersededBy.slice(0, 60)
    });
    hub.publish({
      type: "session",
      at: (/* @__PURE__ */ new Date()).toISOString(),
      sessionId: sid,
      kind: "stale-reply",
      seq: event.seq,
      cause,
      supersededBy: supersededBy.slice(0, 200)
    });
  };
  const chatFastPath = (session, event) => {
    if (!board) return;
    const type = event?.type;
    if (type === "assistant/message") {
      staleReplyWatch(session, event);
      return;
    }
    if (type !== "user/message" && type !== "agent/inbox/spliced") return;
    let preset = null;
    try {
      preset = session.header?.agentPreset ?? null;
    } catch {
    }
    if (preset !== FRONT_PRESET) return;
    const sid = String(session.id);
    const items = [];
    if (type === "user/message") {
      const data = event.data || {};
      const src = data.source || data.message?.source;
      const text = userTextOf(data);
      board.noteNoticeLogged(sid, text);
      if (src && src.kind !== "user") return;
      const early = pendingUser(sid);
      const at = early.findIndex((e) => e.text === text);
      if (at >= 0) {
        early.splice(at, 1);
        board.noteUserClaimed(sid, text);
        return;
      }
      items.push({ text, early: false });
    } else {
      const data = event.data || {};
      if (data.target && data.target !== "next-turn") return;
      for (const m of data.inserted || []) {
        const src = m?.source;
        if (m?.role && m.role !== "user" || src && src.kind !== "user") continue;
        const text = userTextOf(m);
        if (text) items.push({ text, early: true });
      }
    }
    for (const item of items) {
      const text = item.text;
      const key = `${sid}:${item.early ? "q" : "m"}:${event.seq ?? text}`;
      if (chatSeen.has(key)) continue;
      chatSeen.add(key);
      if (chatSeen.size > 500) chatSeen.delete(chatSeen.values().next().value);
      const boardText = /^\s*(\[dispatch-[a-z]+\]|【用户最新指令)/.test(text);
      if (item.early && !boardText) {
        const l = pendingUser(sid);
        l.push({ text, at: Date.now() });
        earlyText.set(sid, l.slice(-20));
      }
      pushTrace({ hook: "chat-fastpath:seen", sessionId: sid, text: text.slice(0, 80), early: item.early });
      let stale = false;
      try {
        stale = item.early ? board.hasOpenTurnFor(sid) : board.hasOpenTurnBefore(sid, event.seq);
      } catch {
        stale = false;
      }
      if (!boardText) board.noteUserMessage(sid, text, event.seq, { claimed: !item.early });
      board.handleChatCommand(sid, text).then((out) => {
        if (out?.handled) {
          earlyText.set(
            sid,
            pendingUser(sid).filter((e) => e.text !== text)
          );
          pushTrace({ hook: "chat-fastpath:handled", sessionId: sid, ok: out.result?.ok, text: text.slice(0, 80) });
          return;
        }
        if (config.interruptStaleTurn && !boardText && stale && board.isInterruptIntent(text)) {
          earlyText.set(
            sid,
            pendingUser(sid).filter((e) => e.text !== text)
          );
          board.interruptForUserMessage(sid, text).then(
            (r) => pushTrace({
              hook: "chat-fastpath:interrupted-stale-turn",
              sessionId: sid,
              delivered: r?.delivered,
              interrupted: r?.interrupted,
              text: text.slice(0, 80)
            })
          ).catch((error) => pushTrace({ hook: "chat-fastpath:interrupt-failed", error: String(error) }));
        }
      }).catch((error) => pushTrace({ hook: "chat-fastpath:error", error: String(error) }));
    }
  };
  const milestoneThrottle = /* @__PURE__ */ new Map();
  const THROTTLE_MS = 1600;
  const milestoneFromEvent = (session, event) => {
    if (!board || !store) return;
    const sessionId = String(session.id);
    let giveUpNote = "";
    if (event?.type === "turn/end") {
      let front = false;
      try {
        front = session.header?.agentPreset === FRONT_PRESET;
      } catch {
      }
      const r = board.onTurnEnd(sessionId, event, { front });
      if (r.action === "retry") return;
      if (r.action === "give-up") giveUpNote = r.note;
    }
    const task = store.findByWorker(sessionId);
    if (!task) return;
    if (board.isEndedByPlugin(sessionId)) {
      if (event?.type === "turn/end")
        pushTrace({ hook: "milestone:suppressed-plugin-ended", sessionId, taskId: task.id });
      return;
    }
    const type = event?.type;
    let kind;
    let text;
    if (type === "turn/start") {
      kind = "started";
      text = "worker 已开工";
    } else if (type === "turn/end") {
      const reason = event?.data?.reason;
      const rk = reason && typeof reason === "object" ? reason.kind : reason;
      if (rk === "error" || rk === "failed" || rk === "aborted") {
        kind = "failed";
        text = `worker 结束（${rk}${giveUpNote ? `，${giveUpNote}` : ""}）`;
      } else {
        kind = "completed";
        text = `worker 一轮结束（${rk || "completed"}）`;
      }
    } else {
      return;
    }
    const key = `${sessionId}:${kind}`;
    const now = Date.now();
    const prev = milestoneThrottle.get(key) || 0;
    if (kind !== "approval" && kind !== "failed" && now - prev < THROTTLE_MS) return;
    milestoneThrottle.set(key, now);
    board.pushMilestone(task, text, kind).catch((error) => {
      pushTrace({ hook: "milestone:error", taskId: task.id, error: String(error) });
    });
  };
  ctx.on("session/created", (session) => {
    hub.publish({ type: "session", at: (/* @__PURE__ */ new Date()).toISOString(), sessionId: String(session.id), kind: "created" });
  });
  ctx.on("session/event", (session, event) => {
    hub.publish({
      type: "session",
      at: (/* @__PURE__ */ new Date()).toISOString(),
      sessionId: String(session.id),
      kind: "event",
      eventType: event?.type
    });
    try {
      board?.noteActivity?.(session.id, event?.type);
    } catch {
    }
    if (event?.type === "turn/end" || event?.type === "assistant/message") {
      try {
        board?.recordTokenUsage?.(String(session.id))?.catch?.(() => null);
      } catch {
      }
    }
    try {
      milestoneFromEvent(session, event);
    } catch (error) {
      pushTrace({ hook: "milestone:throw", error: String(error) });
    }
    try {
      chatFastPath(session, event);
    } catch (error) {
      pushTrace({ hook: "chat-fastpath:throw", error: String(error) });
    }
  });
  try {
    ctx.on("agent/disposed", (payload) => {
      const id = payload?.agent?.id || payload?.id;
      if (id) board?.onDispatcherUnavailable?.(String(id), "disposed");
    });
  } catch (error) {
    pushTrace({ hook: "agent/disposed:listen", error: String(error) });
  }
  const streamText = createStreamTextTracker({
    isFront: (agent) => {
      let preset = null;
      try {
        preset = agent?.session?.header?.agentPreset ?? agent?.header?.agentPreset ?? null;
      } catch {
      }
      return !preset || preset === FRONT_PRESET;
    },
    openTurn: (agent) => {
      try {
        return board?.openTurnNumber?.(agent?.session);
      } catch {
        return void 0;
      }
    }
  });
  try {
    ctx.on("agent/assistant-stream", (payload) => {
      const row = streamText.onFrame(payload);
      if (row) pushTrace(row);
    });
  } catch (error) {
    pushTrace({ hook: "assistant-stream:listen", error: String(error) });
  }
  const heartbeat = setInterval(() => hub.heartbeat(), 5e3);
  heartbeat.unref?.();
  ctx.effect(() => () => clearInterval(heartbeat), "dsh-ensemble: heartbeat");
  const monitorTimer = setInterval(
    () => {
      board?.monitorTick?.().catch((error) => pushTrace({ hook: "monitor:error", error: String(error) }));
    },
    Math.max(1e3, Number(config.monitorIntervalMs) || 15e3)
  );
  monitorTimer.unref?.();
  ctx.effect(
    () => () => {
      clearInterval(monitorTimer);
      try {
        board?.flushGraph?.();
      } catch {
      }
    },
    "dsh-ensemble: monitor"
  );
  const listApprovals = () => ({
    items: [...pending.values()].map(({ resolve: _resolve, ...rest }) => rest)
  });
  const recentApprovals = () => resolvedLog.slice();
  const decideApproval = (id, allow, how, by) => {
    const item = pending.get(id);
    if (!item || item.settled || typeof item.resolve !== "function") {
      return { ok: false, error: "not-found-or-settled", id };
    }
    const tag = how || (allow ? "http-approve" : "http-reject");
    item.resolve(allow ? "allow" : "deny", tag, by);
    return { ok: true, id, decision: allow ? "allow" : "deny", by: by || "dispatcher" };
  };
  return {
    pending,
    traces,
    autoLog,
    resolvedLog,
    sessionOverrides,
    pushTrace,
    policyOf,
    holdModeOf,
    listApprovals,
    recentApprovals,
    decideApproval,
    bindBoard(b, s) {
      board = b;
      store = s;
    }
  };
}
export {
  registerHostHooks
};
