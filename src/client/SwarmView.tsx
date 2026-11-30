/**
 * Root SwarmView shell: responsive width observer (tab vs right sidebar),
 * sticky header, sub-tab navigation, and board action handlers.
 */
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Board } from './components/Board.js'
import { Members } from './components/Members.js'
import { Overview } from './components/Overview.js'
import { CompactCtx } from './components/Shared.js'
import { Graph } from './components/Stage.js'
import { h } from './h.js'
import { T, useLang } from './i18n.js'
import { derive, replay } from './model.js'
import { B, q, useSwarm } from './store.js'
import styles from './styles.css'

const NARROW_PX = 520
const COMPACT_PX = 720

export function ensureStyle() {
  if (typeof document === 'undefined' || document.querySelector('style[data-plugin-css="dsh-ensemble"]')) return
  const tag = document.createElement('style')
  tag.setAttribute('data-plugin-css', 'dsh-ensemble')
  tag.textContent = styles
  document.head.appendChild(tag)
}

export function SwarmView({
  sessionId,
  openSession,
  host,
}: {
  sessionId: string
  openSession: (id: string) => void
  host: 'tab' | 'sidebar'
}) {
  ensureStyle()
  useLang()
  const rootRef = useRef<HTMLDivElement | null>(null)
  const [width, setWidth] = useState(0)

  useLayoutEffect(() => {
    const el = rootRef.current
    if (!el) return undefined
    setWidth(el.getBoundingClientRect().width)
    if (typeof ResizeObserver === 'undefined') return undefined
    const ro = new ResizeObserver(([en]) => {
      const w = Math.round(en.contentRect.width)
      setWidth((o) => (Math.abs(o - w) >= 2 ? w : o))
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const { state, refresh } = useSwarm(sessionId)
  const [tab, setTab] = useState<'overview' | 'board' | 'members' | 'graph'>('overview')
  const [filter, setFilter] = useState('')
  const [cursor, setCursor] = useState(0)
  const [live, setLive] = useState(true)
  const [note, setNote] = useState('')

  const go = useMemo(
    () => ({
      open: (sid?: string | null) => {
        if (!sid) return
        try {
          openSession(sid)
        } catch (e: any) {
          setNote(T('err.open', { e: String((e && e.message) || e) }))
        }
      },
      draft: async (id: string, ok: boolean) => {
        // User-only: confirmDraft/rejectDraft refuse any request that carries an actor
        // (query, header, or body). The DSH owner cookie already authenticates the user.
        const r = await fetch(`${B}/api/requests/${encodeURIComponent(id)}/${ok ? 'confirm' : 'reject'}`, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(ok ? { team: {} } : {}),
        })
          .then((x) => x.json())
          .catch(() => ({}))
        if (!r.ok) setNote(T(ok ? 'err.confirm' : 'err.op', { e: r.error || '' }))
        refresh()
      },
      verify: async (taskId: string, teamId: string, role: string) => {
        const actor = state.actor || ''
        const r = await fetch(`${B}/api/tasks/${encodeURIComponent(taskId)}/verify${q(actor)}`, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ team: teamId, role, actor }),
        })
          .then((x) => x.json())
          .catch(() => ({}))
        setNote(r.ok ? T('ok.verify', { role }) : T('err.verify', { e: r.error || '' }))
        refresh()
      },
      decide: async (id: string, allow: boolean) => {
        const actor = state.actor || ''
        await fetch(`${B}/api/approvals/${id}/${allow ? 'approve' : 'reject'}${q(actor)}`, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ actor }),
        })
        refresh()
      },
    }),
    [openSession, state.actor, refresh],
  )

  const narrow = width > 0 && width < NARROW_PX
  const compact = width > 0 && width < COMPACT_PX
  const shell = (kids: any, top: any) => (
    <CompactCtx.Provider value={compact}>
      <div
        ref={rootRef}
        className={`sw-root${narrow ? ' sw-narrow' : ''}${compact ? ' sw-compact' : ''}${host === 'sidebar' ? ' sw-host-side' : ''}`}
        data-ensemble-view={host === 'sidebar' ? 'sidebar' : 'session'}
        data-width={Math.round(width)}
      >
        {top}
        <div className="sw-body">{kids}</div>
      </div>
    </CompactCtx.Provider>
  )

  const titleBar = (
    teamTitle: string,
    liveOn: boolean,
    counts?: { posts: number; members: number },
    autoMode?: string,
  ) => (
    <div className="sw-top">
      <div className="sw-title">
        <h1>{teamTitle || T('tab.title')}</h1>
        <span className={`sw-live${liveOn ? '' : ' idle'}`} data-sw="live">
          <i />
          {liveOn ? T('live.on') : T('live.idle')}
        </span>
        {autoMode && (
          <span
            className={`sw-automode${autoMode === 'dispatcher' ? ' dispatcher' : ''}`}
            data-sw="auto-mode"
            data-mode={autoMode}
            title={T(autoMode === 'dispatcher' ? 'auto.dispatcher.tip' : 'auto.tip')}
          >
            {T(autoMode === 'dispatcher' ? 'auto.dispatcher' : 'auto.on')}
          </span>
        )}
      </div>
      <div className="sw-tabs" role="tablist">
        {(
          [
            ['overview', T('tab.overview'), undefined],
            ['board', T('tab.board'), counts && counts.posts],
            ['members', T('tab.members'), counts && counts.members],
            ['graph', T('tab.graph'), undefined],
          ] as Array<['overview' | 'board' | 'members' | 'graph', string, number | undefined]>
        ).map(([id, label, n]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            data-sw-tab={id}
            className="sw-tab"
            onClick={() => setTab(id)}
          >
            {label}
            {n != null && <span className="n">{n}</span>}
          </button>
        ))}
      </div>
    </div>
  )

  if (state.phase === 'loading') return shell(<p className="sw-sub">{T('loading')}</p>, titleBar('', false))
  if (state.phase === 'unauth') return shell(<p className="sw-warn">{T('unauth')}</p>, titleBar('', false))
  if (state.phase === 'error') {
    return shell(<p className="sw-warn">{T('err.read', { m: state.message })}</p>, titleBar('', false))
  }
  if (state.phase === 'none') {
    return shell(
      [
        <p key={1} className="sw-sub">
          {T('none.1')}
        </p>,
        <p key={2} className="sw-sub">
          {T('none.2')}
        </p>,
      ],
      titleBar('', false),
    )
  }

  const model = derive(state)
  const liveOn = (state.tasks || []).some((t: any) => ['running', 'queued', 'verifying'].includes(t.status))
  const teamTitle = (state.teams || []).map((t: any) => t.name || t.id).join(' · ')
  const overviewReplay = replay(model, model.posts.length)
  const body =
    tab === 'overview' ? (
      <Overview model={model} state={state} go={go} filter={filter} setFilter={setFilter} live={overviewReplay} />
    ) : tab === 'board' ? (
      <Board model={model} state={state} go={go} />
    ) : tab === 'members' ? (
      <Members model={model} state={state} go={go} />
    ) : (
      <Graph model={model} state={state} go={go} cursor={cursor} setCursor={setCursor} live={live} setLive={setLive} />
    )

  return shell(
    [
      note && (
        <p key="n" className="sw-warn">
          {note}
        </p>
      ),
      <div key="b">{body}</div>,
    ],
    titleBar(
      teamTitle,
      liveOn,
      { posts: model.posts.length, members: model.members.length + 1 },
      state.sb && (state.sb.approvalMode === 'auto' || state.sb.approvalMode === 'dispatcher')
        ? state.sb.approvalMode
        : '',
    ),
  )
}
