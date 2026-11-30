/**
 * Members tab: searchable roster of the dispatcher and team members with mode, load, and quick session jump.
 */
import { useState } from 'react'
import { h } from '../h.js'
import { MODE, T } from '../i18n.js'
import { clip } from '../model.js'
import { Avatar } from './Shared.js'

export function Members({ model, state, go }: { model: any; state: any; go: any }) {
  const { members, people, latestBy } = model
  const [qs, setQs] = useState('')
  const hit = (m: any) => !qs || `${m.name} ${m.role} ${m.model}`.toLowerCase().includes(qs.toLowerCase())
  const disp = people.get('dispatcher')
  const line = (k: string) => {
    const p = latestBy.get(k)
    return p ? `#${p.n} · ${clip(p.text.replace(/[*`]/g, ''), 140)}` : T('ov.silent')
  }
  const card = (m: any, extra?: any) => (
    <div
      key={m.key}
      className={`sw-card${model.hereKey === m.key ? ' here' : ''}`}
      style={{ marginBottom: 8 }}
      data-member={m.name}
    >
      <div className="sw-row" style={{ alignItems: 'flex-start' }}>
        <Avatar person={m} busy={(m.running || 0) > 0} onClick={m.session ? () => go.open(m.session) : undefined} />
        <div className="sw-grow">
          <div className="sw-row">
            <b>@{m.name}</b>
            {model.hereKey === m.key && <span className="sw-tag acc">{T('mb.here')}</span>}
            {m.verifier && <span className="sw-tag">{T('mb.verifier')}</span>}
            {m.model && <span className="sw-tag">{m.model}</span>}
            {extra}
          </div>
          <div className="sw-sub">{m.role}</div>
          {m.mode && (
            <div className="sw-sub">
              {(MODE[m.mode] || m.mode) +
                (m.writeGlobs && m.writeGlobs.length ? `(${m.writeGlobs.join(',')})` : '') +
                ' · ' +
                (m.lifecycle === 'resident' ? T('mb.resident') : T('mb.temp')) +
                ' · ' +
                T('mb.load', { r: m.running, q: m.queued })}
            </div>
          )}
          <div className="sw-sub" style={{ marginTop: 4 }}>
            {line(m.key)}
          </div>
        </div>
        <button
          type="button"
          className="sw-btn go"
          disabled={!m.session || m.session === state.sessionId}
          onClick={() => go.open(m.session)}
        >
          {m.session === state.sessionId ? T('ov.current') : T('mb.chat')}
        </button>
      </div>
    </div>
  )

  return (
    <div>
      <div className="sw-tools">
        <input type="search" placeholder={T('mb.search')} value={qs} onChange={(e) => setQs(e.target.value)} />
      </div>
      {hit(disp) &&
        card({ ...disp, role: T('mb.dispatcher', { role: disp.role }), running: 0, queued: 0, mode: null }, null)}
      <div className="sw-h">{T('mb.team', { n: members.filter(hit).length })}</div>
      {members.filter(hit).map((m: any) => card(m))}
    </div>
  )
}
