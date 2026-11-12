// User identity for the board's HTTP API.
//
// Threat model: worker / dispatcher sessions can run shell commands as the same OS user and can
// reach 127.0.0.1, so "no actor = the user" is not an identity. Instead:
//   * a random user token is generated when the plugin starts and kept in MEMORY ONLY
//     (never written to disk, env, logs, prompts or session-readable directories);
//   * it is handed to a human by pairing: a one-time, short-lived pairing code is printed to the
//     DSH process stdout; opening `/dispatch-board/ui/teams?pair=<code>` in the browser sets an
//     HttpOnly SameSite=Strict cookie holding the token (scripts POST the code to /api/pair and
//     receive the token once). The code dies on first use or after the TTL;
//   * every API route except /api/health, /api/pair and the static page requires the token
//     (cookie or `x-board-user-token` header);
//   * Host must be a loopback name (DNS rebinding) and a browser Origin must match Host (CSRF).
import { randomBytes, timingSafeEqual } from 'node:crypto'

const LOOPBACK_HOST = /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i
export const COOKIE_NAME = 'dsh_board_user'
export const TOKEN_HEADER = 'x-board-user-token'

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
    if (!silent) print(`[dispatch-board] user pairing (one-time, ${Math.round(pairTtlMs / 60000)} min): open http://<dsh host:port>/dispatch-board/ui/teams?pair=${pairing.code}`)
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

  /** A browser Origin (when sent) must be the very host that was addressed. */
  function originOk(req) {
    const origin = req.headers.origin
    if (origin) {
      try {
        const u = new URL(origin)
        if (u.host !== String(req.headers.host || '')) return false
      } catch { return false }
    }
    const site = req.headers['sec-fetch-site']
    if (site && !['same-origin', 'none'].includes(String(site))) return false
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
