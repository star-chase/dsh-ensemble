/**
 * Regression-only `/dispatch-board/api/test/*` routes.
 * Disabled by default (`config.testRoutes === false`); isolated here so production HTTP handling stays clean.
 */
import { randomUUID } from 'node:crypto'
import type { DshContext } from '../types/dsh.d.ts'
import { FRONT_MODEL, FRONT_PRESET, MOCK_PROVIDER } from './board.js'
import {
  actorOf,
  closeOpenedTurn,
  ensureOpenTurn,
  executeRegisteredTool,
  json,
  readJson,
  readJsonSafe,
  reqToSignal,
  statusOf,
} from './http-utils.js'

export interface TestRouteDeps {
  ctx: DshContext
  store: any
  board: any
  traces: any[]
  autoLog: any[]
  resolvedLog: any[]
  sessionOverrides: Map<string, any>
  policyOf: (sessionId?: string) => any
  holdModeOf: (sessionId?: string) => string
}

export async function handleTestRoute(pathname: string, req: any, res: any, deps: TestRouteDeps): Promise<boolean> {
  const { ctx, store, board, traces, autoLog, resolvedLog, sessionOverrides, policyOf, holdModeOf } = deps

  if (pathname === '/dispatch-board/api/test/malformed-decision' && req.method === 'POST') {
    const body = await readJson(req).catch(() => ({}))
    const r = board.onTurnEnd(String(body.sessionId || ''), {
      type: 'turn/end',
      data: {
        turn: 99,
        reason: {
          kind: 'error',
          error: { code: 'MALFORMED_RESPONSE', message: 'DeepSeek Messages stream: tool input is invalid JSON' },
        },
      },
    })
    json(res, { ok: true, ...r })
    return true
  }

  if (pathname === '/dispatch-board/api/test/trace' && req.method === 'GET') {
    const hookPrefix = new URL(req.url, 'http://x').searchParams.get('hook')
    json(res, {
      items: (hookPrefix ? traces.filter((x) => String(x.hook || '').startsWith(hookPrefix)) : traces).slice(-80),
    })
    return true
  }

  if (pathname === '/dispatch-board/api/test/session' && req.method === 'POST') {
    const body = await readJsonSafe(req)
    if (body.__error) {
      json(res, { ok: false, error: body.__error }, body.__status || 400)
      return true
    }
    const cwd = body.cwd || process.cwd()
    try {
      const created = await ctx.sessionController.create({ cwd }, reqToSignal(req))
      const agent = ctx.agents.get(created.sessionId)
      const preset = body.preset
      let applied: any
      if (preset && agent?.session) {
        ctx.permissionPresets?.set?.(agent.session, preset)
        applied = ctx.permissionPresets?.current?.(agent.session)
      } else if (agent?.session) {
        applied = ctx.permissionPresets?.current?.(agent.session)
      }
      const policy = agent?.session
        ? (ctx.approval?.overrideOf?.(agent.session) ?? ctx.approval?.config?.policy)
        : undefined
      if (body.holdMode || body.holdTimeoutMs || 'holdRiskTools' in body) {
        sessionOverrides.set(String(created.sessionId), {
          holdMode: body.holdMode,
          holdTimeoutMs: body.holdTimeoutMs,
          holdRiskTools: body.holdRiskTools,
        })
      }
      json(res, { ok: true, created, preset: applied, policy, sandboxHint: agent ? 'ok' : 'no-live-agent' })
    } catch (error) {
      json(res, { ok: false, error: String(error) }, 500)
    }
    return true
  }

  if (pathname === '/dispatch-board/api/test/tool' && req.method === 'POST') {
    const body = await readJsonSafe(req)
    if (body.__error) {
      json(res, { ok: false, error: body.__error }, body.__status || 400)
      return true
    }
    const sessionId = body.sessionId
    const agent = ctx.agents.get(sessionId)
    if (!agent) {
      json(res, { ok: false, error: `no live agent for ${sessionId}` }, 404)
      return true
    }
    if (body.holdMode || body.holdTimeoutMs || 'holdRiskTools' in body) {
      const prev = sessionOverrides.get(String(sessionId)) || {}
      sessionOverrides.set(String(sessionId), {
        holdMode: body.holdMode ?? prev.holdMode,
        holdTimeoutMs: body.holdTimeoutMs ?? prev.holdTimeoutMs,
        holdRiskTools: 'holdRiskTools' in body ? body.holdRiskTools : prev.holdRiskTools,
      })
    }
    const opened: any = (() => {
      try {
        return ensureOpenTurn(agent.session)
      } catch (error) {
        return { error: String(error) }
      }
    })()
    if (opened.error) {
      json(res, { ok: false, error: `open turn failed: ${opened.error}` }, 500)
      return true
    }
    const ac = new AbortController()
    const onClose = () => {
      try {
        ac.abort()
      } catch {
        /* already aborted */
      }
    }
    req.on('close', onClose)
    req.on('aborted', onClose)
    res.on('close', onClose)
    req.socket?.on('close', onClose)
    req.socket?.on('end', onClose)
    const startedAt = Date.now()
    try {
      const result = await executeRegisteredTool(ctx, {
        callId: body.callId || `dispatch-test-${randomUUID()}`,
        name: body.name || 'bash',
        arguments: body.arguments,
        agent,
        signal: ac.signal,
      })
      const preset = ctx.permissionPresets?.current?.(agent.session)
      const policy = ctx.approval?.overrideOf?.(agent.session) ?? ctx.approval?.config?.policy
      json(res, {
        ok: true,
        result,
        elapsedMs: Date.now() - startedAt,
        preset,
        policy,
        holdMode: holdModeOf(String(sessionId)),
        openedTurn: opened,
      })
    } catch (error) {
      json(res, { ok: false, error: String(error), elapsedMs: Date.now() - startedAt }, 500)
    } finally {
      req.off('close', onClose)
      req.off('aborted', onClose)
      res.off('close', onClose)
      req.socket?.off('close', onClose)
      req.socket?.off('end', onClose)
      closeOpenedTurn(agent.session, opened)
    }
    return true
  }

  if (pathname === '/dispatch-board/api/test/monitor-tick' && req.method === 'POST') {
    const body = await readJson(req).catch(() => ({}))
    const overrides: Record<string, any> = {}
    for (const k of ['stallMs', 'quietMs', 'cooldownMs', 'maxPerTask', 'enabled']) {
      if (body?.[k] !== undefined) overrides[k] = body[k]
    }
    if (body?.floor !== undefined) overrides.floor = Number(body.floor)
    const out = await board.monitorTick({ now: Date.now() + Number(body?.shiftMs || 0), overrides })
    json(res, out)
    return true
  }

  if (pathname === '/dispatch-board/api/test/notices' && req.method === 'GET') {
    json(res, { notices: board.noticeLog(), auto: autoLog.slice(-30), resolved: resolvedLog.slice(-30) })
    return true
  }

  if (pathname === '/dispatch-board/api/test/dispatch' && req.method === 'POST') {
    const body = await readJsonSafe(req)
    if (body.__error) {
      json(res, { ok: false, error: body.__error }, body.__status || 400)
      return true
    }
    const action = body.action
    try {
      if (action === 'create_front') {
        const cwd = body.cwd || store.workspacesDir
        const created = await ctx.sessionController.create(
          { cwd, agentPreset: body.agentPreset || FRONT_PRESET },
          reqToSignal(req),
        )
        const selected = await board.selectModelSafe(
          ctx,
          created.sessionId,
          body.provider || MOCK_PROVIDER,
          body.model || FRONT_MODEL,
        )
        json(res, { ok: true, created, selected })
        return true
      }
      if (action === 'prompt') {
        const form = String(body.tag || body.form || body.promptKind || '')
        const setup = form === 'briefing' || form === 'eval-setup' || form === 'system'
        let text = String(body.text || '')
        if (setup && text.trim() && !/^(【调度说明】|【评测说明】|【系统说明】)/.test(text.trim())) {
          text = `【调度说明】${text}`
        }
        const result = await ctx.sessionController.prompt(
          {
            requestId: body.requestId || `dispatch-${randomUUID()}`,
            sessionId: body.sessionId,
            mode: body.mode || 'queue',
            content: [{ type: 'text', text }],
          },
          reqToSignal(req),
        )
        json(res, { ok: true, result, tagged: setup ? form : undefined })
        return true
      }
      const actor = actorOf(req, body)
      const reply = (result: any) => json(res, result, statusOf(result))
      if (action === 'create') {
        reply(
          await board.createTask({
            ...body,
            source: body.source || 'http-test',
            actor: body.actor || body.sourceSessionId || actor,
          }),
        )
      } else if (action === 'list') reply(await board.listTasks({ actor: body.actor || actor }))
      else if (action === 'status')
        reply(await board.taskStatus(body.taskId, { actor: body.actor || actor, sessionId: body.sessionId }))
      else if (action === 'note')
        reply(await board.sendNote(body.taskId, body.note, { actor: body.actor || actor, sessionId: body.sessionId }))
      else if (action === 'cancel')
        reply(
          await board.cancelTask(body.taskId, body.reason, { actor: body.actor || actor, sessionId: body.sessionId }),
        )
      else if (action === 'reassign') reply(await board.reassignTask({ ...body, actor: body.actor || actor }))
      else if (action === 'list_approvals') reply(board.listApprovals({ actor: body.actor || actor }))
      else if (action === 'decide_approval') {
        reply(
          board.decideApproval(body.approvalId || body.id, Boolean(body.allow), {
            actor: body.actor || actor,
            by: body.by || 'dispatcher',
          }),
        )
      } else if (action === 'remember') {
        reply({ ok: true, saved: board.remember(body.key, body.value, body.note, body.actor || actor || undefined) })
      } else if (action === 'team_create') {
        reply(await board.createTeam({ ...body, actor: body.asActor ? body.actor || actor : undefined }))
      } else if (action === 'team_update') {
        reply(await board.updateTeam({ ...body, actor: body.asActor ? body.actor || actor : undefined }))
      } else if (action === 'member_add') reply(await board.addMember({ ...body, actor: body.actor || actor }))
      else if (action === 'member_remove') reply(await board.removeMember({ ...body, actor: body.actor || actor }))
      else if (action === 'team_disable') reply(await board.disableTeam({ ...body, actor: body.actor || actor }))
      else if (action === 'team_delete') reply(await board.deleteTeam({ ...body, actor: body.actor || actor }))
      else if (action === 'draft_team') reply(await board.draftTeam({ ...body, actor: body.actor || actor }))
      else if (action === 'request_team_delete')
        reply(await board.requestTeamDelete({ ...body, actor: body.actor || actor }))
      else if (action === 'request_member_change')
        reply(await board.requestMemberChange({ ...body, actor: body.actor || actor }))
      else if (action === 'perm_prefs_set')
        reply(board.setPermissionPrefs({ silent: body.silent, actor: body.actor || actor || undefined }))
      else if (action === 'audit') reply(board.listAudit({ actor: body.actor || actor }))
      else if (action === 'snapshot_text') reply({ ok: true, text: board.snapshotTextFor?.(body.actor || actor) })
      else if (action === 'team_list') reply(await board.listTeams({ actor: body.actor || actor }))
      else if (action === 'team_status')
        reply(await board.teamStatus(body.teamId || body.id, { actor: body.actor || actor }))
      else if (action === 'takeover') reply(await board.takeoverTask({ ...body, actor: body.actor || actor }))
      else if (action === 'task_patch') {
        const t = store.getTask(body.taskId)
        const allowed = [
          'status',
          'startedAt',
          'finishedAt',
          'queuedAt',
          'workerSessionId',
          'verification',
          'needsTakeover',
        ]
        const patch = Object.fromEntries(Object.entries(body.patch || {}).filter(([k]) => allowed.includes(k)))
        reply(t ? { ok: true, task: store.upsertTask({ ...t, ...patch }) } : { ok: false, error: 'unknown task' })
      } else if (action === 'dispatcher_offline') {
        reply(board.onDispatcherUnavailable(body.sessionId || body.actor || actor, body.reason || 'offline'))
      } else if (action === 'set_convention') {
        reply({
          ok: true,
          saved: board.setConvention(
            body.project,
            body.text || body.value,
            body.note,
            body.actor || actor || undefined,
          ),
        })
      } else if (action === 'list_subagents' || action === 'list_workers') {
        const items = (await board.listTasks({ actor: body.actor || actor })).items || []
        reply({
          ok: true,
          via: 'task-table',
          items: items
            .filter((t: any) => t.workerSessionId || t.executionId)
            .map((t: any) => ({
              id: t.workerSessionId || t.executionId,
              taskId: t.id,
              status: t.status,
              workerMode: t.workerMode,
              cwd: t.cwd,
              role: t.role,
              teamId: t.teamId,
            })),
        })
      } else if (action === 'configure_workers') {
        const n = body.maxConcurrentGlobal != null ? body.maxConcurrentGlobal : body.maxActiveSubagents
        const limit = board.workers.setTestSlotLimit(n)
        reply({ ok: true, testSlotLimit: limit, maxConcurrentGlobal: board.workers.globalLimit() })
      } else if (action === 'bind' || action === 'bind_identity') {
        reply(
          board.bindDispatcher({
            sessionId: body.sessionId || body.actor || actor,
            dispatcherId: body.dispatcherId,
            actor: body.actor || actor,
          }),
        )
      } else if (action === 'team_set_owner') {
        reply(board.setTeamOwner({ teamId: body.teamId, owner: body.owner || body.actor || actor }))
      } else if (action === 'identity_status') {
        reply(
          board.identityStatus({
            actor: body.actor || actor,
            sessionId: body.sessionId,
            dispatcherId: body.dispatcherId,
          }),
        )
      } else if (action === 'get_policy') {
        const sessionId = body.sessionId
        const agent = sessionId ? ctx.agents.get(sessionId) : null
        let policy: any = 'unknown'
        try {
          policy = agent?.session
            ? (ctx.approval?.overrideOf?.(agent.session) ?? ctx.approval?.config?.policy)
            : 'no-agent'
        } catch (error) {
          policy = String(error)
        }
        reply({
          ok: true,
          sessionId,
          policy,
          member: board.workers.modeOf(sessionId),
          preset: agent?.session
            ? (() => {
                try {
                  return ctx.permissionPresets?.current?.(agent.session)
                } catch {
                  return null
                }
              })()
            : null,
          hold: policyOf(sessionId),
          live: Boolean(agent),
        })
      } else if (action === 'set_policy') {
        const sessionId = body.sessionId
        const agent = sessionId ? ctx.agents.get(sessionId) : null
        if (!agent) {
          json(res, { ok: false, error: `no live agent for ${sessionId}` }, 404)
          return true
        }
        if (body.preset && ctx.permissionPresets?.set) ctx.permissionPresets.set(agent.session, body.preset)
        if (body.policy && ctx.approval?.setPolicy) ctx.approval.setPolicy(agent, body.policy)
        const policy = ctx.approval?.overrideOf?.(agent.session) ?? ctx.approval?.config?.policy
        reply({ ok: true, sessionId, policy })
      } else if (action === 'reload_declared') {
        const declared = await store.reloadDeclared()
        reply({
          ok: true,
          ids: Object.keys(declared),
          teams: store
            .listTeams()
            .map((t: any) => ({ id: t.id, source: t.source, enabled: t.enabled, blocked: Boolean(t.blocked) })),
        })
      } else if (action === 'session_view') {
        await handleSessionView(ctx, board, body, res, reply)
      } else if (action === 'tool') {
        const sessionId = body.sessionId
        const agent = ctx.agents.get(sessionId)
        if (!agent) {
          json(res, { ok: false, error: `no live agent for ${sessionId}` }, 404)
          return true
        }
        const opened: any = (() => {
          try {
            return ensureOpenTurn(agent.session)
          } catch (error) {
            return { error: String(error) }
          }
        })()
        if (opened.error) {
          json(res, { ok: false, error: `open turn failed: ${opened.error}` }, 500)
          return true
        }
        try {
          const result = await executeRegisteredTool(ctx, {
            callId: body.callId || `dispatch-tool-${randomUUID()}`,
            name: body.name,
            arguments: body.arguments || {},
            agent,
            signal: reqToSignal(req),
          })
          json(res, { ok: true, result, openedTurn: opened })
        } finally {
          closeOpenedTurn(agent.session, opened)
        }
      } else {
        json(res, { ok: false, error: `unknown action ${action}` }, 400)
      }
    } catch (error) {
      json(res, { ok: false, error: String(error) }, 500)
    }
    return true
  }

  return false
}

async function handleSessionView(ctx: DshContext, board: any, body: any, res: any, reply: (r: any) => void) {
  const sessionId = body.sessionId
  const since = Number(body.since || 0) || 0
  const textOf = (data: any) => {
    const c = data?.content || data?.message?.content || data?.text
    if (typeof c === 'string') return c
    if (Array.isArray(c))
      return c
        .map((b: any) => b?.text || b?.content || '')
        .filter(Boolean)
        .join('\n')
    return typeof c === 'object' && c ? JSON.stringify(c).slice(0, 2000) : ''
  }
  const fold = (ev: any, seq: number) => {
    const type = ev?.type
    const data = ev?.data || {}
    const u = data.usage || data
    let usageItem: any = null
    if (type === 'assistant/message' && data.usage) usageItem = { seq, type, ...data.usage }
    else if (u && (u.inputTokens != null || u.outputTokens != null || u.prompt_tokens != null)) {
      usageItem = {
        seq,
        type,
        inputTokens: u.inputTokens ?? u.prompt_tokens,
        outputTokens: u.outputTokens ?? u.completion_tokens,
        cacheReadTokens: u.cacheReadTokens ?? u.prompt_cache_hit_tokens,
        cacheWriteTokens: u.cacheWriteTokens,
      }
    }
    const keep = ['assistant/message', 'tool/call', 'tool/result', 'user/message', 'turn/start', 'turn/end'].includes(
      type,
    )
    const stale = type === 'assistant/message' ? board.staleReplyOf(sessionId, seq) : null
    return {
      type,
      usageItem,
      event: keep
        ? {
            seq,
            type,
            turn: data.turn,
            name: data.name || data.toolName || data.call?.name,
            text: (stale ? '【过期回复·已被用户的新消息取代】' : '') + textOf(data).slice(0, 2000),
            reason: data.reason,
            ...(stale ? { stale: true, supersededBy: stale.supersededBy, staleCause: stale.cause || 'chat' } : {}),
          }
        : null,
    }
  }
  const events: any[] = []
  const usage: any[] = []
  let turns = 0
  let end = 0
  let source = 'live'
  let meter: any = null
  const agent = sessionId ? ctx.agents.get(sessionId) : null
  const session = agent?.session
  if (session) {
    end = Number(session.seq || 0)
    for (let seq = Math.max(0, since); seq < end; seq += 1) {
      let ev: any
      try {
        ev = session.eventAt(seq)
      } catch {
        continue
      }
      if (!ev) continue
      if (ev.type === 'turn/start') turns += 1
      const folded = fold(ev, seq)
      if (folded.usageItem) usage.push(folded.usageItem)
      if (folded.event) events.push(folded.event)
    }
    try {
      meter = ctx.tokenMeter?.measure?.(session) || null
    } catch (error) {
      meter = { error: String(error) }
    }
  } else if (sessionId && typeof ctx.sessionController?.inspect === 'function') {
    source = 'inspect'
    let inspection: any
    try {
      inspection = await ctx.sessionController.inspect(sessionId, new AbortController().signal)
    } catch (error) {
      json(res, { ok: false, error: `no live session ${sessionId}; inspect failed: ${error}` }, 404)
      return
    }
    const evs = inspection?.events || inspection?.log || []
    end = evs.length
    evs.forEach((ev: any, seq: number) => {
      if (seq < since) return
      if (ev?.type === 'turn/start') turns += 1
      const folded = fold(ev, ev?.seq != null ? ev.seq : seq)
      if (folded.usageItem) usage.push(folded.usageItem)
      if (folded.event) events.push(folded.event)
    })
  } else {
    json(res, { ok: false, error: `no live session ${sessionId}` }, 404)
    return
  }
  reply({
    ok: true,
    sessionId,
    seq: end,
    turns,
    events,
    usage,
    source,
    meter:
      meter && typeof meter === 'object'
        ? { totalTokens: meter.totalTokens, surfaceTokens: meter.surfaceTokens }
        : meter,
  })
}
