/**
 * Team approvalPolicy may only tighten the host/global rules:
 * add risk tools/patterns, shorten the timeout, turn holds on.
 * Loosening (drop a global tool, lengthen the timeout, disable holds) is
 * rejected on API writes and ignored at runtime.
 */

function uniq(list) {
  return [...new Set((list || []).map((x) => String(x)).filter((x) => x.length > 0))]
}

export function looseningIssues(teamPolicy, globalConfig = {}) {
  if (!teamPolicy || typeof teamPolicy !== 'object') return []
  const issues = []
  const gTimeout = Number(globalConfig.holdTimeoutMs) || 8000
  if (teamPolicy.holdTimeoutMs != null && Number.isFinite(Number(teamPolicy.holdTimeoutMs))) {
    if (Number(teamPolicy.holdTimeoutMs) > gTimeout) {
      issues.push({ field: 'holdTimeoutMs', reason: 'timeout longer than global', global: gTimeout, attempted: Number(teamPolicy.holdTimeoutMs) })
    }
  }
  const gTools = Array.isArray(globalConfig.riskTools) ? globalConfig.riskTools.map(String) : []
  if (Array.isArray(teamPolicy.riskTools) && gTools.length) {
    const omitted = gTools.filter((t) => !teamPolicy.riskTools.map(String).includes(t))
    if (omitted.length) issues.push({ field: 'riskTools', reason: 'omits global risk tools', omitted })
  }
  const gPatterns = Array.isArray(globalConfig.riskPatterns) ? globalConfig.riskPatterns.map(String) : []
  if (Array.isArray(teamPolicy.riskPatterns) && teamPolicy.riskPatterns.length === 0 && gPatterns.length) {
    issues.push({ field: 'riskPatterns', reason: 'clears global risk patterns' })
  }
  if (teamPolicy.holdRiskTools === false && globalConfig.holdRiskTools) {
    issues.push({ field: 'holdRiskTools', reason: 'cannot disable global holds' })
  }
  return issues
}

export function mergeApprovalPolicy(teamPolicy, globalConfig = {}) {
  const gTools = Array.isArray(globalConfig.riskTools) ? globalConfig.riskTools : []
  const tTools = Array.isArray(teamPolicy?.riskTools) ? teamPolicy.riskTools : []
  const gPatterns = Array.isArray(globalConfig.riskPatterns) ? globalConfig.riskPatterns : []
  const tPatterns = Array.isArray(teamPolicy?.riskPatterns) ? teamPolicy.riskPatterns : []
  const gTimeout = Math.max(200, Number(globalConfig.holdTimeoutMs) || 8000)
  let timeout = gTimeout
  if (teamPolicy?.holdTimeoutMs != null && Number.isFinite(Number(teamPolicy.holdTimeoutMs))) {
    timeout = Math.min(gTimeout, Math.max(200, Number(teamPolicy.holdTimeoutMs)))
  }
  return {
    holdRiskTools: !!(globalConfig.holdRiskTools || teamPolicy?.holdRiskTools),
    riskTools: uniq([...gTools, ...tTools]),
    riskPatterns: uniq([...gPatterns, ...tPatterns]),
    holdTimeoutMs: timeout,
    holdMode: globalConfig.holdMode || teamPolicy?.holdMode || 'approval-seam',
  }
}

export function resolveHoldPolicy({ store, config, sessionId, sessionOverrides } = {}) {
  const task = sessionId && store
    ? (store.findByWorker(sessionId) || store.findBySession(sessionId))
    : null
  const team = task?.teamId && store ? store.getTeam(task.teamId) : null
  const merged = mergeApprovalPolicy(team?.approvalPolicy, config || {})
  const over = sessionId && sessionOverrides ? sessionOverrides.get(String(sessionId)) : null
  let timeout = merged.holdTimeoutMs
  if (over?.holdTimeoutMs != null && Number.isFinite(Number(over.holdTimeoutMs))) {
    timeout = Math.min(timeout, Math.max(200, Number(over.holdTimeoutMs)))
  }
  let holdRiskTools = merged.holdRiskTools
  if (over && 'holdRiskTools' in over && over.holdRiskTools !== undefined) {
    if (over.holdRiskTools) holdRiskTools = true
    else if (!merged.holdRiskTools) holdRiskTools = false
  }
  const holdMode = over?.holdMode || merged.holdMode || config?.holdMode || 'approval-seam'
  return {
    ...merged,
    holdTimeoutMs: timeout,
    holdRiskTools,
    holdMode,
    teamId: team?.id || null,
    taskId: task?.id || null,
    loosenedIgnored: looseningIssues(team?.approvalPolicy, config || {}),
  }
}
