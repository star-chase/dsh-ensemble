/**
 * Per-session swarm store: shared EventSource (SSE) + fallback polling for both the session tab
 * and the right-sidebar view so updates and approvals stay synchronized.
 */
import { useEffect, useState } from 'react'

export const B = '/dispatch-board'
export const POLL_FALLBACK_MS = 30000
export const SSE_DEBOUNCE_MS = 150
export const SSE_EVENTS = ['task', 'milestone', 'approval', 'team', 'identity', 'monitor', 'graph', 'audit']

export class Unauthorized extends Error {}

export async function api(path: string, init?: RequestInit) {
  const r = await fetch(B + path, { credentials: 'same-origin', ...(init || {}) })
  if (r.status === 401 || r.status === 403) throw new Unauthorized(String(r.status))
  return r.json()
}

export const q = (actor: string) => `?actor=${encodeURIComponent(actor)}`

export interface SwarmState {
  phase: 'loading' | 'unauth' | 'error' | 'none' | 'ready'
  message?: string
  sb?: any
  actor?: string
  sessionId?: string
  teams?: any[]
  tasks?: any[]
  approvals?: any[]
  approvalHistory?: any[]
  drafts?: any[]
  audit?: any[]
  permissionPrefs?: any
}

const stores = new Map<string, any>()

export function swarmStore(sessionId: string) {
  let st = stores.get(sessionId)
  if (st) return st
  st = {
    state: { phase: 'loading' } as SwarmState,
    subs: new Set<() => void>(),
    stopped: true,
    timer: 0 as any,
    es: null as EventSource | null,
    esActor: null as string | null,
    esTimer: 0 as any,
    seq: 0,
    inFlight: false,
    pending: false,
  }
  st.set = (state: SwarmState) => {
    st.state = state
    for (const f of st.subs) f()
  }
  st.closeEs = () => {
    clearTimeout(st.esTimer)
    st.esTimer = 0
    if (st.es) {
      try {
        st.es.close()
      } catch {
        /* ignore */
      }
      st.es = null
    }
    st.esActor = null
  }
  st.scheduleRefresh = () => {
    if (st.stopped || st.esTimer) return
    st.esTimer = setTimeout(() => {
      st.esTimer = 0
      if (!st.stopped) st.refresh()
    }, SSE_DEBOUNCE_MS)
  }
  st.connectEs = (actor: string) => {
    if (st.stopped || !actor || st.esActor === actor) return
    st.closeEs()
    st.esActor = actor
    try {
      st.es = new EventSource(B + '/events' + q(actor))
      for (const k of SSE_EVENTS) st.es.addEventListener(k, st.scheduleRefresh)
    } catch {
      st.es = null
      st.esActor = null
    }
  }
  st.refresh = async () => {
    if (st.stopped) return
    if (st.inFlight) {
      st.pending = true
      return
    }
    st.inFlight = true
    const seq = ++st.seq
    try {
      const sb = await api('/api/session-board?sessionId=' + encodeURIComponent(sessionId))
      if (st.stopped || seq !== st.seq) return
      if (sb.kind === 'none') {
        st.closeEs()
        st.set({ phase: 'none' })
        return
      }
      const actor = sb.actor
      st.connectEs(actor)
      let teams = sb.teams
      let tasks = sb.tasks
      let approvals = sb.approvals
      let drafts = sb.drafts
      if (!Array.isArray(teams) || !Array.isArray(tasks) || !Array.isArray(approvals) || !Array.isArray(drafts)) {
        const [t1, t2, a1, d1] = await Promise.all([
          api('/api/teams' + q(actor)),
          api('/api/tasks' + q(actor)),
          api('/api/approvals' + q(actor)),
          api('/api/requests' + q(actor)),
        ])
        if (st.stopped || seq !== st.seq) return
        teams = t1.items || []
        tasks = t2.items || []
        approvals = a1.items || []
        drafts = d1.items || []
      }
      const approvalHistory = Array.isArray(sb.approvalHistory) ? sb.approvalHistory : []
      const audit = Array.isArray(sb.audit) ? sb.audit : []
      const permissionPrefs = sb.permissionPrefs || null
      st.set({
        phase: 'ready',
        sb,
        actor,
        sessionId,
        teams,
        tasks,
        approvals,
        approvalHistory,
        drafts,
        audit,
        permissionPrefs,
      })
    } catch (error) {
      if (!st.stopped && seq === st.seq) {
        st.set(error instanceof Unauthorized ? { phase: 'unauth' } : { phase: 'error', message: String(error) })
      }
    } finally {
      st.inFlight = false
      if (st.pending && !st.stopped) {
        st.pending = false
        st.refresh()
      }
    }
  }
  st.start = () => {
    st.stopped = false
    st.refresh()
    st.timer = setInterval(st.refresh, POLL_FALLBACK_MS)
  }
  st.stop = () => {
    st.stopped = true
    clearInterval(st.timer)
    st.closeEs()
    stores.delete(sessionId)
  }
  stores.set(sessionId, st)
  return st
}

export function useSwarm(sessionId: string): { state: SwarmState; refresh: () => Promise<void> } {
  const [, force] = useState(0)
  const st = swarmStore(sessionId)
  useEffect(() => {
    const cur = swarmStore(sessionId)
    const f = () => force((n) => n + 1)
    cur.subs.add(f)
    if (cur.subs.size === 1) cur.start()
    else f()
    return () => {
      cur.subs.delete(f)
      if (!cur.subs.size) cur.stop()
    }
  }, [sessionId])
  return { state: st.state, refresh: st.refresh }
}
