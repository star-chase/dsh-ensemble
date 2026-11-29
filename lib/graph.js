/**
 * Interaction graph: who delegated to / reported to whom, built from the board's own event stream.
 * Every row is one interaction (user -> dispatcher message, dispatcher -> member dispatch, member -> dispatcher
 * report, verifier -> writer problems, monitor -> dispatcher nudge, ...). Rows are kept in a bounded ring
 * (persisted to interactions.json) so the board can replay them in order; the graph is the running sum.
 * No message bodies are stored: a row's label is a short plugin-made tag (<= 80 chars).
 */
import { randomUUID } from 'node:crypto'
import { readFileSync, writeFileSync, renameSync, unlinkSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

export const EDGE_KINDS = {
  message: '用户消息', reply: '回复用户', confirm: '确认请求',
  dispatch: '派单', note: '插话', cancel: '取消', reassign: '改派',
  report: '成员汇报', done: '完成', failed: '失败',
  verify: '交验收', resubmit: '修复后复验', problems: '验收问题', verdict: '验收结论',
  'approval-ask': '请求审批', approval: '审批决定', 'auto-approval': '自动放行', 'dispatcher-approval': '调度员放行', nudge: '监控提醒', overlap: '路径重叠',
  'member-add': '新增成员', 'member-remove': '移除成员',
}

const clip = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n)

export function normalizeRow(row = {}) {
  const from = clip(row.from, 160)
  const to = clip(row.to, 160)
  if (!from || !to) return null
  return {
    from,
    to,
    kind: EDGE_KINDS[row.kind] ? row.kind : 'other',
    dispatcherId: row.dispatcherId ? String(row.dispatcherId) : null,
    taskId: row.taskId ? String(row.taskId) : null,
    teamId: row.teamId ? String(row.teamId) : null,
    label: row.label ? clip(row.label, 80) : undefined,
  }
}

export function createInteractionLog({ file, max = 2000, debounceMs = 300, onRecord } = {}) {
  let rows = []
  try { rows = JSON.parse(readFileSync(file, 'utf8')).rows || [] } catch { rows = [] }
  let seq = rows.length ? Number(rows[rows.length - 1].seq) || rows.length : 0
  let timer = null
  const writeNow = () => {
    if (!file) return
    const tmp = `${file}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`
    try {
      mkdirSync(dirname(file), { recursive: true })
      const data = JSON.stringify({ rows })
      writeFileSync(tmp, data)
      try { renameSync(tmp, file) } catch { writeFileSync(file, data); try { unlinkSync(tmp) } catch { /* ignore */ } }
    } catch {
      try { unlinkSync(tmp) } catch { /* ignore */ }
    }
  }
  const persist = () => {
    clearTimeout(timer)
    timer = setTimeout(writeNow, debounceMs)
    timer.unref?.()
  }
  return {
    record(input) {
      const n = normalizeRow(input)
      if (!n) return null
      seq += 1
      const row = { seq, at: new Date().toISOString(), ...n }
      rows.push(row)
      if (rows.length > max) rows.splice(0, rows.length - max)
      persist()
      try { onRecord?.(row) } catch { /* listeners are best effort */ }
      return row
    },
    list({ dispatcherId, since = 0, limit = 500 } = {}) {
      const out = rows.filter((r) => r.seq > Number(since || 0) && (!dispatcherId || r.dispatcherId === dispatcherId))
      const cap = Math.max(2000, Number(max) || 2000)
      return out.slice(-Math.max(1, Math.min(cap, Number(limit) || 500)))
    },
    flush() { clearTimeout(timer); writeNow() },
    size() { return rows.length },
  }
}

/** Node id -> display info. `memberInfo(teamId, role)` may add {verifier, model, mode}. */
export function nodeOf(id, memberInfo) {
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
export function buildGraph(rows = [], { memberInfo } = {}) {
  const nodes = new Map()
  const edges = new Map()
  const touch = (id) => {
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
