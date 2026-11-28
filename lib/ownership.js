/**
 * Ownership check used by tools, HTTP, SSE, approval responders, and event listeners.
 *
 * Everything belongs to the dispatcher that created it: a task (and the approvals / events of its member session)
 * to `task.dispatcherId`, else `task.sourceSessionId`; a team to `team.ownerId`. A dispatcher may only see, act on
 * and approve what it owns. There is no whitelist and no takeover: nothing is handed from one dispatcher to
 * another. The user on the board (HTTP without an actor) is not limited by ownership.
 */
import { resolve } from 'node:path'

export const NOT_OWNER = 'not-owner'

export function normalizeProject(p) {
  if (!p || typeof p !== 'string') return ''
  try {
    return resolve(p).replace(/[/\\]+$/, '') || resolve(p)
  } catch {
    return String(p).replace(/[/\\]+$/, '')
  }
}

/** Two-way path containment: equal, ancestor, or descendant. */
export function pathsOverlap(a, b) {
  const x = normalizeProject(a)
  const y = normalizeProject(b)
  if (!x || !y) return false
  return x === y || x.startsWith(`${y}/`) || y.startsWith(`${x}/`)
}

/** The identity (dispatcher id, else creating session id) that owns a task. */
export function ownerOfTask(task, team) {
  if (!task) return ''
  const own = task.dispatcherId || task.sourceSessionId || (task.teamId && team?.ownerId) || ''
  return own ? String(own) : ''
}

/**
 * @param {string} actor - the acting dispatcher's identity id
 * @param {object} subject - { task?, approval?, team?, teamId?, sessionId? }
 * @param {object} [opts]
 * @param {string[]} [opts.boundSessions] - sessions currently bound to the actor's identity
 * @param {(id: string) => object|null} [opts.getTeam]
 */
export function checkOwner(actor, subject = {}, opts = {}) {
  const me = actor ? String(actor) : ''
  if (!me) return false
  const bound = (opts.boundSessions || []).map(String)
  const mine = (v) => !!v && (String(v) === me || bound.includes(String(v)))
  const task = subject.task || null
  const teamId = subject.teamId || task?.teamId || subject.approval?.teamId || null
  const team = subject.team || (teamId && opts.getTeam ? opts.getTeam(teamId) : null)
  if (task) {
    const owner = task.dispatcherId || task.sourceSessionId
    if (owner) return mine(owner)
    return !!team?.ownerId && mine(team.ownerId)
  }
  if (team) return !!team.ownerId && mine(team.ownerId)
  // no task, no team: only the dispatcher's own sessions
  return mine(subject.sessionId)
}

export function denyOwner(extra = {}) {
  return { ok: false, error: NOT_OWNER, code: NOT_OWNER, message: '这不属于你：只有创建它的调度员能查看、操作和批准。', ...extra }
}

/**
 * Whether any dispatcher owns a subject (so the plugin should intercept approvals / pre-execute holds for it).
 */
export function isOwnedByAny(subject, opts = {}) {
  const task = subject?.task
  if (task && (task.dispatcherId || task.sourceSessionId)) return true
  const teamId = subject?.teamId || task?.teamId || null
  const team = subject?.team || (teamId && opts.getTeam ? opts.getTeam(teamId) : null)
  return !!team?.ownerId
}

export function subjectFromTask(task) {
  if (!task) return {}
  return { task, teamId: task.teamId || null, sessionId: task.workerSessionId || null, project: task.cwd || task.project || null }
}

export function subjectFromApproval(item, task) {
  return { approval: item, task: task || null, teamId: task?.teamId || item?.teamId || null, sessionId: item?.sessionId || null, project: task?.cwd || item?.cwd || null }
}

export function subjectFromEvent(event, findTask) {
  const task = event?.task || (event?.taskId && findTask?.(event.taskId)) || null
  const sessionId = event?.sessionId || task?.workerSessionId || event?.approval?.sessionId || null
  return { task, approval: event?.approval || null, teamId: event?.teamId || task?.teamId || null, sessionId, project: event?.project || task?.cwd || null }
}
