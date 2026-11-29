/**
 * Long-term memory preamble injected into every worker start (both backends).
 * Sources: plugin preference KV, per-project conventions, recent task summaries.
 */

function line(value) {
  return String(value || '').replace(/\s+/g, ' ').trim()
}

export function buildMemoryText(store, { project, teamId, excludeTaskId, dispatcherId, limit = 5 } = {}) {
  const sections = []

  const prefs = store.preferences?.(dispatcherId) || {}
  const prefLines = Object.entries(prefs)
    .filter(([key]) => !String(key).startsWith('convention:'))
    .map(([key, item]) => {
      const value = item && typeof item === 'object' && 'value' in item ? item.value : item
      const note = item && typeof item === 'object' ? item.note : ''
      return `- ${key}: ${line(value)}${note ? `（${line(note)}）` : ''}`
    })
  if (prefLines.length) sections.push(`## 偏好\n${prefLines.join('\n')}`)

  const convention = store.getConvention?.(project, dispatcherId) || prefs[`convention:${project || ''}`]?.value
  if (convention) sections.push(`## 项目约定\n${line(convention)}`)

  const tasks = (store.listTasks?.() || [])
    .filter((t) => t && t.id !== excludeTaskId)
    // only this dispatcher's own tasks: never another dispatcher's / earlier eval item's
    .filter((t) => !dispatcherId || t.dispatcherId === dispatcherId)
    .filter((t) => {
      if (teamId && t.teamId === teamId) return true
      if (project && t.cwd && String(t.cwd) === String(project)) return true
      return !teamId && !project
    })
    .sort((a, b) => String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || '')))
    .slice(0, limit)
  if (tasks.length) {
    const rows = tasks.map((t) => `- ${t.id} [${t.status}${t.role ? `/${t.role}` : ''}] ${line(t.lastSummary || t.goal || t.prompt || '')}`)
    sections.push(`## 近期任务摘要\n${rows.join('\n')}`)
  }

  if (!sections.length) return ''
  return `# 调度记忆（由插件存储注入，两种后端相同）\n${sections.join('\n\n')}`
}

export function composeWorkerPrompt(memoryText, taskPrompt, { cwd } = {}) {
  const body = String(taskPrompt || '').trim()
  const memory = String(memoryText || '').trim()
  const cwdBanner = cwd
    ? `【工作目录】只在 ${cwd} 内读写。禁止进入或修改兄弟目录。若当前沙箱不在该目录，先 cd 过去再工作。不要为了改其他路径申请扩大沙箱。\n\n`
    : ''
  if (!memory) return cwdBanner + body
  if (!body) return cwdBanner + memory
  return `${cwdBanner}${memory}\n\n# 任务\n${body}`
}
