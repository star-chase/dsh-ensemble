/** Member report helpers: normalisation, path matching, and the short text the dispatcher gets. */

export const REPORT_STATUS = ['done', 'blocked', 'cancelled', 'progress']

const clip = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n)

const SENTENCE_END_ALWAYS = '。；！？'
const SENTENCE_END_ASCII = '.;!?'
const CLAUSE_END = '，,'
const IDENT_CHAR = /[A-Za-z0-9_]/
const CJK_CHAR = /[\u3400-\u9FFF\uF900-\uFAFF]/

function isHeadingLine(line) {
  return /^#{1,6}(\s|$)/.test(String(line || '').trim())
}

function isHeadingOnly(s) {
  return String(s || '').split('\n').every((ln) => {
    const x = ln.trim()
    return !x || isHeadingLine(x)
  })
}

/** Drop leading markdown heading lines/markup so a clip is not left with only "## 修复完成". */
function stripLeadingHeadings(s) {
  const out = String(s || '').replace(/^(?:[ \t]*#{1,6}[ \t][^\n]*(?:\n+|$))+/u, '').replace(/^\n+/, '')
  return out || ''
}

function unmatchedOpenParen(s) {
  let n = 0
  for (const ch of s) {
    if (ch === '(' || ch === '（') n += 1
    else if ((ch === ')' || ch === '）') && n) n -= 1
  }
  return n > 0
}

function lastUnmatchedOpenIndex(s) {
  const stack = []
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i]
    if (ch === '(' || ch === '（') stack.push(i)
    else if ((ch === ')' || ch === '）') && stack.length) stack.pop()
  }
  return stack.length ? stack[stack.length - 1] : -1
}

/** Walk back from a hard cut so we do not split an identifier or leave a dangling '(' / ','. */
function backoffCut(head, rest) {
  let s = String(head || '').replace(/[ \t]+$/g, '')
  if (s.length && rest && IDENT_CHAR.test(s[s.length - 1]) && IDENT_CHAR.test(rest[0])) {
    let i = s.length - 1
    while (i >= 0 && IDENT_CHAR.test(s[i])) i -= 1
    s = s.slice(0, i + 1).replace(/[ \t]+$/g, '')
  }
  const open = lastUnmatchedOpenIndex(s)
  if (open >= 0) s = s.slice(0, open).replace(/[ \t]+$/g, '')
  s = s.replace(/[(\uff08,，]+$/u, '').replace(/[ \t]+$/g, '')
  return s
}

/** Clip to at most `n` characters, cutting at a sentence/clause boundary when possible, with no ellipsis.
 * Wake / notice text uses this so the dispatcher is not shown a mid-sentence "…" (and should not tell the user it was truncated).
 * Leading markdown heading lines are stripped first. Sentence cuts: `。；！？` or a newline that is not heading-only,
 * or ASCII `. ; ! ?` only when followed by whitespace or the end (so `shopkit/pricing.py` is not split).
 * Commas inside an unclosed '(' are not clause boundaries. Hard cuts back off to the last whitespace/CJK
 * boundary outside an identifier, and do not leave a dangling '(' or ','. If the first sentence is longer
 * than `n`, fall back to the last ，/, in the window; if none, a hard cut. */
export function clipAtBoundary(v, n) {
  const raw = String(v ?? '').replace(/[^\S\n]+/g, ' ').replace(/\n+/g, '\n').trim()
  const t = stripLeadingHeadings(raw)
  if (!Number.isFinite(Number(n)) || n <= 0) return ''
  if (!t) return ''
  if (t.length <= n) return t
  const head = t.slice(0, n)
  const rest = t.slice(n)
  const isSentenceEnd = (i) => {
    const ch = head[i]
    if (ch === '\n') return !isHeadingOnly(head.slice(0, i + 1))
    if (SENTENCE_END_ALWAYS.includes(ch)) return true
    if (!SENTENCE_END_ASCII.includes(ch)) return false
    const next = t[i + 1]
    return next === undefined || /\s/.test(next)
  }
  const lastOf = (pred) => {
    for (let i = head.length - 1; i >= 0; i -= 1) if (pred(i)) return i
    return -1
  }
  let i = lastOf(isSentenceEnd)
  if (i < 0) i = lastOf((j) => CLAUSE_END.includes(head[j]) && !unmatchedOpenParen(head.slice(0, j)))
  if (i >= 0) return head.slice(0, i + 1).replace(/[ \t]+$/g, '')
  return backoffCut(head, rest) || head.replace(/[ \t]+$/g, '')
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
  // verifier members: a verdict on someone else's change (optional for everyone else)
  const verdictRaw = String(args.verdict ?? '').trim().toLowerCase()
  const verdict = VERDICT_PASS.has(verdictRaw) ? 'pass' : (VERDICT_FAIL.has(verdictRaw) ? 'fail' : null)
  if (verdictRaw && !verdict) return { ok: false, error: 'verdict must be pass|fail' }
  const problems = list(args.problems).slice(0, 20)
    .map((f) => ({ path: f.path ? relPath(f.path, cwd) : '', desc: clip(f.desc || f.description, 300) }))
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
      ...(verdict ? { verdict } : {}),
      ...(problems.length ? { problems } : {}),
      ...(args.tests ? { tests: clip(args.tests, 600) } : {}),
    },
  }
}

const VERDICT_PASS = new Set(['pass', 'passed', 'ok', 'approve', 'approved', '通过'])
const VERDICT_FAIL = new Set(['fail', 'failed', 'reject', 'rejected', 'needs-fix', '不通过', '未通过'])

const SHORT = { done: '完成', blocked: '卡住', cancelled: '已停', progress: '进展' }

/** One short line for the dispatcher's wake / notice. */
export function reportLine(report, { max = 90 } = {}) {
  if (!report) return ''
  const head = report.verdict ? `验收${report.verdict === 'pass' ? '[通过]' : '[未通过]'}` : `成员汇报[${SHORT[report.status] || report.status}]`
  const bits = [`${head}：${clipAtBoundary(report.summary, max)}`]
  if ((report.problems || []).length) bits.push(`问题 ${report.problems.length} 项（${report.problems.slice(0, 3).map((x) => x.path || clipAtBoundary(x.desc, 30)).join('、')}）`)
  const files = (report.filesChanged || []).map((f) => f.path)
  if (files.length) bits.push(`自报改动 ${files.length} 个文件（${files.slice(0, 4).join('、')}）`)
  if ((report.outOfScope || []).length) bits.push(`自报越界 ${report.outOfScope.length} 项（${report.outOfScope.slice(0, 3).map((x) => x.path || x.desc).join('、')}）`)
  if (report.unfinished) bits.push(`未完成：${clipAtBoundary(report.unfinished, 60)}`)
  return bits.join('；')
}
