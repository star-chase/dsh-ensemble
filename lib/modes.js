/**
 * Hard-coded member modes. No rule files, no per-team policy layers.
 *
 *   readonly  -> native preset `read-only`; file-edit tools are denied here
 *   write     -> native preset `workspace-write`
 *   auto      -> native `auto` preset when the (experimental) Auto review
 *                layer is live, else `workspace-write` plus the plugin
 *                auto-approving escalation asks that pass the hard floor
 *
 * The mode is fixed when the member's session is created. The worker cannot
 * change it; only the user (HTTP/board) or an in-scope dispatcher can change a
 * member's mode, and that only affects sessions created afterwards (plus a
 * resident session, which is re-pinned).
 *
 * Gaps the native modes leave open, plugged by `checkToolCall` below (a small
 * fixed check in `tools/pre-execute`, not configurable):
 *   - readonly must also block file-edit tools and any sandbox escalation
 *   - optional `writeGlobs` (e.g. ['**\/*.md']) restricts which files a member
 *     may write; write-like bash is refused for such members
 *   - global floor for every managed member: no network installs/fetches and
 *     no writes outside the task cwd (native workspace-write also allows /tmp)
 */
import { realpathSync } from 'node:fs'
import { basename, dirname, isAbsolute, relative, resolve, sep } from 'node:path'

export const MEMBER_MODES = ['readonly', 'write', 'auto']
export const DEFAULT_MODE = 'write'

// Built-in destructive command patterns held for approval by default (used when config.riskPatterns is omitted).
export const DEFAULT_RISK_PATTERNS = [
  '\\brm\\s+(?:-[a-z]*r[a-z]*\\b|--recursive\\b)',
  '\\bgit\\s+reset\\s+--hard\\b',
  '\\bgit\\s+clean\\s+-[a-z]*f',
  '\\bgit\\s+push\\b[^;\\n]*(?:--force\\b|--force-with-lease\\b|\\s-f\\b)',
  '\\bDROP\\s+(?:TABLE|DATABASE|SCHEMA)\\b',
  '\\bTRUNCATE\\s+TABLE\\b',
  '\\bsudo\\b',
  '\\bsu\\s',
  '\\bmkfs\\b',
  '\\bdd\\s',
  '\\bshred\\b',
  '\\bchmod\\s+-R\\b',
  '\\bchown\\s+-R\\b',
  '>\\s*/dev/(?!null\\b|stdout\\b|stderr\\b|tty\\b)',
]

// Commands the dispatcher itself would have to ask the user about in `approvalMode: dispatcher`.
export const DEFAULT_ESCALATE_PATTERNS = [
  'git\\s+push',
  'git\\s+reset\\s+--hard',
  'git\\s+clean',
  '\\bsudo\\b',
  '\\bsu\\s',
  'curl\\b',
  'wget\\b',
  '\\bssh\\b',
  '\\bscp\\b',
  'chmod\\s+-R',
  'chown\\b',
  '\\bmkfs',
  '\\bdd\\s',
  'DROP\\s+(?:TABLE|DATABASE|SCHEMA)',
  'TRUNCATE\\s+TABLE',
  '>\\s*/dev/(?!null\\b|stdout\\b|stderr\\b|tty\\b)',
]

const LIFECYCLES = ['ephemeral', 'resident']

export function isMemberMode(v) {
  return MEMBER_MODES.includes(String(v))
}

export function isLifecycle(v) {
  return LIFECYCLES.includes(String(v))
}

export function normalizeMode(v) {
  return isMemberMode(v) ? String(v) : DEFAULT_MODE
}

export function normalizeGlobs(v) {
  if (!Array.isArray(v)) return undefined
  const list = v.map((x) => String(x).trim()).filter(Boolean)
  return list.length ? list : undefined
}

export function nativePresetFor(mode, { autoLive = false } = {}) {
  if (mode === 'readonly') return 'read-only'
  if (mode === 'auto' && autoLive) return 'auto'
  return 'workspace-write'
}

/** Glob -> RegExp. Supports `**`, `*`, `?`; `**\/` matches zero or more dirs. */
export function globToRegExp(glob) {
  let re = ''
  const g = String(glob).replace(/^\.\//, '')
  for (let i = 0; i < g.length; i += 1) {
    const c = g[i]
    if (c === '*') {
      if (g[i + 1] === '*') {
        if (g[i + 2] === '/') { re += '(?:.*/)?'; i += 2 } else { re += '.*'; i += 1 }
      } else re += '[^/]*'
    } else if (c === '?') re += '[^/]'
    else if ('\\^$+.()|{}[]'.includes(c)) re += `\\${c}`
    else re += c
  }
  return new RegExp(`^${re}$`)
}

export function matchesGlobs(relPath, globs) {
  const p = String(relPath).split(sep).join('/')
  return (globs || []).some((g) => globToRegExp(g).test(p))
}

export const FILE_WRITE_TOOLS = new Set([
  'write', 'edit', 'str_replace_editor', 'str_replace_based_edit_tool', 'apply_patch', 'multi_edit', 'notebook_edit',
])

export function pathArg(args) {
  if (!args || typeof args !== 'object') return ''
  return String(args.file_path || args.path || args.target_file || args.filePath || '')
}

/** Resolve a path including symlinks on the deepest existing ancestor. */
export function realResolve(p) {
  const abs = resolve(p)
  const tail = []
  let cur = abs
  while (true) {
    try {
      const real = realpathSync(cur)
      return tail.length ? resolve(real, ...tail.reverse()) : real
    } catch {
      const parent = dirname(cur)
      if (parent === cur) return abs
      tail.push(basename(cur))
      cur = parent
    }
  }
}

export function insideCwd(cwd, target) {
  if (!cwd) return false
  const abs = isAbsolute(target) ? resolve(target) : resolve(cwd, target)
  const realCwd = realResolve(cwd)
  const realTarget = realResolve(abs)
  const rel = relative(realCwd, realTarget)
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

// ---- bash heuristics (best effort; the native sandbox is the real fence) ----

const NET_TOOLS = String.raw`(?:pip3?|pipx|uv|poetry|conda|mamba|npm|pnpm|yarn|bun|apt(?:-get)?|apk|yum|dnf|brew|gem|cargo|go|composer|dotnet|nuget)`
const NET_RE = [
  new RegExp(String.raw`(?:^|[\s;&|(])${NET_TOOLS}\s+(?:-\S+\s+)*(?:install|add|i|get|update|upgrade|fetch|download|publish)\b`),
  /(?:^|[\s;&|(])python3?\s+(?:-\S+\s+)*-m\s+(?:pip|ensurepip)\b/,
  /(?:^|[\s;&|(])(?:curl|wget|ssh|scp|sftp|rsync|nc|ncat|telnet|ftp|npx|pnpx|bunx)\b/,
  /(?:^|[\s;&|(])git\s+(?:-\S+\s+)*(?:clone|fetch|pull|push|remote\s+add|submodule)\b/,
]

export function networkInstallIn(cmd) {
  const c = String(cmd || '')
  return NET_RE.some((re) => re.test(c))
}

function stripQuotes(t) {
  return t.replace(/^['"]|['"]$/g, '')
}

const SAFE_DEV = new Set(['/dev/null', '/dev/stdout', '/dev/stderr', '/dev/tty'])

function stripSegmentWrap(seg) {
  return seg.trim().replace(/^[({]+\s*/, '').replace(/\s*[)}]+$/, '').trim()
}

function splitCommandSegments(cmd) {
  return String(cmd || '')
    .split(/&&|\|\||;|\||\r?\n/)
    .map(stripSegmentWrap)
    .filter((s) => s && !s.startsWith('#'))
}

function resolveWithVirtualCwd(target, virtualCwd) {
  if (!target || !virtualCwd || /^(~|\$)/.test(target) || isAbsolute(target)) return target
  return resolve(virtualCwd, target)
}

function extractSegmentTargets(seg, virtualCwd) {
  const targets = []
  for (const m of seg.matchAll(/(?:^|[^<>&0-9])\d?>>?\s*([^\s;&|)\r\n]+)/g)) {
    const t = stripQuotes(m[1])
    if (t && !SAFE_DEV.has(t)) targets.push(resolveWithVirtualCwd(t, virtualCwd))
  }
  const toks = seg.split(/\s+/).map(stripQuotes).filter(Boolean)
  if (!toks.length) return { verb: '', toks, rest: [], targets, nextCwd: virtualCwd }
  let i = 0
  while (i < toks.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(toks[i])) i += 1
  const verb = (toks[i] || '').replace(/^.*\//, '')
  const rest = []
  for (let j = i + 1; j < toks.length; j += 1) {
    const tk = toks[j]
    if (/^\d?>>?$/.test(tk)) { j += 1; continue } // skip redirect operator + its path (already captured above)
    if (/^\d?>>?.+/.test(tk) || tk.startsWith('-')) continue
    rest.push(tk)
  }
  let nextCwd = virtualCwd
  if (verb === 'cd') {
    const dir = rest[0] || '~'
    if (/^(~|\$)/.test(dir)) nextCwd = dir
    else nextCwd = virtualCwd && !isAbsolute(dir) ? resolve(virtualCwd, dir) : dir
  } else if (['touch', 'mkdir', 'rm', 'rmdir', 'tee', 'truncate', 'chmod', 'chown', 'unlink', 'shred'].includes(verb)) {
    for (const r of rest) targets.push(resolveWithVirtualCwd(r, virtualCwd))
  } else if (['cp', 'mv', 'ln', 'install'].includes(verb) && rest.length) {
    targets.push(resolveWithVirtualCwd(rest[rest.length - 1], virtualCwd))
  } else if (verb === 'dd') {
    for (const t of toks) if (t.startsWith('of=')) targets.push(resolveWithVirtualCwd(t.slice(3), virtualCwd))
  } else if (verb === 'sed' && toks.some((t) => /^-[a-zA-Z]*i/.test(t) || t === '--in-place')) {
    for (const r of rest.slice(1)) targets.push(resolveWithVirtualCwd(r, virtualCwd))
  }
  return { verb, toks, rest, targets: targets.filter((t) => t && !SAFE_DEV.has(t)), nextCwd }
}

/** Targets of write-like shell operations (redirects and common mutators), across newlines and compound commands. */
export function bashWriteTargets(cmd) {
  const targets = []
  let virtualCwd = null
  for (const seg of splitCommandSegments(cmd)) {
    const info = extractSegmentTargets(seg, virtualCwd)
    virtualCwd = info.nextCwd
    targets.push(...info.targets)
  }
  return targets.filter((t) => t && !SAFE_DEV.has(t))
}

const STATIC_WRITE_VERBS = new Set([
  'touch', 'mkdir', 'rm', 'rmdir', 'tee', 'truncate', 'chmod', 'chown', 'unlink', 'shred', 'cp', 'mv', 'ln', 'install', 'dd',
])
const STATIC_READ_VERBS = new Set([
  'cd', 'echo', 'printf', 'true', 'false', 'test', '[', 'ls', 'cat', 'head', 'tail', 'wc', 'grep', 'rg', 'pwd', 'stat', 'basename', 'dirname',
])
const DYNAMIC_OR_UNSAFE_VERBS = new Set([
  'sh', 'bash', 'zsh', 'dash', 'ksh', 'fish', 'python', 'python3', 'node', 'deno', 'bun', 'perl', 'ruby', 'php', 'awk', 'gawk', 'eval', 'exec', 'source', '.', 'xargs', 'env', 'find', 'tar', 'rsync',
])

/**
 * Whitelist-based static check for `approvalMode: dispatcher`.
 * Any command substitution, interpreter, or unverified verb escalates to the user rather than letting the dispatcher wave it through.
 */
export function analyzeBashForDispatcher(cmd, { cwd = null } = {}) {
  const c = String(cmd || '').trim()
  if (!c) return { verifiable: false, targets: [], reason: '空命令，无法静态确认范围' }
  if (/\$\(|`|<\(|>\(/.test(c)) {
    return { verifiable: false, targets: [], reason: '命令包含命令替换或进程替换，无法静态确认写目标' }
  }
  const segs = splitCommandSegments(c)
  if (!segs.length) return { verifiable: false, targets: [], reason: '无法解析命令段' }
  const targets = []
  let virtualCwd = cwd || null
  for (const seg of segs) {
    const info = extractSegmentTargets(seg, virtualCwd)
    const verb = info.verb
    if (!verb) continue
    if (DYNAMIC_OR_UNSAFE_VERBS.has(verb)) {
      return { verifiable: false, targets, reason: `命令包含无法静态确认写目标的程序「${verb}」` }
    }
    if (verb === 'cd') {
      const dir = info.rest[0] || '~'
      if (/[$`~]/.test(dir)) {
        return { verifiable: false, targets, reason: `cd 目标「${dir}」含变量或 ~，无法静态确认范围` }
      }
      virtualCwd = info.nextCwd
      continue
    }
    if (verb === 'sed') {
      const inPlace = info.toks.some((t) => /^-[a-zA-Z]*i/.test(t) || t === '--in-place')
      if (!inPlace && !info.targets.length) continue
      if (inPlace && info.targets.length) { targets.push(...info.targets); continue }
      return { verifiable: false, targets, reason: 'sed 命令无法静态确认写目标' }
    }
    if (STATIC_WRITE_VERBS.has(verb) || STATIC_READ_VERBS.has(verb)) {
      targets.push(...info.targets)
      continue
    }
    return { verifiable: false, targets, reason: `命令包含未知子命令「${verb}」，无法静态确认写目标` }
  }
  return { verifiable: true, targets }
}

const MUTATING_RE = [
  /(?:^|[^<>&0-9])\d?>>?\s*(?!\/dev\/(?:null|stdout|stderr)\b)[^\s&]/,
  /(?:^|[\s;&|(])(?:sed|perl)\s+(?:-\S+\s+)*-[a-zA-Z]*i/,
  /(?:^|[\s;&|(])(?:tee|cp|mv|rm|rmdir|touch|mkdir|ln|truncate|install|dd|chmod|chown|patch|shred|unlink)\b/,
  /(?:^|[\s;&|(])git\s+(?:-\S+\s+)*(?:add|commit|apply|am|checkout|restore|reset|stash|clean|rm|mv|merge|rebase|cherry-pick|revert|switch)\b/,
  /python3?\s+-c\s+.*open\([^)]*['"][wax+]/,
]

export function bashLooksMutating(cmd) {
  return MUTATING_RE.some((re) => re.test(String(cmd || '')))
}

/**
 * Hard check for one managed worker tool call.
 * @returns {{code:string, reason:string}|null} null means pass.
 */
export function checkToolCall({ mode, writeGlobs, cwd, toolName, args }) {
  const m = normalizeMode(mode)
  const esc = args?.sandbox_permissions
  if (m === 'readonly') {
    if (FILE_WRITE_TOOLS.has(toolName)) {
      return { code: 'readonly-edit', reason: `readonly member: file-edit tool "${toolName}" is blocked` }
    }
    if (esc !== undefined && esc !== 'read-only') {
      return { code: 'readonly-escalate', reason: 'readonly member: sandbox escalation is blocked' }
    }
  }
  if (FILE_WRITE_TOOLS.has(toolName)) {
    const target = pathArg(args)
    if (target && cwd && !insideCwd(cwd, target)) {
      return { code: 'outside-cwd', reason: `write outside the task cwd is blocked: ${target}` }
    }
    const globs = normalizeGlobs(writeGlobs)
    if (globs && target) {
      const abs = isAbsolute(target) ? resolve(target) : resolve(cwd || '.', target)
      const rel = cwd ? relative(resolve(cwd), abs) : target
      if (!matchesGlobs(rel, globs)) {
        return { code: 'write-glob', reason: `this member may only write files matching ${globs.join(', ')}: ${target}` }
      }
    }
  }
  if (toolName === 'bash') {
    const cmd = String(args?.command || '')
    if (/\/dispatch-board\/|x-board-user-token/i.test(cmd)) {
      return { code: 'board-api', reason: 'managed workers may not call the board API (user-only; it also needs a token they do not have)' }
    }
    if (networkInstallIn(cmd)) {
      return { code: 'network', reason: 'network installs/fetches are blocked for managed workers' }
    }
    if (cwd) {
      const bad = bashWriteTargets(cmd).find((t) => /^(~|\$)/.test(t) || !insideCwd(cwd, t))
      if (bad) return { code: 'outside-cwd', reason: `write outside the task cwd is blocked: ${bad}` }
    }
    const globs = normalizeGlobs(writeGlobs)
    if (globs && bashLooksMutating(cmd)) {
      return { code: 'write-glob', reason: `this member may only write files matching ${globs.join(', ')}; use the edit/write tool for those files, not shell writes` }
    }
  }
  return null
}
