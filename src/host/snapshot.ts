/**
 * Working-directory file snapshots: what actually changed between two points in time.
 * Uses a Git-aware fast path (`git ls-files -s` + `git status --porcelain -z -uall`, hashing only dirty
 * and untracked files with Git blob SHA-1) and falls back to a concurrency-limited filesystem walk for
 * non-Git directories.
 */
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import type { Dirent, Stats } from 'node:fs'
import { lstat, readdir, readFile, realpath, unlink } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

export const IGNORE_DIRS = new Set([
  '.git',
  'node_modules',
  '__pycache__',
  '.pytest_cache',
  '.mypy_cache',
  '.ruff_cache',
  '.tox',
  '.venv',
  'venv',
  '.idea',
  '.vscode',
  '.cache',
  '.hypothesis',
  '.eggs',
  '.next',
  '.nuxt',
  '.gradle',
  '.DS_Store',
  'dist',
  'build',
  'target',
  'out',
  'coverage',
  'vendor',
  '.turbo',
  '.svelte-kit',
  '.parcel-cache',
])
const IGNORE_FILE = /(\.pyc|\.pyo|\.swp|\.swo|~|\.DS_Store)$/
const CONCURRENCY = 16
const GIT_MAX_BUFFER = 32 * 1024 * 1024

export interface SnapshotFileEntry {
  s: number
  m: number
  h: string
}

export interface Snapshot {
  files: Record<string, SnapshotFileEntry>
  truncated: boolean
  at: string
  mode?: 'git' | 'walk'
}

/** Git blob SHA-1 (`sha1("blob " + size + "\0" + bytes)`), matching `git ls-files -s`. */
function gitBlobSha1(buf: Buffer): string {
  return createHash('sha1').update(`blob ${buf.length}\0`).update(buf).digest('hex')
}

function isIgnoredRel(rel: string): boolean {
  if (!rel) return true
  const parts = rel.split('/')
  for (let i = 0; i < parts.length - 1; i += 1) {
    if (IGNORE_DIRS.has(parts[i])) return true
  }
  const name = parts[parts.length - 1]
  return !name || IGNORE_DIRS.has(name) || IGNORE_FILE.test(name)
}

async function hashWorkingFile(abs: string, hashLimit: number): Promise<SnapshotFileEntry | null> {
  let st: Stats
  try {
    st = await lstat(abs)
  } catch {
    return null
  }
  if (st.isDirectory()) return null
  if (st.isSymbolicLink()) {
    return { s: st.size, m: Math.floor(st.mtimeMs), h: `link:${st.size}:${Math.floor(st.mtimeMs)}` }
  }
  if (!st.isFile()) return null
  if (st.size <= hashLimit) {
    try {
      const h = gitBlobSha1(await readFile(abs))
      return { s: st.size, m: Math.floor(st.mtimeMs), h }
    } catch {
      return { s: st.size, m: Math.floor(st.mtimeMs), h: `err:${st.size}:${Math.floor(st.mtimeMs)}` }
    }
  }
  return { s: st.size, m: Math.floor(st.mtimeMs), h: `big:${st.size}:${Math.floor(st.mtimeMs)}` }
}

async function mapPool<T>(items: T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
  let idx = 0
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (idx < items.length) {
      const cur = items[idx]
      idx += 1
      await fn(cur)
    }
  })
  await Promise.all(workers)
}

async function tryGitSnapshot(
  root: string,
  { maxFiles, hashLimit }: { maxFiles: number; hashLimit: number },
): Promise<Snapshot | null> {
  let realRoot: string
  try {
    realRoot = await realpath(root)
  } catch {
    return null
  }

  let topLevel: string
  try {
    const { stdout } = await execFileAsync('git', ['rev-parse', '--show-toplevel'], {
      cwd: realRoot,
      maxBuffer: 1024 * 1024,
      windowsHide: true,
    })
    topLevel = stdout.trim()
    if (!topLevel) return null
    topLevel = await realpath(topLevel)
  } catch {
    return null
  }

  const relPrefixRaw = relative(topLevel, realRoot).split(sep).join('/')
  if (relPrefixRaw.startsWith('..')) return null
  const relPrefix = relPrefixRaw === '.' ? '' : relPrefixRaw
  const pathspec = relPrefix || '.'

  let lsOut: string
  let statusOut: string
  try {
    const [r1, r2] = await Promise.all([
      execFileAsync('git', ['-C', topLevel, 'ls-files', '-z', '-s', '--', pathspec], {
        maxBuffer: GIT_MAX_BUFFER,
        windowsHide: true,
      }),
      execFileAsync('git', ['-C', topLevel, 'status', '--porcelain=v1', '-z', '-uall', '--', pathspec], {
        maxBuffer: GIT_MAX_BUFFER,
        windowsHide: true,
      }),
    ])
    lsOut = r1.stdout
    statusOut = r2.stdout
  } catch {
    return null
  }

  const stripPrefix = (gitPath: string): string | null => {
    const norm = gitPath.replace(/\\/g, '/')
    if (!relPrefix) return norm
    if (!norm.startsWith(`${relPrefix}/`)) return null
    return norm.slice(relPrefix.length + 1)
  }

  const files: Record<string, SnapshotFileEntry> = {}
  let count = 0
  let truncated = false

  if (lsOut) {
    for (const rec of lsOut.split('\0')) {
      if (!rec) continue
      const tab = rec.indexOf('\t')
      if (tab < 0) continue
      const meta = rec.slice(0, tab).split(' ')
      const mode = meta[0]
      const sha = meta[1]
      if (mode === '160000' || !sha) continue
      const rel = stripPrefix(rec.slice(tab + 1))
      if (!rel || isIgnoredRel(rel)) continue
      if (!(rel in files)) {
        if (count >= maxFiles) {
          truncated = true
          break
        }
        count += 1
      }
      files[rel] = { s: 0, m: 0, h: sha }
    }
  }

  const toCheck = new Set<string>()
  if (statusOut) {
    const tokens = statusOut.split('\0')
    for (let i = 0; i < tokens.length; i += 1) {
      const tok = tokens[i]
      if (!tok || tok.length < 4) continue
      const x = tok[0]
      const y = tok[1]
      const p1 = stripPrefix(tok.slice(3))
      if (p1 && !isIgnoredRel(p1)) toCheck.add(p1)
      if (x === 'R' || x === 'C' || y === 'R' || y === 'C') {
        const orig = tokens[i + 1]
        i += 1
        const p2 = orig ? stripPrefix(orig) : null
        if (p2 && !isIgnoredRel(p2)) toCheck.add(p2)
      }
    }
  }

  const dirtyList = [...toCheck]
  await mapPool(dirtyList, CONCURRENCY, async (rel) => {
    const abs = join(realRoot, rel)
    const entry = await hashWorkingFile(abs, hashLimit)
    if (!entry) {
      if (rel in files) {
        delete files[rel]
        count = Math.max(0, count - 1)
      }
      return
    }
    if (!(rel in files)) {
      if (count >= maxFiles) {
        truncated = true
        return
      }
      count += 1
    }
    files[rel] = entry
  })

  return { files, truncated, at: new Date().toISOString(), mode: 'git' }
}

async function walkSnapshot(
  root: string,
  { maxFiles, hashLimit }: { maxFiles: number; hashLimit: number },
): Promise<Snapshot> {
  const files: Record<string, SnapshotFileEntry> = {}
  const pendingFiles: Array<{ abs: string; rel: string }> = []
  let truncated = false

  async function walk(abs: string, rel: string) {
    if (truncated) return
    let entries: Dirent[]
    try {
      entries = await readdir(abs, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries) {
      if (truncated) return
      const r = rel ? `${rel}/${e.name}` : e.name
      if (e.isDirectory()) {
        if (IGNORE_DIRS.has(e.name)) continue
        await walk(join(abs, e.name), r)
      } else if (e.isFile() || e.isSymbolicLink()) {
        if (IGNORE_FILE.test(e.name)) continue
        if (pendingFiles.length >= maxFiles) {
          truncated = true
          return
        }
        pendingFiles.push({ abs: join(abs, e.name), rel: r })
      }
    }
  }

  if (root) await walk(root, '')

  await mapPool(pendingFiles, CONCURRENCY, async ({ abs, rel }) => {
    const entry = await hashWorkingFile(abs, hashLimit)
    if (entry) files[rel] = entry
  })

  return { files, truncated, at: new Date().toISOString(), mode: 'walk' }
}

export async function takeSnapshot(
  root: string,
  {
    maxFiles = 20000,
    hashLimit = 2 * 1024 * 1024,
    useGit = true,
  }: { maxFiles?: number; hashLimit?: number; useGit?: boolean } = {},
): Promise<Snapshot> {
  if (!root) return { files: {}, truncated: false, at: new Date().toISOString(), mode: 'walk' }
  if (useGit) {
    const gitSnap = await tryGitSnapshot(root, { maxFiles, hashLimit })
    if (gitSnap) return gitSnap
  }
  return walkSnapshot(root, { maxFiles, hashLimit })
}

/** Paths that differ between two snapshots (content hash decides; a bare mtime touch is not a change). */
export function diffSnapshots(before: Snapshot | null | undefined, after: Snapshot | null | undefined) {
  const a = before?.files || {}
  const b = after?.files || {}
  const added: string[] = []
  const modified: string[] = []
  const deleted: string[] = []
  for (const [p, v] of Object.entries(b)) {
    if (!(p in a)) added.push(p)
    else if (a[p].h !== v.h) modified.push(p)
  }
  for (const p of Object.keys(a)) if (!(p in b)) deleted.push(p)
  return { added: added.sort(), modified: modified.sort(), deleted: deleted.sort() }
}

const covers = (reported: string, actual: string) => actual === reported || actual.startsWith(`${reported}/`)

export function compareWithReport(diff: { added: string[]; modified: string[]; deleted: string[] }, report: any) {
  const actual = [...diff.added, ...diff.modified, ...diff.deleted]
  const claimed: string[] = (report?.filesChanged || []).map((f: any) => f.path).filter(Boolean)
  const owned: string[] = [...claimed, ...(report?.outOfScope || []).map((f: any) => f.path).filter(Boolean)]
  const unreported = report ? actual.filter((a) => !owned.some((o) => covers(o, a))) : []
  const reportedUnchanged = report ? claimed.filter((c) => !actual.some((a) => covers(c, a))) : []
  return {
    actual,
    hasReport: Boolean(report),
    unreported,
    reportedUnchanged,
    mismatch: !report ? false : unreported.length > 0 || reportedUnchanged.length > 0,
  }
}

const list = (xs: string[], n = 5) => `${xs.slice(0, n).join('、')}${xs.length > n ? `…等 ${xs.length} 个` : ''}`

export function changesLine(cmp: ReturnType<typeof compareWithReport>): string {
  const bits: string[] = []
  if (cmp.actual.length) bits.push(`实际改动 ${cmp.actual.length} 个文件（${list(cmp.actual)}）`)
  else bits.push('实际没有文件改动')
  if (!cmp.hasReport) bits.push('无成员汇报，以文件快照差异为准')
  if (cmp.unreported.length) bits.push(`汇报未提及: ${list(cmp.unreported)}`)
  if (cmp.reportedUnchanged.length) bits.push(`汇报称改了但未发现改动: ${list(cmp.reportedUnchanged)}`)
  return bits.join('；')
}

/** Prune old per-segment snapshot files beyond `maxKeepTasks` finished task IDs so disk stays bounded. */
export async function pruneSnapshotFiles(
  snapDir: string,
  activeTaskIds: Set<string>,
  maxKeepTasks = 50,
): Promise<number> {
  let names: string[]
  try {
    names = await readdir(snapDir)
  } catch {
    return 0
  }
  const byTask = new Map<string, { files: string[]; mtimeMs: number }>()
  for (const name of names) {
    const m = /^(task-[^.]+)\.(?:state|\d+)\.json$/.exec(name)
    if (!m) continue
    const tid = m[1]
    if (activeTaskIds.has(tid)) continue
    let mtimeMs = 0
    try {
      mtimeMs = (await lstat(join(snapDir, name))).mtimeMs
    } catch {
      continue
    }
    const cur = byTask.get(tid) || { files: [], mtimeMs: 0 }
    cur.files.push(name)
    if (mtimeMs > cur.mtimeMs) cur.mtimeMs = mtimeMs
    byTask.set(tid, cur)
  }
  if (byTask.size <= maxKeepTasks) return 0
  const stale = [...byTask.entries()].sort((a, b) => a[1].mtimeMs - b[1].mtimeMs).slice(0, byTask.size - maxKeepTasks)
  let removed = 0
  for (const [, info] of stale) {
    for (const name of info.files) {
      try {
        await unlink(join(snapDir, name))
        removed += 1
      } catch {
        /* ignore */
      }
    }
  }
  return removed
}
