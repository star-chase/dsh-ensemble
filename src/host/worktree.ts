/**
 * Optional Git Worktree isolation for writer workers.
 * Disabled by default (`worktreeIsolation: false`) so existing workflows are untouched.
 * When enabled on a Git repository, each write task runs in its own worktree branch under
 * `<dataDir>/worktrees/<taskId>`, preventing parallel writers from colliding in the main checkout.
 */
import { execFile } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

export interface TaskWorktree {
  repoDir: string
  path: string
  branch: string
  baseCommit: string
  status: 'active' | 'merged' | 'discarded'
  createdAt: string
  mergedAt?: string
  discardedAt?: string
}

async function git(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync('git', args, {
    cwd,
    maxBuffer: 16 * 1024 * 1024,
    windowsHide: true,
  })
  return stdout.trim()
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

  mkdirSync(worktreesRoot, { recursive: true })
  const safeId = String(taskId)
    .replace(/[^a-zA-Z0-9._-]/g, '-')
    .slice(0, 64)
  const wtPath = join(worktreesRoot, safeId)
  const branch = `ensemble/${safeId}`

  try {
    await git(top, ['worktree', 'add', '-b', branch, wtPath, head])
    return {
      ok: true,
      worktree: {
        repoDir: top,
        path: wtPath,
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

export async function inspectTaskWorktree(wt: TaskWorktree) {
  if (!wt || !existsSync(wt.path)) {
    return { ok: false, exists: false, error: 'worktree path does not exist' }
  }
  try {
    const [statusOut, diffStat, commitsOut] = await Promise.all([
      git(wt.path, ['status', '--porcelain=v1']),
      git(wt.path, ['diff', '--stat', wt.baseCommit]),
      git(wt.path, ['rev-list', '--count', `${wt.baseCommit}..HEAD`]),
    ])
    const dirtyFiles = statusOut
      ? statusOut
          .split('\n')
          .map((ln) => ln.slice(3).trim())
          .filter(Boolean)
      : []
    return {
      ok: true,
      exists: true,
      branch: wt.branch,
      path: wt.path,
      commits: Number(commitsOut) || 0,
      dirtyFiles,
      diffStat,
      status: wt.status,
    }
  } catch (error) {
    return { ok: false, exists: true, error: String(error) }
  }
}

export async function mergeTaskWorktree(
  wt: TaskWorktree,
  { commitMessage }: { commitMessage?: string } = {},
): Promise<{ ok: boolean; committed?: boolean; merged?: boolean; error?: string }> {
  if (!wt || !existsSync(wt.path)) return { ok: false, error: 'worktree path does not exist' }
  try {
    const dirty = await git(wt.path, ['status', '--porcelain=v1'])
    let committed = false
    if (dirty) {
      await git(wt.path, ['add', '-A'])
      await git(wt.path, [
        '-c',
        'user.name=dsh-ensemble',
        '-c',
        'user.email=ensemble@local',
        'commit',
        '-m',
        commitMessage || `ensemble: apply ${wt.branch}`,
      ])
      committed = true
    }
    await git(wt.repoDir, ['merge', '--no-edit', wt.branch])
    await git(wt.repoDir, ['worktree', 'remove', '--force', wt.path]).catch(() => null)
    await git(wt.repoDir, ['branch', '-d', wt.branch]).catch(() => null)
    return { ok: true, committed, merged: true }
  } catch (error) {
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
