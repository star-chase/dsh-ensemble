/**
 * Board tab: searchable, tag/sender/recipient filterable activity feed with auto-follow scroll.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { h } from '../h.js'
import { srvText, T, TAG_COLOR, tagLabel } from '../i18n.js'
import { hhmmss } from '../model.js'
import { Avatar, Md } from './Shared.js'

export function Board({ model, go }: { model: any; state?: any; go: any }) {
  const { posts, people, counts } = model
  const [qs, setQs] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [follow, setFollow] = useState(true)
  const [pop, setPop] = useState(false)
  const [tags, setTags] = useState<Record<string, boolean>>({})
  const endRef = useRef<HTMLDivElement | null>(null)
  const allTags = useMemo(() => [...new Set(posts.map((p: any) => p.tag).filter(Boolean))] as string[], [posts])
  const off = (t: string) => tags[t] === false
  const view = posts.filter(
    (p: any) =>
      (!from || p.from === from) &&
      (!to || p.to.includes(to)) &&
      !off(p.tag || '') &&
      (!qs || `${p.text} ${p.tag} ${people.get(p.from)?.name || ''}`.toLowerCase().includes(qs.toLowerCase())),
  )

  useEffect(() => {
    if (follow && endRef.current && endRef.current.scrollIntoView) endRef.current.scrollIntoView({ block: 'end' })
  }, [posts.length, follow])

  const sessionOf = (p: any) => {
    const t = p.taskId && model.byId.get(p.taskId)
    return p.from === 'dispatcher' || p.from === 'user'
      ? people.get('dispatcher').session
      : t?.workerSessionId || people.get(p.from)?.session
  }
  const keys = [...new Set(posts.flatMap((p: any) => [p.from, ...p.to]))] as string[]
  const sel = (val: string, set: (v: string) => void, label: string) => (
    <select value={val} onChange={(e) => set(e.target.value)} aria-label={label}>
      <option value="">{label}</option>
      {keys.map((k) => (
        <option key={k} value={k}>
          @{people.get(k)?.name || k}
        </option>
      ))}
    </select>
  )

  return (
    <div>
      <div className="sw-tools">
        <input type="search" placeholder={T('bd.search')} value={qs} onChange={(e) => setQs(e.target.value)} />
        <span style={{ position: 'relative' }}>
          <button
            type="button"
            className={`sw-btn${Object.values(tags).some((v) => v === false) ? ' on' : ''}`}
            onClick={() => setPop(!pop)}
          >
            {T('bd.filter')}
          </button>
          {pop && (
            <div className="sw-pop">
              {allTags.length === 0 ? (
                <span className="sw-sub">{T('bd.notags')}</span>
              ) : (
                allTags.map((t) => (
                  <label key={t}>
                    <input type="checkbox" checked={!off(t)} onChange={() => setTags({ ...tags, [t]: off(t) })} />[
                    {tagLabel(t)}]
                  </label>
                ))
              )}
            </div>
          )}
        </span>
        {sel(from, setFrom, T('bd.anysender'))}
        {sel(to, setTo, T('bd.anyrecipient'))}
        <button
          type="button"
          className={`sw-btn${follow ? ' on' : ''}`}
          onClick={() => setFollow(!follow)}
          aria-pressed={follow}
        >
          {(follow ? '● ' : '○ ') + T('bd.follow')}
        </button>
      </div>

      <div className="sw-chips" style={{ marginTop: 0, marginBottom: 6 }}>
        {[...counts.entries()].map(([k, c]: [string, number]) => (
          <button
            key={k}
            type="button"
            className={`sw-chip${from === k ? ' on' : ''}`}
            onClick={() => setFrom(from === k ? '' : k)}
          >
            <Avatar person={people.get(k)} />@{people.get(k)?.name || k} <span className="c">{c}</span>
          </button>
        ))}
      </div>

      {view.length === 0 && <div className="sw-empty">{posts.length ? T('bd.nomatch') : T('bd.empty')}</div>}
      {view.map((p: any) => {
        const sid = sessionOf(p)
        const who = people.get(p.from)
        return (
          <div key={p.n} className="sw-post" data-post={p.n}>
            <Avatar person={who} onClick={sid ? () => go.open(sid) : undefined} />
            <div className="sw-grow">
              <div className="hd">
                <span className="who">@{who?.name || p.from}</span>
                <span className="meta">→ {p.to.map((k: string) => `@${people.get(k)?.name || k}`).join(', ')}</span>
                <span className="meta">
                  #{p.n} · {hhmmss(p.at)}
                </span>
                {p.tag && <span className={`sw-tag ${TAG_COLOR[p.tag] || ''}`}>[{tagLabel(p.tag)}]</span>}
              </div>
              <Md text={srvText(p.text)} />
            </div>
          </div>
        )
      })}
      <div ref={endRef} />
    </div>
  )
}
