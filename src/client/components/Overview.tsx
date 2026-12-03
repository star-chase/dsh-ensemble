/**
 * Overview tab: pending approvals, pending Tier-3 requests/drafts, goal,
 * task progress bar, expandable thread cards, and dispatcher + member filter chips.
 */
import { useState } from 'react'
import { h } from '../h.js'
import { curLang, MODE, T, VST } from '../i18n.js'
import { clip, dotOf, statusText } from '../model.js'
import { Avatar } from './Shared.js'

export function Overview({
  model,
  state,
  go,
  filter,
  setFilter,
  live,
}: {
  model: any
  state: any
  go: any
  filter: string
  setFilter: (v: string) => void
  live: any
}) {
  const { threads, members, people, latestBy } = model
  const [openThreads, setOpenThreads] = useState<Record<string, boolean>>({})
  const [tasksOpen, setTasksOpen] = useState(false)
  const [allThreads, setAllThreads] = useState(false)
  const [wtOpen, setWtOpen] = useState<Record<string, boolean>>({})
  const [wtData, setWtData] = useState<Record<string, any>>({})
  const [wtBusy, setWtBusy] = useState<Record<string, boolean>>({})
  const [wtPatchRes, setWtPatchRes] = useState<Record<string, any>>({})
  const [editDrafts, setEditDrafts] = useState<Record<string, any>>({})

  const openDraftEditor = (d: any) => {
    if (editDrafts[d.id]) {
      setEditDrafts((prev) => {
        const next = { ...prev }
        delete next[d.id]
        return next
      })
      return
    }
    const kind = d.kind || 'team'
    if (kind === 'team') {
      const t = d.team || {}
      setEditDrafts((prev) => ({
        ...prev,
        [d.id]: {
          kind,
          name: t.name || '',
          description: t.description || '',
          project: t.project || '',
          worktreeIsolation: Boolean(t.worktreeIsolation),
          verifyPolicy: t.verify?.policy || 'off',
          verifyMaxRounds: Number(t.verify?.maxRounds) || 2,
          members: (t.members || []).map((m: any) => ({
            role: m.role || '',
            mode: m.mode || 'write',
            writeGlobs: Array.isArray(m.writeGlobs) ? m.writeGlobs.join(', ') : '',
            provider: m.provider || '',
            model: m.model || '',
            lifecycle: m.lifecycle || 'ephemeral',
            kind: m.kind || '',
            description: m.description || '',
          })),
        },
      }))
    } else if (kind === 'member_change') {
      setEditDrafts((prev) => ({
        ...prev,
        [d.id]: {
          kind,
          verifyPolicy: d.verify?.policy || '',
          verifyMaxRounds: Number(d.verify?.maxRounds) || 2,
          members: [...(d.add || []), ...(d.modes || [])].map((m: any) => ({
            role: m.role || '',
            mode: m.mode || 'write',
            writeGlobs: Array.isArray(m.writeGlobs) ? m.writeGlobs.join(', ') : '',
            provider: m.provider || '',
            model: m.model || '',
            lifecycle: m.lifecycle || 'ephemeral',
            kind: m.kind || '',
          })),
        },
      }))
    } else if (kind === 'worktree_merge') {
      setEditDrafts((prev) => ({
        ...prev,
        [d.id]: {
          kind,
          strategy: d.strategy === 'squash' ? 'squash' : 'merge',
          commitMessage: d.commitMessage || '',
        },
      }))
    }
  }

  const updateDraftField = (id: string, patch: Record<string, any>) => {
    setEditDrafts((prev) => ({ ...prev, [id]: { ...(prev[id] || {}), ...patch } }))
  }

  const updateDraftMember = (id: string, idx: number, patch: Record<string, any>) => {
    setEditDrafts((prev) => {
      const cur = prev[id]
      if (!cur) return prev
      const members = (cur.members || []).map((m: any, i: number) => (i === idx ? { ...m, ...patch } : m))
      return { ...prev, [id]: { ...cur, members } }
    })
  }

  const parseGlobs = (raw: string) =>
    String(raw || '')
      .split(/[,，\n]/)
      .map((s) => s.trim())
      .filter(Boolean)

  const submitEditedDraft = async (d: any) => {
    const ed = editDrafts[d.id]
    if (!ed) return
    let payload: Record<string, any> = {}
    if (ed.kind === 'team') {
      payload = {
        name: ed.name,
        description: ed.description,
        project: ed.project,
        worktreeIsolation: Boolean(ed.worktreeIsolation),
        verify: { policy: ed.verifyPolicy || 'off', maxRounds: Number(ed.verifyMaxRounds) || 2 },
        members: (ed.members || []).map((m: any) => ({
          role: m.role,
          mode: m.kind === 'verifier' ? 'readonly' : m.mode,
          writeGlobs: m.mode === 'write' && m.kind !== 'verifier' ? parseGlobs(m.writeGlobs) : undefined,
          provider: m.provider || undefined,
          model: m.model || undefined,
          lifecycle: m.lifecycle || 'ephemeral',
          kind: m.kind === 'verifier' ? 'verifier' : undefined,
          description: m.description || undefined,
        })),
      }
    } else if (ed.kind === 'member_change') {
      payload = {
        ...(ed.verifyPolicy ? { verify: { policy: ed.verifyPolicy, maxRounds: Number(ed.verifyMaxRounds) || 2 } } : {}),
        members: (ed.members || []).map((m: any) => ({
          role: m.role,
          mode: m.kind === 'verifier' ? 'readonly' : m.mode,
          writeGlobs: m.mode === 'write' && m.kind !== 'verifier' ? parseGlobs(m.writeGlobs) : undefined,
          provider: m.provider || undefined,
          model: m.model || undefined,
          lifecycle: m.lifecycle || 'ephemeral',
        })),
      }
    } else if (ed.kind === 'worktree_merge') {
      payload = {
        strategy: ed.strategy === 'squash' ? 'squash' : 'merge',
        ...(ed.commitMessage ? { commitMessage: ed.commitMessage } : {}),
      }
    }
    const r = await go.confirmDraftWithEdits(d.id, payload)
    if (r?.ok) {
      setEditDrafts((prev) => {
        const next = { ...prev }
        delete next[d.id]
        return next
      })
    }
  }

  const toggleWtDiff = async (taskId: string) => {
    const nextOpen = !wtOpen[taskId]
    setWtOpen((prev) => ({ ...prev, [taskId]: nextOpen }))
    if (!nextOpen) return
    setWtBusy((prev) => ({ ...prev, [taskId]: true }))
    const res = await go.wtInspect(taskId)
    setWtData((prev) => ({ ...prev, [taskId]: res }))
    setWtBusy((prev) => ({ ...prev, [taskId]: false }))
  }
  const goal = state.sb.goal
  const work = threads.filter((t: any) => t.kind === 'work')
  const rp = live
  const doneWork = work.filter((t: any) => {
    const p = rp.prog.get(t.id)
    return p && p.k >= p.n && !rp.st.get(t.id).fail
  })
  const shown = threads.filter((t: any) => !filter || t.members.includes(filter))
  const disp = people.get('dispatcher')
  const lastDisp = latestBy.get('dispatcher')
  const running = threads.some((t: any) => ['running', 'queued', 'verifying'].includes(t.task.status))

  return (
    <div>
      {state.approvals.length > 0 && (
        <div className="sw-card" data-sw="approvals" style={{ borderColor: 'var(--warn)', marginBottom: 12 }}>
          <div className="sw-h" style={{ margin: '0 0 6px' }}>
            {T('ov.approvals', { n: state.approvals.length })}
          </div>
          {state.approvals.map((a: any) => (
            <div
              key={a.id}
              className="sw-row"
              data-approval={a.id}
              style={{ marginBottom: 8, alignItems: 'flex-start' }}
            >
              <div className="sw-grow">
                <div className="sw-row" style={{ gap: 6, flexWrap: 'wrap' }}>
                  <b>{a.toolName || 'tool'}</b>
                  {a.role && <span className="sw-tag warn">{T('ov.ap.member', { role: a.role })}</span>}
                  {a.taskId && <span className="sw-tag">{a.taskId}</span>}
                </div>
                {a.command && (
                  <div>
                    <code className="sw-cmd" data-approval-cmd={a.id}>
                      {a.command}
                    </code>
                  </div>
                )}
                {a.reason && a.reason !== a.command && (
                  <div className="sw-sub" style={{ marginTop: 2 }}>
                    {clip(a.reason, 220)}
                  </div>
                )}
              </div>
              <button type="button" className="sw-btn go" onClick={() => go.decide(a.id, true)}>
                {T('ov.approve')}
              </button>
              <button type="button" className="sw-btn rej" onClick={() => go.decide(a.id, false)}>
                {T('ov.reject')}
              </button>
            </div>
          ))}
        </div>
      )}

      {(state.drafts || []).length > 0 && (
        <div className="sw-card" data-sw="drafts" style={{ borderColor: 'var(--warn)', marginBottom: 12 }}>
          <div className="sw-h" style={{ margin: '0 0 6px' }}>
            {T('ov.drafts', { n: state.drafts.length })}
          </div>
          {state.drafts.map((d: any) => {
            const sep = curLang() === 'zh' ? '、' : ', '
            const kind = d.kind || 'team'
            let title = T('ov.req.other', { name: d.summary || d.id })
            let confirmLabel = T('ov.confirm.generic')
            let confirmCls = 'sw-btn go'
            const details: Array<{ inline?: string; line?: string }> = []
            if (kind === 'team') {
              title = T('ov.newteam', { name: d.team?.name || d.id })
              confirmLabel = T('ov.confirm')
              const ms = (d.team?.members || [])
                .map((m: any) => `${m.role} (${MODE[m.mode] || m.mode}${m.clamped ? T('ov.clamped') : ''})`)
                .join(sep)
              if (ms) details.push({ inline: ms })
              if (d.team?.description) details.push({ line: clip(d.team.description, 160) })
              if (d.team?.worktreeIsolation) details.push({ line: T('wt.active') })
              if (d.notes && d.notes.length) details.push({ line: clip(d.notes.join(' · '), 180) })
            } else if (kind === 'worktree_merge') {
              title = T('ov.wtmerge', { name: d.branch || d.taskId || d.id })
              confirmLabel = T('ov.confirm.merge')
              confirmCls = 'sw-btn go'
              if (d.goal) details.push({ line: T('ov.req.target', { x: clip(d.goal, 140) }) })
              if (d.files && d.files.length) {
                const fileNames = d.files.map((f: any) => (typeof f === 'string' ? f : f?.path || String(f)))
                details.push({ line: T('ov.req.files', { x: clip(fileNames.join(sep), 200) }) })
              }
              if (d.conflicts && d.conflicts.length) {
                details.push({ line: T('ov.req.conflicts', { x: clip(d.conflicts.join(sep), 200) }) })
              }
              if (d.reason) details.push({ line: T('ov.req.reason', { x: clip(d.reason, 180) }) })
            } else if (kind === 'worktree_discard') {
              title = T('ov.wtdiscard', { name: d.branch || d.taskId || d.id })
              confirmLabel = T('ov.confirm.wtdiscard')
              confirmCls = 'sw-btn danger'
              if (d.goal) details.push({ line: T('ov.req.target', { x: clip(d.goal, 140) }) })
              if (d.files && d.files.length) {
                const fileNames = d.files.map((f: any) => (typeof f === 'string' ? f : f?.path || String(f)))
                details.push({ line: T('ov.req.files', { x: clip(fileNames.join(sep), 200) }) })
              }
              if (d.reason) details.push({ line: T('ov.req.reason', { x: clip(d.reason, 180) }) })
            } else if (kind === 'delete_team') {
              title = T('ov.delteam', { name: d.teamName || d.teamId || d.id })
              confirmLabel = T('ov.confirm.delete')
              confirmCls = 'sw-btn danger'
              if (d.reason) details.push({ line: T('ov.req.reason', { x: clip(d.reason, 180) }) })
            } else if (kind === 'risky_task') {
              title = T('ov.riskytask', { name: clip(d.input?.goal || d.summary || d.id, 90) })
              confirmLabel = T('ov.confirm.risky')
              confirmCls = 'sw-btn danger'
              const tgt = [d.input?.team, d.input?.role ? `@${d.input.role}` : ''].filter(Boolean).join(' / ')
              if (tgt) details.push({ line: T('ov.req.target', { x: tgt }) })
              const rs = (d.reasons || [])
                .map((r: any) =>
                  typeof r === 'string' ? r : `${r.label || r.id || ''}${r.match ? ` (${r.match})` : ''}`,
                )
                .filter(Boolean)
                .join(sep)
              if (rs) details.push({ line: T('ov.req.reasons', { x: clip(rs, 200) }) })
            } else if (kind === 'member_change') {
              title = T('ov.memberchg', { name: d.teamName || d.teamId || d.id })
              confirmLabel = T('ov.confirm.change')
              const adds = (d.add || [])
                .map((m: any) => `${m.role} (${MODE[m.mode] || m.mode}${m.clamped ? T('ov.clamped') : ''})`)
                .join(sep)
              if (adds) details.push({ line: T('ov.req.add', { x: adds }) })
              const mds = (d.modes || [])
                .map(
                  (m: any) =>
                    `${m.role}: ${MODE[m.from] || m.from} → ${MODE[m.mode] || m.mode}${m.writeGlobs && m.writeGlobs.length ? ` [${m.writeGlobs.join(', ')}]` : ''}`,
                )
                .join(sep)
              if (mds) details.push({ line: T('ov.req.modes', { x: mds }) })
              if (d.verify) {
                details.push({
                  line: T('ov.req.verify', {
                    x: `${d.verify.policy}${d.verify.role ? ` (@${d.verify.role})` : ''}${d.verify.maxRounds ? ` ×${d.verify.maxRounds}` : ''}`,
                  }),
                })
              }
              if (d.reason) details.push({ line: T('ov.req.reason', { x: clip(d.reason, 180) }) })
            } else if (d.reason) {
              details.push({ line: T('ov.req.reason', { x: clip(d.reason, 180) }) })
            }
            const inlineInfo = details.find((x) => x.inline)
            const lines = details.filter((x) => x.line)
            const editable = kind === 'team' || kind === 'member_change' || kind === 'worktree_merge'
            const ed = editDrafts[d.id]
            return (
              <div key={d.id} data-draft={d.id} data-draft-kind={kind} style={{ marginBottom: 10 }}>
                <div className="sw-row" style={{ alignItems: 'flex-start' }}>
                  <span className="sw-grow">
                    <b>{title}</b>
                    {inlineInfo && ' '}
                    {inlineInfo && <span className="sw-sub">{inlineInfo.inline}</span>}
                    {lines.map((it, idx) => (
                      <div key={idx} className="sw-sub">
                        {it.line}
                      </div>
                    ))}
                  </span>
                  {editable && (
                    <button type="button" className="sw-btn" data-edit-draft={d.id} onClick={() => openDraftEditor(d)}>
                      {ed ? T('ov.doneedit') : T('ov.edit')}
                    </button>
                  )}
                  {ed ? (
                    <button
                      type="button"
                      className={confirmCls}
                      data-confirm-edited={d.id}
                      onClick={() => submitEditedDraft(d)}
                    >
                      {T('ov.confirm.edited')}
                    </button>
                  ) : (
                    <button
                      type="button"
                      className={confirmCls}
                      data-confirm-draft={d.id}
                      onClick={() => go.draft(d.id, true)}
                    >
                      {confirmLabel}
                    </button>
                  )}
                  <button type="button" className="sw-btn rej" onClick={() => go.draft(d.id, false)}>
                    {T('ov.discard')}
                  </button>
                </div>
                {ed && (
                  <div className="sw-form" data-draft-editor={d.id}>
                    {ed.kind === 'team' && [
                      <div key="meta" className="sw-fgrid">
                        <label className="sw-field">
                          <span>{T('ov.field.name')}</span>
                          <input value={ed.name} onChange={(e) => updateDraftField(d.id, { name: e.target.value })} />
                        </label>
                        <label className="sw-field">
                          <span>{T('ov.field.project')}</span>
                          <input
                            value={ed.project}
                            onChange={(e) => updateDraftField(d.id, { project: e.target.value })}
                          />
                        </label>
                        <label className="sw-field">
                          <span>{T('ov.field.verify')}</span>
                          <select
                            value={ed.verifyPolicy}
                            onChange={(e) => updateDraftField(d.id, { verifyPolicy: e.target.value })}
                          >
                            <option value="off">{T('tm.v.off')}</option>
                            <option value="suggest">{T('tm.v.suggest')}</option>
                            <option value="auto">{T('tm.v.auto')}</option>
                          </select>
                        </label>
                        <label className="sw-field">
                          <span>{T('ov.field.rounds')}</span>
                          <input
                            type="number"
                            min={1}
                            max={3}
                            value={ed.verifyMaxRounds}
                            onChange={(e) => updateDraftField(d.id, { verifyMaxRounds: Number(e.target.value) || 2 })}
                          />
                        </label>
                      </div>,
                      <label key="desc" className="sw-field">
                        <span>{T('ov.field.desc')}</span>
                        <input
                          value={ed.description}
                          onChange={(e) => updateDraftField(d.id, { description: e.target.value })}
                        />
                      </label>,
                      <label key="wt" className="sw-check">
                        <input
                          type="checkbox"
                          checked={Boolean(ed.worktreeIsolation)}
                          onChange={(e) => updateDraftField(d.id, { worktreeIsolation: e.target.checked })}
                        />
                        <span>{T('ov.field.wt')}</span>
                      </label>,
                    ]}
                    {(ed.kind === 'team' || ed.kind === 'member_change') &&
                      (ed.members || []).map((m: any, idx: number) => (
                        <div key={m.role || idx} className="sw-fmember">
                          <div className="sw-row">
                            <b>@{m.role}</b>
                            {ed.kind === 'team' && (
                              <label className="sw-check">
                                <input
                                  type="checkbox"
                                  checked={m.kind === 'verifier'}
                                  onChange={(e) =>
                                    updateDraftMember(d.id, idx, {
                                      kind: e.target.checked ? 'verifier' : '',
                                      ...(e.target.checked ? { mode: 'readonly' } : {}),
                                    })
                                  }
                                />
                                <span>{T('tm.verifier')}</span>
                              </label>
                            )}
                          </div>
                          <div className="sw-fgrid">
                            <label className="sw-field">
                              <span>{T('tm.mode')}</span>
                              <select
                                value={m.kind === 'verifier' ? 'readonly' : m.mode}
                                disabled={m.kind === 'verifier'}
                                onChange={(e) => updateDraftMember(d.id, idx, { mode: e.target.value })}
                              >
                                <option value="readonly">{T('mode.readonly')}</option>
                                <option value="write">{T('mode.write')}</option>
                                <option value="auto">{T('mode.auto')}</option>
                              </select>
                            </label>
                            <label className="sw-field">
                              <span>{T('tm.globs')}</span>
                              <input
                                value={m.writeGlobs}
                                disabled={m.mode !== 'write' || m.kind === 'verifier'}
                                placeholder="src/**, tests/**"
                                onChange={(e) => updateDraftMember(d.id, idx, { writeGlobs: e.target.value })}
                              />
                            </label>
                            <label className="sw-field">
                              <span>{T('tm.provider')}</span>
                              <input
                                value={m.provider}
                                onChange={(e) => updateDraftMember(d.id, idx, { provider: e.target.value })}
                              />
                            </label>
                            <label className="sw-field">
                              <span>{T('tm.model')}</span>
                              <input
                                value={m.model}
                                onChange={(e) => updateDraftMember(d.id, idx, { model: e.target.value })}
                              />
                            </label>
                            <label className="sw-field">
                              <span>{T('tm.lifecycle')}</span>
                              <select
                                value={m.lifecycle}
                                onChange={(e) => updateDraftMember(d.id, idx, { lifecycle: e.target.value })}
                              >
                                <option value="ephemeral">{T('mb.temp')}</option>
                                <option value="resident">{T('mb.resident')}</option>
                              </select>
                            </label>
                          </div>
                        </div>
                      ))}
                    {ed.kind === 'worktree_merge' && (
                      <div className="sw-fgrid">
                        <label className="sw-field">
                          <span>{T('ov.field.strategy')}</span>
                          <select
                            value={ed.strategy}
                            onChange={(e) => updateDraftField(d.id, { strategy: e.target.value })}
                          >
                            <option value="merge">merge</option>
                            <option value="squash">squash</option>
                          </select>
                        </label>
                        <label className="sw-field">
                          <span>{T('ov.field.msg')}</span>
                          <input
                            value={ed.commitMessage}
                            onChange={(e) => updateDraftField(d.id, { commitMessage: e.target.value })}
                          />
                        </label>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}

      <div className="sw-h" style={{ marginTop: 0 }}>
        {T('ov.goal')}
      </div>
      <div className="sw-card sw-goal" data-sw="goal">
        {goal ? (
          <div>
            <h2>{goal.title}</h2>
            {goal.text && goal.text !== goal.title && <p>{goal.text}</p>}
          </div>
        ) : (
          <p className="sw-sub">{T('ov.nogoal')}</p>
        )}
      </div>

      {work.length > 0 && (
        <div
          className="sw-card"
          style={{ marginTop: 8, cursor: 'pointer' }}
          onClick={() => setTasksOpen(!tasksOpen)}
          data-sw="done-row"
        >
          <div className="sw-row">
            <span className={`sw-chev${tasksOpen ? ' open' : ''}`}>▸</span>
            <b>{T('ov.tasksdone', { a: doneWork.length, b: work.length })}</b>
            <span className="sw-bar">
              <b style={{ width: `${work.length ? (100 * doneWork.length) / work.length : 0}%` }} />
            </span>
          </div>
          {tasksOpen && (
            <div style={{ marginTop: 8 }}>
              {work.map((t: any) => {
                const p = rp.prog.get(t.id)
                const done = p.k >= p.n
                return (
                  <div key={t.id} className="sw-row sw-sub" style={{ padding: '2px 0' }}>
                    <span className={`sw-dot ${done ? 'ok' : dotOf(t.task.status)}`} />
                    {t.title} · {people.get(t.members[0])?.name || ''}
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}

      <div className="sw-h">{T('ov.threads', { n: shown.length })}</div>
      {shown.length === 0 && <div className="sw-empty">{filter ? T('ov.nothreads.member') : T('ov.nothreads')}</div>}
      {(allThreads || shown.length <= 4 ? shown : shown.slice(0, 3)).map((t: any) => {
        const p = rp.prog.get(t.id) || { k: 0, n: 1 }
        const done = p.k >= p.n && !rp.st.get(t.id).fail
        const open = Boolean(openThreads[t.id])
        const st = rp.st.get(t.id)
        const label = st.fail ? T('ov.notpassed') : done ? T('ov.done') : statusText(t.task.status)
        const owner = people.get(t.members[0])
        return (
          <div
            key={t.id}
            className={`sw-card sw-thread${open ? '' : ' compact'}`}
            data-thread={t.id}
            onClick={() => setOpenThreads({ ...openThreads, [t.id]: !open })}
          >
            <div className="sw-row">
              <span className={`sw-dot ${st.fail ? 'bad' : done ? 'ok' : dotOf(t.task.status)}`} />
              <b className="sw-grow">{t.title}</b>
              {t.task.stage && <span className="sw-tag">{t.task.stage}</span>}
              {t.task.worktree && (
                <span
                  className={`sw-tag ${t.task.worktree.status === 'merged' ? 'ok' : t.task.worktree.status === 'discarded' ? 'warn' : 'acc'}`}
                  data-wt-badge={t.task.id}
                >
                  {t.task.worktree.status === 'merged'
                    ? T('wt.merged')
                    : t.task.worktree.status === 'discarded'
                      ? T('wt.discarded')
                      : T('wt.active')}
                </span>
              )}
              <span className="sw-sub">{label}</span>
              <span className="sw-bar">
                <b style={{ width: `${(100 * p.k) / p.n}%` }} />
              </span>
              <span className="sw-sub">
                {p.k}/{p.n}
              </span>
              <span className={`sw-chev${open ? ' open' : ''}`}>▸</span>
            </div>
            {open && (
              <div className="sw-sub" style={{ marginTop: 3 }}>
                {t.desc}
              </div>
            )}
            {open && (
              <div style={{ marginTop: 8 }}>
                <div className="sw-row">
                  <Avatar person={owner} size="sm" />
                  <span>@{owner?.name || ''}</span>
                  {t.members.slice(1).map((k: string) => (
                    <span key={k} className="sw-sub">
                      · @{people.get(k)?.name || ''}
                    </span>
                  ))}
                  <span className="sw-grow" />
                  <button
                    type="button"
                    className="sw-btn go"
                    disabled={!t.session || t.session === state.sessionId}
                    onClick={(e) => {
                      e.stopPropagation()
                      go.open(t.session)
                    }}
                  >
                    {t.session === state.sessionId ? T('ov.current') : T('ov.open')}
                  </button>
                </div>
                {t.task.lastSummary && (
                  <div className="sw-sub" style={{ marginTop: 6 }}>
                    {t.task.lastSummary}
                  </div>
                )}
                {t.task.verification?.status && (
                  <div className="sw-sub">{VST[t.task.verification.status] || t.task.verification.status}</div>
                )}
                {t.task.blockedBy && t.task.blockedBy.length > 0 && (
                  <div className="sw-sub" data-blocked-by={t.task.id}>
                    {T('dag.waiting', { x: t.task.blockedBy.join(', ') })}
                  </div>
                )}
                {t.task.depFailure && (
                  <div className="sw-warn" style={{ marginTop: 4 }}>
                    {T('dag.failed', {
                      x: `${t.task.depFailure.taskId} (${t.task.depFailure.reason || t.task.depFailure.status})`,
                    })}
                  </div>
                )}
                {t.task.handoffs && t.task.handoffs.length > 0 && (
                  <div className="sw-wt" data-handoffs={t.task.id} onClick={(e) => e.stopPropagation()}>
                    <div className="sw-sub" style={{ fontWeight: 600, marginBottom: 4 }}>
                      {T('dag.handoff')} ({t.task.handoffs.length})
                    </div>
                    {t.task.handoffs.map((hf: any) => (
                      <div key={hf.taskId} className="sw-sub" style={{ marginBottom: 3 }}>
                        <b>{hf.stepKey || hf.taskId}</b>
                        {hf.role ? ` @${hf.role}` : ''}
                        {hf.summary ? ` — ${clip(hf.summary, 120)}` : ''}
                        {hf.changedFiles && hf.changedFiles.length > 0
                          ? ` [${hf.changedFiles.slice(0, 5).join(', ')}]`
                          : ''}
                      </div>
                    ))}
                  </div>
                )}
                {(() => {
                  const tk = t.task
                  if (
                    tk.kind === 'verify' ||
                    tk.status !== 'succeeded' ||
                    ['verifying', 'fixing', 'passed'].includes(tk.verification?.status)
                  ) {
                    return null
                  }
                  const team = state.teams.find((x: any) => x.id === tk.teamId)
                  const cands = (tk.verification?.candidates || []).length
                    ? tk.verification.candidates.map((c: any) => ({ teamId: c.teamId, role: c.role, kind: c.kind }))
                    : (team?.members || [])
                        .filter((m: any) => m.mode === 'readonly' && m.role !== tk.role)
                        .map((m: any) => ({ teamId: team.id, role: m.role, kind: m.kind }))
                  if (!cands.length) return null
                  const pick = cands.find((c: any) => c.kind === 'verifier') || cands[0]
                  return (
                    <div className="sw-row" style={{ marginTop: 6 }}>
                      <span className="sw-sub">{T('ov.unverified')}</span>
                      <button
                        type="button"
                        className="sw-btn go"
                        data-verify={tk.id}
                        onClick={(e) => {
                          e.stopPropagation()
                          go.verify(tk.id, pick.teamId, pick.role)
                        }}
                      >
                        {T('ov.verifyby', { role: pick.role })}
                      </button>
                    </div>
                  )
                })()}
                {t.task.worktree &&
                  (() => {
                    const tk = t.task
                    const wt = tk.worktree
                    const diffOpen = Boolean(wtOpen[tk.id])
                    const info = wtData[tk.id]
                    const busy = Boolean(wtBusy[tk.id])
                    const patchRes = wtPatchRes[tk.id]
                    return (
                      <div className="sw-wt" data-wt-panel={tk.id} onClick={(e) => e.stopPropagation()}>
                        <div className="sw-wt-bar">
                          <span className="sw-wt-br">{wt.branch}</span>
                          <span
                            className={`sw-tag ${wt.status === 'merged' ? 'ok' : wt.status === 'discarded' ? 'warn' : 'acc'}`}
                          >
                            {wt.status === 'merged'
                              ? T('wt.merged')
                              : wt.status === 'discarded'
                                ? T('wt.discarded')
                                : T('wt.active')}
                          </span>
                          {wt.mergeCommit && <span className="sw-sub">{String(wt.mergeCommit).slice(0, 8)}</span>}
                          {wt.status === 'active' && [
                            <button
                              key="diff"
                              type="button"
                              className="sw-btn"
                              data-wt-diff={tk.id}
                              disabled={busy}
                              onClick={() => toggleWtDiff(tk.id)}
                            >
                              {diffOpen ? T('wt.hidediff') : T('wt.diff')}
                            </button>,
                            <button
                              key="merge"
                              type="button"
                              className="sw-btn go"
                              data-wt-merge={tk.id}
                              disabled={busy}
                              onClick={async () => {
                                setWtBusy((p) => ({ ...p, [tk.id]: true }))
                                await go.wtMerge(tk.id, 'merge')
                                setWtBusy((p) => ({ ...p, [tk.id]: false }))
                              }}
                            >
                              {T('wt.merge')}
                            </button>,
                            <button
                              key="squash"
                              type="button"
                              className="sw-btn"
                              data-wt-squash={tk.id}
                              disabled={busy}
                              onClick={async () => {
                                setWtBusy((p) => ({ ...p, [tk.id]: true }))
                                await go.wtMerge(tk.id, 'squash')
                                setWtBusy((p) => ({ ...p, [tk.id]: false }))
                              }}
                            >
                              {T('wt.squash')}
                            </button>,
                            <button
                              key="patch"
                              type="button"
                              className="sw-btn"
                              data-wt-patch={tk.id}
                              disabled={busy}
                              onClick={async () => {
                                setWtBusy((p) => ({ ...p, [tk.id]: true }))
                                const r = await go.wtPatch(tk.id)
                                if (r?.ok) setWtPatchRes((p) => ({ ...p, [tk.id]: r }))
                                setWtBusy((p) => ({ ...p, [tk.id]: false }))
                              }}
                            >
                              {T('wt.patch')}
                            </button>,
                            <button
                              key="discard"
                              type="button"
                              className="sw-btn rej"
                              data-wt-discard={tk.id}
                              disabled={busy}
                              onClick={async () => {
                                setWtBusy((p) => ({ ...p, [tk.id]: true }))
                                await go.wtDiscard(tk.id)
                                setWtBusy((p) => ({ ...p, [tk.id]: false }))
                              }}
                            >
                              {T('wt.discard')}
                            </button>,
                          ]}
                        </div>
                        {diffOpen && (
                          <div style={{ marginTop: 6 }} data-wt-diff-box={tk.id}>
                            {busy ? (
                              <div className="sw-sub">{T('wt.loading')}</div>
                            ) : info && info.ok === false ? (
                              <div className="sw-warn">{T('wt.err', { e: info.error || '' })}</div>
                            ) : info ? (
                              <div>
                                <div className="sw-row" style={{ gap: 6, flexWrap: 'wrap' }}>
                                  {info.mainDirty && <span className="sw-tag warn">{T('wt.maindirty')}</span>}
                                  {info.conflicts && info.conflicts.length > 0 ? (
                                    <span className="sw-tag bad">
                                      {T('wt.conflict', { x: info.conflicts.slice(0, 6).join(', ') })}
                                    </span>
                                  ) : info.hasChanges ? (
                                    <span className="sw-tag ok">
                                      {T('wt.mergeable', { n: (info.files || []).length })}
                                    </span>
                                  ) : (
                                    <span className="sw-sub">{T('wt.nodiff')}</span>
                                  )}
                                </div>
                                {info.diff && (
                                  <pre className="sw-diff">
                                    {String(info.diff)
                                      .split('\n')
                                      .map((ln: string, idx: number) => {
                                        const cls =
                                          ln.startsWith('+++') || ln.startsWith('---') || ln.startsWith('diff --git')
                                            ? 'hdr'
                                            : ln.startsWith('@@')
                                              ? 'hunk'
                                              : ln.startsWith('+')
                                                ? 'add'
                                                : ln.startsWith('-')
                                                  ? 'del'
                                                  : ''
                                        return (
                                          <span key={idx} className={`dl${cls ? ` ${cls}` : ''}`}>
                                            {ln || ' '}
                                          </span>
                                        )
                                      })}
                                  </pre>
                                )}
                                {info.diffTruncated && <div className="sw-sub">{T('wt.truncated')}</div>}
                              </div>
                            ) : null}
                          </div>
                        )}
                        {patchRes?.ok && (
                          <div className="sw-patch-box" data-wt-patch-box={tk.id}>
                            <div>{T('wt.patchok', { p: patchRes.patchFile })}</div>
                            {patchRes.applyCommand && <code>{patchRes.applyCommand}</code>}
                          </div>
                        )}
                      </div>
                    )
                  })()}
              </div>
            )}
          </div>
        )
      })}
      {shown.length > 4 && (
        <button
          type="button"
          className="sw-btn"
          data-sw="threads-toggle"
          style={{ marginBottom: 2 }}
          onClick={() => setAllThreads(!allThreads)}
        >
          {allThreads ? T('less') : T('ov.showall', { n: shown.length })}
        </button>
      )}

      <div className="sw-h">{T('ov.team')}</div>
      <div className="sw-card" data-sw="dispatcher-card">
        <div className="sw-row" style={{ alignItems: 'flex-start' }}>
          <Avatar
            person={disp}
            size="lg"
            busy={running}
            onClick={disp.session ? () => go.open(disp.session) : undefined}
          />
          <div className="sw-grow">
            <div className="sw-row">
              <b style={{ fontSize: 15 }}>@{T('dispatcher')}</b>
              <span className={`sw-dot ${running ? 'run' : 'ok'}`} />
              <span className="sw-sub">{running ? T('ov.dispatching') : T('ov.standby')}</span>
              {disp.model && <span className="sw-tag">{disp.model}</span>}
            </div>
            <div className="sw-sub" style={{ marginTop: 4 }}>
              {lastDisp ? `#${lastDisp.n} · ${clip(lastDisp.text.replace(/[*`]/g, ''), 160)}` : T('ov.silent')}
            </div>
          </div>
        </div>
        <div className="sw-chips">
          <button
            type="button"
            className={`sw-chip${!filter ? ' on' : ''}`}
            style={{ paddingLeft: 10 }}
            onClick={() => setFilter('')}
          >
            {T('ov.all')}
          </button>
          {members.map((m: any) => (
            <button
              key={m.key}
              type="button"
              data-chip={m.name}
              className={`sw-chip${filter === m.key ? ' on' : ''}`}
              onClick={() => setFilter(filter === m.key ? '' : m.key)}
            >
              <Avatar person={m} busy={m.running > 0} />@{m.name}
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}
