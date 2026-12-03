import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { defaultAvatarFor } from "../avatars.js";
import { createDshAdapter } from "../dsh-adapter.js";
import { buildGraph, createInteractionLog } from "../graph.js";
import { buildMemoryText } from "../memory.js";
import { DEFAULT_MODE, isMemberMode } from "../modes.js";
import {
  checkOwner,
  isOwnedByAny,
  normalizeProject,
  subjectFromEvent,
  subjectFromTask
} from "../ownership.js";
import { effectivePolicy, isVerifierMember } from "../verify.js";
import { createWorkerRegistry, resolveMemberMode } from "../workers.js";
const FRONT_PRESET = "dispatch-front";
const WORKER_PRESET = "dispatch-worker";
const MOCK_PROVIDER = "dispatch-mock";
const FRONT_MODEL = "dispatch-front-cheap";
const WORKER_MODEL = "dispatch-worker-strong";
const denyConfirm = (extra = {}) => ({
  ok: false,
  error: "needs-confirm",
  code: "needs-confirm",
  ...extra
});
function requestId() {
  return `dispatch-${randomUUID()}`;
}
function confirmed(value) {
  return value === true || value === "true" || value === "yes";
}
function memberOf(team, role) {
  if (!team) return null;
  return (team.members || []).find((m) => m.role === role) || null;
}
const short = (v, n = 40) => {
  const t = String(v || "").replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n)}…` : t;
};
async function selectModelSafe(ctx, sessionId, provider, model) {
  if (!provider || !model) return { ok: false, skipped: true };
  try {
    const selected = await ctx.sessionController.selectModel?.({ sessionId, provider, model });
    return { ok: true, selected };
  } catch (error) {
    return { ok: false, error: String(error) };
  }
}
async function sessionSummary(ctx, sessionId) {
  try {
    const listed = await ctx.sessionController.list({}, new AbortController().signal);
    return (listed.items || []).find((s) => s.sessionId === sessionId) || null;
  } catch {
    return null;
  }
}
async function sessionCwd(ctx, sessionId) {
  const item = await sessionSummary(ctx, sessionId);
  return item?.cwd || item?.workingDirectory || item?.projections?.values?.cwd || null;
}
function recentEvents(ctx, sessionId, limit = 8) {
  const agent = ctx.agents.get(sessionId);
  const session = agent?.session;
  if (!session) return [];
  const out = [];
  const end = Number(session.seq || 0);
  for (let seq = Math.max(0, end - 40); seq < end; seq += 1) {
    const ev = session.eventAt(seq);
    if (!ev) continue;
    out.push({ type: ev.type, data: ev.data });
  }
  return out.slice(-limit);
}
function createBoardCore({
  ctx,
  store,
  approvals,
  notify,
  defaults,
  config = {},
  trace = () => {
  }
}) {
  const adapter = createDshAdapter(ctx);
  const workerModel = defaults?.workerModel || { provider: MOCK_PROVIDER, model: WORKER_MODEL };
  const workers = createWorkerRegistry({ ctx, adapter, store, defaults });
  const memberNode = (teamId, role) => `m:${teamId || "-"}/${role || "-"}`;
  const graphLog = createInteractionLog({
    file: join(store.dataDir, "interactions.json"),
    db: store.db,
    max: Number(config.graphMaxRows ?? 5e3),
    onRecord: (row) => notify?.({
      type: "graph",
      row,
      dispatcherId: row.dispatcherId,
      teamId: row.teamId,
      taskId: row.taskId || void 0
    })
  });
  const recordInteraction = (row) => {
    try {
      return graphLog.record(row);
    } catch {
      return null;
    }
  };
  const taskEdge = (task, from, to, kind, label) => recordInteraction({
    from,
    to,
    kind,
    label,
    taskId: task?.id,
    teamId: task?.teamId,
    dispatcherId: task?.dispatcherId || null
  });
  const identityOf = (actor, { ensure = false, sessionId } = {}) => {
    if (!actor) return "";
    if (ensure) return store.ensureDispatcher(String(actor), { sessionId: sessionId || String(actor) });
    return store.resolveDispatcher(String(actor));
  };
  const boundSessionsOf = (dispatcherId) => {
    const sid = store.sessionOf(dispatcherId);
    const binding = store.bindingOf(dispatcherId);
    const extra = store.listDispatchers().filter((d) => d.id === dispatcherId).map((d) => d.sessionId).filter(Boolean);
    return [...new Set([sid, binding?.sessionId, ...extra].filter(Boolean))];
  };
  const allows = (actor, subject) => {
    const id = identityOf(actor);
    return checkOwner(id, subject, { boundSessions: boundSessionsOf(id), getTeam: (tid) => store.getTeam(tid) });
  };
  const taskSubject = (task) => subjectFromTask(task);
  async function resolveSessionSubject(sessionId) {
    const task = store.findByWorker(sessionId) || store.findBySession(sessionId);
    const cwd = task?.cwd || await sessionCwd(ctx, sessionId);
    return { task, sessionId, teamId: task?.teamId || null, project: cwd };
  }
  function isOwnedSession(sessionId, extra = {}) {
    const task = store.findByWorker(sessionId) || store.findBySession(sessionId);
    const subject = {
      task,
      sessionId,
      teamId: task?.teamId || extra.teamId || null,
      project: extra.project || task?.cwd || extra.cwd || null
    };
    return isOwnedByAny(subject, { getTeam: (tid) => store.getTeam(tid) });
  }
  function runningCount(teamId, role) {
    return store.listTasks().filter(
      (t) => t.teamId === teamId && t.role === role && (t.status === "running" || t.status === "starting") && !t.needsTakeover
    ).length;
  }
  function runningGlobal() {
    return store.listTasks().filter((t) => (t.status === "running" || t.status === "starting") && !t.needsTakeover).length;
  }
  function atCapacitySync({ team, role, member }) {
    if (!team || !role) return { hit: false };
    const cap = member?.maxConcurrent || 1;
    if (runningCount(team.id, role) >= cap) {
      return { hit: true, reason: `queued (${role} at maxConcurrent=${cap})`, kind: "role" };
    }
    const globalCap = workers.globalLimit?.();
    if (globalCap) {
      const used = runningGlobal();
      if (used >= globalCap) {
        return { hit: true, reason: `queued (global maxConcurrent=${globalCap})`, kind: "global", used, cap: globalCap };
      }
    }
    return { hit: false };
  }
  const memberMode = (team, member) => resolveMemberMode(member, { team });
  function bindResidentSession(team, role, sessionId) {
    if (!team || !role || !sessionId) return;
    const members = (team.members || []).map(
      (m) => m.role === role ? { ...m, sessionId, lifecycle: m.lifecycle || "resident" } : m
    );
    store.upsertTeam({ ...team, members, id: team.id });
  }
  function memoryFor(task, team) {
    return buildMemoryText(store, {
      project: task?.cwd || team?.project,
      teamId: task?.teamId || team?.id || null,
      excludeTaskId: task?.id,
      dispatcherId: task?.dispatcherId || null
    });
  }
  function handleOf(task) {
    if (!task) return null;
    return {
      backend: task.backend || task.executionId && task.backend || "session",
      executionId: task.executionId || task.workerSessionId,
      sessionId: task.workerSessionId || task.executionId,
      parentSessionId: task.parentSessionId || task.sourceSessionId
    };
  }
  const ENDED_GRACE_MS = 3e4;
  const endedByPlugin = /* @__PURE__ */ new Map();
  const markEnded = (sid) => {
    if (sid && workers.isOurs(String(sid))) endedByPlugin.set(String(sid), Date.now() + ENDED_GRACE_MS);
  };
  const clearEnded = (sid) => {
    if (sid) endedByPlugin.delete(String(sid));
  };
  const isEnded = (sid) => {
    const e = endedByPlugin.get(String(sid));
    if (!e) return false;
    if (Date.now() > e) {
      endedByPlugin.delete(String(sid));
      return false;
    }
    return true;
  };
  function applyTakeoverIfNeeded(task) {
    if (!task || !["running", "queued"].includes(task.status)) return task;
    if (task.needsTakeover || task.status === "needs-takeover") return task;
    if (task.workerMode !== "ephemeral") return task;
    const parentId = task.parentSessionId || task.sourceSessionId;
    if (parentId && !workers.parentLive(parentId)) {
      return store.upsertTask({
        ...task,
        needsTakeover: true,
        status: "needs-takeover",
        lastSummary: task.lastSummary || "dispatcher unavailable; needs-takeover"
      });
    }
    return task;
  }
  function resolveWorkdir({ cwd, team, member, taskId, current, allowWorktreeCwd }) {
    if (allowWorktreeCwd) {
      const allowed = normalizeProject(String(allowWorktreeCwd));
      if (!cwd || normalizeProject(String(cwd)) === allowed) {
        return { ok: true, cwd: String(allowWorktreeCwd) };
      }
    }
    const fixed = member?.cwd || team?.project || current?.cwd || join(store.workspacesDir, taskId);
    if (cwd) {
      const requested = normalizeProject(String(cwd));
      if (requested !== normalizeProject(String(fixed))) {
        return {
          ok: false,
          code: "cwd-fixed",
          error: `工作目录由成员定义固定为 ${fixed}，调度员不能指定或更改（收到 ${requested}）；省略 cwd 即可`,
          cwd: fixed
        };
      }
    }
    return { ok: true, cwd: fixed };
  }
  function teamLoadMember(team, m) {
    const tasks = store.listTasks().filter((t) => t.teamId === team.id && t.role === m.role);
    return {
      running: tasks.filter((t) => t.status === "running" || t.status === "starting").length,
      queued: tasks.filter((t) => t.status === "queued").length
    };
  }
  function teamLoad(team) {
    const tasks = store.listTasks().filter((t) => t.teamId === team.id);
    const members = {};
    for (const m of team.members || []) {
      const mine = tasks.filter((t) => t.role === m.role);
      const running = mine.filter((t) => t.status === "running" || t.status === "starting").length;
      members[m.role] = {
        role: m.role,
        preset: m.preset,
        model: m.model,
        description: m.description || null,
        lifecycle: m.lifecycle || "ephemeral",
        mode: m.mode || DEFAULT_MODE,
        writeGlobs: m.writeGlobs || null,
        cwd: m.cwd || team.project || null,
        sessionId: m.sessionId || null,
        maxConcurrent: m.maxConcurrent,
        running,
        queued: mine.filter((t) => t.status === "queued").length,
        free: running < (m.maxConcurrent || 1)
      };
    }
    return {
      running: tasks.filter((t) => t.status === "running" || t.status === "starting").length,
      queued: tasks.filter((t) => t.status === "queued").length,
      members
    };
  }
  const modelKeyOf = (_team, m) => `${m?.provider || workerModel.provider}/${m?.model || workerModel.model}`;
  const writerModelKey = (t) => {
    const team = t?.teamId ? store.getTeam(t.teamId) : null;
    const m = team ? memberOf(team, t.role) : null;
    return `${t?.provider || m?.provider || workerModel.provider}/${t?.model || m?.model || workerModel.model}`;
  };
  function memberCard(team, m) {
    const load = teamLoadMember(team, m);
    return {
      role: m.role,
      description: m.description || null,
      mode: m.mode || DEFAULT_MODE,
      writeGlobs: m.writeGlobs || null,
      lifecycle: m.lifecycle || "ephemeral",
      cwd: m.cwd || team.project || null,
      ...m.kind ? { kind: m.kind } : {},
      model: modelKeyOf(team, m),
      maxConcurrent: m.maxConcurrent,
      running: load.running || 0,
      queued: load.queued || 0,
      free: (load.running || 0) < (m.maxConcurrent || 1)
    };
  }
  function rosterFor(actor, { teamId } = {}) {
    const out = [];
    for (const team of store.listTeams()) {
      if (team.enabled === false) continue;
      if (teamId && team.id !== teamId) continue;
      if (actor && !allows(actor, { teamId: team.id, project: team.project })) continue;
      const vp = effectivePolicy(team);
      out.push({
        teamId: team.id,
        name: team.name,
        project: team.project || null,
        ...vp.policy !== "off" ? { verify: { policy: vp.policy, maxRounds: vp.maxRounds, ...vp.role ? { role: vp.role } : {} } } : {},
        members: (team.members || []).map((m) => memberCard(team, m))
      });
    }
    return out;
  }
  function pickMember({ actor, team, role, wantMode }) {
    if (!role) {
      return {
        ok: false,
        code: "role-required",
        error: "请明确指定 role（由你根据成员职责选择，插件不会代选）",
        roster: rosterFor(actor, { teamId: team.id })
      };
    }
    const member = memberOf(team, role);
    if (!member) {
      return {
        ok: false,
        code: "unknown-role",
        error: `团队 ${team.id} 没有角色 ${role}`,
        roster: rosterFor(actor, { teamId: team.id })
      };
    }
    if (wantMode !== void 0 && wantMode !== null && wantMode !== "") {
      if (!isMemberMode(wantMode)) return { ok: false, error: "mode must be one of readonly|write|auto" };
      if (member.mode !== wantMode) {
        return {
          ok: false,
          code: "mode-mismatch",
          error: `成员 ${member.role} 的模式是 ${member.mode}，不是要求的 ${wantMode}；请选择模式匹配的成员（不会改动会话模式）`,
          roster: rosterFor(actor, { teamId: team.id })
        };
      }
    }
    return { ok: true, member };
  }
  const quietApprovals = () => Boolean(store.permissionPrefs().silent?.quiet_approvals);
  function dispatcherSessionOfTask(task) {
    const bound = task?.dispatcherId ? store.sessionOf(task.dispatcherId) : null;
    if (bound && ctx.agents?.get?.(bound)) return bound;
    return task?.sourceSessionId || task?.parentSessionId || null;
  }
  function ownedTasks(sessionId) {
    const id = identityOf(sessionId);
    return store.listTasks().filter((t) => {
      const owner = t.dispatcherId || t.sourceSessionId;
      const mine = String(owner) === String(id) || String(owner) === String(sessionId) || t.sourceSessionId === sessionId;
      return mine && allows(sessionId, taskSubject(t));
    });
  }
  function approvalLine(item) {
    const task = item.sessionId ? store.findByWorker(item.sessionId) : null;
    return `${item.id} ${item.role || task?.role || "worker"} ${item.toolName || ""}${item.command ? ` \`${short(item.command, 60)}\`` : ""}`;
  }
  const storeIsWorker = (actor) => Boolean(actor && store.findByWorker(String(actor)));
  const userOnly = (what) => ({
    ok: false,
    code: "user-only",
    error: `${what}只能由用户在看板（或 HTTP）操作；调度员只能发起请求卡（dispatch_draft_team / dispatch_request_*），等用户确认。`
  });
  function changedFilesOf(task) {
    const set = /* @__PURE__ */ new Set();
    for (const c of task?.changes || []) {
      for (const p of [...c.added || [], ...c.modified || [], ...c.deleted || []]) set.add(p);
    }
    return [...set];
  }
  function lastBriefCheck(task) {
    return [...task?.changes || []].reverse().find((c) => c.briefCheck)?.briefCheck || null;
  }
  function noteDispatcherReply(sessionId, event) {
    const d = event?.data || {};
    const c = d.content ?? d.message?.content ?? d.text;
    const text = typeof c === "string" ? c : Array.isArray(c) ? c.map((b) => b?.type === "text" || typeof b?.text === "string" ? b.text || "" : "").join("") : "";
    if (!String(text).trim()) return null;
    return recordInteraction({
      from: "dispatcher",
      to: "user",
      kind: "reply",
      dispatcherId: identityOf(sessionId) || String(sessionId),
      label: "回复"
    });
  }
  function graphView({ actor, since, limit } = {}) {
    const did = actor ? identityOf(actor) || String(actor) : null;
    const rows = graphLog.list({ dispatcherId: did || void 0, since, limit });
    const memberInfo = (teamId, role) => {
      const team = teamId ? store.getTeam(teamId) : null;
      const m = team ? memberOf(team, role) : null;
      if (!m) return {};
      return {
        verifier: isVerifierMember(m),
        mode: m.mode,
        model: modelKeyOf(team, m),
        avatar: defaultAvatarFor(m, team.members)
      };
    };
    return { ok: true, dispatcherId: did, rows, graph: buildGraph(rows, { memberInfo }), kinds: void 0 };
  }
  function eventVisibleTo(actor, event) {
    if (!actor) return false;
    if (event?.type === "heartbeat") return true;
    const actorId = String(identityOf(actor) || actor);
    if ((event?.type === "graph" || event?.type === "monitor" || event?.type === "team") && event.dispatcherId) {
      if (actorId === String(event.dispatcherId)) return true;
      if (!event.taskId && !event.task && !event.row?.taskId && !event.teamId) return false;
    }
    const findTask = (id) => store.getTask(id);
    const subject = subjectFromEvent(event, findTask);
    if (event?.actor && (String(event.actor) === String(actor) || identityOf(event.actor) === identityOf(actor)) && (event.type === "identity" || event.type === "team")) {
      return true;
    }
    return allows(actor, subject);
  }
  return {
    ctx,
    adapter,
    store,
    approvals,
    notify,
    config,
    trace,
    workerModel,
    workers,
    graphLog,
    memberNode,
    recordInteraction,
    taskEdge,
    identityOf,
    boundSessionsOf,
    allows,
    taskSubject,
    resolveSessionSubject,
    isOwnedSession,
    runningCount,
    runningGlobal,
    atCapacitySync,
    atCapacity: async (opts) => atCapacitySync(opts),
    memberMode,
    bindResidentSession,
    memoryFor,
    handleOf,
    markEnded,
    clearEnded,
    isEnded,
    resolveWorkdir,
    teamLoadMember,
    teamLoad,
    memberCard,
    rosterFor,
    pickMember,
    applyTakeoverIfNeeded,
    quietApprovals,
    dispatcherSessionOfTask,
    ownedTasks,
    approvalLine,
    storeIsWorker,
    userOnly,
    modelKeyOf,
    writerModelKey,
    changedFilesOf,
    lastBriefCheck,
    noteDispatcherReply,
    graphView,
    eventVisibleTo
  };
}
export {
  FRONT_MODEL,
  FRONT_PRESET,
  MOCK_PROVIDER,
  WORKER_MODEL,
  WORKER_PRESET,
  confirmed,
  createBoardCore,
  denyConfirm,
  memberOf,
  recentEvents,
  requestId,
  selectModelSafe,
  sessionCwd,
  sessionSummary,
  short
};
