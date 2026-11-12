/** Working-directory file snapshots: what actually changed between two points in time (hash first, mtime as a fallback for big files). */
import { readdir, lstat, readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { join } from 'node:path'

export const IGNORE_DIRS = new Set([
  '.git', 'node_modules', '__pycache__', '.pytest_cache', '.mypy_cache', '.ruff_cache', '.tox', '.venv', 'venv',
  '.idea', '.vscode', '.cache', '.hypothesis', '.eggs', '.next', '.nuxt', '.gradle', '.DS_Store',
])
const IGNORE_FILE = /(\.pyc|\.pyo|\.swp|\.swo|~|\.DS_Store)$/

/** @returns {Promise<{files:Record<string,{s:number,m:number,h:string}>, truncated:boolean, at:string}>} */
export async function takeSnapshot(root, { maxFiles = 20000, hashLimit = 2 * 1024 * 1024 } = {}) {
  const files = {}
  let count = 0
  let truncated = false
  async function walk(abs, rel) {
    if (truncated) return
    let entries
    try { entries = await readdir(abs, { withFileTypes: true }) } catch { return }
    for (const e of entries) {
      if (truncated) return
      const r = rel ? `${rel}/${e.name}` : e.name
      if (e.isDirectory()) {
        if (IGNORE_DIRS.has(e.name)) continue
        await walk(join(abs, e.name), r)
      } else if (e.isFile() || e.isSymbolicLink()) {
        if (IGNORE_FILE.test(e.name)) continue
        if (count >= maxFiles) { truncated = true; return }
        let st
        try { st = await lstat(join(abs, e.name)) } catch { continue }
        let h
        if (e.isSymbolicLink()) h = `link:${st.size}:${Math.floor(st.mtimeMs)}`
        else if (st.size <= hashLimit) {
          try { h = createHash('sha1').update(await readFile(join(abs, e.name))).digest('hex') } catch { h = `err:${st.size}:${Math.floor(st.mtimeMs)}` }
        } else h = `big:${st.size}:${Math.floor(st.mtimeMs)}`
        files[r] = { s: st.size, m: Math.floor(st.mtimeMs), h }
        count += 1
      }
    }
  }
  if (root) await walk(root, '')
  return { files, truncated, at: new Date().toISOString() }
}

/** Paths that differ between two snapshots (content hash decides; a bare mtime touch is not a change). */
export function diffSnapshots(before, after) {
  const a = before?.files || {}
  const b = after?.files || {}
  const added = []
  const modified = []
  const deleted = []
  for (const [p, v] of Object.entries(b)) {
    if (!(p in a)) added.push(p)
    else if (a[p].h !== v.h) modified.push(p)
  }
  for (const p of Object.keys(a)) if (!(p in b)) deleted.push(p)
  return { added: added.sort(), modified: modified.sort(), deleted: deleted.sort() }
}

const covers = (reported, actual) => actual === reported || actual.startsWith(`${reported}/`)

/**
 * Compare the actual diff with what the member reported.
 * `report` may be null (no report): the diff is then the only source.
 */
export function compareWithReport(diff, report) {
  const actual = [...diff.added, ...diff.modified, ...diff.deleted]
  const claimed = (report?.filesChanged || []).map((f) => f.path).filter(Boolean)
  const owned = [...claimed, ...(report?.outOfScope || []).map((f) => f.path).filter(Boolean)]
  const unreported = report ? actual.filter((a) => !owned.some((o) => covers(o, a))) : []
  const reportedUnchanged = report ? claimed.filter((c) => !actual.some((a) => covers(c, a))) : []
  return {
    actual,
    hasReport: !!report,
    unreported,
    reportedUnchanged,
    mismatch: !report ? false : (unreported.length > 0 || reportedUnchanged.length > 0),
  }
}

const list = (xs, n = 5) => `${xs.slice(0, n).join('、')}${xs.length > n ? `…等 ${xs.length} 个` : ''}`

/** Short flag text for the board and the dispatcher wake. */
export function changesLine(cmp) {
  const bits = []
  if (cmp.actual.length) bits.push(`实际改动 ${cmp.actual.length} 个文件（${list(cmp.actual)}）`)
  else bits.push('实际没有文件改动')
  if (!cmp.hasReport) bits.push('无成员汇报，以文件快照差异为准')
  if (cmp.unreported.length) bits.push(`汇报未提及: ${list(cmp.unreported)}`)
  if (cmp.reportedUnchanged.length) bits.push(`汇报称改了但未发现改动: ${list(cmp.reportedUnchanged)}`)
  return bits.join('；')
}
