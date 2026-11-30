/** Plugin-side stall monitor controller (activity tracking, stall evaluation, wake cooldowns). */
import { evaluateStalls, findingLine, MONITOR_KIND_TEXT, monitorNotice, monitorOptions } from '../monitor.js'
import type { BoardCore } from './core.js'

export function createMonitorController(core: BoardCore) {
  const { ctx, store, approvals, notify, config, trace, identityOf, recordInteraction } = core
  const bootAt = Date.now()
  const activity = new Map<string, { at: number; type: string | null }>()
  const flaggedSessions = new Map<string, string>()

  function noteActivity(sessionId: any, type?: string | null) {
    const sid = String(sessionId || '')
    if (!sid) return
    activity.delete(sid)
    activity.set(sid, { at: Date.now(), type: type || null })
    if (activity.size > 3000) activity.delete(activity.keys().next().value as string)
    const flagged = flaggedSessions.get(sid)
    if (flagged && type !== 'launch') {
      flaggedSessions.delete(sid)
      const t = store.getTask(flagged)
      if (t?.monitor) {
        const next = store.upsertTask({ ...t, monitor: undefined })
        notify?.({
          type: 'monitor',
          kind: 'cleared',
          taskId: t.id,
          dispatcherId: t.dispatcherId || null,
          teamId: t.teamId,
          task: next,
        })
      }
    }
  }

  const monitorState = {
    alerted: new Set<string>(),
    perTask: new Map<string, number>(),
    lastSent: new Map<string, number>(),
    alerts: [] as any[],
    ticks: 0,
    lastTickAt: null as string | null,
  }
  const monitorOpts = () => monitorOptions(config)

  function agentStatusOf(sid: any): 'idle' | 'running' | null {
    let a: any = null
    try {
      a = sid ? ctx.agents?.get?.(String(sid)) : null
    } catch {
      a = null
    }
    if (!a) return null
    return a.status === 'idle' ? 'idle' : 'running'
  }

  function dispatcherInfo(dispatcherId: string) {
    const sess =
      store.sessionOf(dispatcherId) || (ctx.agents?.get?.(String(dispatcherId)) ? String(dispatcherId) : null)
    if (!sess) return null
    return { sessionId: sess, status: agentStatusOf(sess), lastAt: activity.get(String(sess))?.at || 0 }
  }

  function currentStalls({ now = Date.now(), overrides = {} as Record<string, any> } = {}) {
    const opts = { ...monitorOpts(), ...overrides }
    const pendingSessions = new Set<string>(
      (approvals?.list?.().items || []).map((a: any) => String(a.sessionId || '')).filter(Boolean),
    )
    const found: any[] = evaluateStalls({
      now,
      tasks: store.listTasks(),
      activityOf: (sid: string) => activity.get(String(sid)),
      agentStatus: agentStatusOf,
      pendingSessions,
      dispatcherOf: dispatcherInfo,
      floor: overrides.floor ?? bootAt,
      opts,
    })
    return { opts, found }
  }

  async function monitorTick({ now = Date.now(), overrides = {} as Record<string, any> } = {}) {
    const { opts, found } = currentStalls({ now, overrides })
    monitorState.ticks += 1
    monitorState.lastTickAt = new Date(now).toISOString()
    if (!opts.enabled) return { ok: true, disabled: true, found: [] }
    const fresh = found.filter(
      (f: any) =>
        !monitorState.alerted.has(f.key) && (!f.taskId || (monitorState.perTask.get(f.taskId) || 0) < opts.maxPerTask),
    )
    const byD = new Map<string, any[]>()
    for (const f of fresh) {
      if (!byD.has(f.dispatcherId)) byD.set(f.dispatcherId, [])
      byD.get(f.dispatcherId)?.push(f)
    }
    const sent: any[] = []
    for (const [did, list] of byD) {
      const last = monitorState.lastSent.get(did) || 0
      if (last && now - last < opts.cooldownMs) {
        trace({ hook: 'monitor:cooldown', dispatcherId: did, findings: list.length })
        continue
      }
      const items = list.slice(0, 4)
      const text = monitorNotice(items)
      const info = dispatcherInfo(did)
      let woke = false
      if (info?.sessionId && ctx.agents?.get?.(info.sessionId)) {
        woke = Boolean(core.wake.wakeDispatcher(info.sessionId, text, { key: `monitor:${did}` }).queued)
      }
      monitorState.lastSent.set(did, now)
      for (const f of list) {
        monitorState.alerted.add(f.key)
        if (monitorState.alerted.size > 5000) {
          monitorState.alerted.delete(monitorState.alerted.values().next().value as string)
        }
        if (f.taskId) monitorState.perTask.set(f.taskId, (monitorState.perTask.get(f.taskId) || 0) + 1)
        const row = {
          at: new Date(now).toISOString(),
          kind: f.kind,
          taskId: f.taskId || null,
          taskIds: f.taskIds || undefined,
          dispatcherId: did,
          sinceMs: f.sinceMs,
          line: findingLine(f),
          woke,
        }
        monitorState.alerts.push(row)
        if (monitorState.alerts.length > 100) monitorState.alerts.shift()
        for (const tid of f.taskId ? [f.taskId] : f.taskIds || []) {
          const t = store.getTask(tid)
          if (!t) continue
          const next = store.upsertTask({ ...t, monitor: { kind: f.kind, at: row.at, sinceMs: f.sinceMs } })
          if (t.workerSessionId && f.taskId) flaggedSessions.set(String(t.workerSessionId), t.id)
          notify?.({
            type: 'monitor',
            kind: f.kind,
            taskId: t.id,
            dispatcherId: did,
            teamId: t.teamId,
            task: next,
            alert: row,
          })
        }
        recordInteraction({
          from: 'monitor',
          to: 'dispatcher',
          kind: 'nudge',
          dispatcherId: did,
          taskId: f.taskId || (f.taskIds || [])[0] || null,
          label: MONITOR_KIND_TEXT[f.kind] || f.kind,
        })
      }
      trace({ hook: 'monitor:alert', dispatcherId: did, kinds: list.map((f: any) => f.kind), woke })
      sent.push({ dispatcherId: did, text, woke, kinds: list.map((f: any) => f.kind) })
    }
    return { ok: true, found, sent }
  }

  function monitorView({ actor }: { actor?: any } = {}) {
    const did = actor ? identityOf(actor) : null
    const { opts, found } = currentStalls()
    const mine = (x: any) => !did || String(x.dispatcherId) === String(did)
    return {
      ok: true,
      enabled: opts.enabled,
      thresholds: {
        stallMs: opts.stallMs,
        quietMs: opts.quietMs,
        cooldownMs: opts.cooldownMs,
        intervalMs: opts.intervalMs,
      },
      lastTickAt: monitorState.lastTickAt,
      current: found.filter(mine).map((f: any) => ({
        kind: f.kind,
        taskId: f.taskId || null,
        taskIds: f.taskIds,
        dispatcherId: f.dispatcherId,
        sinceMs: f.sinceMs,
        line: findingLine(f),
        alerted: monitorState.alerted.has(f.key),
      })),
      alerts: monitorState.alerts.filter(mine).slice(-50),
    }
  }

  return { noteActivity, agentStatusOf, dispatcherInfo, currentStalls, monitorTick, monitorView }
}
