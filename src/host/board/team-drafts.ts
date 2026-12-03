/**
 * Team CRUD, member add/remove, Tier-2 audit trail, Tier-3 confirmation cards
 * (team drafts, delete_team, member_change, risky_task), and permission preferences.
 */
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { DEFAULT_MODE, isMemberMode, normalizeGlobs } from '../modes.js'
import { denyOwner, normalizeProject } from '../ownership.js'
import { assessRisk } from '../risk.js'
import { isSafeStorageId, normalizeMember } from '../store.js'
import { effectivePolicy, isVerifierMember, normalizeVerifyPolicy } from '../verify.js'
import { type BoardCore, confirmed, denyConfirm, memberOf, short } from './core.js'

const DRAFT_MODES = ['readonly', 'write']
const MEMBER_CAP = 12
const RELAXABLE = ['disable_team', 'quiet_approvals']
export const REQUEST_LABEL: Record<string, string> = {
  risky_task: '高风险任务',
  team: '创建小队',
  delete_team: '删除小队',
  member_change: '加成员 / 提权限',
  worktree_merge: '合并隔离分支',
  worktree_discard: '丢弃隔离改动',
}

function slugOf(name: string): string {
  const s = String(name || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 24)
  return s || 'team'
}

export function createTeamDrafts(core: BoardCore) {
  const {
    ctx,
    store,
    notify,
    config,
    workers,
    identityOf,
    allows,
    recordInteraction,
    storeIsWorker,
    userOnly,
    teamLoad,
  } = core

  const riskAck = new Map<string, number>()

  function managersOf(team: any) {
    return team.ownerId ? [{ actor: team.ownerId, dispatcherId: team.ownerId }] : []
  }

  function workspaceChoices() {
    const items = [{ path: store.workspacesDir, label: '插件默认工作区' }]
    const seen = new Set(items.map((i) => i.path))
    const add = (path: string, label: string) => {
      const p = normalizeProject(path || '')
      if (p && !seen.has(p)) {
        seen.add(p)
        items.push({ path: p, label })
      }
    }
    for (const root of ([] as any[]).concat(config.workspaces || [])) add(root, '配置的工作区')
    for (const team of store.listTeams()) add(team.project, `小队 ${team.name || team.id} 的工作区`)
    return items
  }

  function withinWorkspaces(cwd: string): boolean {
    const p = normalizeProject(cwd || '')
    if (!p) return false
    return workspaceChoices().some((w) => p === w.path || p.startsWith(`${w.path.replace(/\/$/, '')}/`))
  }

  function verifySummary(team: any) {
    const vp = effectivePolicy(team)
    return {
      policy: vp.policy,
      maxRounds: vp.maxRounds,
      ...(vp.role ? { role: vp.role } : {}),
      source: team.verify ? 'team' : 'default',
    }
  }

  async function listTeams({ actor }: { actor?: any } = {}) {
    await store.reloadDeclared()
    const items: any[] = []
    for (const team of store.listTeams()) {
      if (actor && !allows(actor, { teamId: team.id, project: team.project })) continue
      items.push({ ...team, verifyPolicy: verifySummary(team), load: teamLoad(team), managedBy: managersOf(team) })
    }
    return { items }
  }

  async function teamStatus(teamId: string, { actor }: { actor?: any } = {}) {
    await store.reloadDeclared()
    const team = store.getTeam(teamId)
    if (!team) return { ok: false, error: `unknown team ${teamId}` }
    if (actor && !allows(actor, { teamId, project: team.project })) return denyOwner({ teamId })
    return { ok: true, team, verifyPolicy: verifySummary(team), load: teamLoad(team), managedBy: managersOf(team) }
  }

  async function createTeam(input: any) {
    if (input.actor) return userOnly('创建小队')
    const actor = input.actor
    const id = input.id || `team-${randomUUID()}`
    if (!isSafeStorageId(id)) return { ok: false, code: 'bad-team-id', error: `invalid team id: ${id}` }
    if (store.getTeam(id)) return { ok: false, error: `team ${id} already exists` }
    const { managedBy, manager: manager0, ...rest } = input
    const manager = managedBy || manager0 || null
    let managerId: string | null = null
    if (manager) {
      managerId = store.getDispatcher(String(manager))?.id || store.resolveDispatcher(String(manager)) || null
      if ((!managerId || !store.getDispatcher(managerId)) && ctx.agents?.get?.(String(manager))) {
        managerId = identityOf(String(manager), { ensure: true, sessionId: String(manager) })
      }
      if (!managerId || !store.getDispatcher(managerId)) {
        return { ok: false, code: 'unknown-dispatcher', error: `未知的调度员 ${manager}` }
      }
    }
    const team = store.upsertTeam({
      ...rest,
      id,
      ...(managerId ? { ownerId: managerId } : {}),
      createdBy: actor || input.createdBy || null,
      origin: 'api',
      source: 'api',
    })
    notify?.({ type: 'team', kind: 'created', teamId: team.id, team })
    return {
      ok: true,
      team,
      owned: Boolean(team.ownerId),
      ownerId: team.ownerId || undefined,
      managedBy: team.ownerId || undefined,
    }
  }

  function setTeamOwner({ teamId, owner, actor }: any = {}) {
    if (actor) return userOnly('指定小队的调度员')
    const team = store.getTeam(teamId)
    if (!team) return { ok: false, error: `unknown team ${teamId}` }
    const id = owner ? identityOf(String(owner), { ensure: true, sessionId: String(owner) }) : ''
    if (!id) return { ok: false, error: 'owner is required' }
    const next = store.upsertTeam({ ...team, ownerId: id })
    notify?.({ type: 'team', kind: 'owner', teamId, team: next })
    return { ok: true, team: next, ownerId: id }
  }

  async function setMemberMode({ actor, teamId, role, mode, writeGlobs }: any = {}) {
    const team = store.getTeam(teamId)
    if (!team) return { ok: false, error: `unknown team ${teamId}` }
    if (!isMemberMode(mode)) return { ok: false, error: 'mode must be one of readonly|write|auto' }
    const member = memberOf(team, role)
    if (!member) return { ok: false, error: `no member ${role} on team ${teamId}` }
    if (actor) {
      if (storeIsWorker(actor)) return { ok: false, code: 'worker-forbidden', error: 'worker 会话不能修改成员模式' }
      return userOnly('修改成员权限')
    }
    if (member.kind === 'verifier' && mode !== 'readonly') {
      return {
        ok: false,
        code: 'verifier-readonly',
        error: `${role} 是验收成员，固定只读；要让它改文件，先在成员表单里取消「验收成员」`,
      }
    }
    const members = (team.members || []).map((m: any) =>
      m.role === role
        ? { ...m, mode, writeGlobs: writeGlobs !== undefined ? normalizeGlobs(writeGlobs) : m.writeGlobs }
        : m,
    )
    const updated = store.upsertTeam({ ...team, members, id: team.id })
    const next = memberOf(updated, role)
    let repinned: any = null
    if (next?.sessionId) {
      const live = workers.parentAgent(next.sessionId)
      if (live) {
        repinned = workers.applyMode(next.sessionId, {
          mode: next.mode,
          writeGlobs: next.writeGlobs,
          cwd: workers.modeOf(next.sessionId)?.cwd,
          role,
          teamId: team.id,
          agent: live,
        })
      }
    }
    notify?.({ type: 'team', kind: 'member-mode', teamId: team.id, role, mode: next.mode })
    return { ok: true, team: updated, member: next, repinned, appliesTo: 'new sessions (resident session re-pinned)' }
  }

  async function updateTeam(input: any) {
    const actor = input.actor
    const id = input.id || input.teamId
    const existing = store.getTeam(id)
    if (!existing) return { ok: false, error: `unknown team ${id}` }
    if (actor && storeIsWorker(actor))
      return { ok: false, code: 'worker-forbidden', error: 'worker 会话不能修改团队或成员模式' }
    if (actor) return userOnly('修改小队或成员')
    const isFile = existing.source === 'file' || existing.origin === 'declared'
    const { confirm: _confirm, routing: _routing, ...patch } = input
    if (patch.enabled === false) patch.disabledBy = 'user'
    else if (patch.enabled === true) patch.disabledBy = undefined
    if (Array.isArray(patch.members)) {
      const prev = new Map((existing.members || []).map((m: any) => [m.role, m]))
      patch.members = patch.members.map((raw: any) => {
        const m = normalizeMember(raw)
        const old: any = prev.get(m.role)
        const sessionId = raw.sessionId !== undefined ? m.sessionId : old?.sessionId
        return { ...m, sessionId: old && (old.cwd || null) !== (m.cwd || null) ? null : sessionId }
      })
    }
    const team = store.upsertTeam({
      ...existing,
      ...patch,
      id,
      origin: existing.origin,
      source: existing.source || (isFile ? 'file' : 'api'),
      declaredFile: existing.declaredFile,
      createdAt: existing.createdAt,
      createdBy: existing.createdBy,
    })
    if (Array.isArray(patch.members)) {
      for (const m of team.members || []) {
        if (!m.sessionId) continue
        const live = workers.parentAgent(m.sessionId)
        if (live) {
          workers.applyMode(m.sessionId, {
            mode: m.mode,
            writeGlobs: m.writeGlobs,
            cwd: workers.modeOf(m.sessionId)?.cwd || m.cwd || team.project,
            role: m.role,
            teamId: team.id,
            agent: live,
          })
        }
      }
    }
    notify?.({ type: 'team', kind: 'updated', teamId: id, team, overlay: Boolean(team.overlay) })
    return { ok: true, team, overlay: Boolean(team.overlay), source: team.source }
  }

  function recordTier2({ actor, action, summary, detail }: any) {
    const dispatcherId = identityOf(actor, { ensure: true, sessionId: actor })
    const silent = Boolean(store.permissionPrefs().silent?.[action])
    const row = store.addAudit({ dispatcherId, actor, action, summary, detail, silent: silent || undefined, tier: 2 })
    notify?.({ type: 'audit', kind: action, auditId: row.id, dispatcherId, summary })
    return {
      audit: row.id,
      mustReport: silent ? undefined : `你刚自行执行了：${summary}。请在下一条回复里明确告诉用户。`,
    }
  }

  async function disableTeam({ actor, teamId, id, enabled = false }: any) {
    const tid = teamId || id
    const existing = store.getTeam(tid)
    if (!existing) return { ok: false, error: `unknown team ${tid}` }
    if (actor && !allows(actor, { teamId: tid, project: existing.project })) return denyOwner({ teamId: tid })
    if (actor && enabled && existing.disabledBy !== 'dispatcher') {
      return { ok: false, code: 'user-only', error: '这个小队不是由调度员停用的，只有用户能重新启用' }
    }
    const team = store.upsertTeam({
      ...existing,
      enabled: Boolean(enabled),
      disabledBy: enabled ? undefined : actor ? 'dispatcher' : 'user',
      id: tid,
    })
    notify?.({ type: 'team', kind: enabled ? 'enabled' : 'disabled', teamId: tid, team })
    if (!actor) return { ok: true, team }
    const t2 = recordTier2({
      actor,
      action: 'disable_team',
      summary: `${enabled ? '重新启用' : '停用'}了小队「${existing.name || tid}」（${tid}，可恢复）`,
      detail: { teamId: tid, teamName: existing.name || tid, enabled: Boolean(enabled) },
    })
    return { ok: true, team, tier: 2, ...t2 }
  }

  async function deleteTeam({ actor, teamId, id, confirm }: any) {
    const tid = teamId || id
    const existing = store.getTeam(tid)
    if (!existing) return { ok: false, error: `unknown team ${tid}` }
    if (actor) return userOnly('删除小队')
    if (!confirmed(confirm))
      return denyConfirm({ action: 'delete_team', teamId: tid, message: 'deleting a team requires confirm=true' })
    const res = store.deleteTeam(tid)
    if (res.blocked) {
      notify?.({ type: 'team', kind: 'blocked', teamId: tid, team: res.team })
      return { ok: true, blocked: true, team: res.team, message: res.team?.blockedMessage }
    }
    notify?.({ type: 'team', kind: 'deleted', teamId: tid })
    return { ok: true, deleted: res.deleted ? tid : false, teamId: tid }
  }

  function requestBase(actor: any, kind: string, summary: string, extra: Record<string, any>) {
    return {
      id: `req-${randomUUID().slice(0, 8)}`,
      kind,
      status: 'pending',
      dispatcherId: identityOf(actor, { ensure: true, sessionId: actor }),
      actor,
      createdAt: new Date().toISOString(),
      summary,
      ...extra,
    }
  }

  function putRequest(req: any, hint: string) {
    const dup = store
      .listDrafts()
      .find(
        (d: any) =>
          d.status === 'pending' &&
          d.kind === req.kind &&
          d.dispatcherId === req.dispatcherId &&
          d.fingerprint === req.fingerprint,
      )
    if (dup)
      return {
        ok: true,
        request: dup,
        duplicate: true,
        message: `已有相同的待确认请求 ${dup.id}，等用户在看板确认即可。`,
      }
    store.putDraft(req)
    notify?.({ type: 'team', kind: 'draft', draftId: req.id, actor: req.dispatcherId, dispatcherId: req.dispatcherId })
    return {
      ok: true,
      request: req,
      message: `${hint}（请求 ${req.id}），还没有生效；需要用户在看板「智能体小队」页的确认卡上确认。请把内容告诉用户。`,
    }
  }

  function riskGate({ actor, op, input }: any) {
    if (!actor || input.confirmedRisk) return null
    const goalText = [input.goal, input.prompt, input.note]
    const gated = (a: any) => {
      const reasons = (a.reasons || []).filter((r: any) => r.id !== 'delete')
      return { risky: reasons.length > 0, reasons, deleteOnly: reasons.length === 0 && (a.reasons || []).length > 0 }
    }
    const ownA = gated(assessRisk(...goalText))
    const dispatcherId = identityOf(actor, { ensure: true, sessionId: input.sourceSessionId || actor })
    const user = core.wake.lastUserMessage(input.sourceSessionId || actor)
    const fresh = user && user.seq > (riskAck.get(dispatcherId) ?? -1)
    const fromUserA = fresh ? gated(assessRisk(user.text)) : { risky: false, reasons: [], deleteOnly: false }
    const flagA =
      input.risk === true && input.riskReason
        ? gated(assessRisk(String(input.riskReason)))
        : { risky: false, deleteOnly: false }
    const sawDelete = ownA.deleteOnly || fromUserA.deleteOnly || flagA.deleteOnly
    const flagged = input.risk === true && (ownA.risky || fromUserA.risky || flagA.risky || !sawDelete)
    if (!ownA.risky && !fromUserA.risky && !flagged) return null
    const reasons: any[] = []
    const seen = new Set<string>()
    for (const r of [...ownA.reasons, ...fromUserA.reasons]) {
      if (!seen.has(r.id)) {
        seen.add(r.id)
        reasons.push(r)
      }
    }
    if (flagged)
      reasons.push({
        id: 'self_flag',
        label: '调度员自己标记为高风险',
        match: String(input.riskReason || '').slice(0, 60),
      })
    const pick: Record<string, any> = {}
    for (const k of [
      'goal',
      'prompt',
      'note',
      'team',
      'teamId',
      'role',
      'mode',
      'workerPreset',
      'taskId',
      'provider',
      'model',
      'sourceSessionId',
      'source',
      'brief',
      'verify',
      'verifyWith',
      'verifyTeam',
      'worktree',
      'dependsOn',
      'workflowId',
      'stepKey',
      'stage',
    ]) {
      if (input[k] !== undefined) pick[k] = input[k]
    }
    const goal = String(input.goal || input.note || '').trim()
    const verb = op === 'reassign' ? '改派' : '派单'
    const req = requestBase(actor, 'risky_task', `高风险${verb}：${short(goal, 50)}`, {
      op,
      input: pick,
      reasons,
      teamName: input.team || input.teamId ? store.getTeam(input.team || input.teamId)?.name : undefined,
      userText: fromUserA.risky ? user.text.slice(0, 240) : undefined,
      userSeq: fromUserA.risky ? user.seq : undefined,
      fingerprint: JSON.stringify([
        op,
        goal,
        input.team || input.teamId || null,
        input.role || null,
        input.taskId || null,
      ]),
    })
    const put = putRequest(req, `已发起高风险${verb}的确认请求「${short(goal, 40)}」`)
    return {
      ok: false,
      code: 'needs-user-confirm',
      requestId: put.request.id,
      duplicate: put.duplicate || undefined,
      reasons: reasons.map((r) => r.label),
      message: `这项${verb}涉及${reasons.map((r) => r.label).join('、')}，已生成待确认请求 ${put.request.id}，在用户于看板确认前不会执行。请现在就告诉用户：要做什么、为什么需要确认，并请用户在看板「智能体小队」页确认或放弃；不要换个说法重新派单，也不要重复提交。确认后插件会自动派出并通知你。`,
    }
  }

  function draftText(draft: any) {
    const t = draft.team
    const lines = [`已起草小队「${t.name}」（草稿 ${draft.id}），还没有创建，需要用户在看板「智能体小队」页确认。`]
    if (t.description) lines.push(`简介：${t.description}`)
    lines.push(`工作区：${t.project}`)
    const mLabel: Record<string, string> = { readonly: '只读', write: '可写', auto: '自动' }
    for (const m of t.members) {
      lines.push(
        `- ${m.role}（${m.lifecycle === 'resident' ? '常驻' : '短工'}，${mLabel[m.mode] || m.mode}${m.kind === 'verifier' ? '，验收成员' : ''}${m.writeGlobs?.length ? ` ${m.writeGlobs.join(',')}` : ''}${m.model ? `，模型 ${m.model}` : ''}）${m.description ? `：${m.description}` : ''}${m.cwd ? ` · 目录 ${m.cwd}` : ''}`,
      )
    }
    const vLabel: Record<string, string> = {
      off: '不验收',
      suggest: '完成后提醒调度员安排验收',
      auto: '完成后自动交给验收成员',
    }
    if (t.verify) {
      lines.push(
        `验收策略：${vLabel[t.verify.policy]}${t.verify.role ? `（${t.verify.role}）` : ''}，最多 ${t.verify.maxRounds} 轮`,
      )
    }
    if (t.worktreeIsolation) {
      lines.push('隔离模式：Git Worktree 隔离（每个写手任务在独立分支工作树执行，验收后由用户决定合并或丢弃）')
    }
    for (const n of draft.notes || []) lines.push(`注意：${n}`)
    lines.push('请把这份草稿的内容告诉用户，并请用户在看板上确认或放弃；确认后该小队归你所有。')
    return lines.join('\n')
  }

  async function draftTeam({
    actor,
    prompt,
    name,
    description,
    project,
    members,
    verify,
    worktreeIsolation,
  }: any = {}) {
    if (!actor) return { ok: false, error: 'actor is required' }
    if (storeIsWorker(actor)) return { ok: false, code: 'worker-forbidden', error: 'worker 会话不能起草小队' }
    const teamName = String(name || '').trim()
    if (!teamName) return { ok: false, code: 'name-required', error: '小队需要名字' }
    const list = Array.isArray(members) ? members : []
    if (!list.length) return { ok: false, code: 'members-required', error: '请至少给出一个成员（role + description）' }
    const choices = workspaceChoices()
    const slug = slugOf(teamName)
    const id = `team-${slug}-${randomUUID().slice(0, 4)}`
    const teamProject = normalizeProject(project || join(store.workspacesDir, `${slug}-${id.slice(-4)}`))
    if (!withinWorkspaces(teamProject)) {
      return {
        ok: false,
        code: 'workspace-not-allowed',
        error: `工作区 ${teamProject} 不在允许的工作区内`,
        allowed: choices.map((w) => w.path),
      }
    }
    const notes: string[] = []
    const seen = new Set<string>()
    const out: any[] = []
    for (const raw of list) {
      const m = normalizeMember(raw)
      if (!m.role) return { ok: false, code: 'role-required', error: '每个成员都需要名字（role）' }
      if (seen.has(m.role)) return { ok: false, code: 'duplicate-role', error: `成员名重复：${m.role}` }
      seen.add(m.role)
      let clamped = false
      const asked = isMemberMode(raw.mode) ? raw.mode : DEFAULT_MODE
      let mode = asked
      if (!DRAFT_MODES.includes(mode)) {
        mode = DEFAULT_MODE
        clamped = true
        notes.push(`${m.role}：请求的权限「${asked}」已收紧为「${DEFAULT_MODE}」，需要请在确认卡上自己改`)
      }
      if (m.kind === 'verifier' && mode !== 'readonly') {
        mode = 'readonly'
        clamped = true
        notes.push(`${m.role}：验收成员（verifier）只能是只读，已设为 readonly`)
      }
      if (m.cwd) {
        const within =
          withinWorkspaces(m.cwd) || m.cwd === teamProject || m.cwd.startsWith(`${teamProject.replace(/\/$/, '')}/`)
        if (!within) {
          return {
            ok: false,
            code: 'cwd-not-allowed',
            error: `成员 ${m.role} 的工作目录 ${m.cwd} 不在允许的工作区内`,
            allowed: choices.map((w) => w.path).concat([teamProject]),
          }
        }
      }
      out.push({
        ...m,
        mode,
        writeGlobs: mode === 'write' ? m.writeGlobs : undefined,
        sessionId: undefined,
        clamped: clamped || undefined,
      })
    }
    const draft: any = {
      id: `draft-${randomUUID().slice(0, 8)}`,
      kind: 'team',
      status: 'pending',
      summary: `创建小队「${teamName}」（${out.length} 名成员）`,
      dispatcherId: identityOf(actor, { ensure: true, sessionId: actor }),
      actor,
      prompt: prompt ? String(prompt).slice(0, 1000) : undefined,
      createdAt: new Date().toISOString(),
      team: {
        id,
        name: teamName,
        description: description ? String(description).slice(0, 600) : undefined,
        project: teamProject,
        members: out,
        ...(normalizeVerifyPolicy(verify) ? { verify: normalizeVerifyPolicy(verify) } : {}),
        ...(worktreeIsolation ? { worktreeIsolation: true } : {}),
      },
      notes,
    }
    const dv = draft.team.verify
    if (dv?.policy === 'auto' && !out.some(isVerifierMember)) {
      notes.push('验收策略是自动（auto），但草稿里没有 verifier 成员：确认前请加一个只读的验收成员，否则不会自动验收')
    }
    if (dv?.role && !out.some((m) => m.role === dv.role && m.mode === 'readonly')) {
      notes.push(`验收策略指定的成员 ${dv.role} 不是草稿里的只读成员`)
    }
    store.putDraft(draft)
    notify?.({
      type: 'team',
      kind: 'draft',
      draftId: draft.id,
      actor: draft.dispatcherId,
      dispatcherId: draft.dispatcherId,
    })
    return { ok: true, draft, message: draftText(draft) }
  }

  function listDrafts({ actor }: { actor?: any } = {}) {
    const dispatcherId = actor ? identityOf(actor) : null
    return {
      ok: true,
      items: store
        .listDrafts()
        .filter((d: any) => d.status === 'pending' && (!dispatcherId || d.dispatcherId === dispatcherId)),
    }
  }

  async function confirmTeamDraft(draft: any, edits: any) {
    const id = draft.id
    const base = draft.team
    const e = edits && typeof edits === 'object' ? edits : {}
    const byRole = new Map((Array.isArray(e.members) ? e.members : []).map((m: any) => [m.role, m]))
    const mergeMemberPatch = (m: any, patch: any) => {
      const { clamped: _clamped, ...rest } = m
      const kind = patch.kind !== undefined ? (patch.kind === 'verifier' ? 'verifier' : undefined) : rest.kind
      const rawMode = isMemberMode(patch.mode) ? patch.mode : rest.mode
      const mode = kind === 'verifier' ? 'readonly' : rawMode
      const writeGlobs = patch.writeGlobs !== undefined ? normalizeGlobs(patch.writeGlobs) : rest.writeGlobs
      const model = patch.model !== undefined ? String(patch.model || '').trim() || undefined : rest.model
      const provider = patch.provider !== undefined ? String(patch.provider || '').trim() || undefined : rest.provider
      const lifecycle =
        patch.lifecycle === 'resident' || patch.lifecycle === 'ephemeral' ? patch.lifecycle : rest.lifecycle
      const description =
        patch.description !== undefined ? String(patch.description || '').trim() || undefined : rest.description
      const cwd = patch.cwd !== undefined ? (patch.cwd ? normalizeProject(String(patch.cwd)) : undefined) : rest.cwd
      return {
        ...rest,
        kind,
        mode,
        writeGlobs: mode === 'write' ? writeGlobs : undefined,
        model,
        provider,
        lifecycle,
        description,
        cwd,
      }
    }
    const members =
      e.replaceMembers && Array.isArray(e.members) && e.members.length
        ? e.members
            .map((raw: any) => {
              const old = (base.members || []).find((x: any) => x.role === raw.role)
              return old ? mergeMemberPatch(old, raw) : normalizeMember(raw)
            })
            .filter((m: any) => m.role)
        : base.members.map((m: any) => mergeMemberPatch(m, byRole.get(m.role) || {}))
    const created: any = await createTeam({
      id: base.id,
      name: String(e.name || base.name).trim() || base.name,
      description: e.description !== undefined ? e.description : base.description,
      project: e.project ? normalizeProject(e.project) : base.project,
      members,
      ...((e.verify !== undefined ? normalizeVerifyPolicy(e.verify) : base.verify)
        ? { verify: e.verify !== undefined ? normalizeVerifyPolicy(e.verify) : base.verify }
        : {}),
      ...((e.worktreeIsolation !== undefined ? Boolean(e.worktreeIsolation) : Boolean(base.worktreeIsolation))
        ? { worktreeIsolation: true }
        : {}),
      createdBy: draft.dispatcherId,
      ownerId: draft.dispatcherId,
    })
    if (!created.ok) return created
    store.removeDraft(id)
    notify?.({
      type: 'team',
      kind: 'draft-confirmed',
      draftId: id,
      teamId: created.team.id,
      actor: draft.dispatcherId,
      dispatcherId: draft.dispatcherId,
    })
    const dispatcherSession = store.sessionOf(draft.dispatcherId)
    if (dispatcherSession) {
      try {
        core.wake.wakeDispatcher(
          dispatcherSession,
          `[dispatch-board] 用户已确认并创建了你起草的小队「${created.team.name}」（${created.team.id}），小队归你所有，可以用 dispatch_team_list 查看成员后派单。`,
          {
            key: `draft:${id}`,
            action: core.wake.noteUserAction(dispatcherSession, `用户确认并创建了小队「${created.team.name}」`),
          },
        )
      } catch {
        /* dispatcher may be gone */
      }
    }
    return { ok: true, team: created.team, owned: true, dispatcherId: draft.dispatcherId }
  }

  async function requestTeamDelete({ actor, teamId, reason }: any = {}) {
    if (!actor) return { ok: false, error: 'actor is required' }
    if (storeIsWorker(actor)) return { ok: false, code: 'worker-forbidden', error: 'worker 会话不能发起请求' }
    const team = store.getTeam(teamId)
    if (!team) return { ok: false, error: `unknown team ${teamId}` }
    if (!allows(actor, { teamId: team.id, project: team.project })) return denyOwner({ teamId })
    if (core.approval.approvalModeOf(actor) === 'auto') {
      const res: any = await deleteTeam({ teamId: team.id, confirm: true })
      if (res.ok) {
        store.addAudit({
          dispatcherId: identityOf(actor),
          actor: 'auto',
          action: 'auto_team_delete',
          summary: `自动放行（全自动模式）：删除小队「${team.name || team.id}」`,
          detail: { teamId: team.id, reason: reason ? String(reason).slice(0, 200) : undefined },
          tier: 1,
          reported: true,
        })
        recordInteraction({
          from: 'dispatcher',
          to: 'user',
          kind: 'auto-approval',
          dispatcherId: identityOf(actor),
          teamId: team.id,
          label: short(`删除小队 ${team.name || team.id}`, 40),
        })
        return {
          ok: true,
          auto: true,
          ...res,
          message: `全自动模式：已直接删除小队「${team.name || team.id}」，无需确认；请在回复里告诉用户。`,
        }
      }
      return res
    }
    const req = requestBase(actor, 'delete_team', `删除小队「${team.name || team.id}」`, {
      teamId: team.id,
      teamName: team.name,
      reason: reason ? String(reason).slice(0, 400) : undefined,
      fingerprint: team.id,
    })
    return putRequest(req, `已发起删除小队「${team.name || team.id}」的请求`)
  }

  const guardMemberMode = (raw: any, globs: any, kind: any) => {
    if (kind === 'verifier')
      return { mode: 'readonly', clamped: raw.mode && raw.mode !== 'readonly' ? '验收成员固定只读' : undefined }
    const asked = isMemberMode(raw.mode) ? raw.mode : undefined
    if (asked === 'readonly') return { mode: 'readonly' }
    if (globs && globs.length)
      return { mode: 'write', clamped: asked === 'auto' ? 'auto 已收紧为 write（只在 writeGlobs 内可写）' : undefined }
    return { mode: 'readonly', clamped: asked ? `没有给 writeGlobs，${asked} 已收紧为只读` : undefined }
  }

  async function addMember({ actor, teamId, member, reason }: any = {}) {
    if (!actor) return { ok: false, code: 'actor-required', error: '只有调度员能用这个入口；用户直接改小队' }
    if (storeIsWorker(actor)) return { ok: false, code: 'worker-forbidden', error: 'worker 会话不能创建成员' }
    const team = store.getTeam(teamId)
    if (!team) return { ok: false, error: `unknown team ${teamId}` }
    if (!allows(actor, { teamId: team.id, project: team.project })) return denyOwner({ teamId })
    if (team.enabled === false) return { ok: false, code: 'team-disabled', error: `小队 ${team.id} 已停用` }
    const raw = member && typeof member === 'object' ? member : {}
    const m = normalizeMember(raw)
    if (!m.role) return { ok: false, code: 'role-required', error: '成员需要名字（role）' }
    if (!/^[\w\u4e00-\u9fa5-]{1,40}$/.test(m.role)) {
      return { ok: false, code: 'bad-role', error: '成员名只能含字母、数字、下划线、连字符或汉字（≤40 字）' }
    }
    if (memberOf(team, m.role)) return { ok: false, code: 'duplicate-role', error: `成员名重复：${m.role}` }
    if ((team.members || []).length >= MEMBER_CAP) {
      return { ok: false, code: 'member-cap', error: `一个小队最多 ${MEMBER_CAP} 个成员，先移除不用的` }
    }
    if (
      m.cwd &&
      !(
        withinWorkspaces(m.cwd) ||
        (team.project && (m.cwd === team.project || m.cwd.startsWith(`${team.project.replace(/\/$/, '')}/`)))
      )
    ) {
      return { ok: false, code: 'cwd-not-allowed', error: `成员 ${m.role} 的工作目录 ${m.cwd} 不在允许的工作区内` }
    }
    const globs = m.kind === 'verifier' ? undefined : normalizeGlobs(raw.writeGlobs)
    const { mode, clamped } = guardMemberMode(raw, globs, m.kind)
    const fresh = { ...m, mode, writeGlobs: mode === 'write' ? globs : undefined, sessionId: undefined }
    const updated = store.upsertTeam({ ...team, members: [...(team.members || []), fresh], id: team.id })
    const added = memberOf(updated, m.role)
    const did = identityOf(actor, { ensure: true, sessionId: actor })
    recordInteraction({
      from: 'dispatcher',
      to: `m:${team.id}/${m.role}`,
      kind: 'member-add',
      dispatcherId: did,
      teamId: team.id,
      label: `新增成员 ${m.role}（${mode}${mode === 'write' ? `：${(added.writeGlobs || []).join(', ')}` : ''}）${reason ? `：${String(reason).slice(0, 80)}` : ''}`,
    })
    notify?.({ type: 'team', kind: 'member-added', teamId: team.id, role: m.role })
    const t2 = recordTier2({
      actor,
      action: 'member_add',
      summary: `在小队「${team.name || team.id}」新增了成员 ${m.role}（${mode}${clamped ? `；${clamped}` : ''}）`,
      detail: {
        teamId: team.id,
        role: m.role,
        mode,
        writeGlobs: added.writeGlobs || null,
        reason: reason ? String(reason).slice(0, 200) : undefined,
      },
    })
    return { ok: true, tier: 2, team: updated, member: added, clamped, ...t2 }
  }

  async function removeMember({ actor, teamId, role, reason }: any = {}) {
    if (!actor) return { ok: false, code: 'actor-required', error: '只有调度员能用这个入口；用户直接改小队' }
    if (storeIsWorker(actor)) return { ok: false, code: 'worker-forbidden', error: 'worker 会话不能移除成员' }
    const team = store.getTeam(teamId)
    if (!team) return { ok: false, error: `unknown team ${teamId}` }
    if (!allows(actor, { teamId: team.id, project: team.project })) return denyOwner({ teamId })
    const member = memberOf(team, role)
    if (!member) return { ok: false, code: 'unknown-role', error: `no member ${role} on team ${teamId}` }
    const live = store
      .listTasks()
      .filter(
        (t: any) =>
          t.teamId === team.id &&
          t.role === member.role &&
          ['running', 'starting', 'queued', 'verifying', 'needs-takeover'].includes(t.status),
      )
    const cancelled: string[] = []
    for (const t of live) {
      const r = await core.tasks.cancelTask(
        t.id,
        `成员 ${member.role} 被调度员移除${reason ? `：${String(reason).slice(0, 80)}` : ''}`,
        { actor },
      )
      if (r?.ok === false && !/already|已经结束/.test(String(r.error || r.code || ''))) {
        return {
          ok: false,
          code: 'cancel-failed',
          error: `成员 ${member.role} 有任务 ${t.id} 取消失败，没有移除：${r.error || r.code}`,
          cancelled,
        }
      }
      cancelled.push(t.id)
    }
    let archived: any = null
    if (member.sessionId) {
      archived = await workers
        .dispose(member.sessionId, { mode: 'ephemeral', reason: 'member-removed' })
        .catch((e: any) => ({ ok: false, error: String(e) }))
    }
    const verify = team.verify && team.verify.role === member.role ? { ...team.verify, role: undefined } : team.verify
    const updated = store.upsertTeam({
      ...team,
      members: (team.members || []).filter((x: any) => x.role !== member.role),
      verify,
      id: team.id,
    })
    const did = identityOf(actor, { ensure: true, sessionId: actor })
    recordInteraction({
      from: 'dispatcher',
      to: `m:${team.id}/${member.role}`,
      kind: 'member-remove',
      dispatcherId: did,
      teamId: team.id,
      label: `移除成员 ${member.role}${cancelled.length ? `（先取消 ${cancelled.length} 个任务）` : ''}${reason ? `：${String(reason).slice(0, 80)}` : ''}`,
    })
    notify?.({ type: 'team', kind: 'member-removed', teamId: team.id, role: member.role })
    const t2 = recordTier2({
      actor,
      action: 'member_remove',
      summary: `从小队「${team.name || team.id}」移除了成员 ${member.role}${cancelled.length ? `（先取消了 ${cancelled.length} 个任务）` : ''}`,
      detail: {
        teamId: team.id,
        role: member.role,
        cancelled,
        reason: reason ? String(reason).slice(0, 200) : undefined,
      },
    })
    return {
      ok: true,
      tier: 2,
      team: updated,
      removed: member.role,
      cancelled,
      archived: archived ? { ok: archived.ok !== false } : null,
      ...t2,
    }
  }

  async function requestMemberChange({ actor, teamId, addMembers, setModes, reason, verify }: any = {}) {
    if (!actor) return { ok: false, error: 'actor is required' }
    if (storeIsWorker(actor)) return { ok: false, code: 'worker-forbidden', error: 'worker 会话不能发起请求' }
    const team = store.getTeam(teamId)
    if (!team) return { ok: false, error: `unknown team ${teamId}` }
    if (!allows(actor, { teamId: team.id, project: team.project })) return denyOwner({ teamId })
    const add: any[] = []
    const seen = new Set((team.members || []).map((m: any) => m.role))
    for (const raw of Array.isArray(addMembers) ? addMembers : []) {
      const m = normalizeMember(raw)
      if (!m.role) return { ok: false, code: 'role-required', error: '每个成员都需要名字（role）' }
      if (seen.has(m.role)) return { ok: false, code: 'duplicate-role', error: `成员名重复：${m.role}` }
      seen.add(m.role)
      const asked = isMemberMode(raw.mode) ? raw.mode : m.kind === 'verifier' ? 'readonly' : DEFAULT_MODE
      const mode = m.kind === 'verifier' ? 'readonly' : DRAFT_MODES.includes(asked) ? asked : DEFAULT_MODE
      if (
        m.cwd &&
        !(
          withinWorkspaces(m.cwd) ||
          (team.project && (m.cwd === team.project || m.cwd.startsWith(`${team.project.replace(/\/$/, '')}/`)))
        )
      ) {
        return { ok: false, code: 'cwd-not-allowed', error: `成员 ${m.role} 的工作目录 ${m.cwd} 不在允许的工作区内` }
      }
      add.push({
        ...m,
        mode,
        writeGlobs: mode === 'write' ? m.writeGlobs : undefined,
        sessionId: undefined,
        clamped: mode !== asked || undefined,
      })
    }
    const modes: any[] = []
    for (const raw of Array.isArray(setModes) ? setModes : []) {
      const member = memberOf(team, raw?.role)
      if (!member) return { ok: false, code: 'unknown-role', error: `no member ${raw?.role} on team ${teamId}` }
      if (!isMemberMode(raw.mode)) return { ok: false, error: 'mode must be one of readonly|write|auto' }
      modes.push({
        role: member.role,
        from: member.mode || DEFAULT_MODE,
        mode: raw.mode,
        writeGlobs: raw.mode === 'write' ? normalizeGlobs(raw.writeGlobs) : undefined,
      })
    }
    const vpol = normalizeVerifyPolicy(verify)
    if (verify !== undefined && verify !== null && !vpol)
      return { ok: false, code: 'bad-verify', error: 'verify.policy must be off|suggest|auto' }
    if (!add.length && !modes.length && !vpol)
      return { ok: false, code: 'nothing-to-request', error: '没有成员、权限或验收策略变更' }
    const bits = [
      ...add.map(
        (m) => `加${m.kind === 'verifier' ? '验收' : ''}成员 ${m.role}（${m.mode}${m.model ? `，${m.model}` : ''}）`,
      ),
      ...modes.map((m) => `${m.role} 权限 ${m.from}→${m.mode}`),
      ...(vpol ? [`验收策略 → ${vpol.policy}${vpol.role ? `（${vpol.role}）` : ''}，最多 ${vpol.maxRounds} 轮`] : []),
    ]
    const req = requestBase(actor, 'member_change', `小队「${team.name || team.id}」：${bits.join('；')}`, {
      teamId: team.id,
      teamName: team.name,
      add,
      modes,
      ...(vpol ? { verify: vpol } : {}),
      reason: reason ? String(reason).slice(0, 400) : undefined,
      fingerprint: JSON.stringify([team.id, add.map((m) => m.role), modes.map((m) => [m.role, m.mode]), vpol || null]),
    })
    return putRequest(req, '已发起成员/权限变更请求')
  }

  function requestWorktreeAction({ actor, op, task, strategy = 'merge', commitMessage, reason, inspect }: any = {}) {
    const kind = op === 'discard' ? 'worktree_discard' : 'worktree_merge'
    const branch = task.worktree?.branch || task.id
    const verb = op === 'discard' ? '丢弃隔离改动' : `合并隔离分支（${strategy === 'squash' ? 'squash' : 'merge'}）`
    const files = Array.isArray(inspect?.files)
      ? inspect.files.slice(0, 30).map((f: any) => (typeof f === 'string' ? f : f?.path || String(f)))
      : []
    const conflicts = Array.isArray(inspect?.conflicts) ? inspect.conflicts.slice(0, 15) : []
    const req = requestBase(actor, kind, `${verb}：${branch}（${short(task.goal, 40)}）`, {
      op,
      taskId: task.id,
      teamId: task.teamId || undefined,
      role: task.role || undefined,
      goal: short(task.goal, 120),
      branch,
      strategy: op === 'merge' ? strategy : undefined,
      commitMessage: op === 'merge' ? commitMessage : undefined,
      files,
      conflicts,
      mainDirty: Boolean(inspect?.mainDirty),
      diffStat: inspect?.diffStat ? String(inspect.diffStat).slice(0, 800) : undefined,
      reason: reason ? String(reason).slice(0, 400) : undefined,
      fingerprint: JSON.stringify([kind, task.id, branch, op === 'merge' ? strategy : null]),
    })
    const put = putRequest(req, `已发起${verb}请求`)
    return {
      ok: false,
      code: 'needs-user-confirm',
      requestId: put.request.id,
      duplicate: put.duplicate || undefined,
      branch,
      files,
      conflicts,
      message: `${verb}影响主工作区，已生成待确认请求 ${put.request.id}，在用户于看板确认前不会执行。请把改动摘要告诉用户，并请用户在看板「智能体小队」页查看 Diff 后确认合并或丢弃。`,
    }
  }

  async function confirmRequest(req: any, edits: any) {
    if (req.kind === 'delete_team') {
      const res: any = await deleteTeam({ teamId: req.teamId, confirm: true })
      if (!res.ok) return res
      store.removeDraft(req.id)
      notify?.({
        type: 'team',
        kind: 'draft-confirmed',
        draftId: req.id,
        teamId: req.teamId,
        actor: req.dispatcherId,
        dispatcherId: req.dispatcherId,
      })
      return { ok: true, ...res, requestId: req.id }
    }
    if (req.kind === 'member_change') {
      const team = store.getTeam(req.teamId)
      if (!team) return { ok: false, error: `unknown team ${req.teamId}` }
      const eMode = new Map((Array.isArray(edits?.members) ? edits.members : []).map((m: any) => [m.role, m]))
      const pick = (m: any) => {
        const e: any = eMode.get(m.role)
        if (!e) return m
        const nextMode = isMemberMode(e.mode) ? e.mode : m.mode
        return {
          ...m,
          mode: m.kind === 'verifier' ? 'readonly' : nextMode,
          writeGlobs:
            (m.kind === 'verifier' ? 'readonly' : nextMode) === 'write'
              ? normalizeGlobs(e.writeGlobs ?? m.writeGlobs)
              : undefined,
          ...(e.model !== undefined ? { model: String(e.model || '').trim() || undefined } : {}),
          ...(e.provider !== undefined ? { provider: String(e.provider || '').trim() || undefined } : {}),
          ...(e.lifecycle === 'resident' || e.lifecycle === 'ephemeral' ? { lifecycle: e.lifecycle } : {}),
          ...(e.description !== undefined ? { description: String(e.description || '').trim() || undefined } : {}),
        }
      }
      const byRole = new Map((req.modes || []).map((m: any) => [m.role, pick(m)]))
      const members = (team.members || []).map((m: any) =>
        byRole.has(m.role)
          ? { ...m, mode: (byRole.get(m.role) as any).mode, writeGlobs: (byRole.get(m.role) as any).writeGlobs }
          : m,
      )
      for (const m of req.add || []) {
        const { clamped: _c, ...rest } = pick(m)
        members.push(rest)
      }
      const vEdit = edits && edits.verify !== undefined ? normalizeVerifyPolicy(edits.verify) : req.verify
      const res: any = await updateTeam({ id: team.id, members, ...(vEdit ? { verify: vEdit } : {}) })
      if (!res.ok) return res
      store.removeDraft(req.id)
      notify?.({
        type: 'team',
        kind: 'draft-confirmed',
        draftId: req.id,
        teamId: team.id,
        actor: req.dispatcherId,
        dispatcherId: req.dispatcherId,
      })
      return { ok: true, team: res.team, requestId: req.id }
    }
    if (req.kind === 'risky_task') {
      const base = { ...req.input, actor: req.actor, confirmedRisk: true }
      const res =
        req.op === 'reassign'
          ? await core.tasks.reassignTask(base)
          : await core.tasks.createTask({ ...base, source: req.input.source || 'dispatch_create_task' })
      if (!res.ok) return res
      store.removeDraft(req.id)
      if (req.userSeq != null) riskAck.set(req.dispatcherId, Math.max(riskAck.get(req.dispatcherId) ?? -1, req.userSeq))
      notify?.({
        type: 'team',
        kind: 'draft-confirmed',
        draftId: req.id,
        actor: req.dispatcherId,
        dispatcherId: req.dispatcherId,
      })
      const sess = store.sessionOf(req.dispatcherId)
      const tid = res.task?.id
      if (sess) {
        try {
          core.wake.wakeDispatcher(
            sess,
            `[dispatch-board] 用户已确认高风险${req.op === 'reassign' ? '改派' : '派单'}「${short(req.input.goal || req.input.note, 40)}」，插件已${req.op === 'reassign' ? '改派' : '派出'}${tid ? `（任务 ${tid}）` : ''}。不要重复派单；完成后向用户汇报结果。`,
            { key: `req:${req.id}`, action: core.wake.noteUserAction(sess, `用户确认了请求 ${req.id}`) },
          )
        } catch {
          /* gone */
        }
      }
      return { ok: true, task: res.task, requestId: req.id }
    }
    if (req.kind === 'worktree_merge') {
      const strategy = edits?.strategy === 'squash' ? 'squash' : edits?.strategy === 'merge' ? 'merge' : req.strategy
      const res: any = await core.tasks.mergeTaskWorktree(req.taskId, {
        actor: req.actor,
        strategy,
        commitMessage: edits?.commitMessage || req.commitMessage,
        allowDirtyMain: Boolean(edits?.allowDirtyMain),
        confirmed: true,
      })
      if (!res.ok) return res
      store.removeDraft(req.id)
      notify?.({
        type: 'team',
        kind: 'draft-confirmed',
        draftId: req.id,
        teamId: req.teamId,
        actor: req.dispatcherId,
        dispatcherId: req.dispatcherId,
      })
      const sess = store.sessionOf(req.dispatcherId)
      if (sess) {
        try {
          core.wake.wakeDispatcher(
            sess,
            `[dispatch-board] 用户已确认合并隔离分支 ${req.branch}（任务 ${req.taskId}，策略 ${strategy || 'merge'}，提交 ${String(res.mergeCommit || '').slice(0, 12)}）。主工作区已更新，工作树已清理。`,
            { key: `req:${req.id}`, action: core.wake.noteUserAction(sess, `用户确认合并 ${req.branch}`) },
          )
        } catch {
          /* gone */
        }
      }
      return { ok: true, ...res, requestId: req.id }
    }
    if (req.kind === 'worktree_discard') {
      const res: any = await core.tasks.discardTaskWorktree(req.taskId, {
        actor: req.actor,
        confirmed: true,
      })
      if (!res.ok) return res
      store.removeDraft(req.id)
      notify?.({
        type: 'team',
        kind: 'draft-confirmed',
        draftId: req.id,
        teamId: req.teamId,
        actor: req.dispatcherId,
        dispatcherId: req.dispatcherId,
      })
      const sess = store.sessionOf(req.dispatcherId)
      if (sess) {
        try {
          core.wake.wakeDispatcher(
            sess,
            `[dispatch-board] 用户已确认丢弃隔离分支 ${req.branch}（任务 ${req.taskId}），主工作区未受影响。`,
            { key: `req:${req.id}`, action: core.wake.noteUserAction(sess, `用户确认丢弃 ${req.branch}`) },
          )
        } catch {
          /* gone */
        }
      }
      return { ok: true, ...res, requestId: req.id }
    }
    return { ok: false, error: `unknown request kind ${req.kind}` }
  }

  async function confirmDraft({ id, edits, actor }: any = {}) {
    if (actor) return { ok: false, code: 'user-only', error: '草稿/请求只能由用户在看板确认' }
    const draft = store.getDraft(id)
    if (!draft || draft.status !== 'pending') return { ok: false, error: `unknown or already handled draft ${id}` }
    const out =
      !draft.kind || draft.kind === 'team' ? await confirmTeamDraft(draft, edits) : await confirmRequest(draft, edits)
    if (out?.ok) {
      recordInteraction({
        from: 'user',
        to: 'dispatcher',
        kind: 'confirm',
        dispatcherId: draft.dispatcherId || null,
        teamId: draft.teamId || out.team?.id || null,
        taskId: out.task?.id || null,
        label: REQUEST_LABEL[draft.kind || 'team'] || draft.kind,
      })
    }
    return out
  }

  async function rejectDraft({ id, actor }: any = {}) {
    if (actor) return { ok: false, code: 'user-only', error: '草稿只能由用户在看板或 HTTP 放弃' }
    const draft = store.removeDraft(id)
    if (!draft) return { ok: false, error: `unknown draft ${id}` }
    notify?.({
      type: 'team',
      kind: 'draft-rejected',
      draftId: id,
      actor: draft.dispatcherId,
      dispatcherId: draft.dispatcherId,
    })
    const sess = draft.dispatcherId ? store.sessionOf(draft.dispatcherId) : null
    if (sess) {
      try {
        core.wake.wakeDispatcher(
          sess,
          `[dispatch-board] 用户放弃了你提交的请求「${short(draft.summary || draft.team?.name || draft.kind, 50)}」。不要重复提交，也不要换个说法再来一次；向用户确认下一步即可。`,
          { key: `req:${id}`, action: core.wake.noteUserAction(sess, `用户放弃了请求 ${id}`) },
        )
      } catch {
        /* gone */
      }
    }
    return { ok: true, rejected: id }
  }

  function getPermissionPrefs() {
    return { ok: true, relaxable: RELAXABLE, ...store.permissionPrefs() }
  }

  function setPermissionPrefs({ actor, silent }: any = {}) {
    if (actor) return userOnly('修改权限偏好')
    const bad = Object.keys(silent || {}).filter((k) => !RELAXABLE.includes(k))
    if (bad.length) {
      return {
        ok: false,
        code: 'not-relaxable',
        error: `这些操作不可放宽：${bad.join(', ')}`,
        rejected: bad,
        relaxable: RELAXABLE,
      }
    }
    const clean: Record<string, boolean> = {}
    for (const k of Object.keys(silent || {})) clean[k] = Boolean(silent[k])
    store.setPermissionPrefs(clean)
    return getPermissionPrefs()
  }

  function listAuditFor({ actor }: { actor?: any } = {}) {
    const did = actor ? identityOf(actor) : null
    return {
      ok: true,
      items: store
        .listAudit()
        .filter((r: any) => !did || r.dispatcherId === did)
        .slice(-100)
        .reverse(),
    }
  }

  return {
    workspaceChoices,
    withinWorkspaces,
    managersOf,
    listTeams,
    teamStatus,
    createTeam,
    setTeamOwner,
    setMemberMode,
    updateTeam,
    disableTeam,
    deleteTeam,
    addMember,
    removeMember,
    draftTeam,
    listDrafts,
    confirmDraft,
    rejectDraft,
    requestTeamDelete,
    requestMemberChange,
    requestWorktreeAction,
    riskGate,
    getPermissionPrefs,
    setPermissionPrefs,
    listAuditFor,
    REQUEST_LABEL,
  }
}
