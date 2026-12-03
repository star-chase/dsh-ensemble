/**
 * Interaction graph: who delegated to / reported to whom, built from the board's own event stream.
 * Backed by SQLite (`interactions` table in board.db) with bounded ring retention and automatic
 * one-time migration from legacy `interactions.json`.
 */
import { existsSync, readFileSync, renameSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { getMeta, openBoardDb, runTransaction, setMeta } from './db.js'

export const EDGE_KINDS: Record<string, string> = {
  message: '用户消息',
  reply: '回复用户',
  confirm: '确认请求',
  dispatch: '派单',
  note: '插话',
  cancel: '取消',
  reassign: '改派',
  report: '成员汇报',
  done: '完成',
  failed: '失败',
  verify: '交验收',
  resubmit: '修复后复验',
  problems: '验收问题',
  verdict: '验收结论',
  'approval-ask': '请求审批',
  approval: '审批决定',
  'auto-approval': '自动放行',
  'dispatcher-approval': '调度员放行',
  nudge: '监控提醒',
  overlap: '路径重叠',
  'member-add': '新增成员',
  'member-remove': '移除成员',
  'worktree-merge': '合并分支',
  'worktree-discard': '丢弃分支',
  'worktree-patch': '导出补丁',
  handoff: '产物交接',
  'dep-wait': '等待依赖',
  'dep-failed': '依赖失败',
}

const clip = (v: unknown, n: number) =>
  String(v ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, n)

export function normalizeRow(row: Record<string, any> = {}) {
  const from = clip(row.from, 160)
  const to = clip(row.to, 160)
  if (!from || !to) return null
  return {
    from,
    to,
    kind: EDGE_KINDS[row.kind] ? String(row.kind) : 'other',
    dispatcherId: row.dispatcherId ? String(row.dispatcherId) : null,
    taskId: row.taskId ? String(row.taskId) : null,
    teamId: row.teamId ? String(row.teamId) : null,
    label: row.label ? clip(row.label, 80) : undefined,
  }
}

export function createInteractionLog({
  file,
  db: passedDb,
  max = 2000,
  onRecord,
}: {
  file?: string
  db?: DatabaseSync
  max?: number
  debounceMs?: number
  onRecord?: (row: any) => void
} = {}) {
  const ownedDb = !passedDb
  const db = passedDb || openBoardDb(file ? join(dirname(file), 'board.db') : ':memory:')
  const maxRows = Math.max(1, Number(max) || 2000)

  const stmtInsert = db.prepare(
    'INSERT INTO interactions (seq, dispatcher_id, task_id, team_id, kind, at, data) VALUES (?, ?, ?, ?, ?, ?, ?)',
  )
  const stmtCount = db.prepare('SELECT COUNT(*) AS n FROM interactions')
  const stmtMaxSeq = db.prepare('SELECT COALESCE(MAX(seq), 0) AS s FROM interactions')
  const stmtPrune = db.prepare(
    'DELETE FROM interactions WHERE seq <= (SELECT seq FROM interactions ORDER BY seq DESC LIMIT 1 OFFSET ?)',
  )
  const stmtListAll = db.prepare(
    'SELECT data FROM (SELECT seq, data FROM interactions WHERE seq > ? ORDER BY seq DESC LIMIT ?) ORDER BY seq ASC',
  )
  const stmtListByDisp = db.prepare(
    'SELECT data FROM (SELECT seq, data FROM interactions WHERE seq > ? AND dispatcher_id = ? ORDER BY seq DESC LIMIT ?) ORDER BY seq ASC',
  )

  // One-time migration from legacy interactions.json if present.
  if (file && existsSync(file) && !getMeta(db, 'interactions_migrated_v1')) {
    let legacyRows: any[] = []
    let corrupt = false
    try {
      const parsed = JSON.parse(readFileSync(file, 'utf8'))
      legacyRows = Array.isArray(parsed?.rows) ? parsed.rows : []
    } catch {
      corrupt = true
      try {
        renameSync(file, `${file}.corrupt.${Date.now()}`)
      } catch {
        /* ignore */
      }
    }
    if (!corrupt) {
      const existingCount = Number((stmtCount.get() as any)?.n || 0)
      runTransaction(db, () => {
        if (existingCount === 0 && legacyRows.length) {
          let nextSeq = Number((stmtMaxSeq.get() as any)?.s || 0)
          for (const raw of legacyRows.slice(-maxRows)) {
            const n = normalizeRow(raw)
            if (!n) continue
            const s = Number(raw.seq) > nextSeq ? Number(raw.seq) : nextSeq + 1
            nextSeq = s
            const row = { seq: s, at: raw.at || new Date().toISOString(), ...n }
            stmtInsert.run(s, row.dispatcherId, row.taskId, row.teamId, row.kind, row.at, JSON.stringify(row))
          }
        }
        setMeta(db, 'interactions_migrated_v1', new Date().toISOString())
      })
      try {
        renameSync(file, `${file}.migrated`)
      } catch {
        /* ignore */
      }
    }
  }

  let seq = Number((stmtMaxSeq.get() as any)?.s || 0)

  return {
    record(input: Record<string, any>) {
      const n = normalizeRow(input)
      if (!n) return null
      seq += 1
      const row = { seq, at: new Date().toISOString(), ...n }
      runTransaction(db, () => {
        stmtInsert.run(row.seq, row.dispatcherId, row.taskId, row.teamId, row.kind, row.at, JSON.stringify(row))
        const count = Number((stmtCount.get() as any)?.n || 0)
        if (count > maxRows) stmtPrune.run(maxRows - 1)
      })
      try {
        onRecord?.(row)
      } catch {
        /* listeners are best effort */
      }
      return row
    },
    list({ dispatcherId, since = 0, limit = 500 }: { dispatcherId?: string; since?: number; limit?: number } = {}) {
      const cap = Math.max(2000, maxRows)
      const lim = Math.max(1, Math.min(cap, Number(limit) || 500))
      const after = Number(since || 0)
      const raw = dispatcherId
        ? (stmtListByDisp.all(after, String(dispatcherId), lim) as any[])
        : (stmtListAll.all(after, lim) as any[])
      return raw
        .map((r) => {
          try {
            return JSON.parse(r.data)
          } catch {
            return null
          }
        })
        .filter(Boolean)
    },
    flush() {
      // Every insert is already ACID-durable in SQLite WAL.
    },
    size() {
      return Number((stmtCount.get() as any)?.n || 0)
    },
    close() {
      if (ownedDb) {
        try {
          db.close()
        } catch {
          /* ignore */
        }
      }
    },
  }
}

/** Node id -> display info. `memberInfo(teamId, role)` may add {verifier, model, mode}. */
export function nodeOf(id: string, memberInfo?: (teamId: string | null, role: string) => Record<string, any>) {
  if (id === 'user') return { id, kind: 'user', label: '用户' }
  if (id === 'dispatcher') return { id, kind: 'dispatcher', label: '调度员' }
  if (id === 'monitor') return { id, kind: 'monitor', label: '监控' }
  const m = /^m:([^/]*)\/(.*)$/.exec(id)
  if (m) {
    const teamId = m[1] === '-' ? null : m[1]
    const role = m[2] === '-' ? 'worker' : m[2]
    const info = memberInfo?.(teamId, role) || {}
    return { id, kind: info.verifier ? 'verifier' : 'member', label: role, teamId, role, ...info }
  }
  return { id, kind: 'other', label: id.slice(0, 24) }
}

/** Aggregate rows (in order) into nodes and weighted edges. */
export function buildGraph(
  rows: any[] = [],
  { memberInfo }: { memberInfo?: (teamId: string | null, role: string) => Record<string, any> } = {},
) {
  const nodes = new Map<string, any>()
  const edges = new Map<string, any>()
  const touch = (id: string) => {
    if (!nodes.has(id)) nodes.set(id, { ...nodeOf(id, memberInfo), weight: 0 })
    nodes.get(id).weight += 1
  }
  for (const r of rows) {
    touch(r.from)
    touch(r.to)
    const key = `${r.from}\u2192${r.to}`
    if (!edges.has(key)) edges.set(key, { id: key, from: r.from, to: r.to, weight: 0, kinds: {}, lastSeq: 0 })
    const e = edges.get(key)
    e.weight += 1
    e.kinds[r.kind] = (e.kinds[r.kind] || 0) + 1
    e.lastSeq = Math.max(e.lastSeq, r.seq || 0)
  }
  return { nodes: [...nodes.values()], edges: [...edges.values()] }
}
