/**
 * Track process-local assistant-stream frames and fire once per turn when
 * visible text starts. Live chunk frames (dsh@0.2.1-rc.3) have no `turn`;
 * only the `start` frame does, keyed by attemptId (run 9 hook miss).
 */

function sessionIdOf(agent) {
  if (!agent) return ''
  try {
    if (agent.id && agent.session) return String(agent.id)
    if (agent.session?.id) return String(agent.session.id)
    if (agent.id) return String(agent.id)
  } catch { /* ignore */ }
  return ''
}

export function createStreamTextTracker({ isFront, openTurn } = {}) {
  const attemptTurn = new Map() // attemptId -> turn
  const seen = new Set() // sessionId#turn (or #attemptId if turn unknown)
  const noteStart = (frame) => {
    if (frame?.type !== 'start' || frame.attemptId == null) return
    const turn = Number(frame.turn)
    if (Number.isFinite(turn)) attemptTurn.set(String(frame.attemptId), turn)
  }
  const resolveTurn = (frame, agent) => {
    if (Number.isFinite(Number(frame?.turn))) return Number(frame.turn)
    const fromAttempt = attemptTurn.get(String(frame?.attemptId ?? ''))
    if (fromAttempt != null) return fromAttempt
    if (typeof openTurn === 'function') {
      try {
        const n = openTurn(agent)
        if (Number.isFinite(Number(n))) return Number(n)
      } catch { /* ignore */ }
    }
    return undefined
  }
  return {
    onFrame(payload) {
      const frame = payload?.frame
      if (!frame) return null
      const agent = payload?.agent
      if (typeof isFront === 'function') {
        try { if (!isFront(agent)) return null } catch { /* ignore */ }
      }
      if (frame.type === 'start') { noteStart(frame); return null }
      if (frame.type !== 'chunk' || frame.chunk?.type !== 'text-delta' || !String(frame.chunk.text || '')) return null
      const sid = sessionIdOf(agent)
      const turn = resolveTurn(frame, agent)
      const key = `${sid}#${turn ?? String(frame.attemptId || '')}`
      if (seen.has(key)) return null
      seen.add(key)
      if (seen.size > 400) {
        const drop = [...seen].slice(0, 200)
        for (const k of drop) seen.delete(k)
      }
      return {
        hook: 'assistant-stream:text',
        sessionId: sid,
        turn,
        attemptId: frame.attemptId != null ? String(frame.attemptId) : undefined,
        preview: String(frame.chunk.text).slice(0, 40),
      }
    },
  }
}
