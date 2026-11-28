/**
 * Persisted task table, teams, scopes, identities, and preference KV.
 * Lives under $DSH_HOME/dispatch-board (independent of DSH session sqlite).
 */
import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync, existsSync, readdirSync, unlinkSync } from 'node:fs'
import { dirname, join, extname, basename } from 'node:path'
import { normalizeScope, normalizeProject, emptyScope } from './scope.js'
import { isLifecycle, isMemberMode, normalizeGlobs, normalizeMode } from './modes.js'
import { normalizeVerifyPolicy } from './verify.js'
import { defaultAvatarFor, normalizeAvatar } from './avatars.js'

export function resolveDataDir() {
  const home = process.env.DSH_HOME || join(process.cwd(), '.dsh')
  return join(home, 'dispatch-board') // kept after the dsh-ensemble rename so existing DSH_HOME data still loads
}

function loadJson(file, fallback) {
  try {
    if (!existsSync(file)) return fallback
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return fallback
  }
}

function saveJson(file, value) {
  mkdirSync(dirname(file), { recursive: true })
  const tmp = `${file}.tmp`
  writeFileSync(tmp, JSON.stringify(value, null, 2))
  writeFileSync(file, readFileSync(tmp))
}

function unlinkQuiet(file) {
  try { if (existsSync(file)) unlinkSync(file) } catch { /* ignore */ }
}

function listJsonDir(dir) {
  let names = []
  try { names = readdirSync(dir) } catch { return [] }
  return names.filter((n) => extname(n).toLowerCase() === '.json').map((n) => join(dir, n))
}

async function parseDeclared(file, raw) {
  const ext = extname(file).toLowerCase()
  if (ext === '.json') return JSON.parse(raw)
  if (ext === '.yml' || ext === '.yaml') {
    try {
      const yaml = await import('yaml')
      const parse = yaml.parse || yaml.default?.parse
      return parse(raw)
    } catch (error) {
      throw new Error(`YAML parse failed for ${basename(file)}: ${error}`)
    }
  }
  throw new Error(`unsupported declaration extension: ${ext}`)
}

function teamSourceOf(input, origin) {
  if (input?.source === 'file' || input?.source === 'api') return input.source
  if (origin === 'declared' || input?.origin === 'declared') return 'file'
  return 'api'
}

/**
 * Member shape. `lifecycle` is ephemeral|resident (how the session lives);
 * `mode` is the fixed approval mode readonly|write|auto. A legacy
 * `mode: ephemeral|resident` is read as the lifecycle.
 */
export function normalizeMember(m) {
  const legacyLifecycle = isLifecycle(m.mode) ? m.mode : undefined
  const lifecycle = isLifecycle(m.lifecycle) ? m.lifecycle : (legacyLifecycle || 'ephemeral')
  const verifier = m.kind === 'verifier' // a verifier member is read-only by construction (it checks, it never edits)
  return {
    role: String(m.role || '').trim(),
    preset: m.preset || 'dispatch-worker',
    model: m.model || undefined,
    provider: m.provider || undefined,
    maxConcurrent: Math.max(1, Number(m.maxConcurrent) || 1),
    lifecycle,
    mode: verifier ? 'readonly' : (isMemberMode(m.mode) ? m.mode : normalizeMode(undefined)),
    writeGlobs: verifier ? undefined : normalizeGlobs(m.writeGlobs),
    // What this member is for (shown to the dispatcher, who picks the member) and
    // the working directory it always runs in (fixed when the member is created).
    description: m.description ? String(m.description).slice(0, 400) : undefined,
    cwd: m.cwd ? normalizeProject(String(m.cwd)) : undefined,
    thinking: m.thinking ? String(m.thinking).slice(0, 40) : undefined, // reasoning-effort id; empty = model default
    kind: verifier ? 'verifier' : undefined, // verifier = checks other members' finished changes
    avatar: normalizeAvatar(m.avatar), // one of the ensemble instruments; unset = role mapping, then a stable hash over the unused ones (avatars.js)
    sessionId: m.sessionId === null ? null : (m.sessionId || undefined), // null only survives as an explicit "reset" marker for upsertTeam
  }
}

function normalizeTeam(input, { declaredFile, origin } = {}) {
  if (!input || typeof input !== 'object') return null
  const id = String(input.id || '').trim()
  if (!id) return null
  const members = (input.members || []).map(normalizeMember).filter((m) => m.role)
  for (const m of members) {
    if (!m.avatar) m.avatar = defaultAvatarFor(m, members)
  }
  const resolvedOrigin = origin || input.origin || 'api'
  const source = teamSourceOf(input, resolvedOrigin)
  return {
    id,
    name: input.name || id,
    description: input.description ? String(input.description).slice(0, 600) : undefined,
    disabledBy: input.enabled === false && input.disabledBy ? String(input.disabledBy) : undefined,
    project: normalizeProject(input.project || ''),
    members,
    enabled: input.enabled !== false,
    verify: normalizeVerifyPolicy(input.verify), // user-set: off | suggest | auto (+ role, maxRounds); unset = derived
    createdBy: input.createdBy || null,
    origin: source === 'file' ? 'declared' : (resolvedOrigin === 'declared' ? 'api' : resolvedOrigin),
    source,
    declaredFile: declaredFile || input.declaredFile || undefined,
    createdAt: input.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  }
}

const OVERLAY_FIELDS = ['name', 'description', 'project', 'members', 'enabled', 'disabledBy', 'verify']

function pickOverlay(input) {
  const out = {}
  for (const key of OVERLAY_FIELDS) {
    if (input[key] !== undefined) out[key] = input[key]
  }
  return out
}

export function createStore(dataDir = resolveDataDir()) {
  mkdirSync(dataDir, { recursive: true })
  const tasksFile = join(dataDir, 'tasks.json')
  const prefsFile = join(dataDir, 'preferences.json')
  const teamsFile = join(dataDir, 'teams.json')
  const scopesFile = join(dataDir, 'scopes.json')
  const conventionsFile = join(dataDir, 'conventions.json')
  const dispatchersFile = join(dataDir, 'dispatchers.json')
  const declaredDir = join(dataDir, 'declared', 'teams')
  const overlayDir = join(dataDir, 'overlays', 'teams')
  const blockedDir = join(dataDir, 'blocked', 'teams')
  const workspacesDir = join(dataDir, 'workspaces')
  mkdirSync(workspacesDir, { recursive: true })
  mkdirSync(declaredDir, { recursive: true })
  mkdirSync(overlayDir, { recursive: true })
  mkdirSync(blockedDir, { recursive: true })

  const loadedPrefs = loadJson(prefsFile, { items: {} })
  if (!loadedPrefs.items) loadedPrefs.items = {}
  if (!loadedPrefs.byDispatcher) loadedPrefs.byDispatcher = {}

  const loadedDispatchers = loadJson(dispatchersFile, { items: {}, bindings: {} })
  if (!loadedDispatchers.items) loadedDispatchers.items = {}
  if (!loadedDispatchers.bindings) loadedDispatchers.bindings = {}

  const state = {
    tasks: loadJson(tasksFile, { items: [] }),
    prefs: loadedPrefs,
    teams: loadJson(teamsFile, { items: [] }),
    scopes: loadJson(scopesFile, { items: {} }),
    conventions: loadJson(conventionsFile, { items: {} }),
    dispatchers: loadedDispatchers,
    declared: {},
    overlays: {},
    blocked: {},
    unavailable: {},
  }

  const persistTasks = () => saveJson(tasksFile, state.tasks)
  const persistPrefs = () => saveJson(prefsFile, state.prefs)
  const persistTeams = () => saveJson(teamsFile, {
    items: state.teams.items.filter((t) => t.origin !== 'declared' && t.source !== 'file'),
  })
  const auditFile = join(dataDir, 'audit.json')
  const audit = loadJson(auditFile, { items: [] })
  const persistAudit = () => saveJson(auditFile, audit)
  const permPrefsFile = join(dataDir, 'permission-prefs.json')
  const permPrefs = loadJson(permPrefsFile, { silent: {} })
  const draftsFile = join(dataDir, 'team-drafts.json')
  const drafts = loadJson(draftsFile, { items: [] })
  const persistDrafts = () => saveJson(draftsFile, drafts)
  const persistScopes = () => saveJson(scopesFile, state.scopes)
  const persistConventions = () => saveJson(conventionsFile, state.conventions)
  const persistDispatchers = () => saveJson(dispatchersFile, {
    items: state.dispatchers.items,
    bindings: state.dispatchers.bindings,
  })

  function overlayPath(id) { return join(overlayDir, `${id}.json`) }
  function blockedPath(id) { return join(blockedDir, `${id}.json`) }

  function loadSidecarDir(dir) {
    const out = {}
    for (const file of listJsonDir(dir)) {
      const doc = loadJson(file, null)
      const id = doc?.id || basename(file, '.json')
      if (id) out[id] = { ...doc, id, file }
    }
    return out
  }

  function viewTeam(base) {
    if (!base || !base.id) return base
    const id = base.id
    const isFile = base.source === 'file' || base.origin === 'declared'
    let team = {
      ...base,
      source: isFile ? 'file' : (base.source || 'api'),
      origin: isFile ? 'declared' : (base.origin || 'api'),
    }
    const overlay = isFile ? state.overlays[id] : null
    if (overlay) {
      const membersIn = overlay.members || team.members
      const prevSessions = Object.fromEntries((team.members || []).filter((m) => m.sessionId).map((m) => [m.role, m.sessionId]))
      const members = (membersIn || []).map((m) => ({
        ...normalizeMember(m),
        sessionId: m.sessionId === null ? undefined : (m.sessionId || prevSessions[m.role] || undefined), // null = explicit reset
      }))
      team = {
        ...team,
        ...pickOverlay(overlay),
        members,
        id,
        source: 'file',
        origin: 'declared',
        declaredFile: team.declaredFile,
        overlay: true,
        overlayFile: overlay.file || overlayPath(id),
        createdAt: team.createdAt,
        createdBy: team.createdBy,
      }
    }
    const mask = isFile ? state.blocked[id] : null
    if (mask) {
      team = {
        ...team,
        enabled: false,
        blocked: true,
        blockedAt: mask.blockedAt,
        blockedReason: mask.reason || 'deleted-via-api',
        blockedMessage: mask.message,
        blockedFile: mask.file || blockedPath(id),
      }
    }
    return team
  }

  function pruneMasks(declaredIds) {
    const live = new Set(declaredIds)
    for (const [id, mask] of Object.entries(state.blocked)) {
      if (live.has(id)) continue
      unlinkQuiet(mask.file || blockedPath(id))
      delete state.blocked[id]
    }
  }

  async function reloadDeclared() {
    const next = {}
    let names = []
    try { names = readdirSync(declaredDir) } catch { names = [] }
    for (const name of names) {
      const ext = extname(name).toLowerCase()
      if (!['.json', '.yml', '.yaml'].includes(ext)) continue
      const file = join(declaredDir, name)
      try {
        const raw = readFileSync(file, 'utf8')
        const parsed = await parseDeclared(file, raw)
        const docs = Array.isArray(parsed) ? parsed : [parsed]
        for (const doc of docs) {
          const team = normalizeTeam(doc, { declaredFile: file, origin: 'declared' })
          if (team) next[team.id] = team
        }
      } catch (error) {
        next[`__error_${name}`] = { error: String(error), file }
      }
    }
    state.declared = next
    state.overlays = loadSidecarDir(overlayDir)
    state.blocked = loadSidecarDir(blockedDir)
    pruneMasks(Object.keys(next).filter((id) => next[id]?.id))
    return next
  }

  function allTeams() {
    const map = new Map()
    for (const t of state.teams.items) map.set(t.id, viewTeam(t))
    for (const [id, t] of Object.entries(state.declared)) {
      if (t && t.id) map.set(id, viewTeam(t))
    }
    return [...map.values()]
  }

  function nowIso() { return new Date().toISOString() }

  function migrateLegacyScopes() {
    state.scopes.items = state.scopes.items || {}
    state.dispatchers.items = state.dispatchers.items || {}
    state.dispatchers.bindings = state.dispatchers.bindings || {}
    let changed = 0
    for (const key of Object.keys(state.scopes.items)) {
      if (state.dispatchers.items[key]) continue
      state.dispatchers.items[key] = {
        id: key,
        sessionId: key,
        implicit: true,
        migratedFrom: key,
        createdAt: nowIso(),
        updatedAt: nowIso(),
      }
      if (!state.dispatchers.bindings[key]) state.dispatchers.bindings[key] = key
      changed += 1
    }
    if (changed) persistDispatchers()
    return { migrated: changed }
  }

  migrateLegacyScopes()

  const api = {
    _scopeLock: Promise.resolve(),
    dataDir,
    workspacesDir,
    declaredDir,
    overlayDir,
    blockedDir,
    reloadDeclared,
    migrateLegacyScopes,
    listTasks() {
      return state.tasks.items.slice()
    },
    getTask(id) {
      return state.tasks.items.find((t) => t.id === id) || null
    },
    findByWorker(sessionId) {
      const sid = String(sessionId)
      // a resident member's session is reused by successive tasks: the live (running) one owns its events and reports,
      // otherwise the most recently touched one
      const hits = state.tasks.items.filter((t) => t.workerSessionId === sid || t.executionId === sid)
      if (hits.length <= 1) return hits[0] || null
      const live = hits.filter((t) => ['running', 'queued', 'needs-takeover'].includes(t.status))
      const pool = live.length ? live : hits
      return pool.slice().sort((a, b) => String(b.startedAt || b.updatedAt || '').localeCompare(String(a.startedAt || a.updatedAt || '')))[0]
    },
    findBySession(sessionId) {
      const sid = String(sessionId)
      return state.tasks.items.find((t) => t.workerSessionId === sid || t.executionId === sid || t.sourceSessionId === sid || t.parentSessionId === sid) || null
    },
    upsertTask(task) {
      const i = state.tasks.items.findIndex((t) => t.id === task.id)
      const next = { ...task, updatedAt: nowIso() }
      if (i >= 0) state.tasks.items[i] = next
      else state.tasks.items.push(next)
      persistTasks()
      return next
    },
    remember(key, value, note, dispatcherId) {
      const entry = {
        value,
        note: note || undefined,
        updatedAt: nowIso(),
      }
      if (dispatcherId) {
        state.prefs.byDispatcher = state.prefs.byDispatcher || {}
        state.prefs.byDispatcher[dispatcherId] = state.prefs.byDispatcher[dispatcherId] || {}
        state.prefs.byDispatcher[dispatcherId][key] = entry
      } else {
        state.prefs.items[key] = entry
      }
      persistPrefs()
      return entry
    },
    preferences(dispatcherId) {
      const global = { ...(state.prefs.items || {}) }
      if (!dispatcherId) return global
      return { ...global, ...((state.prefs.byDispatcher || {})[dispatcherId] || {}) }
    },
    getConvention(project) {
      if (!project) return state.conventions.items['*']?.text || null
      return state.conventions.items[String(project)]?.text || state.conventions.items['*']?.text || null
    },
    setConvention(project, text, note) {
      const key = String(project || '*')
      state.conventions.items[key] = {
        text: String(text || ''),
        note: note || undefined,
        updatedAt: nowIso(),
      }
      persistConventions()
      return state.conventions.items[key]
    },
    allConventions() {
      return { ...state.conventions.items }
    },

    listTeams() {
      return allTeams()
    },
    getTeam(id) {
      if (!id) return null
      const declared = state.declared[id]
      if (declared?.id) return viewTeam(declared)
      const apiTeam = state.teams.items.find((t) => t.id === id) || null
      return apiTeam ? viewTeam(apiTeam) : null
    },
    declaredFileContent(id) {
      const team = state.declared[id]
      const file = team?.declaredFile
      if (!file || !existsSync(file)) return null
      return readFileSync(file, 'utf8')
    },
    upsertTeam(input) {
      const existing = this.getTeam(input.id)
      const isFile = existing && (existing.source === 'file' || existing.origin === 'declared' || input.origin === 'declared' || input.source === 'file')
      if (isFile && existing) {
        const overlay = {
          id: existing.id,
          ...state.overlays[existing.id],
          ...pickOverlay({ ...existing, ...input }),
          updatedAt: nowIso(),
        }
        saveJson(overlayPath(existing.id), overlay)
        state.overlays[existing.id] = { ...overlay, file: overlayPath(existing.id) }
        return this.getTeam(existing.id)
      }
      const team = normalizeTeam(input, { origin: input.origin || 'api' })
      if (!team) throw new Error('invalid team: id is required')
      if (team.origin === 'declared' || team.source === 'file') {
        state.declared[team.id] = team
        return this.getTeam(team.id)
      }
      const i = state.teams.items.findIndex((t) => t.id === team.id)
      if (i >= 0) {
        const prev = state.teams.items[i]
        const prevSessions = Object.fromEntries((prev.members || []).filter((m) => m.sessionId).map((m) => [m.role, m.sessionId]))
        const members = (team.members || []).map((m) => ({
          ...normalizeMember(m),
          sessionId: m.sessionId === null ? undefined : (m.sessionId || prevSessions[m.role] || undefined), // null = explicit reset
        }))
        state.teams.items[i] = { ...prev, ...team, source: 'api', members, createdAt: prev.createdAt }
      } else state.teams.items.push({ ...team, members: (team.members || []).map((m) => ({ ...m, sessionId: m.sessionId || undefined })), source: 'api' })
      persistTeams()
      return this.getTeam(team.id)
    },
    // Board audit trail of dispatcher actions that act-then-notify (tier 2).
    addAudit(entry) {
      const row = { id: `audit-${randomUUID().slice(0, 8)}`, at: nowIso(), reported: false, ...entry }
      audit.items.push(row)
      if (audit.items.length > 500) audit.items.splice(0, audit.items.length - 500)
      persistAudit()
      return row
    },
    listAudit() { return audit.items.slice() },
    markAuditReported(ids) {
      let n = 0
      for (const row of audit.items) if (ids.includes(row.id) && !row.reported) { row.reported = true; n++ }
      if (n) persistAudit()
      return n
    },
    // User-set relaxations (default strict). Only the user routes write these.
    permissionPrefs() { return JSON.parse(JSON.stringify(permPrefs)) },
    setPermissionPrefs(silent) {
      permPrefs.silent = { ...(permPrefs.silent || {}), ...silent }
      saveJson(permPrefsFile, permPrefs)
      return this.permissionPrefs()
    },
    // Pending requests/drafts: dispatcher-proposed tier-3 items waiting for the user's confirm. Never the changes themselves.
    listDrafts() { return drafts.items.slice() },
    getDraft(id) { return drafts.items.find((d) => d.id === id) || null },
    putDraft(draft) {
      const i = drafts.items.findIndex((d) => d.id === draft.id)
      if (i >= 0) drafts.items[i] = draft; else drafts.items.push(draft)
      persistDrafts()
      return draft
    },
    removeDraft(id) {
      const i = drafts.items.findIndex((d) => d.id === id)
      if (i < 0) return null
      const [gone] = drafts.items.splice(i, 1)
      persistDrafts()
      return gone
    },
    blockTeam(id, { reason = 'deleted-via-api', message } = {}) {
      const team = this.getTeam(id)
      if (!team || (team.source !== 'file' && team.origin !== 'declared')) return null
      const mask = {
        id,
        blockedAt: nowIso(),
        reason,
        declaredFile: team.declaredFile,
        message: message || `团队 ${id} 由文件声明，已写入屏蔽并停用。请编辑或删除声明文件后才会真正移除。`,
      }
      saveJson(blockedPath(id), mask)
      state.blocked[id] = { ...mask, file: blockedPath(id) }
      return this.getTeam(id)
    },
    blockedPath,
    overlayPath,
    deleteTeam(id) {
      const existing = this.getTeam(id)
      if (existing && (existing.source === 'file' || existing.origin === 'declared')) {
        return { blocked: true, team: this.blockTeam(id) }
      }
      const before = state.teams.items.length
      state.teams.items = state.teams.items.filter((t) => t.id !== id)
      delete state.declared[id]
      persistTeams()
      for (const actor of Object.keys(state.scopes.items || {})) {
        const scope = normalizeScope(state.scopes.items[actor])
        scope.teams = scope.teams.filter((t) => t !== id)
        state.scopes.items[actor] = scope
      }
      persistScopes()
      return { deleted: before !== state.teams.items.length }
    },

    getScope(actor) {
      if (!actor) return emptyScope()
      const id = this.resolveDispatcher(actor)
      return normalizeScope(state.scopes.items?.[id] || state.scopes.items?.[actor])
    },
    allScopes() {
      const out = {}
      for (const [actor, scope] of Object.entries(state.scopes.items || {})) {
        out[actor] = normalizeScope(scope)
      }
      return out
    },
    setScope(actor, scope) {
      if (!actor) throw new Error('actor (dispatcher id) is required')
      const id = this.resolveDispatcher(actor) || String(actor)
      state.scopes.items = state.scopes.items || {}
      state.scopes.items[id] = normalizeScope(scope)
      persistScopes()
      return this.getScope(id)
    },
    patchScope(actor, { add, remove }) {
      const cur = this.getScope(actor)
      const next = {
        teams: cur.teams.slice(),
        projects: cur.projects.slice(),
        sessions: cur.sessions.slice(),
      }
      const apply = (list, values, project) => {
        for (const v of values || []) {
          const item = project ? normalizeProject(v) : String(v)
          if (!item) continue
          const i = list.indexOf(item)
          if (i >= 0) list.splice(i, 1)
        }
      }
      if (add) {
        next.teams.push(...(add.teams || []))
        next.projects.push(...(add.projects || []).map(normalizeProject))
        next.sessions.push(...(add.sessions || []))
      }
      if (remove) {
        apply(next.teams, remove.teams, false)
        apply(next.projects, remove.projects, true)
        apply(next.sessions, remove.sessions, false)
      }
      return this.setScope(actor, next)
    },

    getDispatcher(id) {
      if (!id) return null
      return state.dispatchers.items[String(id)] || null
    },
    listDispatchers() {
      return Object.values(state.dispatchers.items || {})
    },
    bindingOf(sessionId) {
      if (!sessionId) return null
      const id = state.dispatchers.bindings[String(sessionId)]
      if (!id) return null
      return { sessionId: String(sessionId), dispatcherId: id, dispatcher: state.dispatchers.items[id] || null }
    },
    sessionOf(dispatcherId) {
      const d = this.getDispatcher(dispatcherId)
      return d?.sessionId || null
    },
    resolveDispatcher(actor) {
      if (!actor) return ''
      const a = String(actor)
      if (state.dispatchers.items[a]) return a
      if (state.dispatchers.bindings[a]) return state.dispatchers.bindings[a]
      return a
    },
    ensureDispatcher(actor, { sessionId } = {}) {
      const a = String(actor || '')
      if (!a) return ''
      const existing = this.resolveDispatcher(a)
      if (state.dispatchers.items[existing]) {
        const d = state.dispatchers.items[existing]
        if (sessionId && !d.sessionId) {
          d.sessionId = String(sessionId)
          state.dispatchers.bindings[String(sessionId)] = d.id
          d.updatedAt = nowIso()
          persistDispatchers()
        }
        return d.id
      }
      const sid = sessionId ? String(sessionId) : a
      state.dispatchers.items[a] = {
        id: a,
        sessionId: sid,
        implicit: true,
        createdAt: nowIso(),
        updatedAt: nowIso(),
      }
      state.dispatchers.bindings[sid] = a
      persistDispatchers()
      return a
    },
    bindSession(sessionId, dispatcherId, { implicit = false } = {}) {
      const sid = String(sessionId)
      const id = String(dispatcherId)
      const prevBinding = this.bindingOf(sid)
      const prevId = prevBinding?.dispatcherId
      if (prevId && prevId !== id && prevId === sid) {
        const prevScope = normalizeScope(state.scopes.items?.[prevId])
        const curScope = normalizeScope(state.scopes.items?.[id])
        state.scopes.items[id] = normalizeScope({
          teams: [...curScope.teams, ...prevScope.teams],
          projects: [...curScope.projects, ...prevScope.projects],
          sessions: [...curScope.sessions, ...prevScope.sessions],
        })
        delete state.scopes.items[prevId]
        persistScopes()
        const prevPrefs = (state.prefs.byDispatcher || {})[prevId]
        if (prevPrefs) {
          state.prefs.byDispatcher[id] = { ...(state.prefs.byDispatcher[id] || {}), ...prevPrefs }
          delete state.prefs.byDispatcher[prevId]
          persistPrefs()
        }
        delete state.dispatchers.items[prevId]
        delete state.dispatchers.bindings[sid]
      }
      const current = this.getDispatcher(id) || {
        id,
        createdAt: nowIso(),
      }
      current.id = id
      current.sessionId = sid
      current.implicit = implicit || current.implicit || false
      current.updatedAt = nowIso()
      state.dispatchers.items[id] = current
      for (const [s, d] of Object.entries(state.dispatchers.bindings)) {
        if (d === id && s !== sid) delete state.dispatchers.bindings[s]
      }
      state.dispatchers.bindings[sid] = id
      delete state.unavailable[sid]
      persistDispatchers()
      return { dispatcherId: id, sessionId: sid, dispatcher: current }
    },
    importLegacyScope(sessionId, scope) {
      const sid = String(sessionId)
      state.scopes.items = state.scopes.items || {}
      state.scopes.items[sid] = normalizeScope(scope)
      persistScopes()
      if (state.dispatchers.items[sid]) delete state.dispatchers.items[sid]
      if (state.dispatchers.bindings[sid]) delete state.dispatchers.bindings[sid]
      persistDispatchers()
      return this.migrateLegacyScopes()
    },
    markUnavailable(sessionId, reason = 'offline') {
      if (!sessionId) return
      state.unavailable[String(sessionId)] = { at: nowIso(), reason }
    },
    clearUnavailable(sessionId) {
      if (sessionId) delete state.unavailable[String(sessionId)]
    },
    isUnavailable(sessionId) {
      return !!(sessionId && state.unavailable[String(sessionId)])
    },
    isDispatcherSession(sessionId) {
      if (!sessionId) return false
      const sid = String(sessionId)
      if (state.dispatchers.bindings[sid]) return true
      if (state.dispatchers.items[sid]) return true
      for (const d of Object.values(state.dispatchers.items || {})) {
        if (d.sessionId === sid) return true
      }
      return false
    },

    normalizeTeam,
    withScopeLock(fn) {
      const result = api._scopeLock.then(() => fn())
      api._scopeLock = result.then(() => undefined, () => undefined)
      return result
    },
  }
  return api
}
