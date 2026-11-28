import { existsSync, readFileSync } from 'node:fs'
import { dirname, isAbsolute, join, normalize, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
/** Hand-drawn ensemble avatars. viewBox 0 0 64 64, ink on transparent. No backticks. */
// 18 instruments (the ingest script scripts/ingest-avatars.py parses this line, keep it on one line, ids quoted)
export const AVATAR_IDS = ['baton', 'violin', 'cello', 'flute', 'trumpet', 'piano', 'tuning-fork', 'metronome', 'viola', 'double-bass', 'harp', 'clarinet', 'oboe', 'french-horn', 'trombone', 'timpani', 'saxophone', 'xylophone']
/** The original eight: always drawable (they also exist as built-in SVG), so they are the fallback while a newer file is missing. */
export const CORE_IDS = ['baton', 'violin', 'cello', 'flute', 'trumpet', 'piano', 'tuning-fork', 'metronome']
/** baton = the dispatcher, metronome = the monitor; the other 16 are for team members. */
export const RESERVED_IDS = ['baton', 'metronome']
export const MEMBER_POOL = AVATAR_IDS.filter((id) => !RESERVED_IDS.includes(id))
export const WRITER_CYCLE = ['violin', 'cello', 'flute', 'trumpet', 'piano']
/** Which core picture stands in for a newer instrument whose files are not installed (yet). */
export const AVATAR_FALLBACK = {
  viola: 'violin', 'double-bass': 'cello', harp: 'piano', clarinet: 'flute', oboe: 'flute',
  'french-horn': 'trumpet', trombone: 'trumpet', timpani: 'metronome', saxophone: 'trumpet', xylophone: 'piano',
}
/** Role name (regex, first match wins) -> preferred instrument; used only while that instrument is free. */
export const ROLE_INSTRUMENTS = [
  [/verif|check|review|audit|验收/i, 'tuning-fork'],
  [/fix|bug|code|dev|engineer|impl|程序|修/i, 'violin'],
  [/back|server|api|database|db|后端/i, 'cello'],
  [/front|ui|web|page|前端/i, 'trumpet'],
  [/test|qa|测试/i, 'xylophone'],
  [/doc|readme|scribe|writ|文档/i, 'flute'],
  [/design|ux|art|设计/i, 'clarinet'],
  [/ops|infra|deploy|devops|sre|运维/i, 'double-bass'],
  [/plan|architect|lead|manage|规划/i, 'viola'],
  [/research|analy|data|search|调研/i, 'harp'],
  [/secur|safe|安全/i, 'french-horn'],
  [/perf|bench|speed|性能/i, 'timpani'],
  [/release|build|ship|发布/i, 'trombone'],
  [/edit|copy|translate|i18n|翻译/i, 'oboe'],
  [/notify|alert|voice|chat|通知/i, 'saxophone'],
]
export const AVATAR_LABELS = {
  baton: '指挥棒',
  violin: '小提琴',
  cello: '大提琴',
  flute: '长笛',
  trumpet: '小号',
  piano: '钢琴',
  'tuning-fork': '音叉',
  metronome: '节拍器',
  viola: '中提琴',
  'double-bass': '低音提琴',
  harp: '竖琴',
  clarinet: '单簧管',
  oboe: '双簧管',
  'french-horn': '圆号',
  trombone: '长号',
  timpani: '定音鼓',
  saxophone: '萨克斯',
  xylophone: '木琴',
}
export const INK = '#2c2a26'

// Inner markup only (no svg wrapper). Slightly wobbly strokes for a hand-inked look.
export const AVATAR_INNER = {
  baton:
    '<path d="M17.8 49.2c-1.4 1.5-1.1 4.1 1.2 5.1 2.3.9 4.6-.6 5.1-2.8.4-1.9-1.1-3.6-3-3.8-1.4-.1-2.6.5-3.3 1.5z" fill="'+INK+'" stroke="none"/>' +
    '<path d="M23.4 49.4C30.2 39.8 38.6 27.4 47.2 14.8" fill="none"/>' +
    '<path d="M46.6 14.2c1.3-.9 2.6.7 1.5 1.7" fill="none"/>',
  violin:
    '<path d="M22.2 31.2c-5.2.2-8.2-4.2-6.8-8.4 1.4-4 6-6.2 10.6-5.4 3.2.6 5.2 2.6 6.6 4.2" fill="none"/>' +
    '<path d="M19.8 31.8c-6.2 1.4-9.8 8-7.6 14.2 2.2 6.4 9.8 9.6 16.2 7.6 4.6-1.5 7.4-5.4 8.2-8.8" fill="none"/>' +
    '<path d="M32.2 21.6c1.4-4.8 3.2-10.6 4.4-14.4" fill="none"/>' +
    '<path d="M36.2 8.2c1.8-2.2 5.2-.2 4.4 2.6-.6 2-3.2 2.6-4.4 1.2" fill="none"/>' +
    '<path d="M24.4 40.2c.2 2.6-1.2 4.2-2.8 4.6M34.6 36.6c.6 2.4 2.4 3.8 4.2 3.6" fill="none"/>' +
    '<path d="M29.4 21.8 L27.8 52.8" fill="none"/>' +
    '<path d="M11.6 16.4c8.2 5.6 20.6 20.2 26.8 31.2" fill="none"/>' +
    '<path d="M10.6 16.8c1.4-1 3.2.6 2.2 2" fill="none"/>',
  cello:
    '<path d="M23.6 30.8c-5.8 0-9.2-4.8-7.4-9.4 1.6-4.4 7-6.6 12-5.4 3.4.8 5.6 3 7 4.6" fill="none"/>' +
    '<path d="M20.8 31.6c-7.2 1.2-11.8 9.2-9.2 16.4 2.6 7.2 11.2 10.8 18.4 8.2 5.2-1.8 8.2-6.4 8.8-10.4" fill="none"/>' +
    '<path d="M35 20.8c1-6.2 2.2-13.4 2.8-18.2" fill="none"/>' +
    '<path d="M37.2 3.8c2-2.4 5.8-.2 5 2.8-.6 2.2-3.6 2.8-4.8 1.2" fill="none"/>' +
    '<path d="M38.6 3.2c.2-1.8 1.8-2.8 3.2-2.6" fill="none"/>' +
    '<path d="M23.2 41.6c.4 2.8-1.4 4.6-3.2 5M36.2 36.8c.8 2.6 2.8 4.2 5 4" fill="none"/>' +
    '<path d="M31.4 21.4 L29.6 55.2" fill="none"/>' +
    '<path d="M29 55 L28.2 62" fill="none"/>' +
    '<path d="M12.4 14.8c8.8 6.4 22.4 22.8 28.6 35" fill="none"/>' +
    '<path d="M11.4 15.2c1.4-1.1 3.4.6 2.2 2" fill="none"/>',
  flute:
    '<path d="M8.4 34.6c1.2-3.2 4.4-3.8 7.2-3.6h36.4c2.8-.1 5.2 1.4 5.4 3.8.2 2.3-1.8 4-4.6 4.1H16.2c-3.2.1-6.4-1.2-7.8-4.3z" fill="none"/>' +
    '<path d="M16.8 31.4c0-1.6 1.4-2.8 2.8-2.6 1.2.1 2.2 1.2 2.2 2.5" fill="none"/>' +
    '<circle cx="28.5" cy="34.8" r="1.2" fill="'+INK+'" stroke="none"/>' +
    '<circle cx="34.5" cy="34.6" r="1.2" fill="'+INK+'" stroke="none"/>' +
    '<circle cx="40.5" cy="34.8" r="1.2" fill="'+INK+'" stroke="none"/>' +
    '<circle cx="46.5" cy="34.5" r="1.2" fill="'+INK+'" stroke="none"/>' +
    '<path d="M22.4 31.6v6.2M52.8 32.2v5.2" fill="none"/>',
  trumpet:
    '<path d="M7.2 34.4c0-2.1 2-3.5 4.2-3.3v6.6c-2.2.2-4.2-1.2-4.2-3.3z" fill="none"/>' +
    '<path d="M11.4 34.4h12.2" fill="none"/>' +
    '<path d="M23.8 20.8v16M29.2 20.6v16.4M34.6 20.8v16" fill="none"/>' +
    '<path d="M22.4 20.6h13.8" fill="none"/>' +
    '<path d="M23.6 36.8c.2 7.4 11.2 7.6 11.2 0" fill="none"/>' +
    '<path d="M34.8 34.6h8.2" fill="none"/>' +
    '<path d="M43 34.6c4.4 0 9.6-6.8 14.6-12.6" fill="none"/>' +
    '<path d="M43 34.6c4.6.2 10 7 14.8 13" fill="none"/>' +
    '<path d="M57.4 22.2c3.2 6 3.4 9.6.4 25.2" fill="none"/>',
  piano:
    '<path d="M8.6 24.8h46.6c1.6 0 2.6 1.3 2.6 2.8v18.6c0 1.6-1.2 2.9-2.8 2.9H8.8c-1.7 0-2.9-1.3-2.9-3V27.6c0-1.6 1.1-2.8 2.7-2.8z" fill="none"/>' +
    '<path d="M8.4 28.6h46.8" fill="none"/>' +
    '<path d="M14.8 28.6v20.2M21.2 28.6v20.2M27.6 28.8v20M34 28.6v20.2M40.4 28.6v20.2M46.8 28.8v20" fill="none"/>' +
    '<path d="M12.8 28.6h3.4v11.2h-3.4zM19.2 28.6h3.4v11.2h-3.4zM31.8 28.6h3.4v11.2h-3.4zM38.2 28.6h3.4v11.2h-3.4zM44.6 28.6h3.4v11.2h-3.4z" fill="'+INK+'" stroke="none"/>',
  'tuning-fork':
    '<path d="M23.8 11.6c0-1.5 1.3-2.8 2.8-2.8h1.2c1.5 0 2.8 1.3 2.8 2.8v18.8c0 3.4 2.6 6.2 6 6.2s6-2.8 6-6.2V11.8c0-1.5 1.3-2.8 2.8-2.8h1.2c1.5 0 2.8 1.3 2.8 2.8v18.6c0 7.2-5.4 12.4-12.2 13.6V56.4" fill="none"/>' +
    '<circle cx="34.4" cy="57.4" r="2.4" fill="none"/>',
  metronome:
    '<path d="M32.2 8.8 L51.6 54.2 H12.6 Z" fill="none"/>' +
    '<path d="M16.8 46.6h30.2" fill="none"/>' +
    '<path d="M32.1 14.2 L22.4 40.8" fill="none"/>' +
    '<path d="M20.2 38.4h5.6c.8 0 1.4.7 1.4 1.5v3.2c0 .8-.6 1.5-1.4 1.5h-5.6c-.8 0-1.4-.7-1.4-1.5v-3.2c0-.8.6-1.5 1.4-1.5z" fill="'+INK+'" stroke="none"/>' +
    '<path d="M31.6 54.2v-7.4" fill="none"/>',
}

export function wrapSvg(inner, { size = 64, id = '', label = '' } = {}) {
  const title = label ? '<title>' + escapeXml(label) + '</title>' : ''
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="' + size + '" height="' + size + '"' +
    (id ? ' data-avatar="' + id + '"' : '') +
    ' fill="none" stroke="' + INK + '" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="' + (label ? 'false' : 'true') + '">' +
    title + inner + '</svg>'
}

function escapeXml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

export function avatarSvg(id, opts = {}) {
  const key = AVATAR_IDS.includes(id) ? id : null
  if (key && !AVATAR_INNER[key]) return wrapSvg(AVATAR_INNER[AVATAR_FALLBACK[key] || 'violin'], { ...opts, id: key, label: opts.label ?? AVATAR_LABELS[key] })
  if (!key) return wrapSvg(AVATAR_INNER.violin, { ...opts, id: 'violin', label: opts.label })
  return wrapSvg(AVATAR_INNER[key], { ...opts, id: key, label: opts.label ?? AVATAR_LABELS[key] })
}

export const PLUGIN_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

export function normalizeAvatar(id) {
  const s = String(id || '').trim().toLowerCase()
  return AVATAR_IDS.includes(s) ? s : undefined
}

/** FNV-1a, 32 bit: stable across runs and machines. */
export function hashId(str) {
  let h = 0x811c9dc5
  for (const ch of String(str)) { h ^= ch.codePointAt(0); h = Math.imul(h, 0x01000193) >>> 0 }
  return h >>> 0
}

let availCache = { at: 0, dir: '', set: null }
/** Ids whose static picture is installed in the bundled neon set (core ids always count). Cached for a few seconds. */
export function availableIds({ dir = join(PLUGIN_ROOT, 'avatars', 'neon'), now = Date.now() } = {}) {
  if (availCache.set && availCache.dir === dir && now - availCache.at < 5000) return availCache.set
  const set = new Set(CORE_IDS)
  for (const id of AVATAR_IDS) if (avatarFile(dir, id, { variant: 'static' })) set.add(id)
  availCache = { at: now, dir, set }
  return set
}
export function resetAvatarAvailability() { availCache = { at: 0, dir: '', set: null } }

/**
 * Deterministic instruments for a whole team, in team order (append-only teams therefore never reshuffle):
 *  1. a member that already has a stored avatar keeps it (and reserves it);
 *  2. otherwise the role-name mapping, if that instrument is installed and still free;
 *  3. otherwise a stable hash of the member id over the instruments that are still free, so up to 16 members never repeat.
 * Only installed instruments are handed out (the original eight are always installed); beyond the pool size repeats are unavoidable.
 */
export function assignAvatars(members, { available = availableIds() } = {}) {
  const list = Array.isArray(members) ? members : []
  const out = new Array(list.length).fill(undefined)
  const used = new Set()
  list.forEach((m, i) => { const st = normalizeAvatar(m && m.avatar); if (st) { out[i] = st; used.add(st) } })
  const pool = MEMBER_POOL.filter((id) => available.has(id))
  const order = list.map((_, i) => i).sort((a, b) => (list[b] && list[b].kind === 'verifier') - (list[a] && list[a].kind === 'verifier') || a - b) // verifiers claim the tuning fork first
  order.forEach((i) => {
    const m = list[i]
    if (out[i]) return
    const role = String((m && m.role) || '')
    let pick
    const wanted = m && m.kind === 'verifier' ? 'tuning-fork' : (ROLE_INSTRUMENTS.find(([re]) => re.test(role)) || [])[1]
    if (wanted && pool.includes(wanted) && !used.has(wanted)) pick = wanted
    if (!pick) {
      const free = pool.filter((id) => !used.has(id))
      const from = free.length ? free : pool
      pick = from[hashId((m && (m.id || m.role)) || String(i)) % from.length]
    }
    out[i] = pick; used.add(pick)
  })
  return out
}

/** Default when none is stored (see assignAvatars): role mapping first, then a stable hash over the unused instruments. */
export function defaultAvatarFor(member, members = [], opts = {}) {
  const stored = normalizeAvatar(member?.avatar)
  if (stored) return stored
  const list = (members || []).filter(Boolean)
  const idx = list.findIndex((m) => m === member || (m.role && m.role === member?.role))
  if (idx >= 0) return assignAvatars(list, opts)[idx]
  return assignAvatars([...list, member || {}], opts)[list.length]
}

export function avatarForNode(kind, member, members) {
  if (kind === 'dispatcher') return 'baton'
  if (kind === 'monitor') return 'metronome'
  if (kind === 'user') return undefined
  return defaultAvatarFor(member || {}, members || [])
}

/** Bundled sets live under avatars/<id>/. `neon` is the default; `builtin` is the line SVG set. */
export const BUNDLED_SETS = ['neon', 'builtin']
export const DEFAULT_AVATAR_SET = 'neon'
export const VARIANT_EXTS = {
  static: ['.png', '.svg'],
  webp: ['.webp'],
  gif: ['.gif'],
}
const TYPES = { '.png': 'image/png', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.gif': 'image/gif' }

export function resolveAvatarDir(avatarSet, { pluginRoot = PLUGIN_ROOT, cwd = process.cwd() } = {}) {
  const raw = String(avatarSet == null ? DEFAULT_AVATAR_SET : avatarSet).trim() || DEFAULT_AVATAR_SET
  if (BUNDLED_SETS.includes(raw)) {
    return { id: raw, dir: join(pluginRoot, 'avatars', raw), bundled: true, builtin: raw === 'builtin' }
  }
  const dir = isAbsolute(raw) ? raw : join(cwd, raw)
  return { id: 'custom', dir, bundled: false, builtin: false }
}

export function avatarFile(dir, id, { variant = 'static' } = {}) {
  const key = normalizeAvatar(id)
  if (!key || !dir) return null
  const root = normalize(dir) + sep
  const exts = VARIANT_EXTS[variant] || VARIANT_EXTS.static
  for (const ext of exts) {
    const file = normalize(join(dir, key + ext))
    if (!file.startsWith(root)) continue
    if (existsSync(file)) return { file, ext, id: key, type: TYPES[ext], variant }
  }
  return null
}

export function avatarVariants(dir, id) {
  const key = normalizeAvatar(id)
  if (!key) return null
  const stat = avatarFile(dir, key, { variant: 'static' })
  return {
    id: key,
    static: !!stat,
    staticExt: stat ? stat.ext.replace('.', '') : null,
    webp: !!avatarFile(dir, key, { variant: 'webp' }),
    gif: !!avatarFile(dir, key, { variant: 'gif' }),
  }
}

/** Public description for /api/options — no filesystem paths. */
export function describeAvatarSet(avatarSet, opts = {}) {
  const set = resolveAvatarDir(avatarSet, opts)
  const variants = {}
  let animated = false
  for (const id of AVATAR_IDS) {
    const v = avatarVariants(set.dir, id) || { id, static: false, staticExt: null, webp: false, gif: false }
    variants[id] = v
    if (v.webp || v.gif) animated = true
  }
  return { id: set.id, animated, variants }
}

export function readAvatar(dir, id, { variant = 'static', builtinFallback = true, pluginRoot = PLUGIN_ROOT } = {}) {
  let found = avatarFile(dir, id, { variant })
  if (!found && variant === 'static' && builtinFallback) {
    found = avatarFile(join(pluginRoot, 'avatars', 'builtin'), id, { variant: 'static' })
  }
  if (!found && variant === 'static') {
    const fb = AVATAR_FALLBACK[normalizeAvatar(id)]
    if (fb) found = avatarFile(dir, fb, { variant: 'static' }) || (builtinFallback ? avatarFile(join(pluginRoot, 'avatars', 'builtin'), fb, { variant: 'static' }) : null)
  }
  if (found) return { ...found, body: readFileSync(found.file) }
  if (variant !== 'static') return null
  const key = normalizeAvatar(id) || 'violin'
  return { file: null, ext: '.svg', id: key, type: 'image/svg+xml', variant: 'static', body: Buffer.from(avatarSvg(key, { size: 64 }), 'utf8'), generated: true }
}
