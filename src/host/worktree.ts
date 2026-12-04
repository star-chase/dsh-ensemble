/**
 * Git Worktree isolation engine for writer & verifier workers.
 * Disabled by default (`worktreeIsolation: false`) so existing workflows are untouched unless enabled
 * at global config, team level (`team.worktreeIsolation`), or per-task (`worktree: true`).
 *
 * Capabilities:
 *  - Isolated branch & worktree per write task (`ensemble/<taskId>` under `<dataDir>/worktrees/`)
 *  - Subdirectory-aware effective `cwd` (when member/team cwd is a subdir inside a Git repo)
 *  - Non-invasive full diff inspection (temp GIT_INDEX_FILE captures committed + dirty + untracked files)
 *  - In-memory 3-way merge conflict pre-check (`git merge-tree --write-tree`) before mutating main
 *  - Safe merge (`merge` | `squash`) with dirty-main guard & automatic `git merge --abort` rollback
 *  - `.patch` file export & ready-to-use PR title/body generation
 */
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)
const MAX_BUFFER = 32 * 1024 * 1024

export interface TaskWorktree {
  repoDir: string
  sourceCwd: string
  relSubdir: string
  path: string
  cwd: string
  branch: string
  baseCommit: string
  status: 'active' | 'merged' | 'discarded'
  createdAt: string
  mergedAt?: string
  mergeCommit?: string
  mergeStrategy?: 'merge' | 'squash'
  patchFile?: string
  discardedAt?: string
}

export interface WorktreeFileChange {
  status: string
  path: string
}

export interface WorktreeInspectResult {
  ok: boolean
  exists: boolean
  branch?: string
  path?: string
  cwd?: string
  repoDir?: string
  baseCommit?: string
  status?: TaskWorktree['status']
  commits?: number
  dirtyFiles?: string[]
  files?: WorktreeFileChange[]
  diffStat?: string
  hasChanges?: boolean
  mergeable?: boolean
  conflicts?: string[]
  mainDirty?: boolean
  diff?: string
  diffTruncated?: boolean
  error?: string
}

async function git(
  cwd: string,
  args: string[],
  { env, trim = true }: { env?: NodeJS.ProcessEnv; trim?: boolean } = {},
): Promise<string> {
  const { stdout } = await execFileAsync('git', args, {
    cwd,
    env: env || process.env,
    maxBuffer: MAX_BUFFER,
    windowsHide: true,
  })
  return trim ? stdout.trim() : stdout
}

/**
 * Identity flags for commits made on the user's main checkout: keep the user's own git identity
 * when one is configured; fall back to a plugin identity only when none is (e.g. a fresh container),
 * so a non-fast-forward merge commit does not fail with "Committer identity unknown".
 */
async function identityArgs(cwd: string): Promise<string[]> {
  const name = await git(cwd, ['config', 'user.name']).catch(() => '')
  const email = await git(cwd, ['config', 'user.email']).catch(() => '')
  return [...(name ? [] : ['-c', 'user.name=dsh-ensemble']), ...(email ? [] : ['-c', 'user.email=ensemble@local'])]
}

async function gitRaw(
  cwd: string,
  args: string[],
  { env }: { env?: NodeJS.ProcessEnv } = {},
): Promise<{ code: number; stdout: string; stderr: string }> {
  try {
    const { stdout, stderr } = await execFileAsync('git', args, {
      cwd,
      env: env || process.env,
      maxBuffer: MAX_BUFFER,
      windowsHide: true,
    })
    return { code: 0, stdout, stderr }
  } catch (error: any) {
    return {
      code: Number(error?.code) || 1,
      stdout: String(error?.stdout || ''),
      stderr: String(error?.stderr || error?.message || ''),
    }
  }
}

export async function gitTopLevel(dir: string): Promise<string | null> {
  if (!dir || !existsSync(dir)) return null
  try {
    const top = await git(dir, ['rev-parse', '--show-toplevel'])
    return top || null
  } catch {
    return null
  }
}

/**
 * Run `fn(env)` with a cloned temporary `GIT_INDEX_FILE` that has all working-tree changes
 * (including untracked files) staged, without mutating the worktree's real index.
 */
async function withTempIndex<T>(wtPath: string, fn: (env: NodeJS.ProcessEnv) => Promise<T>): Promise<T> {
  const realIndexRel = await git(wtPath, ['rev-parse', '--git-path', 'index'])
  const realIndex = isAbsolute(realIndexRel) ? realIndexRel : resolve(wtPath, realIndexRel)
  const tmpIndex = join(tmpdir(), `dsh-wt-index-${process.pid}-${randomUUID().slice(0, 8)}`)
  if (existsSync(realIndex)) copyFileSync(realIndex, tmpIndex)
  const env: NodeJS.ProcessEnv = { ...process.env, GIT_INDEX_FILE: tmpIndex }
  try {
    await git(wtPath, ['add', '-A'], { env })
    return await fn(env)
  } finally {
    try {
      if (existsSync(tmpIndex)) unlinkSync(tmpIndex)
    } catch {
      /* best effort */
    }
  }
}

function parseNameStatus(raw: string): WorktreeFileChange[] {
  const out: WorktreeFileChange[] = []
  for (const line of String(raw || '').split('\n')) {
    if (!line.trim()) continue
    const parts = line.split('\t')
    const status = (parts[0] || '').trim()
    const path = (parts[parts.length - 1] || '').trim()
    if (status && path) out.push({ status, path })
  }
  return out
}

function parseConflictPaths(stdout: string): string[] {
  const paths = new Set<string>()
  for (const line of String(stdout || '').split('\n')) {
    // Format from `git merge-tree --write-tree`: `CONFLICT (content): Merge conflict in foo.txt`
    const m = /^CONFLICT\s*\([^)]*\):.*?(?:in|of)\s+(.+?)\s*$/.exec(line.trim())
    if (m?.[1]) paths.add(m[1].trim())
  }
  return [...paths]
}

/** In-memory 3-way conflict check between `repoDir`'s current HEAD and `worktreeTree` (from `git write-tree`). */
async function checkMergeable(
  wt: TaskWorktree,
  worktreeTree: string,
): Promise<{ mergeable: boolean; conflicts: string[] }> {
  const res = await gitRaw(wt.repoDir, [
    'merge-tree',
    '--write-tree',
    `--merge-base=${wt.baseCommit}`,
    'HEAD',
    worktreeTree,
  ])
  if (res.code === 0) return { mergeable: true, conflicts: [] }
  const conflicts = parseConflictPaths(res.stdout)
  return { mergeable: false, conflicts }
}

export async function createTaskWorktree({
  repoDir,
  worktreesRoot,
  taskId,
}: {
  repoDir: string
  worktreesRoot: string
  taskId: string
}): Promise<{ ok: true; worktree: TaskWorktree } | { ok: false; error: string }> {
  const top = await gitTopLevel(repoDir)
  if (!top) return { ok: false, error: `${repoDir} is not a Git repository` }

  let head: string
  try {
    head = await git(top, ['rev-parse', 'HEAD'])
  } catch (error) {
    return { ok: false, error: `repository has no HEAD commit: ${String(error)}` }
  }

  const absSource = resolve(repoDir)
  const relRaw = relative(top, absSource)
  const relSubdir = !relRaw || relRaw === '.' || relRaw.startsWith('..') ? '' : relRaw.split(sep).join('/')

  mkdirSync(worktreesRoot, { recursive: true })
  const safeId = String(taskId)
    .replace(/[^a-zA-Z0-9._-]/g, '-')
    .slice(0, 64)
  const wtPath = join(worktreesRoot, safeId)
  const branch = `ensemble/${safeId}`

  try {
    await git(top, ['worktree', 'add', '-b', branch, wtPath, head])
    const effectiveCwd = relSubdir ? join(wtPath, relSubdir) : wtPath
    return {
      ok: true,
      worktree: {
        repoDir: top,
        sourceCwd: absSource,
        relSubdir,
        path: wtPath,
        cwd: effectiveCwd,
        branch,
        baseCommit: head,
        status: 'active',
        createdAt: new Date().toISOString(),
      },
    }
  } catch (error) {
    return { ok: false, error: `git worktree add failed: ${String(error)}` }
  }
}

export async function inspectTaskWorktree(
  wt: TaskWorktree,
  { includeDiff = false, maxDiffBytes = 128 * 1024 }: { includeDiff?: boolean; maxDiffBytes?: number } = {},
): Promise<WorktreeInspectResult> {
  if (!wt || !existsSync(wt.path)) {
    return { ok: false, exists: false, status: wt?.status, error: 'worktree path does not exist' }
  }
  try {
    const [statusOut, commitsOut, mainStatusOut] = await Promise.all([
      git(wt.path, ['status', '--porcelain=v1'], { trim: false }),
      git(wt.path, ['rev-list', '--count', `${wt.baseCommit}..HEAD`]),
      git(wt.repoDir, ['status', '--porcelain=v1'], { trim: false }).catch(() => ''),
    ])
    const dirtyFiles = statusOut
      ? statusOut
          .split('\n')
          .filter((ln) => ln.length >= 4)
          .map((ln) => ln.slice(3).trim())
          .filter(Boolean)
      : []

    const computed = await withTempIndex(wt.path, async (env) => {
      const [diffStat, nameStatus, treeSha, rawDiff] = await Promise.all([
        git(wt.path, ['diff', '--cached', '--stat', wt.baseCommit], { env }),
        git(wt.path, ['diff', '--cached', '--name-status', wt.baseCommit], { env }),
        git(wt.path, ['write-tree'], { env }),
        includeDiff ? git(wt.path, ['diff', '--cached', wt.baseCommit], { env, trim: false }) : Promise.resolve(''),
      ])
      return { diffStat, files: parseNameStatus(nameStatus), treeSha, rawDiff }
    })

    const commits = Number(commitsOut) || 0
    const hasChanges = computed.files.length > 0 || commits > 0
    const mergeCheck = hasChanges
      ? await checkMergeable(wt, computed.treeSha)
      : { mergeable: true, conflicts: [] as string[] }

    let diff: string | undefined
    let diffTruncated = false
    if (includeDiff) {
      if (computed.rawDiff.length > maxDiffBytes) {
        diff = `${computed.rawDiff.slice(0, maxDiffBytes)}\n... (diff truncated at ${maxDiffBytes} bytes)`
        diffTruncated = true
      } else {
        diff = computed.rawDiff
      }
    }

    return {
      ok: true,
      exists: true,
      branch: wt.branch,
      path: wt.path,
      cwd: wt.cwd || wt.path,
      repoDir: wt.repoDir,
      baseCommit: wt.baseCommit,
      status: wt.status,
      commits,
      dirtyFiles,
      files: computed.files,
      diffStat: computed.diffStat,
      hasChanges,
      mergeable: mergeCheck.mergeable,
      conflicts: mergeCheck.conflicts,
      mainDirty: Boolean(mainStatusOut.trim()),
      ...(includeDiff ? { diff, diffTruncated } : {}),
    }
  } catch (error) {
    return { ok: false, exists: true, error: String(error) }
  }
}

export async function exportWorktreePatch(
  wt: TaskWorktree,
  { patchesDir, taskId, title, summary }: { patchesDir: string; taskId: string; title?: string; summary?: string },
): Promise<{
  ok: boolean
  patchFile?: string
  patchText?: string
  branch?: string
  baseCommit?: string
  files?: WorktreeFileChange[]
  diffStat?: string
  prTitle?: string
  prBody?: string
  applyCommand?: string
  pushCommand?: string
  error?: string
}> {
  if (!wt || !existsSync(wt.path)) return { ok: false, error: 'worktree path does not exist' }
  try {
    const data = await withTempIndex(wt.path, async (env) => {
      const [patchText, diffStat, nameStatus] = await Promise.all([
        git(wt.path, ['diff', '--cached', '--binary', wt.baseCommit], { env, trim: false }),
        git(wt.path, ['diff', '--cached', '--stat', wt.baseCommit], { env }),
        git(wt.path, ['diff', '--cached', '--name-status', wt.baseCommit], { env }),
      ])
      return { patchText, diffStat, files: parseNameStatus(nameStatus) }
    })
    if (!data.patchText.trim()) {
      return { ok: false, error: '当前隔离分支相对于基线没有任何代码改动，无需生成补丁' }
    }
    mkdirSync(patchesDir, { recursive: true })
    const safeId = String(taskId)
      .replace(/[^a-zA-Z0-9._-]/g, '-')
      .slice(0, 64)
    const patchFile = join(patchesDir, `${safeId}.patch`)
    writeFileSync(patchFile, data.patchText, 'utf8')

    const prTitle = String(title || `ensemble: ${safeId}`).slice(0, 120)
    const prBody = [
      `## Summary`,
      summary ? String(summary).slice(0, 800) : `Changes generated in isolated worktree branch \`${wt.branch}\`.`,
      '',
      `## Changed Files (${data.files.length})`,
      ...data.files.slice(0, 30).map((f) => `- \`${f.status}\` \`${f.path}\``),
      ...(data.diffStat ? ['', '```', data.diffStat, '```'] : []),
    ].join('\n')

    return {
      ok: true,
      patchFile,
      patchText: data.patchText,
      branch: wt.branch,
      baseCommit: wt.baseCommit,
      files: data.files,
      diffStat: data.diffStat,
      prTitle,
      prBody,
      applyCommand: `git apply ${patchFile}`,
      pushCommand: `git -C ${wt.path} push -u origin ${wt.branch}`,
    }
  } catch (error) {
    return { ok: false, error: `patch export failed: ${String(error)}` }
  }
}

export async function mergeTaskWorktree(
  wt: TaskWorktree,
  {
    commitMessage,
    strategy = 'merge',
    allowDirtyMain = false,
  }: { commitMessage?: string; strategy?: 'merge' | 'squash'; allowDirtyMain?: boolean } = {},
): Promise<{
  ok: boolean
  code?: string
  committed?: boolean
  merged?: boolean
  strategy?: 'merge' | 'squash'
  mergeCommit?: string
  files?: WorktreeFileChange[]
  conflicts?: string[]
  dirtyFiles?: string[]
  error?: string
}> {
  if (!wt || !existsSync(wt.path)) return { ok: false, code: 'worktree-missing', error: 'worktree path does not exist' }
  if (wt.status && wt.status !== 'active') {
    return { ok: false, code: 'worktree-not-active', error: `worktree 状态已是 ${wt.status}，无法重复合并` }
  }
  const strat: 'merge' | 'squash' = strategy === 'squash' ? 'squash' : 'merge'
  try {
    // 1. Protect main checkout from uncommitted local clobber.
    if (!allowDirtyMain) {
      const mainDirtyOut = await git(wt.repoDir, ['status', '--porcelain=v1'], { trim: false })
      const dirtyFiles = mainDirtyOut
        .split('\n')
        .filter((ln) => ln.length >= 4)
        .map((ln) => ln.slice(3).trim())
        .filter(Boolean)
      if (dirtyFiles.length) {
        return {
          ok: false,
          code: 'main-dirty',
          dirtyFiles,
          error: `主工作区存在 ${dirtyFiles.length} 处未提交改动（${dirtyFiles.slice(0, 4).join('、')}），请先提交或暂存后再合并，避免覆盖本地更改。`,
        }
      }
    }

    // 2. Dry-run conflict check before mutating either branch.
    const pre = await withTempIndex(wt.path, async (env) => {
      const [nameStatus, treeSha] = await Promise.all([
        git(wt.path, ['diff', '--cached', '--name-status', wt.baseCommit], { env }),
        git(wt.path, ['write-tree'], { env }),
      ])
      return { files: parseNameStatus(nameStatus), treeSha }
    })
    const mergeCheck = pre.files.length ? await checkMergeable(wt, pre.treeSha) : { mergeable: true, conflicts: [] }
    if (!mergeCheck.mergeable) {
      return {
        ok: false,
        code: 'merge-conflict',
        conflicts: mergeCheck.conflicts,
        error: `与主分支存在合并冲突${mergeCheck.conflicts.length ? `（${mergeCheck.conflicts.slice(0, 5).join('、')}）` : ''}，已取消合并以保护主工作区；可先导出 patch 或在分支 ${wt.branch} 手动解决冲突。`,
      }
    }

    // 3. Auto-commit uncommitted work inside the isolated worktree.
    const dirty = await git(wt.path, ['status', '--porcelain=v1'], { trim: false })
    let committed = false
    const msg = commitMessage || `ensemble: apply ${wt.branch}`
    if (dirty.trim()) {
      await git(wt.path, ['add', '-A'])
      await git(wt.path, ['-c', 'user.name=dsh-ensemble', '-c', 'user.email=ensemble@local', 'commit', '-m', msg])
      committed = true
    }

    // 4. Perform merge (or squash merge) on main checkout with automatic abort on failure.
    if (strat === 'squash') {
      const sq = await gitRaw(wt.repoDir, ['merge', '--squash', wt.branch])
      if (sq.code !== 0) {
        await gitRaw(wt.repoDir, ['reset', '--merge'])
        return {
          ok: false,
          code: 'merge-conflict',
          conflicts: parseConflictPaths(sq.stdout),
          error: `squash 合并失败，已自动回滚主工作区：${(sq.stderr || sq.stdout).trim().slice(0, 200)}`,
        }
      }
      const staged = await git(wt.repoDir, ['diff', '--cached', '--name-only'])
      if (staged.trim()) {
        await git(wt.repoDir, [...(await identityArgs(wt.repoDir)), 'commit', '-m', msg])
      }
    } else {
      const mg = await gitRaw(wt.repoDir, [...(await identityArgs(wt.repoDir)), 'merge', '--no-edit', wt.branch])
      if (mg.code !== 0) {
        await gitRaw(wt.repoDir, ['merge', '--abort'])
        const conflicts = parseConflictPaths(mg.stdout)
        const isConflict = conflicts.length > 0 || /CONFLICT/.test(mg.stdout)
        const detail = (mg.stderr || mg.stdout).trim().slice(0, 200)
        return {
          ok: false,
          code: isConflict ? 'merge-conflict' : 'merge-failed',
          conflicts,
          error: isConflict
            ? `合并冲突，已自动执行 git merge --abort 保护主工作区：${detail}`
            : `合并失败（非冲突），已自动执行 git merge --abort 保护主工作区：${detail}`,
        }
      }
    }

    const mergeCommit = await git(wt.repoDir, ['rev-parse', 'HEAD']).catch(() => undefined)
    await git(wt.repoDir, ['worktree', 'remove', '--force', wt.path]).catch(() => null)
    await git(wt.repoDir, ['branch', '-D', wt.branch]).catch(() => null)
    return { ok: true, committed, merged: true, strategy: strat, mergeCommit, files: pre.files }
  } catch (error) {
    await gitRaw(wt.repoDir, ['merge', '--abort']).catch(() => null)
    return { ok: false, error: `merge failed: ${String(error)}` }
  }
}

export async function discardTaskWorktree(wt: TaskWorktree): Promise<{ ok: boolean; error?: string }> {
  if (!wt) return { ok: false, error: 'no worktree' }
  try {
    if (existsSync(wt.path)) {
      await git(wt.repoDir, ['worktree', 'remove', '--force', wt.path])
    }
    await git(wt.repoDir, ['worktree', 'prune']).catch(() => null)
    await git(wt.repoDir, ['branch', '-D', wt.branch]).catch(() => null)
    return { ok: true }
  } catch (error) {
    return { ok: false, error: `discard failed: ${String(error)}` }
  }
}
