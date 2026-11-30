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
              if (d.notes && d.notes.length) details.push({ line: clip(d.notes.join(' · '), 180) })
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
            return (
              <div
                key={d.id}
                className="sw-row"
                data-draft={d.id}
                data-draft-kind={kind}
                style={{ marginBottom: 8, alignItems: 'flex-start' }}
              >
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
                <button
                  type="button"
                  className={confirmCls}
                  data-confirm-draft={d.id}
                  onClick={() => go.draft(d.id, true)}
                >
                  {confirmLabel}
                </button>
                <button type="button" className="sw-btn rej" onClick={() => go.draft(d.id, false)}>
                  {T('ov.discard')}
                </button>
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
