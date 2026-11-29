/**
 * Data for the per-session 「合奏」 tab (overview / board / members / graph), assembled from state the plugin already keeps:
 *  - the dispatcher session's own conversation (genuine user messages and the dispatcher's replies),
 *  - the interaction log rows (who delegated to / reported to whom: dispatch, report, verify, problems, ...),
 *  - the tasks (brief, report, verification history), each of which is a "thread".
 * Pure function, no I/O: unit-tested in scripts/test-swarm-units.mjs.
 *
 * A post = { n, at, from, to: [..], kind, tag, text, taskId, thread }.
 *   actor keys: 'user' | 'dispatcher' | 'monitor' | 'm:<team>/<role>'
 *   thread: the task id of the thread the post belongs to (a verify round is its own thread), or null for chat.
 */

const clip = (v, n) => String(v ?? '').trim().slice(0, n)

/** The text of a user message as the human typed it (plugin wake notices and runtime snapshots are not the human). */
export function humanText(raw) {
  const text = String(raw ?? '').trim()
  if (!text) return ''
  const wrapped = text.match(/用户说：「([\s\S]*?)」\s*(?:\n|$)/)
  if (text.startsWith('【用户最新指令') && wrapped) return wrapped[1].trim()
  if (/^(Current runtime context|\[dispatch-|\[mock|\[demo|<system-reminder>)/.test(text)) return ''
  if (text.startsWith('【')) return ''
  return text
}

const TAGS = {
  dispatch: '派单', note: '插话', cancel: '取消', reassign: '改派', verify: '交验收', resubmit: '复验', problems: '验收问题',
  done: '完成', failed: '失败', nudge: '监控', overlap: '路径重叠', 'approval-ask': '请求审批', approval: '审批决定', 'auto-approval': '自动放行', 'dispatcher-approval': '调度员放行', 'member-add': '新成员', 'member-remove': '移除成员',
}
const REPORT_TAG = { done: '完成', blocked: '受阻', partial: '部分完成', failed: '失败' }
const VERDICT_TAG = { pass: '通过', fail: '未通过', unknown: '无结论' }

function briefText(brief) {
  if (!brief || typeof brief !== 'object') return ''
  const out = []
  if (brief.owns?.length) out.push('负责：' + brief.owns.map((p) => '`' + p + '`').join('、'))
  if (brief.mustNotTouch?.length) out.push('不要碰：' + brief.mustNotTouch.map((p) => '`' + p + '`').join('、'))
  if (brief.done) out.push('完成标准：' + brief.done)
  return out.join('\n')
}

function reportText(rep) {
  if (!rep) return ''
  const out = []
  if (rep.summary) out.push(String(rep.summary))
  const files = (rep.filesChanged || []).map((f) => '- `' + (f.path || f) + '`' + (f.why ? ' — ' + f.why : ''))
  if (files.length) out.push('改了：\n' + files.join('\n'))
  if (rep.unfinished) out.push('没做完：' + rep.unfinished)
  if (rep.outOfScope?.length) out.push('超出范围：' + rep.outOfScope.map((p) => '`' + (p.path || p) + '`').join('、'))
  if (rep.notes) out.push(String(rep.notes))
  return out.join('\n\n')
}

function verdictText(entry) {
  if (!entry) return ''
  const out = []
  if (entry.summary) out.push(String(entry.summary))
  if (entry.problems?.length) out.push('问题：\n' + entry.problems.map((p) => '- ' + (p.path ? '`' + p.path + '` ' : '') + (p.desc || p.description || '')).join('\n'))
  if (entry.tests) out.push('测试：`' + entry.tests + '`')
  return out.join('\n\n')
}

/**
 * @param {{ rows: object[], tasks: object[], events?: Array<{type:string, text?:string, at?:string}> }} input
 * @returns {{ goal: {title:string,text:string,at:string|null}|null, posts: object[] }}
 */
export function buildSwarmBoard({ rows = [], tasks = [], events = [] } = {}) {
  const byId = new Map(tasks.map((t) => [t.id, t]))
  const posts = []
  const push = (p) => posts.push({ kind: 'note', tag: '', text: '', taskId: null, thread: null, ...p })

  // 1) the dispatcher's own conversation
  // goal: the human's request — the longest genuine user message before the first dispatch (a greeting or a short
  // "yes, percent" follow-up is not the request); with nothing dispatched yet, the longest so far.
  const firstDispatch = rows.find((r) => r.kind === 'dispatch')
  const cutoff = firstDispatch ? String(firstDispatch.at) : '\uffff'
  let goal = null
  let best = null
  for (const ev of events) {
    if (ev.type !== 'user/message') continue
    const text = humanText(ev.text)
    if (text && String(ev.at || '') <= cutoff && (!best || text.length > best.text.length)) best = { text, at: ev.at }
  }
  if (best) goal = { title: ((t0) => (t0.length > 40 ? t0.slice(0, 40) + '…' : t0))(best.text.split(/[。!！？?\n]|\.\s/)[0].trim() || best.text), text: clip(best.text, 300), at: best.at || null }
  for (const ev of events) {
    if (ev.type === 'user/message') {
      const text = humanText(ev.text)
      if (/^\[dispatch-monitor\]/.test(String(ev.text || '').trim())) {
        push({ at: ev.at, from: 'monitor', to: ['dispatcher'], kind: 'nudge', tag: '监控', text: clip(String(ev.text).replace(/^\[dispatch-monitor\]\s*/, ''), 600) })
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

  // 2) interaction rows joined with task content
  const histUsed = new Map()
  for (const r of rows) {
    if (['message', 'reply', 'confirm', 'verdict'].includes(r.kind)) continue
    const task = r.taskId ? byId.get(r.taskId) : null
    const isVerifyTask = task?.kind === 'verify'
    const thread = task ? task.id : null
    const base = { at: r.at, from: r.from, to: [r.to], kind: r.kind, taskId: r.taskId, thread, tag: TAGS[r.kind] || '' }
    if (r.kind === 'dispatch' && task) {
      push({ ...base, text: ['**' + clip(task.goal || r.label, 200) + '**', briefText(task.brief)].filter(Boolean).join('\n\n') })
    } else if (r.kind === 'report' && task) {
      const rep = task.report || (task.reports || []).slice(-1)[0]
      if (isVerifyTask) {
        const v = (byId.get(task.verifiesTaskId)?.verification?.history || []).find((h) => h.verifyTaskId === task.id)
        push({ ...base, tag: VERDICT_TAG[v?.verdict] || (/pass/.test(r.label || '') ? '通过' : /fail/.test(r.label || '') ? '未通过' : '验收'),
          text: verdictText(v) || reportText(rep) || clip(r.label, 200) })
      } else {
        push({ ...base, tag: REPORT_TAG[rep?.status] || '汇报', text: reportText(rep) || clip(r.label, 200) })
      }
    } else if (r.kind === 'problems' && task) {
      const hist = (task.verification?.history || []).filter((h) => (h.problems || []).length)
      const used = histUsed.get(task.id) || 0
      histUsed.set(task.id, used + 1)
      push({ ...base, tag: '验收问题', text: verdictText(hist[used] || hist[hist.length - 1]) || clip(r.label, 200) })
    } else if ((r.kind === 'verify' || r.kind === 'resubmit') && task) {
      push({ ...base, text: clip(r.label, 120) + (task.brief?.done ? '\n\n完成标准：' + task.brief.done : '') })
    } else {
      push({ ...base, text: clip(r.label, 300) })
    }
  }

  posts.sort((a, b) => String(a.at || '').localeCompare(String(b.at || '')))
  posts.forEach((p, i) => { p.n = i + 1 })
  if (!goal) {
    const first = tasks.filter((t) => t.kind !== 'verify').sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')))[0]
    if (first) goal = { title: clip(first.goal || first.id, 48), text: clip(first.goal || '', 300), at: first.createdAt || null }
  }
  return { goal, posts }
}
