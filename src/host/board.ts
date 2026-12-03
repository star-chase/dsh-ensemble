/**
 * Board facade: composes the board domain sub-services (`core`, `dispatcher-wake`,
 * `monitor-controller`, `approval-supervisor`, `verification-loop`, `team-drafts`,
 * `task-lifecycle`, and `budget`) while preserving the exact public `createBoard` contract.
 */
import type { DshContext } from '../types/dsh.d.ts'
import { createApprovalSupervisor } from './board/approval-supervisor.js'
import {
  createBoardCore,
  FRONT_MODEL,
  FRONT_PRESET,
  MOCK_PROVIDER,
  selectModelSafe,
  WORKER_MODEL,
  WORKER_PRESET,
} from './board/core.js'
import { createDispatcherWake } from './board/dispatcher-wake.js'
import { createMonitorController } from './board/monitor-controller.js'
import { createTaskLifecycle } from './board/task-lifecycle.js'
import { createTeamDrafts, REQUEST_LABEL } from './board/team-drafts.js'
import { createVerificationLoop } from './board/verification-loop.js'
import { createBudgetTracker } from './budget.js'
import { isOwnedByAny, normalizeProject } from './ownership.js'

export { FRONT_MODEL, FRONT_PRESET, MOCK_PROVIDER, WORKER_MODEL, WORKER_PRESET }

export function createBoard({
  ctx,
  store,
  approvals,
  notify,
  defaults,
  config = {},
  trace = () => {},
}: {
  ctx: DshContext
  store: any
  approvals?: any
  notify?: (event: Record<string, any>) => void
  defaults?: Record<string, any>
  config?: Record<string, any>
  trace?: (entry: Record<string, any>) => void
}) {
  const core = createBoardCore({ ctx, store, approvals, notify, defaults, config, trace })
  const wake = createDispatcherWake(core)
  const monitor = createMonitorController(core)
  const approval = createApprovalSupervisor(core)
  const verify = createVerificationLoop(core)
  const teams = createTeamDrafts(core)
  const tasks = createTaskLifecycle(core)
  const budget = createBudgetTracker({
    adapter: core.adapter,
    store,
    config,
    notify,
    trace,
    onTaskLimitExceeded: async (task, usage, limit) => {
      await tasks
        .cancelTask(task.id, `超出 Token 预算上限（${usage.totalTokens}/${limit}）`, { by: 'plugin' })
        .catch(() => null)
      const dispatcher = core.dispatcherSessionOfTask(task)
      if (dispatcher) {
        wake.wakeDispatcher(
          dispatcher,
          `[dispatch-monitor] 任务 ${task.id}（${task.role || 'worker'}）已消耗 ${usage.totalTokens} tokens，达到单任务上限 ${limit}，插件已自动熔断取消。请告知用户并决定是否拆分任务或调高预算。`,
          { key: `budget:${task.id}` },
        )
      }
      core.recordInteraction({
        from: 'monitor',
        to: 'dispatcher',
        kind: 'nudge',
        dispatcherId: task.dispatcherId || null,
        taskId: task.id,
        teamId: task.teamId || null,
        label: `Token 预算熔断 (${usage.totalTokens}/${limit})`,
      })
    },
  })

  core.wake = wake
  core.monitor = monitor
  core.approval = approval
  core.verify = verify
  core.teams = teams
  core.tasks = tasks
  core.budget = budget

  return {
    store,
    adapter: core.adapter,
    allows: core.allows,
    isOwnedSession: core.isOwnedSession,
    setTeamOwner: teams.setTeamOwner,
    async isOwnedSessionAsync(sessionId: string) {
      const subject = await core.resolveSessionSubject(sessionId)
      return isOwnedByAny(subject, { getTeam: (tid: string) => store.getTeam(tid) })
    },
    resolveSessionSubject: core.resolveSessionSubject,
    createTask: tasks.createTask,
    createWorkflow: tasks.createWorkflow,
    dagView: tasks.dagView,
    listTasks: tasks.listTasks,
    taskStatus: tasks.taskStatus,
    sendNote: tasks.sendNote,
    cancelTask: tasks.cancelTask,
    reassignTask: tasks.reassignTask,
    pushMilestone: tasks.pushMilestone,
    verifyTask: verify.verifyTask,
    graphView: core.graphView,
    noteDispatcherReply: core.noteDispatcherReply,
    flushGraph: () => core.graphLog.flush(),
    noteActivity: monitor.noteActivity,
    monitorTick: monitor.monitorTick,
    monitorView: monitor.monitorView,
    memberReport: tasks.memberReport,
    markStaleReply: wake.markStaleReply,
    staleReplyOf: wake.staleReplyOf,
    turnOfEvent: wake.turnOfEvent,
    openTurnNumber: wake.openTurnNumber,
    isEndedByPlugin: core.isEnded,
    onTurnEnd: wake.onTurnEnd,
    taskResult: tasks.taskResult,
    fastCancel: tasks.fastCancel,
    fastReassign: tasks.fastReassign,
    handleChatCommand: tasks.handleChatCommand,
    startDispatcher: tasks.startDispatcher,
    noteUserMessage: wake.noteUserMessage,
    noteUserClaimed: wake.noteUserClaimed,
    noteNoticeLogged: wake.noteNoticeLogged,
    staleByUserAction: wake.staleByUserAction,
    noteUserAction: wake.noteUserAction,
    isInterruptIntent: wake.isInterruptIntent,
    interruptForUserMessage: wake.interruptForUserMessage,
    hasOpenTurnBefore: wake.hasOpenTurnBeforeFor,
    hasOpenTurnFor: wake.hasOpenTurnFor,
    informDispatcher: wake.informDispatcher,
    wakeDispatcher: wake.wakeDispatcher,
    snapshotText: wake.snapshotText,
    quietApprovals: core.quietApprovals,
    noticeLog: wake.noticeLog,
    onApprovalPending: approval.onApprovalPending,
    onApprovalSettled: approval.onApprovalSettled,
    setMemberMode: teams.setMemberMode,
    resolveWorkdir: core.resolveWorkdir,
    createTeam: teams.createTeam,
    updateTeam: teams.updateTeam,
    disableTeam: teams.disableTeam,
    addMember: teams.addMember,
    removeMember: teams.removeMember,
    deleteTeam: teams.deleteTeam,
    listTeams: teams.listTeams,
    teamStatus: teams.teamStatus,
    listApprovals: approval.listApprovals,
    decideApproval: approval.decideApproval,
    approvalModeOf: approval.approvalModeOf,
    setApprovalMode: approval.setApprovalMode,
    superviseApproval: approval.superviseApproval,
    escalationFor: approval.escalationFor,
    eventVisibleTo: core.eventVisibleTo,
    remember: (key: string, value: any, note?: string, actor?: any) =>
      store.remember(key, value, note, actor ? core.identityOf(actor, { ensure: true, sessionId: actor }) : undefined),
    preferences: (actor?: any) => store.preferences(actor ? core.identityOf(actor) : undefined),
    bindDispatcher: tasks.bindDispatcher,
    identityStatus: tasks.identityStatus,
    identityOf: core.identityOf,
    isIdentityOnline: tasks.isIdentityOnline,
    setConvention: (project: string, text: string, note?: string, actor?: any) =>
      store.setConvention(
        project,
        text,
        note,
        actor ? core.identityOf(actor, { ensure: true, sessionId: actor }) : undefined,
      ),
    getConvention: (project: string, actor?: any) =>
      store.getConvention(project, actor ? core.identityOf(actor) : undefined),
    takeoverTask: tasks.takeoverTask,
    onDispatcherUnavailable: tasks.onDispatcherUnavailable,
    workers: core.workers,
    selectModelSafe,
    drainQueue: tasks.drainQueue,
    normalizeProject,
    workspaceChoices: teams.workspaceChoices,
    withinWorkspaces: teams.withinWorkspaces,
    managersOf: teams.managersOf,
    draftTeam: teams.draftTeam,
    listDrafts: teams.listDrafts,
    confirmDraft: teams.confirmDraft,
    requestTeamDelete: teams.requestTeamDelete,
    snapshotTextFor: wake.snapshotText,
    requestMemberChange: teams.requestMemberChange,
    getPermissionPrefs: teams.getPermissionPrefs,
    setPermissionPrefs: teams.setPermissionPrefs,
    listAudit: teams.listAuditFor,
    REQUEST_LABEL,
    rejectDraft: teams.rejectDraft,
    budgetSummary: ({ actor }: { actor?: any } = {}) =>
      budget.summary({ dispatcherId: actor ? core.identityOf(actor) : undefined }),
    recordTokenUsage: budget.recordSessionUsage,
    checkDispatcherBudget: budget.checkDispatcherBudget,
    worktreeStatus: tasks.worktreeStatus,
    exportTaskWorktreePatch: tasks.exportTaskWorktreePatch,
    mergeTaskWorktree: tasks.mergeTaskWorktree,
    discardTaskWorktree: tasks.discardTaskWorktree,
  }
}
