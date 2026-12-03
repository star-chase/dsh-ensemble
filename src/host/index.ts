/**
 * Host plugin entry: wires store, auth, EventHub, dispatchBoard service,
 * lifecycle hooks, and the HTTP/SSE router.
 * Compiled via `scripts/build.mjs` into `lib/index.js`.
 */
import Schema from '@deepseek-ai/schemastery'
import type { DshContext } from '../types/dsh.d.ts'
import { createAuth } from './auth.js'
import { createBoard } from './board.js'
import { registerEnsembleCommands } from './commands.js'
import { EventHub } from './event-hub.js'
import { registerHostHooks } from './hooks.js'
import { createHttpHandler } from './http-router.js'
import { DEFAULT_HOLD_TIMEOUT_MS } from './http-utils.js'
import { DEFAULT_RISK_PATTERNS } from './modes.js'
import { createStore } from './store.js'

export const name = 'dsh-ensemble'

export const inject = [
  'webServer',
  'connection',
  'tools',
  'agents',
  'sessionController',
  'skills',
  'approval',
  'tokenMeter',
  'permissionPresets',
]

export const Config = Schema.object({
  riskTools: Schema.array(Schema.string()).default(['bash']),
  riskPatterns: Schema.array(Schema.string()).default(DEFAULT_RISK_PATTERNS),
  ssePath: Schema.string().default('/dispatch-board/events'),
  holdRiskTools: Schema.boolean().default(true),
  holdMode: Schema.union(['approval-seam', 'pre-execute-bypass']).default('approval-seam'),
  holdTimeoutMs: Schema.number().default(DEFAULT_HOLD_TIMEOUT_MS),
  trustedCidrs: Schema.array(Schema.string()).default([]),
  approvalMode: Schema.union(['ask', 'dispatcher', 'auto']).default('ask'),
  dispatcherPaths: Schema.array(Schema.string()).default([]),
  dispatcherEscalatePatterns: Schema.array(Schema.string()).default([]),
  maxConcurrentGlobal: Schema.number().default(8),
  noticeDelayMs: Schema.number().default(250),
  passNoticeDelayMs: Schema.number().default(800),
  wakeDebounceMs: Schema.number().default(300),
  wakeBusyPollMs: Schema.number().default(400),
  workspaces: Schema.array(Schema.string()).default([]),
  testRoutes: Schema.boolean().default(false),
  interruptStaleTurn: Schema.boolean().default(true),
  malformedRetry: Schema.boolean().default(true),
  malformedRetryDelayMs: Schema.number().default(200),
  snapshotSettleMs: Schema.number().default(100),
  pairTtlMs: Schema.number().default(15 * 60 * 1000),
  monitor: Schema.boolean().default(true),
  monitorIntervalMs: Schema.number().default(15000),
  monitorStallMs: Schema.number().default(240000),
  monitorQuietMs: Schema.number().default(120000),
  monitorCooldownMs: Schema.number().default(120000),
  monitorMaxPerTask: Schema.number().default(3),
  graphMaxRows: Schema.number().default(5000),
  taskTokenBudget: Schema.number().default(0),
  dispatcherTokenBudget: Schema.number().default(0),
  worktreeIsolation: Schema.boolean().default(false),
  avatarSet: Schema.string().default('neon'),
})

export function apply(ctx: DshContext, config: Record<string, any>): void {
  let board: any = null
  const hub = new EventHub((actor, event) => {
    if (!actor || !board) return false
    return board.eventVisibleTo(actor, event)
  })
  const hooks = registerHostHooks({ ctx, config, hub })
  const store = createStore()
  const auth = createAuth({ pairTtlMs: config.pairTtlMs })

  board = createBoard({
    ctx,
    store,
    config,
    trace: (e: any) => hooks.pushTrace(e),
    defaults: { maxConcurrentGlobal: config.maxConcurrentGlobal },
    approvals: {
      list: hooks.listApprovals,
      recent: hooks.recentApprovals,
      decide: (id: string, allow: boolean, by = 'dispatcher') =>
        hooks.decideApproval(
          id,
          allow,
          by === 'human'
            ? allow
              ? 'http-approve'
              : 'http-reject'
            : allow
              ? 'dispatch-tool-approve'
              : 'dispatch-tool-reject',
          by,
        ),
    },
    notify: (event: Record<string, any>) => {
      hub.publish({ ...event, at: new Date().toISOString() })
    },
  })
  hooks.bindBoard(board, store)
  ctx.provide('dispatchBoard', board)
  store.reloadDeclared().catch((error: any) => hooks.pushTrace({ hook: 'declared:load', error: String(error) }))

  const handler = createHttpHandler({ ctx, config, store, auth, board, hub, hooks })
  // `commands` is not part of this plugin's required injections (a missing registry must not block the
  // plugin), so register through a child that activates only once the service is available.
  ;(ctx as any).inject(['commands'], (sub: any) => {
    sub.effect(
      () => registerEnsembleCommands({ adapter: board.adapter, board, registry: sub.commands }),
      'dsh-ensemble: slash commands',
    )
  })
  ctx.effect(() => () => store.close(), 'dsh-ensemble: sqlite cleanup')
  ctx.effect(
    () =>
      ctx.webServer.register({
        kind: 'prefix',
        path: '/dispatch-board',
        handler,
      }),
    'dsh-ensemble: http',
  )

  ctx.logger.info('dsh-ensemble host apply ok (dispatch-agent hybrid workers)')
}
