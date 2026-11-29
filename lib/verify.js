/**
 * Verifier members: a read-only member checks a writer's finished change (reads the diff, runs tests)
 * and gives a verdict; problems go back to the writer in a bounded fix loop.
 *
 * Pure helpers only (policy, candidates, prompts, verdict text). The board owns the task records.
 * Tiers stay as they are: creating a verifier member is a user decision (team form / confirm card);
 * routing a finished change to one is a tier-1 dispatcher action (dispatch_verify_task), or automatic
 * when the team's effective policy is `auto` — the default when a verifier member exists, or when the
 * user set it. The plugin validates; it never picks a member the dispatcher or the user did not name,
 * except in `auto` mode (default or user-set). `verify:false` cannot skip an effective `auto`
 * (user-set, or the default when a verifier member exists).
 */
import { clipAtBoundary } from './report.js'
import { briefLine, briefCheckLine } from './brief.js'

export const VERIFY_POLICIES = ['off', 'suggest', 'auto']
export const VERIFY_MAX_ROUNDS = 3
export const VERIFY_DEFAULT_ROUNDS = 2

const clip = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n)

/** Team-level verify policy as the user set it (undefined = not set; the board then derives a default). */
export function normalizeVerifyPolicy(v) {
  if (v === undefined || v === null || v === '') return undefined
  const raw = typeof v === 'string' ? { policy: v } : (typeof v === 'object' && !Array.isArray(v) ? v : null)
  if (!raw) return undefined
  const policy = String(raw.policy || '').trim().toLowerCase()
  if (!VERIFY_POLICIES.includes(policy)) return undefined
  const n = Math.round(Number(raw.maxRounds))
  const maxRounds = Number.isFinite(n) && n >= 1 ? Math.min(VERIFY_MAX_ROUNDS, n) : VERIFY_DEFAULT_ROUNDS
  const role = raw.role ? clip(raw.role, 60) : undefined
  return { policy, ...(role ? { role } : {}), maxRounds }
}

export const isVerifierMember = (m) => !!m && m.kind === 'verifier'
/** Who may be named as a verifier: a read-only member (verifier-kind or not). Never a member that can write. */
export const canVerify = (m) => !!m && m.mode === 'readonly'

/** The policy that applies to one finished task. `plan` is the dispatcher's per-task choice (verifyWith / verify:false). */
export function effectivePolicy(team, plan) {
  const set = normalizeVerifyPolicy(team?.verify)
  const hasVerifier = (team?.members || []).some(isVerifierMember)
  const maxRounds = set?.maxRounds || VERIFY_DEFAULT_ROUNDS
  // Effective auto (user-set, or unset policy with a verifier present) cannot be skipped with verify:false.
  if (set?.policy === 'auto') return { policy: 'auto', role: plan?.role || set.role, teamId: plan?.role ? plan.teamId : undefined, maxRounds, source: 'team' }
  if (!set && hasVerifier) return { policy: 'auto', role: plan?.role, teamId: plan?.role ? plan.teamId : undefined, maxRounds, source: 'default' }
  if (plan?.role) return { policy: 'auto', role: plan.role, teamId: plan.teamId, maxRounds, source: 'task' }
  if (plan?.skip) return { policy: 'off', maxRounds, source: 'task' }
  if (set) return { ...set, maxRounds, source: 'team' }
  return { policy: 'off', maxRounds, source: 'default' }
}

/** Does the verifier's fixed directory see the writer's files? (same dir, or a parent of it) */
export function cwdCovers(verifierCwd, writerCwd) {
  if (!verifierCwd || !writerCwd) return false
  const a = String(verifierCwd).replace(/\/+$/, '')
  const b = String(writerCwd).replace(/\/+$/, '')
  return a === b || b.startsWith(`${a}/`)
}

/**
 * Rank the members that could verify a writer's task: same team first, a different model before the
 * writer's model, verifier-kind before a plain read-only member.
 * @param {{teams:object[], writer:{teamId,role,cwd,modelKey}, modelKeyOf:(team,member)=>string}} input
 */
export function verifierCandidates({ teams = [], writer, modelKeyOf }) {
  const out = []
  for (const team of teams) {
    if (!team || team.enabled === false) continue
    for (const m of team.members || []) {
      if (!canVerify(m)) continue
      if (team.id === writer.teamId && m.role === writer.role) continue
      const cwd = m.cwd || team.project || null
      if (!cwdCovers(cwd, writer.cwd)) continue
      const model = modelKeyOf(team, m)
      out.push({ teamId: team.id, role: m.role, kind: m.kind || null, mode: m.mode, model, sameModel: model === writer.modelKey, sameTeam: team.id === writer.teamId })
    }
  }
  const score = (c) => (c.sameTeam ? 0 : 4) + (c.sameModel ? 2 : 0) + (c.kind === 'verifier' ? 0 : 1)
  return out.sort((a, b) => score(a) - score(b))
}

/** `auto` routing: the user's pinned role, else the best verifier-kind candidate (never a plain read-only member). */
export function pickAutoVerifier(cands, policy) {
  if (policy?.role) return cands.find((c) => c.role === policy.role && (!policy.teamId || c.teamId === policy.teamId)) || null
  return cands.find((c) => c.kind === 'verifier') || null
}

const PASS = new Set(['pass', 'passed', 'ok', 'approve', 'approved', 'accept', 'accepted', '通过', '验收通过'])
const FAIL = new Set(['fail', 'failed', 'reject', 'rejected', 'needs-fix', 'needs_fix', '不通过', '未通过', '验收未通过'])
export function normalizeVerdict(v) {
  const s = String(v ?? '').trim().toLowerCase()
  if (PASS.has(s)) return 'pass'
  if (FAIL.has(s)) return 'fail'
  return null
}

export function normalizeProblems(v) {
  return (Array.isArray(v) ? v : []).filter((x) => x && (typeof x === 'object' || typeof x === 'string')).slice(0, 20)
    .map((x) => (typeof x === 'string' ? { path: '', desc: clip(x, 300) } : { path: clip(x.path, 200), desc: clip(x.desc || x.description || x.problem, 300) }))
    .filter((x) => x.path || x.desc)
}

const fileList = (xs, n = 20) => `${xs.slice(0, n).join('、')}${xs.length > n ? ` 等 ${xs.length} 个` : ''}`

/** The verifier's task prompt (the member's own report schema carries the verdict back). */
export function composeVerifyPrompt({ writer, round, maxRounds, writerReportLine, changedFiles = [], briefCheck, previous = [], focus }) {
  const lines = [
    `【验收任务·第 ${round}/${maxRounds} 轮】你是验收成员：只做检查，不要修改任何文件（你的权限也不允许写）。`,
    `被验收的任务：${writer.id}（由 ${writer.role || '成员'} 完成）`,
    `目标：${clip(writer.goal, 300)}`,
  ]
  if (writer.brief) {
    const b = writer.brief
    if (b.owns?.length) lines.push(`简报·负责：${b.owns.join('、')}`)
    if (b.mustNotTouch?.length) lines.push(`简报·不要碰：${b.mustNotTouch.join('、')}`)
    if (b.done) lines.push(`简报·完成标准：${b.done}`)
  }
  lines.push(`写手的汇报：${writerReportLine || '写手没有提交 member_report'}`)
  lines.push(changedFiles.length ? `插件文件快照记录的本任务实际改动（以此为准，不要把其它文件算进本任务）：${fileList(changedFiles)}` : '插件文件快照没有发现本任务的文件改动。')
  const bl = briefCheckLine(briefCheck)
  if (bl) lines.push(bl)
  const last = previous[previous.length - 1]
  if (last?.problems?.length) lines.push(`上一轮提出的问题（确认是否都已修好）：${last.problems.slice(0, 6).map((p, i) => `${i + 1}) ${p.path ? p.path + '：' : ''}${clip(p.desc, 120)}`).join(' ')}`)
  if (focus) lines.push(`调度员要求重点检查：${clip(focus, 400)}`)
  lines.push(
    '做法：',
    '1. 只检查上面「插件文件快照」列出的本任务改动，读这些文件即可。工作区如果是 git 仓库，可以用只读的 git diff 查看这些列出的路径；不要把 git status 或相对 HEAD 的 git diff 当作本任务的改动清单——那里会包含更早任务、或用户已经确认过的改动（例如先前已同意删除的文件）。那些不是本任务造成的，不要标成问题，也不要建议恢复或还原。快照没列出的路径一律视为与本任务无关。',
    '2. 跑与改动相关的测试（Python 项目用 PYTHONDONTWRITEBYTECODE=1 python -m pytest -p no:cacheprovider，避免写缓存文件）。',
    '3. 对照目标和完成标准判断是否达标。只报必须修的真实问题，不要提风格偏好。',
    '最后必须调用 member_report：status=done；verdict=pass（达标）或 fail（有必须修的问题）；problems 每项写 path 和 desc（怎么复现、期望什么）；tests 写跑了哪些命令、结果如何。不要自己修，修复由插件交回写手。',
  )
  return lines.join('\n')
}

/** The writer's fix-round prompt (its brief block is added by the board as for any task). */
export function composeFixPrompt({ writer, round, maxRounds, verifierRole, entry }) {
  const problems = entry?.problems || []
  const lines = [
    `【验收未通过·第 ${round} 轮反馈】验收成员 ${verifierRole || ''} 检查了你在任务 ${writer.id} 里的改动，结论是还不能交付：`,
    ...(problems.length ? problems.slice(0, 10).map((p, i) => `${i + 1}. ${p.path ? p.path + '：' : ''}${clip(p.desc, 300)}`) : ['（验收成员没有列出具体问题，见下面的说明）']),
  ]
  if (entry?.summary) lines.push(`验收说明：${clipAtBoundary(entry.summary, 300)}`)
  if (entry?.tests) lines.push(`验收跑过的测试：${clipAtBoundary(entry.tests, 300)}`)
  lines.push(
    `原目标：${clip(writer.originalGoal || writer.goal, 300)}`,
    `请只修上面这些问题，不要扩大改动范围。不要还原、恢复或 git checkout / git restore 更早任务里已经发生、或用户已经确认过的改动（尤其是已同意删除的文件）；那些不是本任务的问题。修完自己跑一下相关测试，然后用 member_report 汇报（filesChanged 写本轮改动）。插件会自动交给验收成员复验（最多 ${maxRounds} 轮）。`,
  )
  return lines.join('\n')
}

export const VERIFY_STATUS_TEXT = {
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

/** Short label for the board / snapshot. */
export function verificationLabel(v) {
  if (!v?.status) return ''
  const base = VERIFY_STATUS_TEXT[v.status] || v.status
  const round = v.round ? `第 ${v.round}/${v.maxRounds || VERIFY_DEFAULT_ROUNDS} 轮` : ''
  if (['verifying', 'fixing', 'passed', 'failed'].includes(v.status) && round) return `${base}（${round}）`
  return base
}

/** One short line about the verifier's verdict (for wakes). */
export function verdictLine(entry, { max = 80 } = {}) {
  if (!entry) return ''
  const head = entry.verdict === 'pass' ? '验收通过' : (entry.verdict === 'fail' ? '验收未通过' : '验收无结论')
  const probs = (entry.problems || []).slice(0, 3).map((p) => `${p.path ? p.path + '：' : ''}${clipAtBoundary(p.desc, 50)}`)
  const bits = [`${head}：${clipAtBoundary(entry.summary || '', max)}`]
  if (probs.length) bits.push(`问题 ${(entry.problems || []).length} 项（${probs.join('；')}）`)
  if (entry.verifierChanged?.length) bits.push(`注意：验收成员改动了文件 ${entry.verifierChanged.slice(0, 3).join('、')}`)
  return bits.join('；')
}

export { briefLine }
