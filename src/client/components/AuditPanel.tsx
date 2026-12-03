/**
 * Audit Log, Approval History & Governance Panel:
 *  - Session approval mode switcher (`ask` | `dispatcher` | `auto`)
 *  - Tier-2 quiet-report preferences (`disable_team`, `quiet_approvals`)
 *  - Filterable settled approval history (human / dispatcher / auto / timeout)
 *  - Filterable SQLite audit log across Tier 1 / 2 / 3 actions
 */
import { useState } from 'react'
import { h } from '../h.js'
import { T } from '../i18n.js'
import { clip, hhmmss } from '../model.js'

const APPROVAL_ACTIONS = new Set(['auto_approved', 'dispatcher_approved', 'dispatcher_escalated', 'approval_decided'])

export function AuditPanel({ state, go }: { state: any; go: any }) {
  const [section, setSection] = useState<'all' | 'approvals' | 'logs'>('all')
  const [qs, setQs] = useState('')
  const [busy, setBusy] = useState(false)

  const curMode: string = state.sb?.approvalMode || 'ask'
  const silent: Record<string, boolean> = state.permissionPrefs?.silent || {}
  const relaxable: string[] = state.permissionPrefs?.relaxable || ['disable_team', 'quiet_approvals']

  // Combine live recentlyResolved approvals with persistent approval audit entries (deduped)
  const seenIds = new Set<string>()
  const approvalItems: any[] = []
  for (const a of [...(state.approvalHistory || [])].reverse()) {
    if (a.id) seenIds.add(String(a.id))
    approvalItems.push({
      id: a.id || a.resolvedAt,
      status: a.status === 'allowed' ? 'allowed' : 'denied',
      role: a.role || '',
      toolName: a.toolName || '',
      command: a.command || a.reason || '',
      by: a.by || a.how || '',
      at: a.resolvedAt || a.createdAt || '',
    })
  }
  for (const row of state.audit || []) {
    if (!APPROVAL_ACTIONS.has(row.action)) continue
    const aid = row.detail?.approvalId ? String(row.detail.approvalId) : ''
    if (aid && seenIds.has(aid)) continue
    if (aid) seenIds.add(aid)
    const status =
      row.action === 'auto_approved' || row.action === 'dispatcher_approved' || row.detail?.status === 'allowed'
        ? 'allowed'
        : 'denied'
    approvalItems.push({
      id: row.id || `${row.at}:${row.action}`,
      status,
      role: row.detail?.role || '',
      toolName: row.detail?.toolName || row.action,
      command: row.detail?.command || row.summary || '',
      by: row.detail?.by || row.actor || row.action,
      at: row.at || '',
    })
  }
  approvalItems.sort((a, b) => String(b.at || '').localeCompare(String(a.at || '')))

  const query = qs.trim().toLowerCase()
  const matchApproval = (a: any) =>
    !query || `${a.role} ${a.toolName} ${a.command} ${a.by} ${a.status}`.toLowerCase().includes(query)
  const matchAudit = (r: any) =>
    !query ||
    `${r.action} ${r.summary} ${r.actor} ${r.detail?.command || ''} ${r.detail?.role || ''}`
      .toLowerCase()
      .includes(query)

  const filteredApprovals = approvalItems.filter(matchApproval)
  const filteredAudit = (state.audit || []).filter(matchAudit)

  const switchMode = async (m: 'ask' | 'dispatcher' | 'auto') => {
    if (m === curMode || busy) return
    setBusy(true)
    await go.setApprovalMode(m)
    setBusy(false)
  }

  const togglePref = async (key: string, checked: boolean) => {
    setBusy(true)
    await go.setPermissionPrefs({ ...silent, [key]: checked })
    setBusy(false)
  }

  return (
    <div data-sw="audit-panel">
      <div className="sw-card" style={{ marginBottom: 12 }} data-sw="governance">
        <div className="sw-h" style={{ margin: '0 0 8px' }}>
          {T('au.mode.title')}
        </div>
        <div className="sw-seg" style={{ marginBottom: 8 }}>
          {(['ask', 'dispatcher', 'auto'] as const).map((m) => (
            <button
              key={m}
              type="button"
              className={`sw-btn${curMode === m ? ' on' : ''}`}
              data-set-mode={m}
              disabled={busy}
              onClick={() => switchMode(m)}
            >
              {m === 'ask' ? T('au.mode.ask') : m === 'dispatcher' ? T('au.mode.dispatcher') : T('au.mode.auto')}
            </button>
          ))}
        </div>
        <div className="sw-sub" style={{ marginBottom: 10 }}>
          {T('au.slash.hint')}
        </div>
        <div className="sw-h" style={{ margin: '0 0 6px' }}>
          {T('au.prefs.title')}
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {relaxable.map((key) => (
            <label key={key} className="sw-check">
              <input
                type="checkbox"
                data-pref-toggle={key}
                checked={Boolean(silent[key])}
                disabled={busy}
                onChange={(e) => togglePref(key, e.target.checked)}
              />
              <span>
                {key === 'disable_team'
                  ? T('au.pref.disable_team')
                  : key === 'quiet_approvals'
                    ? T('au.pref.quiet_approvals')
                    : key}
              </span>
            </label>
          ))}
        </div>
      </div>

      <div className="sw-tools" style={{ marginBottom: 10 }}>
        <div className="sw-seg">
          <button
            type="button"
            className={`sw-btn${section === 'all' ? ' on' : ''}`}
            data-audit-tab="all"
            onClick={() => setSection('all')}
          >
            {T('au.all')}
          </button>
          <button
            type="button"
            className={`sw-btn${section === 'approvals' ? ' on' : ''}`}
            data-audit-tab="approvals"
            onClick={() => setSection('approvals')}
          >
            {T('au.approvals')} ({filteredApprovals.length})
          </button>
          <button
            type="button"
            className={`sw-btn${section === 'logs' ? ' on' : ''}`}
            data-audit-tab="logs"
            onClick={() => setSection('logs')}
          >
            {T('au.logs')} ({filteredAudit.length})
          </button>
        </div>
        <input
          type="search"
          data-audit-search="1"
          placeholder={T('au.search')}
          value={qs}
          onChange={(e) => setQs(e.target.value)}
        />
      </div>

      {(section === 'all' || section === 'approvals') && (
        <div style={{ marginBottom: 12 }} data-sw="approval-history">
          <div className="sw-h" style={{ margin: '0 0 6px' }}>
            {T('au.approvals')} ({filteredApprovals.length})
          </div>
          {filteredApprovals.length === 0 ? (
            <div className="sw-empty">{T('au.empty.approvals')}</div>
          ) : (
            filteredApprovals.slice(0, 50).map((a: any) => (
              <div key={a.id} className="sw-audit-item" data-approval-hist={a.id}>
                <div className="sw-row" style={{ gap: 6, flexWrap: 'wrap' }}>
                  <span className={`sw-tag ${a.status === 'allowed' ? 'ok' : 'bad'}`}>
                    {a.status === 'allowed' ? T('au.st.allowed') : T('au.st.denied')}
                  </span>
                  {a.role && <span className="sw-tag">@{a.role}</span>}
                  {a.toolName && <span className="sw-sub">{a.toolName}</span>}
                  {a.by && <span className="sw-sub">{T('au.by', { by: a.by })}</span>}
                  <span className="sw-grow" />
                  {a.at && <span className="sw-sub">{hhmmss(a.at)}</span>}
                </div>
                {a.command && (
                  <div style={{ marginTop: 4 }}>
                    <code className="sw-cmd">{clip(a.command, 220)}</code>
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {(section === 'all' || section === 'logs') && (
        <div data-sw="audit-log">
          <div className="sw-h" style={{ margin: '0 0 6px' }}>
            {T('au.logs')} ({filteredAudit.length})
          </div>
          {filteredAudit.length === 0 ? (
            <div className="sw-empty">{T('au.empty.logs')}</div>
          ) : (
            filteredAudit.slice(0, 80).map((row: any) => (
              <div key={row.id || `${row.at}:${row.action}`} className="sw-audit-item" data-audit-row={row.id}>
                <div className="sw-row" style={{ gap: 6, flexWrap: 'wrap' }}>
                  {row.tier && <span className="sw-tag acc">{T('au.tier', { n: row.tier })}</span>}
                  <span className="sw-tag">{row.action}</span>
                  <span className="sw-grow" />
                  {row.at && <span className="sw-sub">{hhmmss(row.at)}</span>}
                </div>
                <div style={{ marginTop: 4, fontSize: 13 }}>{row.summary}</div>
                {row.detail?.command && (
                  <div style={{ marginTop: 4 }}>
                    <code className="sw-cmd">{clip(row.detail.command, 200)}</code>
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      )}
    </div>
  )
}
