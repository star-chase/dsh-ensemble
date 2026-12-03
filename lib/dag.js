const MAX_DEPS = 20;
const MAX_WORKFLOW_STEPS = 24;
function clip(v, n) {
  const s = String(v ?? "").replace(/\s+/g, " ").trim();
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
}
function normalizeDependsOn(raw) {
  if (raw === void 0 || raw === null || raw === "") return { ok: true, dependsOn: [] };
  const arr = typeof raw === "string" ? [raw] : Array.isArray(raw) ? raw : null;
  if (!arr) return { ok: false, error: "dependsOn must be a taskId string or array of taskIds" };
  const seen = /* @__PURE__ */ new Set();
  const out = [];
  for (const item of arr) {
    const id = String(item ?? "").trim();
    if (!id) continue;
    if (!seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  if (out.length > MAX_DEPS) {
    return { ok: false, error: `dependsOn supports at most ${MAX_DEPS} upstream tasks` };
  }
  return { ok: true, dependsOn: out };
}
function detectCycle(taskId, dependsOn, tasksById) {
  if (dependsOn.includes(taskId)) return { hasCycle: true, cycle: [taskId, taskId] };
  const visited = /* @__PURE__ */ new Set();
  const stack = [];
  const dfs = (cur) => {
    if (cur === taskId) return [...stack, cur];
    if (visited.has(cur)) return null;
    visited.add(cur);
    stack.push(cur);
    const node = tasksById.get(cur);
    const deps = Array.isArray(node?.dependsOn) ? node.dependsOn : [];
    for (const next of deps) {
      const hit = dfs(next);
      if (hit) return hit;
    }
    stack.pop();
    return null;
  };
  for (const dep of dependsOn) {
    const hit = dfs(dep);
    if (hit) return { hasCycle: true, cycle: [taskId, ...hit] };
  }
  return { hasCycle: false };
}
function validateWorkflowSpec(rawSteps, existingIds = /* @__PURE__ */ new Set()) {
  if (!Array.isArray(rawSteps) || rawSteps.length === 0) {
    return { ok: false, code: "bad-workflow", error: "steps must be a non-empty array" };
  }
  if (rawSteps.length > MAX_WORKFLOW_STEPS) {
    return {
      ok: false,
      code: "bad-workflow",
      error: `workflow supports at most ${MAX_WORKFLOW_STEPS} steps`
    };
  }
  const byKey = /* @__PURE__ */ new Map();
  for (let i = 0; i < rawSteps.length; i += 1) {
    const s = rawSteps[i];
    if (!s || typeof s !== "object") {
      return { ok: false, code: "bad-workflow", error: `step #${i + 1} must be an object` };
    }
    const key = String(s.key || "").trim();
    if (!key) return { ok: false, code: "bad-workflow", error: `step #${i + 1} requires a non-empty key` };
    if (byKey.has(key)) return { ok: false, code: "bad-workflow", error: `duplicate step key: ${key}` };
    const goal = String(s.goal || "").trim();
    if (!goal) return { ok: false, code: "bad-workflow", error: `step "${key}" requires a non-empty goal` };
    const norm = normalizeDependsOn(s.dependsOn);
    if (!norm.ok) return { ok: false, code: "bad-workflow", error: `step "${key}": ${norm.error}` };
    byKey.set(key, { ...s, key, goal, dependsOn: norm.dependsOn });
  }
  for (const step of byKey.values()) {
    for (const dep of step.dependsOn) {
      if (dep === step.key) {
        return { ok: false, code: "dep-cycle", error: `step "${step.key}" cannot depend on itself` };
      }
      if (!byKey.has(dep) && !existingIds.has(dep)) {
        return {
          ok: false,
          code: "unknown-dep",
          error: `step "${step.key}" depends on unknown step/task "${dep}"`
        };
      }
    }
  }
  const inDegree = /* @__PURE__ */ new Map();
  const children = /* @__PURE__ */ new Map();
  const waveOf = /* @__PURE__ */ new Map();
  for (const step of byKey.values()) {
    const internalDeps = step.dependsOn.filter((d) => byKey.has(d));
    inDegree.set(step.key, internalDeps.length);
    waveOf.set(step.key, 0);
    for (const d of internalDeps) {
      const list = children.get(d) || [];
      list.push(step.key);
      children.set(d, list);
    }
  }
  const queue = [];
  for (const [k, deg] of inDegree.entries()) {
    if (deg === 0) queue.push(k);
  }
  const ordered = [];
  while (queue.length > 0) {
    const k = queue.shift();
    const step = byKey.get(k);
    const w = waveOf.get(k) || 0;
    ordered.push({ ...step, wave: w });
    for (const child of children.get(k) || []) {
      waveOf.set(child, Math.max(waveOf.get(child) || 0, w + 1));
      const nextDeg = (inDegree.get(child) || 1) - 1;
      inDegree.set(child, nextDeg);
      if (nextDeg === 0) queue.push(child);
    }
  }
  if (ordered.length !== byKey.size) {
    const stuck = [...byKey.keys()].filter((k) => (inDegree.get(k) || 0) > 0);
    return {
      ok: false,
      code: "dep-cycle",
      error: `workflow contains a dependency cycle involving: ${stuck.join(", ")}`
    };
  }
  return { ok: true, steps: ordered };
}
function depStateOf(task) {
  if (!task) return "failed";
  if (["failed", "cancelled", "superseded"].includes(task.status)) return "failed";
  if (task.status !== "succeeded") return "pending";
  const vs = task.verification?.status;
  if (vs === "verifying" || vs === "fixing") return "pending";
  if (vs === "failed" || vs === "error") return "failed";
  return "ready";
}
function evaluateDependencies(dependsOn, tasksById) {
  const deps = Array.isArray(dependsOn) ? dependsOn : [];
  if (!deps.length) return { state: "ready", pending: [], failed: [], ready: [] };
  const pending = [];
  const failed = [];
  const ready = [];
  for (const id of deps) {
    const up = tasksById.get(id);
    const st = depStateOf(up);
    if (st === "ready") {
      ready.push(up);
    } else if (st === "failed") {
      const reason = up ? up.verification?.status === "failed" ? "验收未通过" : up.depFailure?.reason || up.lastSummary || up.status : "前置任务不存在";
      failed.push({
        taskId: id,
        status: up ? up.verification?.status === "failed" ? "verify-failed" : up.status : "missing",
        role: up?.role || void 0,
        goal: up?.goal ? clip(up.goal, 80) : void 0,
        reason: clip(reason, 140)
      });
    } else {
      pending.push(id);
    }
  }
  if (failed.length) return { state: "failed", pending, failed, ready };
  if (pending.length) return { state: "waiting", pending, failed, ready };
  return { state: "ready", pending, failed, ready };
}
function extractHandoff(upstreamTask, changedFiles = []) {
  const rep = upstreamTask?.report || null;
  const repFiles = Array.isArray(rep?.filesChanged) ? rep.filesChanged.filter((f) => f && (typeof f === "string" || f.path)).slice(0, 15).map(
    (f) => typeof f === "string" ? { path: f } : { path: String(f.path), ...f.why ? { why: clip(f.why, 120) } : {} }
  ) : [];
  const mergedPaths = [.../* @__PURE__ */ new Set([...changedFiles || [], ...repFiles.map((f) => f.path)])].slice(0, 30);
  const summary = clip(rep?.summary || upstreamTask?.result || upstreamTask?.lastSummary || "", 500);
  return {
    taskId: String(upstreamTask?.id || ""),
    stepKey: upstreamTask?.stepKey || null,
    stage: upstreamTask?.stage || null,
    role: upstreamTask?.role || null,
    goal: clip(upstreamTask?.goal || "", 120),
    summary,
    changedFiles: mergedPaths,
    filesChanged: repFiles,
    ...rep?.tests ? { tests: clip(rep.tests, 240) } : {},
    ...rep?.notes ? { notes: clip(rep.notes, 240) } : {},
    ...upstreamTask?.verification?.status === "passed" ? { verdict: "pass" } : rep?.verdict ? { verdict: String(rep.verdict) } : {},
    ...upstreamTask?.worktree?.status === "active" ? { worktreeBranch: upstreamTask.worktree.branch } : {}
  };
}
function composeHandoffBlock(handoffs) {
  if (!Array.isArray(handoffs) || !handoffs.length) return "";
  const lines = ["【上游前置任务产物交接（请基于以下已完成成果继续工作）】"];
  for (const h of handoffs) {
    const title = [
      h.stage ? `[${h.stage}]` : "",
      h.stepKey ? `${h.stepKey}` : "",
      h.taskId,
      h.role ? `@${h.role}` : "",
      h.verdict === "pass" ? "（已验收通过）" : ""
    ].filter(Boolean).join(" ");
    lines.push(`- 上游任务：${title}`);
    if (h.goal) lines.push(`  目标：${h.goal}`);
    if (h.summary) lines.push(`  结论摘要：${h.summary}`);
    if (h.filesChanged?.length) {
      const detail = h.filesChanged.slice(0, 10).map((f) => f.why ? `${f.path}（${f.why}）` : f.path).join("、");
      lines.push(`  产物文件：${detail}`);
    } else if (h.changedFiles?.length) {
      lines.push(`  改动文件：${h.changedFiles.slice(0, 15).join("、")}`);
    }
    if (h.tests) lines.push(`  已验证测试：${h.tests}`);
    if (h.notes) lines.push(`  备注：${h.notes}`);
    if (h.worktreeBranch) lines.push(`  隔离分支：${h.worktreeBranch}`);
  }
  return lines.join("\n");
}
function computeDagLayout(tasks) {
  const workTasks = (tasks || []).filter((t) => t && t.kind !== "verify");
  const byId = new Map(workTasks.map((t) => [t.id, t]));
  const memo = /* @__PURE__ */ new Map();
  const visiting = /* @__PURE__ */ new Set();
  const waveOf = (id) => {
    if (memo.has(id)) return memo.get(id);
    if (visiting.has(id)) return 0;
    visiting.add(id);
    const t = byId.get(id);
    const deps = Array.isArray(t?.dependsOn) ? t.dependsOn.filter((d) => byId.has(d)) : [];
    const w = deps.length ? Math.max(...deps.map((d) => waveOf(d) + 1)) : 0;
    visiting.delete(id);
    memo.set(id, w);
    return w;
  };
  const changedCount = (t) => {
    const s = /* @__PURE__ */ new Set();
    for (const c of t?.changes || []) {
      for (const p of [...c.added || [], ...c.modified || [], ...c.deleted || []]) s.add(p);
    }
    for (const f of t?.report?.filesChanged || []) {
      if (f?.path || typeof f === "string") s.add(String(f.path || f));
    }
    return s.size;
  };
  const nodes = workTasks.map((t) => {
    const deps = Array.isArray(t.dependsOn) ? t.dependsOn : [];
    return {
      id: t.id,
      stepKey: t.stepKey || null,
      stage: t.stage || null,
      workflowId: t.workflowId || null,
      role: t.role || null,
      teamId: t.teamId || null,
      goal: clip(t.goal || t.id, 100),
      status: t.status || "queued",
      verifyStatus: t.verification?.status || null,
      dependsOn: deps,
      blockedBy: Array.isArray(t.blockedBy) ? t.blockedBy : [],
      wave: waveOf(t.id),
      changedFilesCount: changedCount(t),
      handoffsCount: Array.isArray(t.handoffs) ? t.handoffs.length : 0,
      worktreeBranch: t.worktree?.branch || null,
      sessionId: t.workerSessionId || null
    };
  });
  const edges = [];
  for (const n of nodes) {
    for (const depId of n.dependsOn) {
      const up = byId.get(depId);
      if (!up) continue;
      edges.push({
        from: depId,
        to: n.id,
        state: depStateOf(up),
        filesCount: changedCount(up)
      });
    }
  }
  const maxWave = nodes.reduce((m, n) => Math.max(m, n.wave), -1);
  const waves = Array.from({ length: maxWave + 1 }, () => []);
  for (const n of nodes) waves[n.wave].push(n);
  return {
    nodes,
    edges,
    waves,
    hasDependencies: edges.length > 0
  };
}
export {
  composeHandoffBlock,
  computeDagLayout,
  depStateOf,
  detectCycle,
  evaluateDependencies,
  extractHandoff,
  normalizeDependsOn,
  validateWorkflowSpec
};
