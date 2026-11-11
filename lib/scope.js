/**
 * Single scope-check used by tools, HTTP, SSE, approval responders, and event
 * listeners. Default is an empty whitelist: manage nothing. A dispatcher also
 * always owns the unteamed tasks they created (dispatcherId, else sourceSessionId).
 */
import { resolve } from 'node:path'

export const NOT_IN_SCOPE = 'not-in-scope'
export const NEEDS_CONFIRM = 'needs-confirm'
export const SCOPE_CONFLICT = 'scope-conflict'

export function emptyScope() {
  return { teams: [], projects: [], sessions: [] }
}

export function normalizeProject(p) {
  if (!p || typeof p !== 'string') return ''
  try {
    return resolve(p).replace(/[/\\]+$/, '') || resolve(p)
  } catch {
    return String(p).replace(/[/\\]+$/, '')
  }
}

export function normalizeScope(raw) {
  const src = raw && typeof raw === 'object' ? raw : {}
  const uniq = (arr) => [...new Set((arr || []).map((x) => String(x).trim()).filter(Boolean))]
  return {
    teams: uniq(src.teams),
    projects: uniq((src.projects || []).map(normalizeProject).filter(Boolean)),
    sessions: uniq(src.sessions),
  }
}

export function scopeIsEmpty(scope) {
  const s = normalizeScope(scope)
  return s.teams.length === 0 && s.projects.length === 0 && s.sessions.length === 0
}

export function projectInScope(project, projects) {
  const n = normalizeProject(project)
  if (!n) return false
  return (projects || []).some((p) => {
    const base = normalizeProject(p)
    return base && (n === base || n.startsWith(`${base}/`))
  })
}

/**
 * @param {object} scope - { teams, projects, sessions } for one dispatcher
 * @param {object} subject - { teamId?, sessionId?, project?, task?, approval? }
 * @param {object} [opts]
 * @param {string} [opts.actor] - dispatcher session id (enables owner exception)
 */
export function checkScope(scope, subject = {}, opts = {}) {
  const s = normalizeScope(scope)
  const actor = opts.actor ? String(opts.actor) : ''
  const task = subject.task || null
  const approval = subject.approval || null
  const teamId = subject.teamId || task?.teamId || approval?.teamId || null
  const sessionId = subject.sessionId
    || task?.workerSessionId
    || approval?.sessionId
    || null
  const project = subject.project || task?.cwd || task?.project || approval?.cwd || approval?.project || null

  // Owner exception: unteamed tasks created by this dispatcher identity
  // (dispatcherId, else the creating session). Teamed tasks follow the team
  // whitelist so a scope_remove can fully release them.
  if (actor && task && !task.teamId) {
    if (task.dispatcherId && String(task.dispatcherId) === actor) return true
    if (task.sourceSessionId && String(task.sourceSessionId) === actor) return true
    if (Array.isArray(opts.boundSessions) && task.sourceSessionId && opts.boundSessions.map(String).includes(String(task.sourceSessionId))) return true
  }

  if (teamId && s.teams.includes(String(teamId))) return true
  if (sessionId && s.sessions.includes(String(sessionId))) return true
  if (project && projectInScope(project, s.projects)) return true
  return false
}

export function denyScope(extra = {}) {
  return { ok: false, error: NOT_IN_SCOPE, code: NOT_IN_SCOPE, ...extra }
}

export function denyConfirm(extra = {}) {
  return { ok: false, error: NEEDS_CONFIRM, code: NEEDS_CONFIRM, ...extra }
}

/**
 * Whether any dispatcher should intercept approvals / pre-execute holds for a
 * subject. Owned tasks and anything on any dispatcher's whitelist qualify.
 */
export function isManagedByAny(scopes, subject, opts = {}) {
  const task = subject?.task
  if (task && !task.teamId && (task.dispatcherId || task.sourceSessionId)) return true
  for (const [actor, scope] of Object.entries(scopes || {})) {
    if (checkScope(scope, subject, { actor, ...opts })) return true
  }
  return false
}

export function subjectFromTask(task) {
  if (!task) return {}
  return {
    task,
    teamId: task.teamId || null,
    sessionId: task.workerSessionId || null,
    project: task.cwd || task.project || null,
  }
}

export function subjectFromApproval(item, task) {
  return {
    approval: item,
    task: task || null,
    teamId: task?.teamId || item?.teamId || null,
    sessionId: item?.sessionId || null,
    project: task?.cwd || item?.cwd || null,
  }
}

export function subjectFromEvent(event, findTask) {
  const task = event?.task || (event?.taskId && findTask?.(event.taskId)) || null
  const sessionId = event?.sessionId || task?.workerSessionId || event?.approval?.sessionId || null
  return {
    task,
    approval: event?.approval || null,
    teamId: event?.teamId || task?.teamId || null,
    sessionId,
    project: event?.project || task?.cwd || null,
  }
}

export function denyConflict(extra = {}) {
  return { ok: false, error: SCOPE_CONFLICT, code: SCOPE_CONFLICT, ...extra }
}

/** Two-way path containment: equal, ancestor, or descendant. */
export function pathsOverlap(a, b) {
  const x = normalizeProject(a)
  const y = normalizeProject(b)
  if (!x || !y) return false
  return x === y || x.startsWith(`${y}/`) || y.startsWith(`${x}/`)
}

function implicitClaims(task, owner, world) {
  const team = task.teamId ? world.getTeam?.(task.teamId) : null
  const project = task.cwd || task.project || team?.project || null
  const claims = []
  if (task.teamId) claims.push({ kind: 'team', id: String(task.teamId), project, teamId: String(task.teamId), owner, implicit: true })
  if (task.workerSessionId) claims.push({ kind: 'session', id: String(task.workerSessionId), project, teamId: task.teamId || null, owner, implicit: true })
  if (project) claims.push({ kind: 'project', id: project, project, teamId: task.teamId || null, owner, implicit: true })
  return claims
}

function claimsOf(owner, scope, world) {
  const s = normalizeScope(scope)
  const claims = []
  for (const teamId of s.teams) {
    const team = world.getTeam?.(teamId)
    claims.push({ kind: 'team', id: String(teamId), project: team?.project || null, teamId: String(teamId), owner })
  }
  for (const project of s.projects) {
    claims.push({ kind: 'project', id: project, project, owner })
  }
  for (const sessionId of s.sessions) {
    const cwd = world.sessionCwd?.(sessionId) || null
    const task = (world.tasks || []).find((t) => t.workerSessionId === sessionId)
    claims.push({
      kind: 'session',
      id: String(sessionId),
      project: cwd || task?.cwd || null,
      teamId: task?.teamId || null,
      owner,
    })
  }
  for (const task of world.tasks || []) {
    const taskOwner = task.dispatcherId || task.sourceSessionId
    if (taskOwner && String(taskOwner) === String(owner) && !task.teamId) {
      claims.push(...implicitClaims(task, owner, world))
    }
  }
  return claims
}

function claimsOverlap(a, b) {
  if (a.kind === 'team' && b.kind === 'team' && a.id === b.id) return true
  if (a.kind === 'session' && b.kind === 'session' && a.id === b.id) return true
  if (a.kind === 'team' && b.teamId && a.id === String(b.teamId)) return true
  if (b.kind === 'team' && a.teamId && b.id === String(a.teamId)) return true
  if (a.project && b.project && pathsOverlap(a.project, b.project)) return true
  return false
}

function proposedClaims(actor, add, world) {
  const teams = add?.teams || []
  const projects = (add?.projects || []).map(normalizeProject).filter(Boolean)
  const sessions = add?.sessions || []
  const claims = []
  for (const teamId of teams) {
    const team = world.getTeam?.(String(teamId))
    claims.push({ kind: 'team', id: String(teamId), project: team?.project || null, teamId: String(teamId), owner: actor })
  }
  for (const project of projects) {
    claims.push({ kind: 'project', id: project, project, owner: actor })
  }
  for (const sessionId of sessions) {
    const cwd = world.sessionCwd?.(sessionId) || null
    const task = (world.tasks || []).find((t) => t.workerSessionId === sessionId)
    claims.push({
      kind: 'session',
      id: String(sessionId),
      project: cwd || task?.cwd || null,
      teamId: task?.teamId || null,
      owner: actor,
    })
  }
  return claims
}

function conflictReason(proposed, occupied) {
  if (proposed.kind === occupied.kind && proposed.id === occupied.id) {
    return `${proposed.kind} ${proposed.id} 已由调度员 ${occupied.owner} 纳管`
  }
  if (proposed.project && occupied.project && pathsOverlap(proposed.project, occupied.project)) {
    return `${proposed.kind} ${proposed.id} 与调度员 ${occupied.owner} 的 ${occupied.kind} ${occupied.id} 在项目路径上重叠`
  }
  return `${proposed.kind} ${proposed.id} 与调度员 ${occupied.owner} 的 ${occupied.kind} ${occupied.id} 冲突`
}

/**
 * Exclusive scopes: a team / project / session (and their path/hierarchy
 * containments) may belong to at most one dispatcher at a time.
 * Does not treat the actor's own current scope as a conflict (adding more to
 * yourself is allowed).
 */
export function findScopeConflicts(actor, add, world = {}) {
  const others = []
  for (const [owner, scope] of Object.entries(world.scopes || {})) {
    if (String(owner) === String(actor)) continue
    others.push(...claimsOf(owner, scope, world))
  }
  for (const task of world.tasks || []) {
    const owner = task.dispatcherId || task.sourceSessionId
    if (!owner || String(owner) === String(actor) || task.teamId) continue
    others.push(...implicitClaims(task, owner, world))
  }
  const proposed = proposedClaims(actor, add, world)
  const seen = new Set()
  const conflicts = []
  for (const p of proposed) {
    for (const c of others) {
      if (!claimsOverlap(p, c)) continue
      const key = `${p.kind}:${p.id}:${c.owner}:${c.kind}:${c.id}`
      if (seen.has(key)) continue
      seen.add(key)
      conflicts.push({
        kind: p.kind,
        id: p.id,
        owner: c.owner,
        reason: conflictReason(p, c),
        occupied: { kind: c.kind, id: c.id },
      })
    }
  }
  return conflicts
}
