/**
 * Data for the per-session「合奏」tab (overview / board / members / graph), assembled from:
 *  - the dispatcher session's own conversation (genuine user messages and replies),
 *  - the interaction log rows (dispatch, report, verify, problems, ...),
 *  - the tasks (brief, report, verification history), each of which is a "thread".
 * Pure function, no I/O: deduplicates monitor nudges that appear in both conversation events and interaction rows.
 */

const clip = (v: unknown, n: number) =>
  String(v ?? '')
    .trim()
    .slice(0, n)

/** The text of a user message as the human typed it (plugin wake notices and runtime snapshots are not the human). */
export function humanText(raw: unknown): string {
  const text = String(raw ?? '').trim()
  if (!text) return ''
  const wrapped = text.match(/用户说：「([\s\S]*?)」\s*(?:\n|$)/)
  if (text.startsWith('【用户最新指令') && wrapped) return wrapped[1].trim()
  if (/^(Current runtime context|\[dispatch-|\[mock|\[demo|<system-reminder>)/.test(text)) return ''
  if (text.startsWith('【')) return ''
  return text
}

const TAGS: Record<string, string> = {
  dispatch: '派单',
  note: '插话',
  cancel: '取消',
  reassign: '改派',
  verify: '交验收',
  resubmit: '复验',
  problems: '验收问题',
  done: '完成',
  failed: '失败',
  nudge: '监控',
  overlap: '路径重叠',
  'approval-ask': '请求审批',
  approval: '审批决定',
  'auto-approval': '自动放行',
  'dispatcher-approval': '调度员放行',
  'member-add': '新成员',
  'member-remove': '移除成员',
  'worktree-merge': '合并分支',
  'worktree-discard': '丢弃分支',
  'worktree-patch': '导出补丁',
  handoff: '产物交接',
  'dep-wait': '等待依赖',
  'dep-failed': '依赖失败',
}
const REPORT_TAG: Record<string, string> = { done: '完成', blocked: '受阻', partial: '部分完成', failed: '失败' }
const VERDICT_TAG: Record<string, string> = { pass: '通过', fail: '未通过', unknown: '无结论' }
const NUDGE_DEDUPE_WINDOW_MS = 10000

function briefText(brief: any): string {
  if (!brief || typeof brief !== 'object') return ''
  const out: string[] = []
  if (brief.owns?.length) out.push('负责：' + brief.owns.map((p: string) => `\`${p}\``).join('、'))
  if (brief.mustNotTouch?.length) out.push('不要碰：' + brief.mustNotTouch.map((p: string) => `\`${p}\``).join('、'))
  if (brief.done) out.push(`完成标准：${brief.done}`)
  return out.join('\n')
}

function reportText(rep: any): string {
  if (!rep) return ''
  const out: string[] = []
  if (rep.summary) out.push(String(rep.summary))
  const files = (rep.filesChanged || []).map((f: any) => `- \`${f.path || f}\`${f.why ? ` — ${f.why}` : ''}`)
  if (files.length) out.push(`改了：\n${files.join('\n')}`)
  if (rep.unfinished) out.push(`没做完：${rep.unfinished}`)
  if (rep.outOfScope?.length) {
    out.push('超出范围：' + rep.outOfScope.map((p: any) => `\`${p.path || p}\``).join('、'))
  }
  if (rep.notes) out.push(String(rep.notes))
  return out.join('\n\n')
}

function verdictText(entry: any): string {
  if (!entry) return ''
  const out: string[] = []
  if (entry.summary) out.push(String(entry.summary))
  if (entry.problems?.length) {
    out.push(
      '问题：\n' +
        entry.problems
          .map((p: any) => `- ${p.path ? `\`${p.path}\` ` : ''}${p.desc || p.description || ''}`)
          .join('\n'),
    )
  }
  if (entry.tests) out.push(`测试：\`${entry.tests}\``)
  return out.join('\n\n')
}

export function buildSwarmBoard({
  rows = [],
  tasks = [],
  events = [],
}: {
  rows?: any[]
  tasks?: any[]
  events?: Array<{ type: string; text?: string; at?: string }>
} = {}) {
  const byId = new Map<string, any>(tasks.map((t) => [t.id, t]))
  const posts: any[] = []
  const push = (p: Record<string, any>) =>
    posts.push({ kind: 'note', tag: '', text: '', taskId: null, thread: null, ...p })

  // 1) the dispatcher's own conversation
  const firstDispatch = rows.find((r) => r.kind === 'dispatch')
  const cutoff = firstDispatch ? String(firstDispatch.at) : '\uffff'
  let goal: { title: string; text: string; at: string | null } | null = null
  let best: { text: string; at?: string } | null = null
  for (const ev of events) {
    if (ev.type !== 'user/message') continue
    const text = humanText(ev.text)
    if (text && String(ev.at || '') <= cutoff && (!best || text.length > best.text.length)) {
      best = { text, at: ev.at }
    }
  }
  if (best) {
    const firstSentence = best.text.split(/[。!！？?\n]|\.\s/)[0].trim() || best.text
    goal = {
      title: firstSentence.length > 40 ? `${firstSentence.slice(0, 40)}…` : firstSentence,
      text: clip(best.text, 300),
      at: best.at || null,
    }
  }

  const eventNudgeTimes: number[] = []
  for (const ev of events) {
    if (ev.type === 'user/message') {
      const text = humanText(ev.text)
      if (/^\[dispatch-monitor\]/.test(String(ev.text || '').trim())) {
        eventNudgeTimes.push(ev.at ? Date.parse(ev.at) : Number.NaN)
        push({
          at: ev.at,
          from: 'monitor',
          to: ['dispatcher'],
          kind: 'nudge',
          tag: '监控',
          text: clip(String(ev.text).replace(/^\[dispatch-monitor\]\s*/, ''), 600),
        })
        continue
      }
      if (!text) continue
      push({ at: ev.at, from: 'user', to: ['dispatcher'], kind: 'message', tag: '', text: clip(text, 2000) })
    } else if (ev.type === 'assistant/message') {
      const text = String(ev.text || '').trim()
      if (!text) continue
      push({ at: ev.at, from: 'dispatcher', to: ['user'], kind: 'reply', tag: '', text: clip(text, 2000) })
    }
  }

  const hasMatchingEventNudge = (at: unknown): boolean => {
    if (!eventNudgeTimes.length) return false
    const ts = at ? Date.parse(String(at)) : Number.NaN
    return eventNudgeTimes.some(
      (ets) => Number.isNaN(ts) || Number.isNaN(ets) || Math.abs(ts - ets) <= NUDGE_DEDUPE_WINDOW_MS,
    )
  }

  // 2) interaction rows joined with task content
  const histUsed = new Map<string, number>()
  for (const r of rows) {
    if (['message', 'reply', 'confirm', 'verdict'].includes(r.kind)) continue
    if (r.kind === 'nudge' && hasMatchingEventNudge(r.at)) continue
    const task = r.taskId ? byId.get(r.taskId) : null
    const isVerifyTask = task?.kind === 'verify'
    const thread = task ? task.id : null
    const base = { at: r.at, from: r.from, to: [r.to], kind: r.kind, taskId: r.taskId, thread, tag: TAGS[r.kind] || '' }
    if (r.kind === 'dispatch' && task) {
      push({
        ...base,
        text: [`**${clip(task.goal || r.label, 200)}**`, briefText(task.brief)].filter(Boolean).join('\n\n'),
      })
    } else if (r.kind === 'report' && task) {
      const rep = task.report || (task.reports || []).slice(-1)[0]
      if (isVerifyTask) {
        const v = (byId.get(task.verifiesTaskId)?.verification?.history || []).find(
          (h: any) => h.verifyTaskId === task.id,
        )
        push({
          ...base,
          tag:
            VERDICT_TAG[v?.verdict] ||
            (/pass/.test(r.label || '') ? '通过' : /fail/.test(r.label || '') ? '未通过' : '验收'),
          text: verdictText(v) || reportText(rep) || clip(r.label, 200),
        })
      } else {
        push({ ...base, tag: REPORT_TAG[rep?.status] || '汇报', text: reportText(rep) || clip(r.label, 200) })
      }
    } else if (r.kind === 'problems' && task) {
      const hist = (task.verification?.history || []).filter((h: any) => (h.problems || []).length)
      const used = histUsed.get(task.id) || 0
      histUsed.set(task.id, used + 1)
      push({ ...base, tag: '验收问题', text: verdictText(hist[used] || hist[hist.length - 1]) || clip(r.label, 200) })
    } else if ((r.kind === 'verify' || r.kind === 'resubmit') && task) {
      push({ ...base, text: clip(r.label, 120) + (task.brief?.done ? `\n\n完成标准：${task.brief.done}` : '') })
    } else {
      push({ ...base, text: clip(r.label, 300) })
    }
  }

  posts.sort((a, b) => String(a.at || '').localeCompare(String(b.at || '')))
  posts.forEach((p, i) => {
    p.n = i + 1
  })
  if (!goal) {
    const first = tasks
      .filter((t) => t.kind !== 'verify')
      .sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')))[0]
    if (first)
      goal = { title: clip(first.goal || first.id, 48), text: clip(first.goal || '', 300), at: first.createdAt || null }
  }
  return { goal, posts }
}
