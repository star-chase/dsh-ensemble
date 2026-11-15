/** Member report helpers: normalisation, path matching, and the short text the dispatcher gets. */

export const REPORT_STATUS = ['done', 'blocked', 'cancelled', 'progress']

const clip = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n)

const SENTENCE_END_ALWAYS = '。；！？'
const SENTENCE_END_ASCII = '.;!?'
const CLAUSE_END = '，,'

/** Clip to at most `n` characters, cutting at a sentence/clause boundary when possible, with no ellipsis.
 * Wake / notice text uses this so the dispatcher is not shown a mid-sentence "…" (and should not tell the user it was truncated).
 * Sentence cuts: `。；！？` or a newline, or ASCII `. ; ! ?` only when followed by whitespace or the end (so `shopkit/pricing.py` and `str(text).foo` are not split).
 * If the first sentence is longer than `n`, fall back to the last ，/, in the window; if none, a hard cut. */
export function clipAtBoundary(v, n) {
  const t = String(v ?? '').replace(/[^\S\n]+/g, ' ').replace(/\n+/g, '\n').trim()
  if (!Number.isFinite(Number(n)) || n <= 0) return ''
  if (t.length <= n) return t
  const head = t.slice(0, n)
  const isSentenceEnd = (i) => {
    const ch = head[i]
    if (ch === '\n' || SENTENCE_END_ALWAYS.includes(ch)) return true
    if (!SENTENCE_END_ASCII.includes(ch)) return false
    const next = t[i + 1]
    return next === undefined || /\s/.test(next)
  }
  const lastOf = (pred) => {
    for (let i = head.length - 1; i >= 0; i -= 1) if (pred(i)) return i
    return -1
  }
  let i = lastOf(isSentenceEnd)
  if (i < 0) i = lastOf((j) => CLAUSE_END.includes(head[j]))
  if (i >= 0) return head.slice(0, i + 1).replace(/[ \t]+$/g, '')
  return head.replace(/[ \t]+$/g, '')
}

/** Path relative to the member's cwd, forward slashes, no leading ./ . */
export function relPath(p, cwd) {
  let s = String(p ?? '').trim().replace(/\\/g, '/')
  if (cwd) {
    const base = String(cwd).replace(/\\/g, '/').replace(/\/+$/, '') + '/'
    if (s.startsWith(base)) s = s.slice(base.length)
  }
  return s.replace(/^\.\//, '').replace(/\/+$/, '')
}

/** @returns {{ok:true, report:object}|{ok:false,error:string}} */
export function normalizeReport(args = {}, { cwd } = {}) {
  const status = String(args.status || '').trim().toLowerCase()
  if (!REPORT_STATUS.includes(status)) return { ok: false, error: `status must be one of ${REPORT_STATUS.join('|')}` }
  const summary = clip(args.summary, 1200)
  if (!summary) return { ok: false, error: 'summary is required' }
  const list = (v) => (Array.isArray(v) ? v : []).filter((x) => x && typeof x === 'object')
  const filesChanged = list(args.filesChanged).slice(0, 60)
    .map((f) => ({ path: relPath(f.path, cwd), why: clip(f.why, 200) }))
    .filter((f) => f.path)
  const outOfScope = list(args.outOfScope).slice(0, 30)
    .map((f) => ({ path: f.path ? relPath(f.path, cwd) : '', desc: clip(f.desc, 200), why: clip(f.why, 200) }))
    .filter((f) => f.path || f.desc)
  return {
    ok: true,
    report: {
      status,
      summary,
      filesChanged,
      outOfScope,
      unfinished: clip(args.unfinished, 600),
      notes: clip(args.notes, 600),
    },
  }
}

const SHORT = { done: '完成', blocked: '卡住', cancelled: '已停', progress: '进展' }

/** One short line for the dispatcher's wake / notice. */
export function reportLine(report, { max = 90 } = {}) {
  if (!report) return ''
  const bits = [`成员汇报[${SHORT[report.status] || report.status}]：${clipAtBoundary(report.summary, max)}`]
  const files = (report.filesChanged || []).map((f) => f.path)
  if (files.length) bits.push(`自报改动 ${files.length} 个文件（${files.slice(0, 4).join('、')}）`)
  if ((report.outOfScope || []).length) bits.push(`自报越界 ${report.outOfScope.length} 项（${report.outOfScope.slice(0, 3).map((x) => x.path || x.desc).join('、')}）`)
  if (report.unfinished) bits.push(`未完成：${clipAtBoundary(report.unfinished, 60)}`)
  return bits.join('；')
}
