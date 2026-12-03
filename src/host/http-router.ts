/**
 * Production HTTP + SSE router for `/dispatch-board`.
 * Enforces loopback / trusted-CIDR fence, Host/Origin CSRF checks, DSH owner cookie or paired token auth,
 * and delegates `/api/test/*` to `test-routes.ts` only when `config.testRoutes` is enabled.
 */
import type { DshContext } from '../types/dsh.d.ts'
import { isClientAllowed, parseTrustedCidrs } from './auth.js'
import { describeAvatarSet, readAvatar, resolveAvatarDir } from './avatars.js'
import { FRONT_PRESET } from './board.js'
import type { EventHub } from './event-hub.js'
import type { HostHooksHandle } from './hooks.js'
import { actorOf, json, pathnameOf, readJson, readJsonSafe, reqToSignal, statusOf } from './http-utils.js'
import { buildSwarmBoard } from './swarm-view.js'
import { handleTestRoute } from './test-routes.js'

export function createHttpHandler({
  ctx,
  config,
  store,
  auth,
  board,
  hub,
  hooks,
}: {
  ctx: DshContext
  config: Record<string, any>
  store: any
  auth: any
  board: any
  hub: EventHub
  hooks: HostHooksHandle
}) {
  const trustedRules = parseTrustedCidrs([
    ...(Array.isArray(config.trustedCidrs) ? config.trustedCidrs : []),
    ...String(process.env.DSH_ENSEMBLE_TRUSTED_CIDRS || '').split(','),
  ])

  async function sessionContextOf(sid: string, req: any) {
    const bound = store.bindingOf(sid)
    if (bound || store.getDispatcher(sid)) {
      return { ok: true, kind: 'dispatcher', sessionId: sid, actor: bound?.dispatcherId || sid }
    }
    const task = store.findByWorker(sid)
    if (task) {
      const owner =
        task.dispatcherId || store.bindingOf(task.sourceSessionId)?.dispatcherId || task.sourceSessionId || ''
      return {
        ok: true,
        kind: 'member',
        sessionId: sid,
        actor: owner,
        dispatcherSessionId: store.sessionOf(owner) || owner,
        taskId: task.id,
        teamId: task.teamId || null,
        role: task.role || null,
      }
    }
    let preset: any = null
    try {
      const listed = await ctx.sessionController.list({}, reqToSignal(req))
      const hit = (listed.items || []).find((x: any) => x.sessionId === sid)
      preset = hit?.agentPreset || hit?.projections?.values?.agentPreset || null
    } catch {
      /* ignore */
    }
    if (preset === FRONT_PRESET) return { ok: true, kind: 'dispatcher', sessionId: sid, actor: sid, fresh: true }
    return { ok: true, kind: 'none', sessionId: sid }
  }

  function dshOwnerOf(req: any): 'dsh-session' | null {
    try {
      const admission = ctx.connection?.admit?.(req)
      return admission && admission.peer && admission.peer.principal?.kind === 'owner' ? 'dsh-session' : null
    } catch {
      return null
    }
  }

  return async function handleHttp(req: any, res: any): Promise<void> {
    if (!isClientAllowed(req, trustedRules)) {
      res.writeHead(403)
      res.end('loopback only')
      return
    }
    const pathname = pathnameOf(req)

    if (!auth.hostOk(req) || !auth.originOk(req)) {
      json(res, { ok: false, code: 'bad-origin', error: 'Host/Origin not allowed' }, 403)
      return
    }
    if (pathname.startsWith('/dispatch-board/api/test/') && !config.testRoutes) {
      json(res, { ok: false, code: 'test-routes-disabled', error: 'test routes are disabled' }, 404)
      return
    }

    // Public avatar assets (fixed names only)
    const avMatch = pathname.match(/^\/dispatch-board\/ui\/avatars\/([a-z0-9-]+)(?:\.(png|svg|webp|gif))?$/)
    if (avMatch && req.method === 'GET') {
      const set = resolveAvatarDir(config.avatarSet)
      const ext = avMatch[2]
      const variant = ext === 'webp' ? 'webp' : ext === 'gif' ? 'gif' : 'static'
      const file = readAvatar(set.dir, avMatch[1], { variant, builtinFallback: variant === 'static' })
      if (!file || (variant !== 'static' && file.variant !== variant) || (ext && file.ext !== `.${ext}`)) {
        res.writeHead(404, { 'content-type': 'text/plain', 'cache-control': 'no-cache' })
        res.end('not found')
        return
      }
      res.writeHead(200, { 'content-type': file.type, 'cache-control': 'no-cache', 'x-avatar-set': set.id })
      res.end(file.body)
      return
    }

    // Script pairing endpoint
    if (pathname === '/dispatch-board/api/pair' && req.method === 'POST') {
      const body = await readJson(req).catch(() => ({}))
      if (!auth.consumePairing(body?.code)) {
        json(res, { ok: false, code: 'bad-pairing-code', error: 'invalid, used or expired pairing code' }, 403)
        return
      }
      res.writeHead(200, {
        'content-type': 'application/json',
        'cache-control': 'no-store',
        'set-cookie': auth.cookieHeader(),
      })
      res.end(JSON.stringify({ ok: true, token: auth.tokenForPairedClient() }))
      return
    }

    const identify = () => auth.verify(req) || dshOwnerOf(req)
    if (pathname === '/dispatch-board/api/health') {
      if (!identify()) {
        json(res, { ok: true, plugin: 'dsh-ensemble', paired: false })
        return
      }
    } else {
      const via = identify()
      if (!via) {
        json(
          res,
          {
            ok: false,
            code: 'user-token-required',
            error: '需要身份：在 DSH 里打开会话的「合奏」页签（跟随 DSH 登录），脚本用 X-Board-User-Token',
          },
          401,
        )
        return
      }
      if ((via === 'cookie' || via === 'dsh-session') && !['GET', 'HEAD'].includes(req.method) && !req.headers.origin) {
        json(res, { ok: false, code: 'bad-origin', error: 'Origin required for cookie-authenticated writes' }, 403)
        return
      }
    }

    // SSE stream
    if (pathname === (config.ssePath || '/dispatch-board/events') || pathname === '/dispatch-board/events') {
      res.writeHead(200, {
        'content-type': 'text/event-stream',
        'cache-control': 'no-cache',
        connection: 'keep-alive',
        'x-accel-buffering': 'no',
      })
      res.write(': connected\n\n')
      const off = hub.subscribe(res, actorOf(req))
      hub.heartbeat()
      req.on('close', off)
      return
    }

    // Test routes (when enabled)
    if (pathname.startsWith('/dispatch-board/api/test/')) {
      const handled = await handleTestRoute(pathname, req, res, {
        ctx,
        store,
        board,
        traces: hooks.traces,
        autoLog: hooks.autoLog,
        resolvedLog: hooks.resolvedLog,
        sessionOverrides: hooks.sessionOverrides,
        policyOf: hooks.policyOf,
        holdModeOf: hooks.holdModeOf,
      })
      if (handled) return
    }

    // Tier-3 requests / drafts
    if (
      (pathname === '/dispatch-board/api/team-drafts' || pathname === '/dispatch-board/api/requests') &&
      req.method === 'GET'
    ) {
      json(res, board.listDrafts({ actor: actorOf(req) }))
      return
    }
    const draftAct = pathname.match(/^\/dispatch-board\/api\/(?:team-drafts|requests)\/([^/]+)\/(confirm|reject)$/)
    if (draftAct && req.method === 'POST') {
      const body = await readJsonSafe(req)
      if (body.__error) {
        json(res, { ok: false, error: body.__error }, body.__status || 400)
        return
      }
      const id = decodeURIComponent(draftAct[1])
      const result =
        draftAct[2] === 'confirm'
          ? await board.confirmDraft({ id, edits: body.team || body.edits, actor: actorOf(req, body) || undefined })
          : await board.rejectDraft({ id, actor: actorOf(req, body) || undefined })
      json(res, result, statusOf(result))
      return
    }

    // Misc board endpoints
    if (pathname === '/dispatch-board/api/pair/new' && req.method === 'POST') {
      json(res, { ok: true, code: auth.issuePairing({ silent: true }), ttlMs: config.pairTtlMs })
      return
    }
    if (pathname === '/dispatch-board/api/permission-prefs' && req.method === 'GET') {
      json(res, board.getPermissionPrefs())
      return
    }
    if (pathname === '/dispatch-board/api/permission-prefs' && req.method === 'POST') {
      const body = await readJsonSafe(req)
      if (body.__error) {
        json(res, { ok: false, error: body.__error }, body.__status || 400)
        return
      }
      const result = board.setPermissionPrefs({ silent: body.silent, actor: actorOf(req, body) || undefined })
      json(res, result, result.ok ? 200 : result.code === 'not-relaxable' ? 400 : statusOf(result))
      return
    }
    if (pathname === '/dispatch-board/api/approval-mode' && req.method === 'POST') {
      const body = await readJsonSafe(req)
      if (body.__error) {
        json(res, { ok: false, error: body.__error }, body.__status || 400)
        return
      }
      const actor = actorOf(req, body) || undefined
      const result = board.setApprovalMode({ actor, mode: body.mode, via: 'http' })
      json(res, result, statusOf(result))
      return
    }
    if (pathname === '/dispatch-board/api/session/start-dispatcher' && req.method === 'POST') {
      const body = await readJsonSafe(req)
      if (body.__error) {
        json(res, { ok: false, error: body.__error }, body.__status || 400)
        return
      }
      const result = await board.startDispatcher({
        sessionId: body.sessionId || actorOf(req, body) || undefined,
        cwd: body.cwd || undefined,
        goal: body.goal || undefined,
      })
      json(res, result, result.ok ? 200 : 400)
      return
    }
    if (pathname === '/dispatch-board/api/audit' && req.method === 'GET') {
      json(res, board.listAudit({ actor: actorOf(req) }))
      return
    }
    if (pathname === '/dispatch-board/api/options' && req.method === 'GET') {
      const u = new URL(req.url ?? '/', 'http://127.0.0.1')
      const sid = u.searchParams.get('sessionId') || actorOf(req) || ''
      const curCwd = sid ? await board.adapter?.sessionCwd?.(sid) : null
      const teams = store.listTeams()
      const presets = new Set(['dispatch-worker'])
      const models = new Map<string, any>()
      for (const t of teams) {
        for (const m of t.members || []) {
          if (m.preset) presets.add(m.preset)
          if (m.provider && m.model) models.set(`${m.provider}|${m.model}`, { provider: m.provider, model: m.model })
          else if (m.model) models.set(`|${m.model}`, { provider: '', model: m.model })
        }
      }
      const workspaces = board.workspaceChoices()
      if (curCwd && !workspaces.some((w: any) => w.path === curCwd)) {
        workspaces.unshift({ path: curCwd, label: '当前会话工作区' })
      }
      json(res, {
        ok: true,
        options: {
          workspaces,
          presets: [...presets],
          models: [...models.values()],
          avatars: describeAvatarSet(config.avatarSet),
        },
      })
      return
    }
    if (pathname === '/dispatch-board/api/health') {
      json(res, {
        ok: true,
        plugin: 'dsh-ensemble',
        pendingApprovals: hooks.pending.size,
        tasks: store.listTasks().length,
        dataDir: store.dataDir,
        holdRiskTools: config.holdRiskTools,
        holdMode: config.holdMode,
        holdTimeoutMs: config.holdTimeoutMs,
        workers: {
          maxConcurrentGlobal: board?.workers?.globalLimit?.() ?? null,
          testSlotLimit: board?.workers?.testSlotLimit?.() ?? null,
          running: store.listTasks().filter((t: any) => t.status === 'running' && !t.needsTakeover).length,
        },
      })
      return
    }

    // Approvals
    if (pathname === '/dispatch-board/api/approvals' && req.method === 'GET') {
      const actor = actorOf(req)
      json(res, actor ? board.listApprovals({ actor }) : { items: [] })
      return
    }
    const approveMatch = pathname.match(/^\/dispatch-board\/api\/approvals\/([^/]+)\/(approve|reject)$/)
    if (approveMatch && req.method === 'POST') {
      const [, id, action] = approveMatch
      const body = await readJson(req).catch(() => ({}))
      const actor = actorOf(req, body)
      const result = board.decideApproval(id, action === 'approve', { actor, by: 'human' })
      json(res, result, statusOf(result))
      return
    }

    // Session context & bundled session board
    if (pathname === '/dispatch-board/api/session-context' && req.method === 'GET') {
      const sid = new URL(req.url ?? '/', 'http://127.0.0.1').searchParams.get('sessionId') || ''
      if (!sid) {
        json(res, { ok: false, error: 'sessionId required' }, 400)
        return
      }
      json(res, await sessionContextOf(sid, req))
      return
    }
    if (pathname === '/dispatch-board/api/session-board' && req.method === 'GET') {
      const sid = new URL(req.url ?? '/', 'http://127.0.0.1').searchParams.get('sessionId') || ''
      if (!sid) {
        json(res, { ok: false, error: 'sessionId required' }, 400)
        return
      }
      const sctx = await sessionContextOf(sid, req)
      if (sctx.kind === 'none') {
        json(res, { ...sctx, goal: null, posts: [] })
        return
      }
      const actor = sctx.actor
      const dispatcherSessionId = sctx.kind === 'dispatcher' ? sid : sctx.dispatcherSessionId || actor
      const events: any[] = []
      let dispatcherModel = ''
      try {
        const session = ctx.agents.get(dispatcherSessionId)?.session
        if (session) {
          const h = session.header || {}
          dispatcherModel = String(
            h.model?.id || h.modelId || (typeof h.model === 'string' ? h.model : '') || h.llm?.model || '',
          )
          const end = Number(session.seq || 0)
          for (let seq = end - 1; seq >= Math.max(0, end - 400) && !dispatcherModel; seq -= 1) {
            let ev: any
            try {
              ev = session.eventAt(seq)
            } catch {
              continue
            }
            const d1 = ev?.data || {}
            const m = d1.model || d1.header?.model || d1.requestHeader?.model || d1.request?.model
            const mid = typeof m === 'string' ? m : m?.id || m?.model || ''
            if (mid) dispatcherModel = String(mid)
          }
          for (let seq = Math.max(0, end - 4000); seq < end; seq += 1) {
            let ev: any
            try {
              ev = session.eventAt(seq)
            } catch {
              continue
            }
            if (!ev || (ev.type !== 'user/message' && ev.type !== 'assistant/message')) continue
            const d0 = ev.data || {}
            const c = d0.content || d0.message?.content || d0.text
            const text =
              typeof c === 'string'
                ? c
                : Array.isArray(c)
                  ? c
                      .map((b: any) => b?.text || b?.content || '')
                      .filter(Boolean)
                      .join('\n')
                  : ''
            const t = ev.time ?? ev.at ?? d0.time
            const at = typeof t === 'number' ? new Date(t).toISOString() : t ? new Date(t).toISOString() : null
            events.push({ type: ev.type, text, at })
          }
        }
      } catch {
        /* conversation is best effort */
      }
      const rows = board.graphView({ actor, limit: 2000 }).rows || []
      const [teamsRes, tasksRes] = await Promise.all([board.listTeams({ actor }), board.listTasks({ actor })])
      const teams = teamsRes.items || []
      const tasks = tasksRes.items || []
      const apRes = board.listApprovals({ actor })
      const approvals = apRes.items || []
      const approvalHistory = apRes.recentlyResolved || []
      const drafts = board.listDrafts({ actor }).items || []
      const audit = board.listAudit({ actor }).items || []
      const permissionPrefs = board.getPermissionPrefs()
      const built = buildSwarmBoard({ rows, tasks, events })
      const budget = board.budgetSummary ? board.budgetSummary({ actor }) : null
      json(res, {
        ok: true,
        kind: sctx.kind,
        actor,
        dispatcherSessionId,
        dispatcherModel,
        approvalMode: board.approvalModeOf(actor),
        teamId: sctx.teamId || null,
        role: sctx.role || null,
        taskId: sctx.taskId || null,
        ...built,
        teams,
        tasks,
        approvals,
        approvalHistory,
        drafts,
        audit,
        permissionPrefs,
        ...(budget ? { budget } : {}),
      })
      return
    }
    if (pathname === '/dispatch-board/api/dag' && req.method === 'GET') {
      const u = new URL(req.url ?? '/', 'http://127.0.0.1')
      json(
        res,
        board.dagView({
          actor: actorOf(req) || undefined,
          workflowId: u.searchParams.get('workflowId') || undefined,
        }),
      )
      return
    }
    if (pathname === '/dispatch-board/api/workflows' && req.method === 'POST') {
      const body = await readJsonSafe(req)
      if (body.__error) {
        json(res, { ok: false, error: body.__error }, body.__status || 400)
        return
      }
      const actor = actorOf(req, body) || undefined
      const result = await board.createWorkflow({ ...body, actor, source: 'http' })
      json(res, result, statusOf(result))
      return
    }
    if (pathname === '/dispatch-board/api/budget' && req.method === 'GET') {
      json(
        res,
        board.budgetSummary ? board.budgetSummary({ actor: actorOf(req) || undefined }) : { ok: true, totalTokens: 0 },
      )
      return
    }

    // Optional Git worktree inspection / diff / patch / merge / discard endpoints
    const wtMatch = pathname.match(/^\/dispatch-board\/api\/tasks\/([^/]+)\/worktree(?:\/(merge|discard|patch))?$/)
    if (wtMatch) {
      const tid = decodeURIComponent(wtMatch[1])
      const action = wtMatch[2]
      if (!action && req.method === 'GET') {
        try {
          const u = new URL(req.url ?? '/', 'http://127.0.0.1')
          const includeDiff = u.searchParams.get('diff') === '1' || u.searchParams.get('diff') === 'true'
          const result = await board.worktreeStatus(tid, { actor: actorOf(req) || undefined, includeDiff })
          json(res, result, statusOf(result))
        } catch (error) {
          json(res, { ok: false, error: String(error) }, 500)
        }
        return
      }
      if (action && req.method === 'POST') {
        const body = await readJsonSafe(req)
        if (body.__error) {
          json(res, { ok: false, error: body.__error }, body.__status || 400)
          return
        }
        const actor = actorOf(req, body) || undefined
        let result: any
        try {
          if (action === 'merge') {
            result = await board.mergeTaskWorktree(tid, {
              actor,
              commitMessage: body.commitMessage,
              strategy: body.strategy === 'squash' ? 'squash' : 'merge',
              allowDirtyMain: Boolean(body.allowDirtyMain),
              reason: body.reason,
            })
          } else if (action === 'patch') {
            result = await board.exportTaskWorktreePatch(tid, { actor, title: body.title })
          } else {
            result = await board.discardTaskWorktree(tid, { actor, reason: body.reason })
          }
        } catch (error) {
          result = { ok: false, error: String(error) }
        }
        json(res, result, statusOf(result))
        return
      }
    }

    // Task actions & queries
    const taskAct = pathname.match(/^\/dispatch-board\/api\/tasks\/([^/]+)\/(cancel|reassign|result|verify)$/)
    if (taskAct && (req.method === 'POST' || (req.method === 'GET' && taskAct[2] === 'result'))) {
      const body = req.method === 'POST' ? await readJsonSafe(req) : {}
      if (body.__error) {
        json(res, { ok: false, error: body.__error }, body.__status || 400)
        return
      }
      const tid = decodeURIComponent(taskAct[1])
      const actor = actorOf(req, body) || undefined
      let result: any
      try {
        if (taskAct[2] === 'cancel')
          result = await board.fastCancel({ taskId: tid, reason: body.reason, actor, via: 'http' })
        else if (taskAct[2] === 'reassign')
          result = await board.fastReassign({ ...body, taskId: tid, actor, via: 'http' })
        else if (taskAct[2] === 'verify') {
          result = await board.verifyTask({
            taskId: tid,
            role: body.role,
            team: body.team,
            focus: body.focus,
            maxRounds: body.maxRounds,
            actor,
            by: actor ? undefined : 'user',
          })
        } else result = await board.taskResult(tid, { actor })
      } catch (error) {
        result = { ok: false, error: String(error) }
      }
      json(res, result, statusOf(result))
      return
    }
    if (pathname === '/dispatch-board/api/tasks' && req.method === 'GET') {
      try {
        json(res, await board.listTasks({ actor: actorOf(req) }))
      } catch (error) {
        json(res, { ok: false, error: String(error) }, 500)
      }
      return
    }
    const taskMatch = pathname.match(/^\/dispatch-board\/api\/tasks\/([^/]+)$/)
    if (taskMatch && req.method === 'GET') {
      try {
        const result = await board.taskStatus(decodeURIComponent(taskMatch[1]), { actor: actorOf(req) })
        json(res, result, statusOf(result))
      } catch (error) {
        json(res, { ok: false, error: String(error) }, 500)
      }
      return
    }

    // Teams & member modes
    const memberMode = pathname.match(/^\/dispatch-board\/api\/teams\/([^/]+)\/members\/([^/]+)\/mode$/)
    if (memberMode && req.method === 'POST') {
      const body = await readJsonSafe(req)
      if (body.__error) {
        json(res, { ok: false, error: body.__error }, body.__status || 400)
        return
      }
      const result = await board.setMemberMode({
        actor: actorOf(req, body) || undefined,
        teamId: decodeURIComponent(memberMode[1]),
        role: decodeURIComponent(memberMode[2]),
        mode: body.mode,
        writeGlobs: body.writeGlobs,
        confirm: body.confirm,
      })
      json(res, result, statusOf(result))
      return
    }
    if (pathname === '/dispatch-board/api/monitor' && req.method === 'GET') {
      json(res, board.monitorView({ actor: actorOf(req) || undefined }))
      return
    }
    if (pathname === '/dispatch-board/api/graph' && req.method === 'GET') {
      const u = new URL(req.url ?? '/', 'http://127.0.0.1')
      json(
        res,
        board.graphView({
          actor: actorOf(req) || undefined,
          since: Number(u.searchParams.get('since') || 0),
          limit: Number(u.searchParams.get('limit') || 500),
        }),
      )
      return
    }
    if (pathname === '/dispatch-board/api/teams' && req.method === 'GET') {
      json(res, await board.listTeams({ actor: actorOf(req) }))
      return
    }
    if (pathname === '/dispatch-board/api/teams' && req.method === 'POST') {
      const body = await readJsonSafe(req)
      if (body.__error) {
        json(res, { ok: false, error: body.__error }, body.__status || 400)
        return
      }
      const result = await board.createTeam({ ...body, actor: actorOf(req, body) })
      json(res, result, statusOf(result))
      return
    }
    const teamDisable = pathname.match(/^\/dispatch-board\/api\/teams\/([^/]+)\/disable$/)
    if (teamDisable && req.method === 'POST') {
      const body = await readJsonSafe(req)
      if (body.__error) {
        json(res, { ok: false, error: body.__error }, body.__status || 400)
        return
      }
      const result = await board.disableTeam({
        teamId: decodeURIComponent(teamDisable[1]),
        enabled: body.enabled,
        actor: actorOf(req, body) || undefined,
      })
      json(res, result, statusOf(result))
      return
    }
    const teamOne = pathname.match(/^\/dispatch-board\/api\/teams\/([^/]+)$/)
    if (teamOne && req.method === 'GET') {
      const result = await board.teamStatus(decodeURIComponent(teamOne[1]), { actor: actorOf(req) })
      json(res, result, statusOf(result))
      return
    }
    if (teamOne && req.method === 'PATCH') {
      const body = await readJsonSafe(req)
      if (body.__error) {
        json(res, { ok: false, error: body.__error }, body.__status || 400)
        return
      }
      const result = await board.updateTeam({ ...body, id: decodeURIComponent(teamOne[1]), actor: actorOf(req, body) })
      json(res, result, statusOf(result))
      return
    }
    if (teamOne && req.method === 'DELETE') {
      const body = await readJson(req).catch(() => ({}))
      const result = await board.deleteTeam({
        teamId: decodeURIComponent(teamOne[1]),
        confirm: body.confirm,
        actor: actorOf(req, body),
      })
      json(res, result, statusOf(result))
      return
    }
    if (pathname === '/dispatch-board/api/preferences' && req.method === 'GET') {
      const actor = actorOf(req)
      json(res, { items: board.preferences(actor || undefined) })
      return
    }

    res.writeHead(404)
    res.end()
  }
}
