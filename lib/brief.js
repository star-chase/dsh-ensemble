/**
 * Public task brief: what a task owns, what it must not touch, and when it is done.
 *
 * The brief is written by the dispatcher (an optional `brief` on dispatch_create_task / dispatch_reassign),
 * stored in the task record, shown on the board and given to the member, and checked after the member's
 * work against the file snapshot + the member's own report. It never blocks a write (the plugin's write
 * fence stays the member's fixed mode / writeGlobs); a must-not-touch file that changed is flagged, the
 * same way the snapshot already flags unreported changes. Only path-like entries are checked mechanically;
 * prose entries ("不要动公共 API") are passed on to the member and shown, nothing more.
 */
import { globToRegExp } from './modes.js'
import { clipAtBoundary, relPath } from './report.js'

export const BRIEF_MAX_ITEMS = 20
export const BRIEF_MAX_ITEM = 200
export const BRIEF_MAX_DONE = 600

const clip = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n)

/** Accept an array, or a string split on newlines / 、 / ， / ; (commas stay inside globs like {a,b}). */
function listOf(v) {
  if (Array.isArray(v)) return v
  if (typeof v === 'string') return v.split(/\n|[、；;，]/)
  return []
}

/** A path / glob the plugin can check mechanically: no whitespace, and it has a slash, a glob char or a file extension. */
export function isPathEntry(entry) {
  const s = String(entry || '').trim()
  if (!s || /\s/.test(s)) return false
  if (/[\u3400-\u9FFF]/.test(s)) return false
  return /[/*?]/.test(s) || /\.[A-Za-z0-9]{1,8}$/.test(s)
}

/** Does a changed path fall under a brief entry? exact file, directory prefix, or glob. */
export function entryCovers(entry, path) {
  const e = String(entry || '').trim().replace(/\\/g, '/').replace(/^\.\//, '')
  const p = String(path || '').replace(/\\/g, '/').replace(/^\.\//, '')
  if (!e || !p) return false
  if (/[*?]/.test(e)) {
    try { return globToRegExp(e).test(p) || globToRegExp(e.replace(/\/+$/, '') + '/**').test(p) } catch { return false }
  }
  const d = e.replace(/\/+$/, '')
  return p === d || p.startsWith(`${d}/`)
}

/**
 * @returns {{ok:true, brief:object|null, warnings:string[]}|{ok:false,error:string}}
 * `brief: null` when nothing usable was given (no brief = no behaviour change).
 */
export function normalizeBrief(input, { cwd } = {}) {
  if (input === undefined || input === null || input === '') return { ok: true, brief: null, warnings: [] }
  if (typeof input !== 'object' || Array.isArray(input)) return { ok: false, error: 'brief must be an object {owns, mustNotTouch, done}' }
  const warnings = []
  const items = (v, label) => {
    const raw = listOf(v).map((x) => clip(x, BRIEF_MAX_ITEM)).filter(Boolean)
    if (raw.length > BRIEF_MAX_ITEMS) warnings.push(`${label} 只保留前 ${BRIEF_MAX_ITEMS} 项`)
    const out = []
    for (const x of raw.slice(0, BRIEF_MAX_ITEMS)) {
      const y = isPathEntry(x) ? ((relPath(x, cwd) || x) + (/[\\/]$/.test(x) && !/[*?]/.test(x) ? '/' : '')) : x
      if (!out.includes(y)) out.push(y)
    }
    return out
  }
  const owns = items(input.owns ?? input.own ?? input.scope, 'owns')
  const mustNotTouch = items(input.mustNotTouch ?? input.must_not_touch ?? input.doNotTouch ?? input.forbid, 'mustNotTouch')
  const done = clip(input.done ?? input.doneCriteria ?? input.done_criteria, BRIEF_MAX_DONE)
  if (!owns.length && !mustNotTouch.length && !done) return { ok: true, brief: null, warnings }
  const both = owns.filter((o) => mustNotTouch.includes(o))
  if (both.length) warnings.push(`同一项既在 owns 又在 mustNotTouch：${both.slice(0, 3).join('、')}（按不要碰处理）`)
  return {
    ok: true,
    brief: { owns: owns.filter((o) => !both.includes(o)), mustNotTouch, done },
    warnings,
  }
}

const join = (xs, n = 4) => `${xs.slice(0, n).join('、')}${xs.length > n ? ` 等 ${xs.length} 项` : ''}`

/** One short line for the board / snapshot / wake (owner-provided text is clipped at a boundary). */
export function briefLine(brief, { max = 120 } = {}) {
  if (!brief) return ''
  const bits = []
  if (brief.owns?.length) bits.push(`负责 ${join(brief.owns, 3)}`)
  if (brief.mustNotTouch?.length) bits.push(`不碰 ${join(brief.mustNotTouch, 3)}`)
  if (brief.done) bits.push(`完成标准：${clipAtBoundary(brief.done, 60)}`)
  return clipAtBoundary(bits.join('；'), max)
}

/** The block the member sees at the top of its prompt. */
export function briefPromptBlock(brief, { peers = [] } = {}) {
  if (!brief && !peers.length) return ''
  const lines = []
  if (brief) {
    lines.push('【任务简报（公开，看板上所有人可见）】')
    if (brief.owns?.length) lines.push(`负责：${brief.owns.join('、')}`)
    if (brief.mustNotTouch?.length) lines.push(`不要碰：${brief.mustNotTouch.join('、')}`)
    if (brief.done) lines.push(`完成标准：${brief.done}`)
    if (brief.mustNotTouch?.length) lines.push('不要碰的文件不要改。确实非改不可时，在 member_report 的 outOfScope 里写明路径和原因；插件会用文件快照核对，未申报的改动会标红交给用户。')
  }
  if (peers.length) {
    lines.push('同一目录里正在进行的其他任务（避免改同一处）：')
    for (const p of peers.slice(0, 4)) lines.push(`- ${p.role || '成员'}：${p.line}`)
  }
  return lines.join('\n')
}

/**
 * Check what really changed (snapshot paths) against the brief, using the member's report for disclosure.
 * forbidden: must-not-touch paths that changed. outsideOwns: changed paths outside every path-like owns entry
 * (only when owns has at least one path-like entry). Each item says how it was disclosed:
 * 'outOfScope' (declared as out-of-scope work), 'filesChanged' (listed as a normal change), or null (not mentioned).
 */
export function checkBrief(brief, actualPaths = [], report = null) {
  const empty = { checked: false, forbidden: [], outsideOwns: [], undisclosed: 0, flagged: false }
  if (!brief) return empty
  const forbidEntries = (brief.mustNotTouch || []).filter(isPathEntry)
  const ownEntries = (brief.owns || []).filter(isPathEntry)
  if (!forbidEntries.length && !ownEntries.length) return { ...empty, checked: false }
  const oos = (report?.outOfScope || []).map((x) => x.path).filter(Boolean)
  const claimed = (report?.filesChanged || []).map((x) => x.path).filter(Boolean)
  const disclosure = (p) => (oos.some((o) => entryCovers(o, p)) ? 'outOfScope' : (claimed.some((c) => entryCovers(c, p)) ? 'filesChanged' : null))
  const forbidden = []
  const outsideOwns = []
  for (const p of actualPaths) {
    const hit = forbidEntries.find((e) => entryCovers(e, p))
    if (hit) { forbidden.push({ path: p, entry: hit, disclosed: disclosure(p) }); continue }
    if (ownEntries.length && !ownEntries.some((e) => entryCovers(e, p))) outsideOwns.push({ path: p, disclosed: disclosure(p) })
  }
  const undisclosed = forbidden.filter((f) => f.disclosed !== 'outOfScope').length + outsideOwns.filter((f) => f.disclosed !== 'outOfScope').length
  return { checked: true, forbidden, outsideOwns, undisclosed, flagged: forbidden.length > 0 || outsideOwns.length > 0 }
}

const DISCLOSED = { outOfScope: '已申报越界', filesChanged: '只列在改动里、未申报越界', null: '未申报' }

/** Short flag text ('' when nothing to say). */
export function briefCheckLine(check) {
  if (!check?.flagged) return ''
  const bits = []
  const fmt = (xs) => xs.slice(0, 4).map((x) => `${x.path}（${DISCLOSED[x.disclosed] || DISCLOSED.null}）`).join('、') + (xs.length > 4 ? ` 等 ${xs.length} 个` : '')
  if (check.forbidden.length) bits.push(`改了简报里不要碰的: ${fmt(check.forbidden)}`)
  if (check.outsideOwns.length) bits.push(`超出负责范围: ${fmt(check.outsideOwns)}`)
  return `简报核对：${bits.join('；')}`
}

/** Pairs of path-like owns entries that may overlap (same file, a dir and something inside it, or a glob that matches the other). */
export function ownsOverlap(a = [], b = []) {
  const out = []
  const pa = a.filter(isPathEntry)
  const pb = b.filter(isPathEntry)
  for (const x of pa) {
    for (const y of pb) {
      const lit = (s) => !/[*?]/.test(s)
      const hit = x === y || (lit(y) && entryCovers(x, y)) || (lit(x) && entryCovers(y, x))
      if (hit && !out.includes(x)) out.push(x)
    }
  }
  return out
}
