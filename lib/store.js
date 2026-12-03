import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, join } from "node:path";
import { defaultAvatarFor, normalizeAvatar } from "./avatars.js";
import { getMeta, openBoardDb, runTransaction, setMeta } from "./db.js";
import { isLifecycle, isMemberMode, normalizeGlobs, normalizeMode } from "./modes.js";
import { normalizeProject } from "./ownership.js";
import { normalizeVerifyPolicy } from "./verify.js";
const SAFE_STORAGE_ID = /^[a-zA-Z0-9_\u4e00-\u9fa5][a-zA-Z0-9._\u4e00-\u9fa5-]{0,79}$/;
const GLOBAL_SCOPE = "__global__";
function isSafeStorageId(id) {
  const s = String(id ?? "").trim();
  if (!s || s.includes("..") || s.includes("/") || s.includes("\\") || s.includes("\0")) return false;
  return SAFE_STORAGE_ID.test(s);
}
function resolveDataDir() {
  const home = process.env.DSH_HOME || join(process.cwd(), ".dsh");
  return join(home, "dispatch-board");
}
function unlinkQuiet(file) {
  try {
    if (existsSync(file)) unlinkSync(file);
  } catch {
  }
}
function loadJson(file, fallback) {
  if (!existsSync(file)) return fallback;
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    try {
      const backup = `${file}.corrupt.${Date.now()}`;
      renameSync(file, backup);
      console.error(`[dsh-ensemble] corrupt JSON backed up: ${file} -> ${backup}: ${error}`);
    } catch {
      console.error(`[dsh-ensemble] failed to parse JSON ${file}: ${error}`);
    }
    return fallback;
  }
}
function saveJson(file, value) {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`;
  const data = JSON.stringify(value, null, 2);
  writeFileSync(tmp, data);
  try {
    renameSync(tmp, file);
  } catch {
    try {
      writeFileSync(file, data);
    } finally {
      unlinkQuiet(tmp);
    }
  }
}
function listJsonDir(dir) {
  let names = [];
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  return names.filter((n) => extname(n).toLowerCase() === ".json").map((n) => join(dir, n));
}
async function parseDeclared(file, raw) {
  const ext = extname(file).toLowerCase();
  if (ext === ".json") return JSON.parse(raw);
  if (ext === ".yml" || ext === ".yaml") {
    try {
      const yaml = await import("yaml");
      const parse = yaml.parse || yaml.default?.parse;
      return parse(raw);
    } catch (error) {
      throw new Error(`YAML parse failed for ${basename(file)}: ${error}`);
    }
  }
  throw new Error(`unsupported declaration extension: ${ext}`);
}
function teamSourceOf(input, origin) {
  if (input?.source === "file" || input?.source === "api") return input.source;
  if (origin === "declared" || input?.origin === "declared") return "file";
  return "api";
}
function normalizeMember(m) {
  const legacyLifecycle = isLifecycle(m.mode) ? m.mode : void 0;
  const lifecycle = isLifecycle(m.lifecycle) ? m.lifecycle : legacyLifecycle || "ephemeral";
  const verifier = m.kind === "verifier";
  return {
    role: String(m.role || "").trim(),
    preset: m.preset || "dispatch-worker",
    model: m.model || void 0,
    provider: m.provider || void 0,
    maxConcurrent: Math.max(1, Number(m.maxConcurrent) || 1),
    lifecycle,
    mode: verifier ? "readonly" : isMemberMode(m.mode) ? m.mode : normalizeMode(void 0),
    writeGlobs: verifier ? void 0 : normalizeGlobs(m.writeGlobs),
    description: m.description ? String(m.description).slice(0, 400) : void 0,
    cwd: m.cwd ? normalizeProject(String(m.cwd)) : void 0,
    thinking: m.thinking ? String(m.thinking).slice(0, 40) : void 0,
    kind: verifier ? "verifier" : void 0,
    avatar: normalizeAvatar(m.avatar),
    sessionId: m.sessionId === null ? null : m.sessionId || void 0
  };
}
function normalizeTeam(input, { declaredFile, origin } = {}) {
  if (!input || typeof input !== "object") return null;
  const id = String(input.id || "").trim();
  if (!id || !isSafeStorageId(id)) return null;
  const members = (input.members || []).map(normalizeMember).filter((m) => m.role);
  for (const m of members) {
    if (!m.avatar) m.avatar = defaultAvatarFor(m, members);
  }
  const resolvedOrigin = origin || input.origin || "api";
  const source = teamSourceOf(input, resolvedOrigin);
  return {
    id,
    name: input.name || id,
    description: input.description ? String(input.description).slice(0, 600) : void 0,
    disabledBy: input.enabled === false && input.disabledBy ? String(input.disabledBy) : void 0,
    project: normalizeProject(input.project || ""),
    members,
    enabled: input.enabled !== false,
    verify: normalizeVerifyPolicy(input.verify),
    ...input.worktreeIsolation ? { worktreeIsolation: true } : {},
    createdBy: input.createdBy || null,
    ...input.ownerId ? { ownerId: String(input.ownerId) } : {},
    origin: source === "file" ? "declared" : resolvedOrigin === "declared" ? "api" : resolvedOrigin,
    source,
    declaredFile: declaredFile || input.declaredFile || void 0,
    createdAt: input.createdAt || (/* @__PURE__ */ new Date()).toISOString(),
    updatedAt: (/* @__PURE__ */ new Date()).toISOString()
  };
}
const OVERLAY_FIELDS = [
  "name",
  "description",
  "project",
  "members",
  "enabled",
  "disabledBy",
  "verify",
  "worktreeIsolation",
  "ownerId"
];
function pickOverlay(input) {
  const out = {};
  for (const key of OVERLAY_FIELDS) {
    if (input[key] !== void 0) out[key] = input[key];
  }
  return out;
}
function parseRow(row) {
  if (!row || typeof row.data !== "string") return null;
  try {
    return JSON.parse(row.data);
  } catch {
    return null;
  }
}
function createStore(dataDir = resolveDataDir()) {
  mkdirSync(dataDir, { recursive: true });
  const declaredDir = join(dataDir, "declared", "teams");
  const overlayDir = join(dataDir, "overlays", "teams");
  const blockedDir = join(dataDir, "blocked", "teams");
  const workspacesDir = join(dataDir, "workspaces");
  mkdirSync(workspacesDir, { recursive: true });
  mkdirSync(declaredDir, { recursive: true });
  mkdirSync(overlayDir, { recursive: true });
  mkdirSync(blockedDir, { recursive: true });
  const dbPath = join(dataDir, "board.db");
  const db = openBoardDb(dbPath);
  const state = {
    declared: {},
    overlays: {},
    blocked: {},
    unavailable: {}
  };
  const stmtUpsertTask = db.prepare(`
    INSERT INTO tasks (
      id, dispatcher_id, team_id, role, status,
      worker_session_id, execution_id, source_session_id, parent_session_id,
      created_at, updated_at, data
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      dispatcher_id = excluded.dispatcher_id,
      team_id = excluded.team_id,
      role = excluded.role,
      status = excluded.status,
      worker_session_id = excluded.worker_session_id,
      execution_id = excluded.execution_id,
      source_session_id = excluded.source_session_id,
      parent_session_id = excluded.parent_session_id,
      created_at = excluded.created_at,
      updated_at = excluded.updated_at,
      data = excluded.data
  `);
  const stmtListTasks = db.prepare("SELECT data FROM tasks ORDER BY rowid ASC");
  const stmtGetTask = db.prepare("SELECT data FROM tasks WHERE id = ?");
  const stmtFindByWorker = db.prepare("SELECT data FROM tasks WHERE worker_session_id = ? OR execution_id = ?");
  const stmtFindBySession = db.prepare(
    "SELECT data FROM tasks WHERE worker_session_id = ? OR execution_id = ? OR source_session_id = ? OR parent_session_id = ? LIMIT 1"
  );
  const stmtUpsertTeam = db.prepare(`
    INSERT INTO teams (id, owner_id, updated_at, data) VALUES (?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      owner_id = excluded.owner_id,
      updated_at = excluded.updated_at,
      data = excluded.data
  `);
  const stmtListTeams = db.prepare("SELECT data FROM teams ORDER BY rowid ASC");
  const stmtGetTeam = db.prepare("SELECT data FROM teams WHERE id = ?");
  const stmtDeleteTeam = db.prepare("DELETE FROM teams WHERE id = ?");
  const stmtUpsertPref = db.prepare(`
    INSERT INTO preferences (scope, key, updated_at, data) VALUES (?, ?, ?, ?)
    ON CONFLICT(scope, key) DO UPDATE SET updated_at = excluded.updated_at, data = excluded.data
  `);
  const stmtListPrefs = db.prepare("SELECT key, data FROM preferences WHERE scope = ?");
  const stmtDeletePrefsScope = db.prepare("DELETE FROM preferences WHERE scope = ?");
  const stmtUpsertConv = db.prepare(`
    INSERT INTO conventions (scope, project, updated_at, data) VALUES (?, ?, ?, ?)
    ON CONFLICT(scope, project) DO UPDATE SET updated_at = excluded.updated_at, data = excluded.data
  `);
  const stmtGetConv = db.prepare("SELECT data FROM conventions WHERE scope = ? AND project = ?");
  const stmtListConvs = db.prepare("SELECT project, data FROM conventions WHERE scope = ?");
  const stmtUpsertDispatcher = db.prepare(`
    INSERT INTO dispatchers (id, session_id, updated_at, data) VALUES (?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET session_id = excluded.session_id, updated_at = excluded.updated_at, data = excluded.data
  `);
  const stmtGetDispatcher = db.prepare("SELECT data FROM dispatchers WHERE id = ?");
  const stmtListDispatchers = db.prepare("SELECT data FROM dispatchers ORDER BY rowid ASC");
  const stmtDeleteDispatcher = db.prepare("DELETE FROM dispatchers WHERE id = ?");
  const stmtUpsertBinding = db.prepare(`
    INSERT INTO dispatcher_bindings (session_id, dispatcher_id) VALUES (?, ?)
    ON CONFLICT(session_id) DO UPDATE SET dispatcher_id = excluded.dispatcher_id
  `);
  const stmtGetBinding = db.prepare("SELECT dispatcher_id FROM dispatcher_bindings WHERE session_id = ?");
  const stmtDeleteBinding = db.prepare("DELETE FROM dispatcher_bindings WHERE session_id = ?");
  const stmtDeleteOtherBindings = db.prepare(
    "DELETE FROM dispatcher_bindings WHERE dispatcher_id = ? AND session_id != ?"
  );
  const stmtHasDispatcherBySession = db.prepare("SELECT 1 FROM dispatchers WHERE session_id = ? LIMIT 1");
  const stmtInsertAudit = db.prepare(
    "INSERT OR IGNORE INTO audit (id, dispatcher_id, reported, at, data) VALUES (?, ?, ?, ?, ?)"
  );
  const stmtPruneAudit = db.prepare(
    "DELETE FROM audit WHERE seq <= (SELECT seq FROM audit ORDER BY seq DESC LIMIT 1 OFFSET 499)"
  );
  const stmtListAudit = db.prepare("SELECT data FROM audit ORDER BY seq ASC");
  const stmtGetAuditById = db.prepare("SELECT id, reported, data FROM audit WHERE id = ?");
  const stmtUpdateAuditReported = db.prepare("UPDATE audit SET reported = 1, data = ? WHERE id = ?");
  const stmtUpsertPermPref = db.prepare(`
    INSERT INTO permission_prefs (key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `);
  const stmtGetPermPref = db.prepare("SELECT value FROM permission_prefs WHERE key = ?");
  const stmtUpsertDraft = db.prepare(`
    INSERT INTO drafts (id, dispatcher_id, status, data) VALUES (?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET dispatcher_id = excluded.dispatcher_id, status = excluded.status, data = excluded.data
  `);
  const stmtListDrafts = db.prepare("SELECT data FROM drafts ORDER BY rowid ASC");
  const stmtGetDraft = db.prepare("SELECT data FROM drafts WHERE id = ?");
  const stmtDeleteDraft = db.prepare("DELETE FROM drafts WHERE id = ?");
  function nowIso() {
    return (/* @__PURE__ */ new Date()).toISOString();
  }
  function writeTaskRow(task) {
    stmtUpsertTask.run(
      task.id,
      task.dispatcherId || null,
      task.teamId || null,
      task.role || null,
      task.status || null,
      task.workerSessionId || null,
      task.executionId || null,
      task.sourceSessionId || null,
      task.parentSessionId || null,
      task.createdAt || null,
      task.updatedAt || null,
      JSON.stringify(task)
    );
  }
  function writeTeamRow(team) {
    stmtUpsertTeam.run(team.id, team.ownerId || null, team.updatedAt || null, JSON.stringify(team));
  }
  function writeDispatcherRow(d) {
    stmtUpsertDispatcher.run(d.id, d.sessionId || null, d.updatedAt || null, JSON.stringify(d));
  }
  function assertSafeId(id, label = "id") {
    const s = String(id ?? "").trim();
    if (!isSafeStorageId(s)) throw new Error(`invalid ${label}: ${String(id)}`);
    return s;
  }
  function overlayPath(id) {
    return join(overlayDir, `${assertSafeId(id, "team id")}.json`);
  }
  function blockedPath(id) {
    return join(blockedDir, `${assertSafeId(id, "team id")}.json`);
  }
  function archiveLegacyFile(file) {
    if (!existsSync(file)) return;
    try {
      renameSync(file, `${file}.migrated`);
    } catch {
    }
  }
  function migrateLegacyJsonIfNeeded() {
    const legacyScopesFile = join(dataDir, "scopes.json");
    unlinkQuiet(legacyScopesFile);
    if (getMeta(db, "json_migrated_v1")) return;
    const legacyFiles = {
      tasks: join(dataDir, "tasks.json"),
      teams: join(dataDir, "teams.json"),
      prefs: join(dataDir, "preferences.json"),
      conventions: join(dataDir, "conventions.json"),
      dispatchers: join(dataDir, "dispatchers.json"),
      audit: join(dataDir, "audit.json"),
      permPrefs: join(dataDir, "permission-prefs.json"),
      drafts: join(dataDir, "team-drafts.json")
    };
    const tasksDoc = loadJson(legacyFiles.tasks, { items: [] });
    const teamsDoc = loadJson(legacyFiles.teams, { items: [] });
    const prefsDoc = loadJson(legacyFiles.prefs, { items: {}, byDispatcher: {} });
    const convDoc = loadJson(legacyFiles.conventions, { items: {}, byDispatcher: {} });
    const dispDoc = loadJson(legacyFiles.dispatchers, { items: {}, bindings: {} });
    const auditDoc = loadJson(legacyFiles.audit, { items: [] });
    const permDoc = loadJson(legacyFiles.permPrefs, { silent: {} });
    const draftsDoc = loadJson(legacyFiles.drafts, { items: [] });
    runTransaction(db, () => {
      for (const task of Array.isArray(tasksDoc?.items) ? tasksDoc.items : []) {
        if (task?.id) writeTaskRow(task);
      }
      for (const team of Array.isArray(teamsDoc?.items) ? teamsDoc.items : []) {
        if (!team?.id || team.origin === "declared" || team.source === "file") continue;
        const clean = { ...team };
        delete clean.scope;
        writeTeamRow(clean);
      }
      for (const [k, v] of Object.entries(prefsDoc?.items || {})) {
        stmtUpsertPref.run(GLOBAL_SCOPE, k, v?.updatedAt || null, JSON.stringify(v));
      }
      for (const [did, map] of Object.entries(prefsDoc?.byDispatcher || {})) {
        for (const [k, v] of Object.entries(map || {})) {
          stmtUpsertPref.run(did, k, v?.updatedAt || null, JSON.stringify(v));
        }
      }
      for (const [proj, v] of Object.entries(convDoc?.items || {})) {
        stmtUpsertConv.run(GLOBAL_SCOPE, proj, v?.updatedAt || null, JSON.stringify(v));
      }
      for (const [did, map] of Object.entries(convDoc?.byDispatcher || {})) {
        for (const [proj, v] of Object.entries(map || {})) {
          stmtUpsertConv.run(did, proj, v?.updatedAt || null, JSON.stringify(v));
        }
      }
      for (const d of Object.values(dispDoc?.items || {})) {
        if (!d?.id) continue;
        const clean = { ...d };
        delete clean.scope;
        writeDispatcherRow(clean);
      }
      for (const [sid, did] of Object.entries(dispDoc?.bindings || {})) {
        if (sid && did) stmtUpsertBinding.run(String(sid), String(did));
      }
      for (const row of Array.isArray(auditDoc?.items) ? auditDoc.items.slice(-500) : []) {
        if (!row?.id) continue;
        stmtInsertAudit.run(row.id, row.dispatcherId || null, row.reported ? 1 : 0, row.at || null, JSON.stringify(row));
      }
      if (permDoc && typeof permDoc === "object") {
        stmtUpsertPermPref.run("root", JSON.stringify({ silent: permDoc.silent || {} }));
      }
      for (const d of Array.isArray(draftsDoc?.items) ? draftsDoc.items : []) {
        if (!d?.id || !isSafeStorageId(d.id)) continue;
        stmtUpsertDraft.run(d.id, d.dispatcherId || null, d.status || null, JSON.stringify(d));
      }
      setMeta(db, "json_migrated_v1", nowIso());
    });
    for (const file of Object.values(legacyFiles)) {
      archiveLegacyFile(file);
    }
  }
  migrateLegacyJsonIfNeeded();
  function loadSidecarDir(dir) {
    const out = {};
    for (const file of listJsonDir(dir)) {
      const doc = loadJson(file, null);
      const id = doc?.id || basename(file, ".json");
      if (id) out[id] = { ...doc, id, file };
    }
    return out;
  }
  function viewTeam(base) {
    if (!base || !base.id) return base;
    const id = base.id;
    const isFile = base.source === "file" || base.origin === "declared";
    let team = {
      ...base,
      source: isFile ? "file" : base.source || "api",
      origin: isFile ? "declared" : base.origin || "api"
    };
    const overlay = isFile ? state.overlays[id] : null;
    if (overlay) {
      const membersIn = overlay.members || team.members;
      const prevSessions = Object.fromEntries(
        (team.members || []).filter((m) => m.sessionId).map((m) => [m.role, m.sessionId])
      );
      const members = (membersIn || []).map((m) => ({
        ...normalizeMember(m),
        sessionId: m.sessionId === null ? void 0 : m.sessionId || prevSessions[m.role] || void 0
      }));
      team = {
        ...team,
        ...pickOverlay(overlay),
        members,
        id,
        source: "file",
        origin: "declared",
        declaredFile: team.declaredFile,
        overlay: true,
        overlayFile: overlay.file || overlayPath(id),
        createdAt: team.createdAt,
        createdBy: team.createdBy
      };
    }
    const mask = isFile ? state.blocked[id] : null;
    if (mask) {
      team = {
        ...team,
        enabled: false,
        blocked: true,
        blockedAt: mask.blockedAt,
        blockedReason: mask.reason || "deleted-via-api",
        blockedMessage: mask.message,
        blockedFile: mask.file || blockedPath(id)
      };
    }
    return team;
  }
  function pruneMasks(declaredIds) {
    const live = new Set(declaredIds);
    for (const [id, mask] of Object.entries(state.blocked)) {
      if (live.has(id)) continue;
      unlinkQuiet(mask.file || blockedPath(id));
      delete state.blocked[id];
    }
  }
  async function reloadDeclared() {
    const next = {};
    let names = [];
    try {
      names = readdirSync(declaredDir);
    } catch {
      names = [];
    }
    for (const name of names) {
      const ext = extname(name).toLowerCase();
      if (![".json", ".yml", ".yaml"].includes(ext)) continue;
      const file = join(declaredDir, name);
      try {
        const raw = readFileSync(file, "utf8");
        const parsed = await parseDeclared(file, raw);
        const docs = Array.isArray(parsed) ? parsed : [parsed];
        for (const doc of docs) {
          const team = normalizeTeam(doc, { declaredFile: file, origin: "declared" });
          if (team) next[team.id] = team;
        }
      } catch (error) {
        next[`__error_${name}`] = { error: String(error), file };
      }
    }
    state.declared = next;
    state.overlays = loadSidecarDir(overlayDir);
    state.blocked = loadSidecarDir(blockedDir);
    pruneMasks(Object.keys(next).filter((id) => next[id]?.id));
    return next;
  }
  function apiTeams() {
    return stmtListTeams.all().map(parseRow).filter(Boolean);
  }
  function allTeams() {
    const map = /* @__PURE__ */ new Map();
    for (const t of apiTeams()) map.set(t.id, viewTeam(t));
    for (const [id, t] of Object.entries(state.declared)) {
      if (t && t.id) map.set(id, viewTeam(t));
    }
    return [...map.values()];
  }
  function readScopeMap(stmt, scope, keyCol) {
    const out = {};
    for (const row of stmt.all(scope)) {
      const parsed = parseRow(row);
      if (parsed !== null) out[row[keyCol]] = parsed;
    }
    return out;
  }
  const api = {
    dataDir,
    dbPath,
    db,
    workspacesDir,
    declaredDir,
    overlayDir,
    blockedDir,
    reloadDeclared,
    close() {
      try {
        db.close();
      } catch {
      }
    },
    listTasks() {
      return stmtListTasks.all().map(parseRow).filter(Boolean);
    },
    getTask(id) {
      if (!id) return null;
      return parseRow(stmtGetTask.get(String(id)));
    },
    findByWorker(sessionId) {
      const sid = String(sessionId);
      const hits = stmtFindByWorker.all(sid, sid).map(parseRow).filter(Boolean);
      if (hits.length <= 1) return hits[0] || null;
      const live = hits.filter((t) => ["running", "queued", "needs-takeover"].includes(t.status));
      const pool = live.length ? live : hits;
      return pool.slice().sort(
        (a, b) => String(b.startedAt || b.updatedAt || "").localeCompare(String(a.startedAt || a.updatedAt || ""))
      )[0];
    },
    findBySession(sessionId) {
      const sid = String(sessionId);
      return parseRow(stmtFindBySession.get(sid, sid, sid, sid));
    },
    upsertTask(task) {
      const next = { ...task, updatedAt: nowIso() };
      writeTaskRow(next);
      return next;
    },
    remember(key, value, note, dispatcherId) {
      const entry = { value, note: note || void 0, updatedAt: nowIso() };
      const scope = dispatcherId ? String(dispatcherId) : GLOBAL_SCOPE;
      stmtUpsertPref.run(scope, String(key), entry.updatedAt, JSON.stringify(entry));
      return entry;
    },
    preferences(dispatcherId) {
      const global = readScopeMap(stmtListPrefs, GLOBAL_SCOPE, "key");
      if (!dispatcherId) return global;
      return { ...global, ...readScopeMap(stmtListPrefs, String(dispatcherId), "key") };
    },
    getConvention(project, dispatcherId) {
      if (dispatcherId) {
        const scope = String(dispatcherId);
        if (project) {
          const hit = parseRow(stmtGetConv.get(scope, String(project)));
          if (hit?.text) return hit.text;
        }
        const star2 = parseRow(stmtGetConv.get(scope, "*"));
        if (star2?.text) return star2.text;
      }
      if (project) {
        const hit = parseRow(stmtGetConv.get(GLOBAL_SCOPE, String(project)));
        if (hit?.text) return hit.text;
      }
      const star = parseRow(stmtGetConv.get(GLOBAL_SCOPE, "*"));
      return star?.text || null;
    },
    setConvention(project, text, note, dispatcherId) {
      const key = String(project || "*");
      const entry = { text: String(text || ""), note: note || void 0, updatedAt: nowIso() };
      const scope = dispatcherId ? String(dispatcherId) : GLOBAL_SCOPE;
      stmtUpsertConv.run(scope, key, entry.updatedAt, JSON.stringify(entry));
      return entry;
    },
    allConventions(dispatcherId) {
      const global = readScopeMap(stmtListConvs, GLOBAL_SCOPE, "project");
      if (!dispatcherId) return global;
      return { ...global, ...readScopeMap(stmtListConvs, String(dispatcherId), "project") };
    },
    listTeams() {
      return allTeams();
    },
    getTeam(id) {
      if (!id) return null;
      const declared = state.declared[id];
      if (declared?.id) return viewTeam(declared);
      const apiTeam = parseRow(stmtGetTeam.get(String(id)));
      return apiTeam ? viewTeam(apiTeam) : null;
    },
    declaredFileContent(id) {
      const team = state.declared[id];
      const file = team?.declaredFile;
      if (!file || !existsSync(file)) return null;
      return readFileSync(file, "utf8");
    },
    upsertTeam(input) {
      const existing = this.getTeam(input.id);
      const isFile = existing && (existing.source === "file" || existing.origin === "declared" || input.origin === "declared" || input.source === "file");
      if (isFile && existing) {
        const overlay = {
          id: existing.id,
          ...state.overlays[existing.id],
          ...pickOverlay({ ...existing, ...input }),
          updatedAt: nowIso()
        };
        saveJson(overlayPath(existing.id), overlay);
        state.overlays[existing.id] = { ...overlay, file: overlayPath(existing.id) };
        return this.getTeam(existing.id);
      }
      const team = normalizeTeam(input, { origin: input.origin || "api" });
      if (!team) throw new Error("invalid team: id is required");
      if (team.origin === "declared" || team.source === "file") {
        state.declared[team.id] = team;
        return this.getTeam(team.id);
      }
      const prev = parseRow(stmtGetTeam.get(team.id));
      if (prev) {
        const prevSessions = Object.fromEntries(
          (prev.members || []).filter((m) => m.sessionId).map((m) => [m.role, m.sessionId])
        );
        const members = (team.members || []).map((m) => ({
          ...normalizeMember(m),
          sessionId: m.sessionId === null ? void 0 : m.sessionId || prevSessions[m.role] || void 0
        }));
        writeTeamRow({ ...prev, ...team, source: "api", members, createdAt: prev.createdAt });
      } else {
        writeTeamRow({
          ...team,
          members: (team.members || []).map((m) => ({ ...m, sessionId: m.sessionId || void 0 })),
          source: "api"
        });
      }
      return this.getTeam(team.id);
    },
    addAudit(entry) {
      const row = { id: `audit-${randomUUID().slice(0, 8)}`, at: nowIso(), reported: false, ...entry };
      runTransaction(db, () => {
        stmtInsertAudit.run(
          row.id,
          row.dispatcherId || null,
          row.reported ? 1 : 0,
          row.at,
          JSON.stringify(row)
        );
        stmtPruneAudit.run();
      });
      return row;
    },
    listAudit() {
      return stmtListAudit.all().map(parseRow).filter(Boolean);
    },
    markAuditReported(ids) {
      if (!ids?.length) return 0;
      return runTransaction(db, () => {
        let n = 0;
        for (const id of ids) {
          const hit = stmtGetAuditById.get(String(id));
          if (!hit || hit.reported) continue;
          const doc = parseRow(hit);
          if (!doc) continue;
          doc.reported = true;
          stmtUpdateAuditReported.run(JSON.stringify(doc), doc.id);
          n += 1;
        }
        return n;
      });
    },
    permissionPrefs() {
      const row = stmtGetPermPref.get("root");
      if (!row?.value) return { silent: {} };
      try {
        const parsed = JSON.parse(row.value);
        return { silent: { ...parsed?.silent || {} } };
      } catch {
        return { silent: {} };
      }
    },
    setPermissionPrefs(silent) {
      const cur = this.permissionPrefs();
      const next = { silent: { ...cur.silent || {}, ...silent } };
      stmtUpsertPermPref.run("root", JSON.stringify(next));
      return this.permissionPrefs();
    },
    listDrafts() {
      return stmtListDrafts.all().map(parseRow).filter(Boolean);
    },
    getDraft(id) {
      if (!id) return null;
      return parseRow(stmtGetDraft.get(String(id)));
    },
    putDraft(draft) {
      assertSafeId(draft?.id, "draft id");
      stmtUpsertDraft.run(draft.id, draft.dispatcherId || null, draft.status || null, JSON.stringify(draft));
      return draft;
    },
    removeDraft(id) {
      const existing = this.getDraft(id);
      if (!existing) return null;
      stmtDeleteDraft.run(String(id));
      return existing;
    },
    blockTeam(id, { reason = "deleted-via-api", message } = {}) {
      const team = this.getTeam(id);
      if (!team || team.source !== "file" && team.origin !== "declared") return null;
      const mask = {
        id,
        blockedAt: nowIso(),
        reason,
        declaredFile: team.declaredFile,
        message: message || `团队 ${id} 由文件声明，已写入屏蔽并停用。请编辑或删除声明文件后才会真正移除。`
      };
      saveJson(blockedPath(id), mask);
      state.blocked[id] = { ...mask, file: blockedPath(id) };
      return this.getTeam(id);
    },
    blockedPath,
    overlayPath,
    deleteTeam(id) {
      const existing = this.getTeam(id);
      if (existing && (existing.source === "file" || existing.origin === "declared")) {
        return { blocked: true, team: this.blockTeam(id) };
      }
      const res = stmtDeleteTeam.run(String(id));
      delete state.declared[id];
      return { deleted: Number(res?.changes || 0) > 0 };
    },
    getDispatcher(id) {
      if (!id) return null;
      return parseRow(stmtGetDispatcher.get(String(id)));
    },
    listDispatchers() {
      return stmtListDispatchers.all().map(parseRow).filter(Boolean);
    },
    bindingOf(sessionId) {
      if (!sessionId) return null;
      const sid = String(sessionId);
      const row = stmtGetBinding.get(sid);
      if (!row?.dispatcher_id) return null;
      return { sessionId: sid, dispatcherId: row.dispatcher_id, dispatcher: this.getDispatcher(row.dispatcher_id) };
    },
    sessionOf(dispatcherId) {
      const d = this.getDispatcher(dispatcherId);
      return d?.sessionId || null;
    },
    resolveDispatcher(actor) {
      if (!actor) return "";
      const a = String(actor);
      if (this.getDispatcher(a)) return a;
      const b = stmtGetBinding.get(a);
      if (b?.dispatcher_id) return b.dispatcher_id;
      return a;
    },
    ensureDispatcher(actor, { sessionId } = {}) {
      const a = String(actor || "");
      if (!a) return "";
      const existingId = this.resolveDispatcher(a);
      const existing = this.getDispatcher(existingId);
      if (existing) {
        if (sessionId && !existing.sessionId) {
          existing.sessionId = String(sessionId);
          existing.updatedAt = nowIso();
          runTransaction(db, () => {
            writeDispatcherRow(existing);
            stmtUpsertBinding.run(String(sessionId), existing.id);
          });
        }
        return existing.id;
      }
      const sid = sessionId ? String(sessionId) : a;
      const created = {
        id: a,
        sessionId: sid,
        implicit: true,
        createdAt: nowIso(),
        updatedAt: nowIso()
      };
      runTransaction(db, () => {
        writeDispatcherRow(created);
        stmtUpsertBinding.run(sid, a);
      });
      return a;
    },
    bindSession(sessionId, dispatcherId, { implicit = false } = {}) {
      const sid = String(sessionId);
      const id = String(dispatcherId);
      let current;
      runTransaction(db, () => {
        const prevBinding = this.bindingOf(sid);
        const prevId = prevBinding?.dispatcherId;
        if (prevId && prevId !== id && prevId === sid) {
          for (const t of this.listTasks()) {
            if (t.dispatcherId === prevId) writeTaskRow({ ...t, dispatcherId: id });
          }
          for (const t of apiTeams()) {
            if (t.ownerId === prevId) writeTeamRow({ ...t, ownerId: id });
          }
          const prevPrefs = readScopeMap(stmtListPrefs, prevId, "key");
          for (const [k, v] of Object.entries(prevPrefs)) {
            stmtUpsertPref.run(id, k, v?.updatedAt || null, JSON.stringify(v));
          }
          stmtDeletePrefsScope.run(prevId);
          stmtDeleteDispatcher.run(prevId);
          stmtDeleteBinding.run(sid);
        }
        current = this.getDispatcher(id) || { id, createdAt: nowIso() };
        current.id = id;
        current.sessionId = sid;
        current.implicit = implicit || current.implicit || false;
        current.updatedAt = nowIso();
        writeDispatcherRow(current);
        stmtDeleteOtherBindings.run(id, sid);
        stmtUpsertBinding.run(sid, id);
        delete state.unavailable[sid];
      });
      return { dispatcherId: id, sessionId: sid, dispatcher: current };
    },
    markUnavailable(sessionId, reason = "offline") {
      if (!sessionId) return;
      state.unavailable[String(sessionId)] = { at: nowIso(), reason };
    },
    clearUnavailable(sessionId) {
      if (sessionId) delete state.unavailable[String(sessionId)];
    },
    isUnavailable(sessionId) {
      return Boolean(sessionId && state.unavailable[String(sessionId)]);
    },
    isDispatcherSession(sessionId) {
      if (!sessionId) return false;
      const sid = String(sessionId);
      if (stmtGetBinding.get(sid)) return true;
      if (stmtGetDispatcher.get(sid)) return true;
      if (stmtHasDispatcherBySession.get(sid)) return true;
      return false;
    },
    normalizeTeam
  };
  return api;
}
export {
  createStore,
  isSafeStorageId,
  normalizeMember,
  resolveDataDir
};
