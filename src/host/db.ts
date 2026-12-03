/**
 * Embedded SQLite (Node built-in `node:sqlite` DatabaseSync) wrapper for dsh-ensemble.
 * Uses WAL mode + busy_timeout so concurrent reads/writes and sudden crashes stay ACID-safe
 * with zero external native dependencies.
 */
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY,
  dispatcher_id TEXT,
  team_id TEXT,
  role TEXT,
  status TEXT,
  worker_session_id TEXT,
  execution_id TEXT,
  source_session_id TEXT,
  parent_session_id TEXT,
  created_at TEXT,
  updated_at TEXT,
  data TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tasks_worker_session ON tasks(worker_session_id);
CREATE INDEX IF NOT EXISTS idx_tasks_execution ON tasks(execution_id);
CREATE INDEX IF NOT EXISTS idx_tasks_source_session ON tasks(source_session_id);
CREATE INDEX IF NOT EXISTS idx_tasks_parent_session ON tasks(parent_session_id);
CREATE INDEX IF NOT EXISTS idx_tasks_dispatcher ON tasks(dispatcher_id);
CREATE INDEX IF NOT EXISTS idx_tasks_team_role_status ON tasks(team_id, role, status);

CREATE TABLE IF NOT EXISTS teams (
  id TEXT PRIMARY KEY,
  owner_id TEXT,
  updated_at TEXT,
  data TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS preferences (
  scope TEXT NOT NULL,
  key TEXT NOT NULL,
  updated_at TEXT,
  data TEXT NOT NULL,
  PRIMARY KEY (scope, key)
);

CREATE TABLE IF NOT EXISTS conventions (
  scope TEXT NOT NULL,
  project TEXT NOT NULL,
  updated_at TEXT,
  data TEXT NOT NULL,
  PRIMARY KEY (scope, project)
);

CREATE TABLE IF NOT EXISTS dispatchers (
  id TEXT PRIMARY KEY,
  session_id TEXT,
  updated_at TEXT,
  data TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS dispatcher_bindings (
  session_id TEXT PRIMARY KEY,
  dispatcher_id TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_bindings_dispatcher ON dispatcher_bindings(dispatcher_id);

CREATE TABLE IF NOT EXISTS audit (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT UNIQUE NOT NULL,
  dispatcher_id TEXT,
  reported INTEGER NOT NULL DEFAULT 0,
  at TEXT,
  data TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_dispatcher ON audit(dispatcher_id, seq);

CREATE TABLE IF NOT EXISTS permission_prefs (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS drafts (
  id TEXT PRIMARY KEY,
  dispatcher_id TEXT,
  status TEXT,
  data TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS interactions (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  dispatcher_id TEXT,
  task_id TEXT,
  team_id TEXT,
  kind TEXT,
  at TEXT NOT NULL,
  data TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_interactions_dispatcher_seq ON interactions(dispatcher_id, seq);
`

export function openBoardDb(dbPath: string): DatabaseSync {
  if (dbPath !== ':memory:') {
    mkdirSync(dirname(dbPath), { recursive: true })
  }
  const db = new DatabaseSync(dbPath)
  if (dbPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;')
    db.exec('PRAGMA synchronous = NORMAL;')
    db.exec('PRAGMA busy_timeout = 5000;')
  }
  db.exec('PRAGMA temp_store = MEMORY;')
  db.exec(SCHEMA_SQL)
  return db
}

export function runTransaction<T>(db: DatabaseSync, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE')
  try {
    const out = fn()
    db.exec('COMMIT')
    return out
  } catch (error) {
    try {
      db.exec('ROLLBACK')
    } catch {
      /* already rolled back */
    }
    throw error
  }
}

export function getMeta(db: DatabaseSync, key: string): string | null {
  const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(key) as { value?: string } | undefined
  return row?.value ?? null
}

export function setMeta(db: DatabaseSync, key: string, value: string): void {
  db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(
    key,
    value,
  )
}
