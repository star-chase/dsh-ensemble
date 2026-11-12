/** Member report helpers: normalisation, path matching, and the short text the dispatcher gets. */

export const REPORT_STATUS = ['done', 'blocked', 'cancelled', 'progress']

const clip = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n)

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
  const bits = [`成员汇报[${SHORT[report.status] || report.status}]：${clip(report.summary, max)}`]
  const files = (report.filesChanged || []).map((f) => f.path)
  if (files.length) bits.push(`自报改动 ${files.length} 个文件（${files.slice(0, 4).join('、')}${files.length > 4 ? '…' : ''}）`)
  if ((report.outOfScope || []).length) bits.push(`自报越界 ${report.outOfScope.length} 项（${report.outOfScope.slice(0, 3).map((x) => x.path || x.desc).join('、')}）`)
  if (report.unfinished) bits.push(`未完成：${clip(report.unfinished, 60)}`)
  return bits.join('；')
}
