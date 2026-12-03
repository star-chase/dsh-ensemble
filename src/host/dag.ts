/**
 * Pure DAG task-graph & artifact-handoff engine (zero I/O, zero runtime deps).
 * Supports `dependsOn: [taskId]`, cycle detection, topological wave computation,
 * dependency readiness / failure propagation, and upstream -> downstream handoff blocks.
 */

export interface HandoffArtifact {
  taskId: string
  stepKey: string | null
  stage: string | null
  role: string | null
  goal: string
  summary: string
  changedFiles: string[]
  filesChanged: Array<{ path: string; why?: string }>
  tests?: string
  notes?: string
  verdict?: string
  worktreeBranch?: string
}

export interface WorkflowStepInput {
  key: string
  goal: string
  prompt?: string
  team?: string
  teamId?: string
  role?: string
  mode?: string
  stage?: string
  dependsOn?: string[] | string
  brief?: any
  verifyWith?: string
  verifyTeam?: string
  verify?: boolean
  worktree?: boolean
  provider?: string
  model?: string
  workerPreset?: string
}

const MAX_DEPS = 20
const MAX_WORKFLOW_STEPS = 24

function clip(v: unknown, n: number): string {
  const s = String(v ?? '')
    .replace(/\s+/g, ' ')
    .trim()
  return s.length > n ? `${s.slice(0, n - 1)}…` : s
}

export function normalizeDependsOn(
  raw: unknown,
): { ok: true; dependsOn: string[]; error?: string } | { ok: false; dependsOn?: string[]; error: string } {
  if (raw === undefined || raw === null || raw === '') return { ok: true, dependsOn: [] }
  const arr = typeof raw === 'string' ? [raw] : Array.isArray(raw) ? raw : null
  if (!arr) return { ok: false, error: 'dependsOn must be a taskId string or array of taskIds' }
  const seen = new Set<string>()
  const out: string[] = []
  for (const item of arr) {
    const id = String(item ?? '').trim()
    if (!id) continue
    if (!seen.has(id)) {
      seen.add(id)
      out.push(id)
    }
  }
  if (out.length > MAX_DEPS) {
    return { ok: false, error: `dependsOn supports at most ${MAX_DEPS} upstream tasks` }
  }
  return { ok: true, dependsOn: out }
}

/** Detect whether adding `taskId -> dependsOn` would introduce a cycle in the task graph. */
export function detectCycle(
  taskId: string,
  dependsOn: string[],
  tasksById: Map<string, any>,
): { hasCycle: boolean; cycle?: string[] } {
  if (dependsOn.includes(taskId)) return { hasCycle: true, cycle: [taskId, taskId] }
  const visited = new Set<string>()
  const stack: string[] = []
  const dfs = (cur: string): string[] | null => {
    if (cur === taskId) return [...stack, cur]
    if (visited.has(cur)) return null
    visited.add(cur)
    stack.push(cur)
    const node = tasksById.get(cur)
    const deps: string[] = Array.isArray(node?.dependsOn) ? node.dependsOn : []
    for (const next of deps) {
      const hit = dfs(next)
      if (hit) return hit
    }
    stack.pop()
    return null
  }
  for (const dep of dependsOn) {
    const hit = dfs(dep)
    if (hit) return { hasCycle: true, cycle: [taskId, ...hit] }
  }
  return { hasCycle: false }
}

/**
 * Validate a batch workflow spec (`steps[]`), verify it is a strict DAG,
 * and return steps sorted in topological execution order with computed `wave` indices.
 */
export function validateWorkflowSpec(
  rawSteps: unknown,
  existingIds: Set<string> = new Set(),
):
  | {
      ok: true
      steps: Array<WorkflowStepInput & { key: string; dependsOn: string[]; wave: number }>
    }
  | { ok: false; code: string; error: string } {
  if (!Array.isArray(rawSteps) || rawSteps.length === 0) {
    return { ok: false, code: 'bad-workflow', error: 'steps must be a non-empty array' }
  }
  if (rawSteps.length > MAX_WORKFLOW_STEPS) {
    return {
      ok: false,
      code: 'bad-workflow',
      error: `workflow supports at most ${MAX_WORKFLOW_STEPS} steps`,
    }
  }

  const byKey = new Map<string, WorkflowStepInput & { key: string; dependsOn: string[] }>()
  for (let i = 0; i < rawSteps.length; i += 1) {
    const s: any = rawSteps[i]
    if (!s || typeof s !== 'object') {
      return { ok: false, code: 'bad-workflow', error: `step #${i + 1} must be an object` }
    }
    const key = String(s.key || '').trim()
    if (!key) return { ok: false, code: 'bad-workflow', error: `step #${i + 1} requires a non-empty key` }
    if (byKey.has(key)) return { ok: false, code: 'bad-workflow', error: `duplicate step key: ${key}` }
    const goal = String(s.goal || '').trim()
    if (!goal) return { ok: false, code: 'bad-workflow', error: `step "${key}" requires a non-empty goal` }
    const norm = normalizeDependsOn(s.dependsOn)
    if (!norm.ok) return { ok: false, code: 'bad-workflow', error: `step "${key}": ${norm.error}` }
    byKey.set(key, { ...s, key, goal, dependsOn: norm.dependsOn })
  }

  for (const step of byKey.values()) {
    for (const dep of step.dependsOn) {
      if (dep === step.key) {
        return { ok: false, code: 'dep-cycle', error: `step "${step.key}" cannot depend on itself` }
      }
      if (!byKey.has(dep) && !existingIds.has(dep)) {
        return {
          ok: false,
          code: 'unknown-dep',
          error: `step "${step.key}" depends on unknown step/task "${dep}"`,
        }
      }
    }
  }

  // Kahn's algorithm for cycle detection + exact wave assignment
  const inDegree = new Map<string, number>()
  const children = new Map<string, string[]>()
  const waveOf = new Map<string, number>()
  for (const step of byKey.values()) {
    const internalDeps = step.dependsOn.filter((d) => byKey.has(d))
    inDegree.set(step.key, internalDeps.length)
    waveOf.set(step.key, 0)
    for (const d of internalDeps) {
      const list = children.get(d) || []
      list.push(step.key)
      children.set(d, list)
    }
  }

  const queue: string[] = []
  for (const [k, deg] of inDegree.entries()) {
    if (deg === 0) queue.push(k)
  }

  const ordered: Array<WorkflowStepInput & { key: string; dependsOn: string[]; wave: number }> = []
  while (queue.length > 0) {
    const k = queue.shift() as string
    const step = byKey.get(k)!
    const w = waveOf.get(k) || 0
    ordered.push({ ...step, wave: w })
    for (const child of children.get(k) || []) {
      waveOf.set(child, Math.max(waveOf.get(child) || 0, w + 1))
      const nextDeg = (inDegree.get(child) || 1) - 1
      inDegree.set(child, nextDeg)
      if (nextDeg === 0) queue.push(child)
    }
  }

  if (ordered.length !== byKey.size) {
    const stuck = [...byKey.keys()].filter((k) => (inDegree.get(k) || 0) > 0)
    return {
      ok: false,
      code: 'dep-cycle',
      error: `workflow contains a dependency cycle involving: ${stuck.join(', ')}`,
    }
  }

  return { ok: true, steps: ordered }
}

/**
 * Determine whether an upstream task is ready for downstream handoff, still pending, or failed.
 * An upstream task undergoing auto-verification stays `pending` until verification passes.
 */
export function depStateOf(task: any): 'ready' | 'pending' | 'failed' {
  if (!task) return 'failed'
  if (['failed', 'cancelled', 'superseded'].includes(task.status)) return 'failed'
  if (task.status !== 'succeeded') return 'pending'
  const vs = task.verification?.status
  if (vs === 'verifying' || vs === 'fixing') return 'pending'
  if (vs === 'failed' || vs === 'error') return 'failed'
  return 'ready'
}

export function evaluateDependencies(
  dependsOn: string[] | undefined,
  tasksById: Map<string, any>,
): {
  state: 'ready' | 'waiting' | 'failed'
  pending: string[]
  failed: Array<{ taskId: string; status: string; role?: string; goal?: string; reason?: string }>
  ready: any[]
} {
  const deps = Array.isArray(dependsOn) ? dependsOn : []
  if (!deps.length) return { state: 'ready', pending: [], failed: [], ready: [] }
  const pending: string[] = []
  const failed: Array<{ taskId: string; status: string; role?: string; goal?: string; reason?: string }> = []
  const ready: any[] = []
  for (const id of deps) {
    const up = tasksById.get(id)
    const st = depStateOf(up)
    if (st === 'ready') {
      ready.push(up)
    } else if (st === 'failed') {
      const reason = up
        ? up.verification?.status === 'failed'
          ? '验收未通过'
          : up.depFailure?.reason || up.lastSummary || up.status
        : '前置任务不存在'
      failed.push({
        taskId: id,
        status: up ? (up.verification?.status === 'failed' ? 'verify-failed' : up.status) : 'missing',
        role: up?.role || undefined,
        goal: up?.goal ? clip(up.goal, 80) : undefined,
        reason: clip(reason, 140),
      })
    } else {
      pending.push(id)
    }
  }
  if (failed.length) return { state: 'failed', pending, failed, ready }
  if (pending.length) return { state: 'waiting', pending, failed, ready }
  return { state: 'ready', pending, failed, ready }
}

export function extractHandoff(upstreamTask: any, changedFiles: string[] = []): HandoffArtifact {
  const rep = upstreamTask?.report || null
  const repFiles = Array.isArray(rep?.filesChanged)
    ? rep.filesChanged
        .filter((f: any) => f && (typeof f === 'string' || f.path))
        .slice(0, 15)
        .map((f: any) =>
          typeof f === 'string' ? { path: f } : { path: String(f.path), ...(f.why ? { why: clip(f.why, 120) } : {}) },
        )
    : []
  const mergedPaths = [...new Set([...(changedFiles || []), ...repFiles.map((f: any) => f.path)])].slice(0, 30)
  const summary = clip(rep?.summary || upstreamTask?.result || upstreamTask?.lastSummary || '', 500)
  return {
    taskId: String(upstreamTask?.id || ''),
    stepKey: upstreamTask?.stepKey || null,
    stage: upstreamTask?.stage || null,
    role: upstreamTask?.role || null,
    goal: clip(upstreamTask?.goal || '', 120),
    summary,
    changedFiles: mergedPaths,
    filesChanged: repFiles,
    ...(rep?.tests ? { tests: clip(rep.tests, 240) } : {}),
    ...(rep?.notes ? { notes: clip(rep.notes, 240) } : {}),
    ...(upstreamTask?.verification?.status === 'passed'
      ? { verdict: 'pass' }
      : rep?.verdict
        ? { verdict: String(rep.verdict) }
        : {}),
    ...(upstreamTask?.worktree?.status === 'active' ? { worktreeBranch: upstreamTask.worktree.branch } : {}),
  }
}

export function composeHandoffBlock(handoffs: HandoffArtifact[] | undefined): string {
  if (!Array.isArray(handoffs) || !handoffs.length) return ''
  const lines = ['【上游前置任务产物交接（请基于以下已完成成果继续工作）】']
  for (const h of handoffs) {
    const title = [
      h.stage ? `[${h.stage}]` : '',
      h.stepKey ? `${h.stepKey}` : '',
      h.taskId,
      h.role ? `@${h.role}` : '',
      h.verdict === 'pass' ? '（已验收通过）' : '',
    ]
      .filter(Boolean)
      .join(' ')
    lines.push(`- 上游任务：${title}`)
    if (h.goal) lines.push(`  目标：${h.goal}`)
    if (h.summary) lines.push(`  结论摘要：${h.summary}`)
    if (h.filesChanged?.length) {
      const detail = h.filesChanged
        .slice(0, 10)
        .map((f) => (f.why ? `${f.path}（${f.why}）` : f.path))
        .join('、')
      lines.push(`  产物文件：${detail}`)
    } else if (h.changedFiles?.length) {
      lines.push(`  改动文件：${h.changedFiles.slice(0, 15).join('、')}`)
    }
    if (h.tests) lines.push(`  已验证测试：${h.tests}`)
    if (h.notes) lines.push(`  备注：${h.notes}`)
    if (h.worktreeBranch) lines.push(`  隔离分支：${h.worktreeBranch}`)
  }
  return lines.join('\n')
}

export interface DagNodeView {
  id: string
  stepKey: string | null
  stage: string | null
  workflowId: string | null
  role: string | null
  teamId: string | null
  goal: string
  status: string
  verifyStatus: string | null
  dependsOn: string[]
  blockedBy: string[]
  wave: number
  changedFilesCount: number
  handoffsCount: number
  worktreeBranch: string | null
  sessionId: string | null
}

export interface DagEdgeView {
  from: string
  to: string
  state: 'ready' | 'pending' | 'failed'
  filesCount: number
}

export function computeDagLayout(tasks: any[]): {
  nodes: DagNodeView[]
  edges: DagEdgeView[]
  waves: DagNodeView[][]
  hasDependencies: boolean
} {
  const workTasks = (tasks || []).filter((t) => t && t.kind !== 'verify')
  const byId = new Map<string, any>(workTasks.map((t) => [t.id, t]))
  const memo = new Map<string, number>()
  const visiting = new Set<string>()

  const waveOf = (id: string): number => {
    if (memo.has(id)) return memo.get(id)!
    if (visiting.has(id)) return 0
    visiting.add(id)
    const t = byId.get(id)
    const deps: string[] = Array.isArray(t?.dependsOn) ? t.dependsOn.filter((d: string) => byId.has(d)) : []
    const w = deps.length ? Math.max(...deps.map((d) => waveOf(d) + 1)) : 0
    visiting.delete(id)
    memo.set(id, w)
    return w
  }

  const changedCount = (t: any): number => {
    const s = new Set<string>()
    for (const c of t?.changes || []) {
      for (const p of [...(c.added || []), ...(c.modified || []), ...(c.deleted || [])]) s.add(p)
    }
    for (const f of t?.report?.filesChanged || []) {
      if (f?.path || typeof f === 'string') s.add(String(f.path || f))
    }
    return s.size
  }

  const nodes: DagNodeView[] = workTasks.map((t) => {
    const deps = Array.isArray(t.dependsOn) ? t.dependsOn : []
    return {
      id: t.id,
      stepKey: t.stepKey || null,
      stage: t.stage || null,
      workflowId: t.workflowId || null,
      role: t.role || null,
      teamId: t.teamId || null,
      goal: clip(t.goal || t.id, 100),
      status: t.status || 'queued',
      verifyStatus: t.verification?.status || null,
      dependsOn: deps,
      blockedBy: Array.isArray(t.blockedBy) ? t.blockedBy : [],
      wave: waveOf(t.id),
      changedFilesCount: changedCount(t),
      handoffsCount: Array.isArray(t.handoffs) ? t.handoffs.length : 0,
      worktreeBranch: t.worktree?.branch || null,
      sessionId: t.workerSessionId || null,
    }
  })

  const edges: DagEdgeView[] = []
  for (const n of nodes) {
    for (const depId of n.dependsOn) {
      const up = byId.get(depId)
      if (!up) continue
      edges.push({
        from: depId,
        to: n.id,
        state: depStateOf(up),
        filesCount: changedCount(up),
      })
    }
  }

  const maxWave = nodes.reduce((m, n) => Math.max(m, n.wave), -1)
  const waves: DagNodeView[][] = Array.from({ length: maxWave + 1 }, () => [])
  for (const n of nodes) waves[n.wave].push(n)

  return {
    nodes,
    edges,
    waves,
    hasDependencies: edges.length > 0,
  }
}
