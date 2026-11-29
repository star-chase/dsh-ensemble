// User identity for the board's HTTP API.
//
// Threat model: worker / dispatcher sessions can run shell commands as the same OS user and can
// reach 127.0.0.1, so "no actor = the user" is not an identity. Instead:
//   * a random user token is generated when the plugin starts and kept in MEMORY ONLY
//     (never written to disk, env, logs, prompts or session-readable directories);
//   * humans do NOT pair: the embedded 「合奏」 session tab is authenticated by DSH's own owner session
//     (see `dshOwnerOf` in index.js), which page scripts and workers cannot read (HttpOnly cookie).
//     Scripts / tests pair instead: a one-time, short-lived code is printed to the DSH process stdout;
//     POST it to /api/pair to receive the token once (and an HttpOnly SameSite=Strict cookie). The code
//     dies on first use or after the TTL;
//   * every API route except /api/health, /api/pair and the avatar assets requires an identity
//     (DSH owner session, board cookie or `x-board-user-token` header);
//   * Host must be a loopback name (DNS rebinding) and a browser Origin must match Host (CSRF).
import { randomBytes, timingSafeEqual } from 'node:crypto'

const LOOPBACK_HOST = /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i
export const COOKIE_NAME = 'dsh_board_user'
export const TOKEN_HEADER = 'x-board-user-token'

function normalizeIp(raw) {
  const s = String(raw || '').trim()
  if (!s) return ''
  return s.startsWith('::ffff:') ? s.slice(7) : s
}

function ipv4ToInt(ip) {
  const parts = ip.split('.')
  if (parts.length !== 4) return null
  let out = 0
  for (const p of parts) {
    if (!/^\d{1,3}$/.test(p)) return null
    const n = Number(p)
    if (n < 0 || n > 255) return null
    out = (out << 8) | n
  }
  return out >>> 0
}

/** Parse exact IPs or IPv4 CIDRs (e.g. '172.18.0.0/16', '172.18.0.1'). Invalid entries are ignored. */
export function parseTrustedCidrs(input) {
  const rawList = Array.isArray(input)
    ? input
    : typeof input === 'string'
      ? input.split(',')
      : []
  const rules = []
  for (const item of rawList) {
    const s = String(item || '').trim()
    if (!s) continue
    if (s.includes('/')) {
      const [baseRaw, prefixRaw] = s.split('/')
      const base = ipv4ToInt(normalizeIp(baseRaw))
      const prefix = Number(prefixRaw)
      if (base === null || !Number.isInteger(prefix) || prefix < 0 || prefix > 32) continue
      const mask = prefix === 0 ? 0 : ((~0 << (32 - prefix)) >>> 0)
      rules.push({ kind: 'cidr4', net: (base & mask) >>> 0, mask })
    } else {
      const ip = normalizeIp(s)
      const v4 = ipv4ToInt(ip)
      if (v4 !== null) rules.push({ kind: 'ip4', val: v4 })
      else rules.push({ kind: 'exact', val: ip.toLowerCase() })
    }
  }
  return rules
}

export function isLoopbackAddress(addr) {
  const ip = normalizeIp(addr)
  return ip === '127.0.0.1' || ip === '::1'
}

/** True when req comes from loopback or an explicitly trusted IP/CIDR (e.g. Docker bridge subnet). */
export function isClientAllowed(req, trustedRules = []) {
  const raw = req?.socket?.remoteAddress ?? ''
  if (isLoopbackAddress(raw)) return true
  if (!trustedRules || !trustedRules.length) return false
  const ip = normalizeIp(raw)
  const v4 = ipv4ToInt(ip)
  for (const r of trustedRules) {
    if (r.kind === 'cidr4' && v4 !== null && ((v4 & r.mask) >>> 0) === r.net) return true
    if (r.kind === 'ip4' && v4 !== null && v4 === r.val) return true
    if (r.kind === 'exact' && ip.toLowerCase() === r.val) return true
  }
  return false
}

function safeEqual(a, b) {
  const x = Buffer.from(String(a || ''))
  const y = Buffer.from(String(b || ''))
  if (x.length !== y.length || x.length === 0) return false
  return timingSafeEqual(x, y)
}

function parseCookies(header) {
  const out = {}
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('=')
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim()
  }
  return out
}

export function createAuth({ pairTtlMs = 15 * 60 * 1000, print = (line) => process.stdout.write(`${line}\n`) } = {}) {
  const token = randomBytes(32).toString('hex')
  let pairing = null // { code, expires }
  let lastIssued = 0

  /** New one-time code. `silent` (a token holder asking for it over the API) returns it instead of printing. */
  function issuePairing({ silent = false } = {}) {
    const now = Date.now()
    lastIssued = now
    pairing = { code: randomBytes(18).toString('base64url'), expires: now + pairTtlMs }
    if (!silent) print(`[dispatch-board] script pairing code (one-time, ${Math.round(pairTtlMs / 60000)} min; POST it to /dispatch-board/api/pair): pair=${pairing.code}`)
    return pairing.code
  }

  let failures = 0
  function consumePairing(code) {
    if (!pairing || pairing.expires < Date.now()) return false
    if (!safeEqual(code, pairing.code)) {
      failures += 1
      if (failures >= 5) { pairing = null; failures = 0 } // guessing burns the code; a token holder can issue a new one
      return false
    }
    pairing = null // one-time
    failures = 0
    return true
  }

  const hostOk = (req) => LOOPBACK_HOST.test(String(req.headers.host || ''))

  /** Chrome's headers for a user opening a URL in a top-level tab (click or address bar). */
  function isTopLevelNavigation(req) {
    return String(req.headers['sec-fetch-mode'] || '') === 'navigate'
      && String(req.headers['sec-fetch-dest'] || '') === 'document'
  }

  /**
   * CSRF: a browser Origin (when it is a real origin) must match Host.
   * A top-level document navigation is allowed even when Sec-Fetch-Site is
   * cross-site or Origin is the opaque "null" — that is how Chrome labels a
   * click from a local file:// page, which is how the printed pairing URL is
   * often opened. Cross-site API fetches, XHR, and iframe navigations stay
   * rejected.
   */
  function originOk(req) {
    const origin = req.headers.origin
    if (origin && origin !== 'null') {
      try {
        const u = new URL(origin)
        if (u.host !== String(req.headers.host || '')) return false
      } catch { return false }
    }
    if (origin === 'null' && !isTopLevelNavigation(req)) return false
    const site = req.headers['sec-fetch-site']
    if (site && !['same-origin', 'none'].includes(String(site))) {
      if (!isTopLevelNavigation(req)) return false
    }
    return true
  }

  /** 'header' | 'cookie' | null — how (if at all) the request proved it is the user. */
  function verify(req) {
    const h = req.headers[TOKEN_HEADER]
    if (h && safeEqual(h, token)) return 'header'
    const c = parseCookies(req.headers.cookie)[COOKIE_NAME]
    if (c && safeEqual(c, token)) return 'cookie'
    return null
  }

  const cookieHeader = () => `${COOKIE_NAME}=${token}; Path=/dispatch-board; HttpOnly; SameSite=Strict; Max-Age=${30 * 24 * 3600}`

  issuePairing()
  return { verify, hostOk, originOk, issuePairing, consumePairing, cookieHeader, tokenForPairedClient: () => token, isToken: (v) => safeEqual(v, token) }
}
