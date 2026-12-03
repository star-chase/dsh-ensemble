/**
 * Verifier members: a read-only member checks a writer's finished change (reads the diff, runs tests)
 * and gives a verdict; problems go back to the writer in a bounded fix loop.
 * Shares the unified verdict vocabulary from `report.ts`.
 */
import { briefCheckLine, briefLine } from './brief.js'
import { clipAtBoundary, normalizeVerdict } from './report.js'

export const VERIFY_POLICIES = ['off', 'suggest', 'auto'] as const
export const VERIFY_MAX_ROUNDS = 3
export const VERIFY_DEFAULT_ROUNDS = 2

const clip = (v: unknown, n: number) =>
  String(v ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, n)

/** Team-level verify policy as the user set it (undefined = not set; the board then derives a default). */
export function normalizeVerifyPolicy(v: unknown) {
  if (v === undefined || v === null || v === '') return undefined
  const raw: any = typeof v === 'string' ? { policy: v } : typeof v === 'object' && !Array.isArray(v) ? v : null
  if (!raw) return undefined
  const policy = String(raw.policy || '')
    .trim()
    .toLowerCase()
  if (!(VERIFY_POLICIES as readonly string[]).includes(policy)) return undefined
  const n = Math.round(Number(raw.maxRounds))
  const maxRounds = Number.isFinite(n) && n >= 1 ? Math.min(VERIFY_MAX_ROUNDS, n) : VERIFY_DEFAULT_ROUNDS
  const role = raw.role ? clip(raw.role, 60) : undefined
  return { policy, ...(role ? { role } : {}), maxRounds }
}

export const isVerifierMember = (m: any): boolean => Boolean(m && m.kind === 'verifier')
/** Who may be named as a verifier: a read-only member (verifier-kind or not). Never a member that can write. */
export const canVerify = (m: any): boolean => Boolean(m && m.mode === 'readonly')

/** The policy that applies to one finished task. `plan` is the dispatcher's per-task choice (verifyWith / verify:false). */
export function effectivePolicy(team: any, plan?: any) {
  const set = normalizeVerifyPolicy(team?.verify)
  const hasVerifier = (team?.members || []).some(isVerifierMember)
  const maxRounds = set?.maxRounds || VERIFY_DEFAULT_ROUNDS
  if (set?.policy === 'auto') {
    return {
      policy: 'auto',
      role: plan?.role || set.role,
      teamId: plan?.role ? plan.teamId : undefined,
      maxRounds,
      source: 'team',
    }
  }
  if (!set && hasVerifier) {
    return {
      policy: 'auto',
      role: plan?.role,
      teamId: plan?.role ? plan.teamId : undefined,
      maxRounds,
      source: 'default',
    }
  }
  if (plan?.role) return { policy: 'auto', role: plan.role, teamId: plan.teamId, maxRounds, source: 'task' }
  if (plan?.skip) return { policy: 'off', maxRounds, source: 'task' }
  if (set) return { ...set, maxRounds, source: 'team' }
  return { policy: 'off', maxRounds, source: 'default' }
}

/** Does the verifier's fixed directory see the writer's files? (same dir, or a parent of it) */
export function cwdCovers(verifierCwd?: string | null, writerCwd?: string | null): boolean {
  if (!verifierCwd || !writerCwd) return false
  const a = String(verifierCwd).replace(/\/+$/, '')
  const b = String(writerCwd).replace(/\/+$/, '')
  return a === b || b.startsWith(`${a}/`)
}

export function verifierCandidates({
  teams = [],
  writer,
  modelKeyOf,
}: {
  teams?: any[]
  writer: { teamId?: string | null; role?: string | null; cwd?: string | null; modelKey?: string }
  modelKeyOf: (team: any, member: any) => string
}) {
  const out: any[] = []
  for (const team of teams) {
    if (!team || team.enabled === false) continue
    for (const m of team.members || []) {
      if (!canVerify(m)) continue
      if (team.id === writer.teamId && m.role === writer.role) continue
      const cwd = m.cwd || team.project || null
      if (!cwdCovers(cwd, writer.cwd)) continue
      const model = modelKeyOf(team, m)
      out.push({
        teamId: team.id,
        role: m.role,
        kind: m.kind || null,
        mode: m.mode,
        model,
        sameModel: model === writer.modelKey,
        sameTeam: team.id === writer.teamId,
      })
    }
  }
  const score = (c: any) => (c.sameTeam ? 0 : 4) + (c.sameModel ? 2 : 0) + (c.kind === 'verifier' ? 0 : 1)
  return out.sort((a, b) => score(a) - score(b))
}

export function pickAutoVerifier(cands: any[], policy: any) {
  if (policy?.role) {
    return cands.find((c) => c.role === policy.role && (!policy.teamId || c.teamId === policy.teamId)) || null
  }
  return cands.find((c) => c.kind === 'verifier') || null
}

export { normalizeVerdict }

export function normalizeProblems(v: unknown) {
  return (Array.isArray(v) ? v : [])
    .filter((x) => x && (typeof x === 'object' || typeof x === 'string'))
    .slice(0, 20)
    .map((x: any) =>
      typeof x === 'string'
        ? { path: '', desc: clip(x, 300) }
        : { path: clip(x.path, 200), desc: clip(x.desc || x.description || x.problem, 300) },
    )
    .filter((x) => x.path || x.desc)
}

const fileList = (xs: string[], n = 20) => `${xs.slice(0, n).join('、')}${xs.length > n ? ` 等 ${xs.length} 个` : ''}`

export function composeVerifyPrompt({
  writer,
  round,
  maxRounds,
  writerReportLine,
  changedFiles = [],
  briefCheck,
  previous = [],
  focus,
  worktreeInfo,
}: any): string {
  const activeWt = writer?.worktree?.status === 'active' ? writer.worktree : null
  const lines = [
    `【验收任务·第 ${round}/${maxRounds} 轮】你是验收成员：只做检查，不要修改任何文件（你的权限也不允许写）。`,
    `被验收的任务：${writer.id}（由 ${writer.role || '成员'} 完成）`,
    `目标：${clip(writer.goal, 300)}`,
  ]
  if (activeWt) {
    lines.push(
      `【隔离分支 worktree】写手的改动位于独立分支 ${activeWt.branch}（基线提交 ${String(activeWt.baseCommit || '').slice(0, 12)}），你的工作目录就是该隔离工作树，不会影响主分支。`,
    )
    if (worktreeInfo?.diffStat) {
      lines.push(`分支改动统计：\n${clip(worktreeInfo.diffStat, 600)}`)
    }
    if (worktreeInfo?.conflicts?.length) {
      lines.push(
        `合并预检提示：与当前主分支存在潜在冲突文件（${worktreeInfo.conflicts.slice(0, 8).join('、')}），请一并留意。`,
      )
    }
  }
  if (writer.brief) {
    const b = writer.brief
    if (b.owns?.length) lines.push(`简报·负责：${b.owns.join('、')}`)
    if (b.mustNotTouch?.length) lines.push(`简报·不要碰：${b.mustNotTouch.join('、')}`)
    if (b.done) lines.push(`简报·完成标准：${b.done}`)
  }
  lines.push(`写手的汇报：${writerReportLine || '写手没有提交 member_report'}`)
  lines.push(
    changedFiles.length
      ? `插件文件快照记录的本任务实际改动（以此为准，不要把其它文件算进本任务）：${fileList(changedFiles)}`
      : '插件文件快照没有发现本任务的文件改动。',
  )
  const bl = briefCheckLine(briefCheck)
  if (bl) lines.push(bl)
  const last = previous[previous.length - 1]
  if (last?.problems?.length) {
    lines.push(
      `上一轮提出的问题（确认是否都已修好）：${last.problems
        .slice(0, 6)
        .map((p: any, i: number) => `${i + 1}) ${p.path ? `${p.path}：` : ''}${clip(p.desc, 120)}`)
        .join(' ')}`,
    )
  }
  if (focus) lines.push(`调度员要求重点检查：${clip(focus, 400)}`)
  lines.push(
    '做法：',
    activeWt
      ? `1. 你当前就在该任务的隔离 worktree 中，可直接用只读命令 git status / git diff ${String(activeWt.baseCommit || 'HEAD').slice(0, 12)} 检查本分支全部改动（含新增文件），结合上面列出的文件清单逐项审查代码正确性与边界情况。`
      : '1. 只检查上面「插件文件快照」列出的本任务改动，读这些文件即可。工作区如果是 git 仓库，可以用只读的 git diff 查看这些列出的路径；不要把 git status 或相对 HEAD 的 git diff 当作本任务的改动清单——那里会包含更早任务、或用户已经确认过的改动（例如先前已同意删除的文件）。那些不是本任务造成的，不要标成问题，也不要建议恢复或还原。快照没列出的路径一律视为与本任务无关。',
    '2. 跑与改动相关的测试（Python 项目用 PYTHONDONTWRITEBYTECODE=1 python -m pytest -p no:cacheprovider，避免写缓存文件）。',
    '3. 对照目标和完成标准判断是否达标。只报必须修的真实问题，不要提风格偏好。',
    '最后必须调用 member_report：status=done；verdict=pass（达标）或 fail（有必须修的问题）；problems 每项写 path 和 desc（怎么复现、期望什么）；tests 写跑了哪些命令、结果如何。不要自己修，修复由插件交回写手。',
  )
  return lines.join('\n')
}

export function composeFixPrompt({ writer, round, maxRounds, verifierRole, entry }: any): string {
  const problems = entry?.problems || []
  const lines = [
    `【验收未通过·第 ${round} 轮反馈】验收成员 ${verifierRole || ''} 检查了你在任务 ${writer.id} 里的改动，结论是还不能交付：`,
    ...(problems.length
      ? problems.slice(0, 10).map((p: any, i: number) => `${i + 1}. ${p.path ? `${p.path}：` : ''}${clip(p.desc, 300)}`)
      : ['（验收成员没有列出具体问题，见下面的说明）']),
  ]
  if (entry?.summary) lines.push(`验收说明：${clipAtBoundary(entry.summary, 300)}`)
  if (entry?.tests) lines.push(`验收跑过的测试：${clipAtBoundary(entry.tests, 300)}`)
  lines.push(
    `原目标：${clip(writer.originalGoal || writer.goal, 300)}`,
    `请只修上面这些问题，不要扩大改动范围。不要还原、恢复或 git checkout / git restore 更早任务里已经发生、或用户已经确认过的改动（尤其是已同意删除的文件）；那些不是本任务的问题。修完自己跑一下相关测试，然后用 member_report 汇报（filesChanged 写本轮改动）。插件会自动交给验收成员复验（最多 ${maxRounds} 轮）。`,
  )
  return lines.join('\n')
}

export const VERIFY_STATUS_TEXT: Record<string, string> = {
  suggested: '待验收',
  verifying: '验收中',
  fixing: '验收未通过·修复中',
  passed: '验收通过',
  failed: '验收未通过',
  unknown: '验收无结论',
  error: '验收出错',
  cancelled: '验收已取消',
  skipped: '未验收（无改动）',
  unavailable: '无可用验收成员',
}

export function verificationLabel(v: any): string {
  if (!v?.status) return ''
  const base = VERIFY_STATUS_TEXT[v.status] || v.status
  const round = v.round ? `第 ${v.round}/${v.maxRounds || VERIFY_DEFAULT_ROUNDS} 轮` : ''
  if (['verifying', 'fixing', 'passed', 'failed'].includes(v.status) && round) return `${base}（${round}）`
  return base
}

export function verdictLine(entry: any, { max = 80 } = {}): string {
  if (!entry) return ''
  const head = entry.verdict === 'pass' ? '验收通过' : entry.verdict === 'fail' ? '验收未通过' : '验收无结论'
  const probs = (entry.problems || [])
    .slice(0, 3)
    .map((p: any) => `${p.path ? `${p.path}：` : ''}${clipAtBoundary(p.desc, 50)}`)
  const bits = [`${head}：${clipAtBoundary(entry.summary || '', max)}`]
  if (probs.length) bits.push(`问题 ${(entry.problems || []).length} 项（${probs.join('；')}）`)
  if (entry.verifierChanged?.length)
    bits.push(`注意：验收成员改动了文件 ${entry.verifierChanged.slice(0, 3).join('、')}`)
  return bits.join('；')
}

export { briefLine }
