function createBudgetTracker({
  adapter,
  store,
  config = {},
  notify,
  trace = () => {
  },
  onTaskLimitExceeded
}) {
  const sessionUsage = /* @__PURE__ */ new Map();
  const trippedTasks = /* @__PURE__ */ new Set();
  const taskBudget = () => Math.max(0, Math.floor(Number(config.taskTokenBudget) || 0));
  const dispatcherBudget = () => Math.max(0, Math.floor(Number(config.dispatcherTokenBudget) || 0));
  function usageOfTask(task) {
    const live = task?.workerSessionId ? sessionUsage.get(String(task.workerSessionId)) : null;
    const stored = task?.tokenUsage || null;
    if (!live) return stored;
    if (!stored) return live;
    return live.totalTokens >= stored.totalTokens ? live : stored;
  }
  async function recordSessionUsage(sessionId) {
    const sid = String(sessionId || "");
    if (!sid) return { usage: null, tripped: false };
    const measured = adapter.measureTokens(sid);
    if (!measured) return { usage: null, tripped: false };
    const usage = { ...measured, updatedAt: (/* @__PURE__ */ new Date()).toISOString() };
    const task = store.findByWorker(sid);
    if (!task) {
      sessionUsage.set(sid, usage);
      return { usage, tripped: false };
    }
    const cap = taskBudget();
    const exceeded = cap > 0 && usage.totalTokens >= cap;
    const persistedUsage = exceeded ? { ...usage, exceeded: true, limit: cap } : usage;
    sessionUsage.set(sid, persistedUsage);
    if (sessionUsage.size > 1e3) {
      const oldest = sessionUsage.keys().next().value;
      if (oldest) sessionUsage.delete(oldest);
    }
    store.upsertTask({ ...task, tokenUsage: persistedUsage });
    if (exceeded && !trippedTasks.has(task.id) && ["running", "starting"].includes(task.status)) {
      trippedTasks.add(task.id);
      if (trippedTasks.size > 1e3) {
        const first = trippedTasks.values().next().value;
        if (first) trippedTasks.delete(first);
      }
      trace({
        hook: "budget:task-exceeded",
        taskId: task.id,
        sessionId: sid,
        totalTokens: usage.totalTokens,
        limit: cap
      });
      store.addAudit({
        dispatcherId: task.dispatcherId || null,
        actor: "budget-breaker",
        action: "token_budget_exceeded",
        summary: `任务 ${task.id}（${task.role || "worker"}）消耗 ${usage.totalTokens} tokens，超过单任务预算上限 ${cap}，已触发熔断取消`,
        detail: { taskId: task.id, role: task.role, sessionId: sid, totalTokens: usage.totalTokens, limit: cap },
        tier: 1,
        reported: true
      });
      notify?.({
        type: "monitor",
        kind: "budget-exceeded",
        taskId: task.id,
        dispatcherId: task.dispatcherId || null,
        teamId: task.teamId,
        totalTokens: usage.totalTokens,
        limit: cap
      });
      await onTaskLimitExceeded?.(task, persistedUsage, cap);
      return { usage: persistedUsage, tripped: true };
    }
    return { usage: persistedUsage, tripped: false };
  }
  function checkDispatcherBudget(dispatcherId) {
    const limit = dispatcherBudget();
    if (!limit || !dispatcherId) return { ok: true, used: 0, limit };
    const s = summary({ dispatcherId: String(dispatcherId) });
    if (s.totalTokens >= limit) {
      return {
        ok: false,
        used: s.totalTokens,
        limit,
        error: `当前调度员已累计消耗 ${s.totalTokens} tokens，达到预算上限 ${limit}；请先调整 dispatcherTokenBudget 或新开调度会话。`
      };
    }
    return { ok: true, used: s.totalTokens, limit };
  }
  function summary({ dispatcherId } = {}) {
    const tasks = store.listTasks().filter((t) => !dispatcherId || String(t.dispatcherId) === String(dispatcherId));
    let totalTokens = 0;
    let surfaceTokens = 0;
    const exceededTasks = [];
    const byTask = {};
    for (const t of tasks) {
      const u = usageOfTask(t);
      if (!u) continue;
      totalTokens += u.totalTokens || 0;
      surfaceTokens += u.surfaceTokens || 0;
      byTask[t.id] = u;
      if (u.exceeded) exceededTasks.push(t.id);
    }
    return {
      ok: true,
      taskTokenBudget: taskBudget(),
      dispatcherTokenBudget: dispatcherBudget(),
      totalTokens,
      surfaceTokens,
      taskCount: Object.keys(byTask).length,
      exceededTasks,
      byTask
    };
  }
  return {
    recordSessionUsage,
    checkDispatcherBudget,
    summary,
    taskBudget,
    dispatcherBudget
  };
}
export {
  createBudgetTracker
};
