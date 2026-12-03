/**
 * Root SwarmView shell: responsive width observer (tab vs right sidebar),
 * sticky header, sub-tab navigation, and board action handlers.
 */
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { AuditPanel } from './components/AuditPanel.js'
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
  const [tab, setTab] = useState<'overview' | 'board' | 'members' | 'graph' | 'audit'>('overview')
  const [filter, setFilter] = useState('')
  const [cursor, setCursor] = useState(0)
  const [live, setLive] = useState(true)
  const [note, setNote] = useState('')
  const [launchGoal, setLaunchGoal] = useState('')
  const [launching, setLaunching] = useState(false)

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
      wtInspect: async (taskId: string) =>
        fetch(`${B}/api/tasks/${encodeURIComponent(taskId)}/worktree?diff=1`, {
          credentials: 'same-origin',
        })
          .then((x) => x.json())
          .catch((e) => ({ ok: false, error: String(e) })),
      wtMerge: async (taskId: string, strategy: 'merge' | 'squash' = 'merge') => {
        const r = await fetch(`${B}/api/tasks/${encodeURIComponent(taskId)}/worktree/merge`, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ strategy }),
        })
          .then((x) => x.json())
          .catch((e) => ({ ok: false, error: String(e) }))
        setNote(
          r.ok
            ? T('wt.mergeok', { c: String(r.mergeCommit || '').slice(0, 8) || 'HEAD' })
            : T('wt.err', { e: r.error || '' }),
        )
        refresh()
        return r
      },
      wtPatch: async (taskId: string) => {
        const r = await fetch(`${B}/api/tasks/${encodeURIComponent(taskId)}/worktree/patch`, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({}),
        })
          .then((x) => x.json())
          .catch((e) => ({ ok: false, error: String(e) }))
        setNote(r.ok ? T('wt.patchok', { p: r.patchFile || '' }) : T('wt.err', { e: r.error || '' }))
        refresh()
        return r
      },
      wtDiscard: async (taskId: string) => {
        const r = await fetch(`${B}/api/tasks/${encodeURIComponent(taskId)}/worktree/discard`, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({}),
        })
          .then((x) => x.json())
          .catch((e) => ({ ok: false, error: String(e) }))
        setNote(r.ok ? T('wt.discardok') : T('wt.err', { e: r.error || '' }))
        refresh()
        return r
      },
      confirmDraftWithEdits: async (id: string, edits: Record<string, any>) => {
        // User-only confirm with custom edits (no actor sent; DSH owner cookie authenticates the user).
        const r = await fetch(`${B}/api/requests/${encodeURIComponent(id)}/confirm`, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ team: edits, edits }),
        })
          .then((x) => x.json())
          .catch((e) => ({ ok: false, error: String(e) }))
        if (!r.ok) setNote(T('err.confirm', { e: r.error || '' }))
        refresh()
        return r
      },
      createTeam: async (payload: Record<string, any>) => {
        const managedBy = state.actor || undefined
        const r = await fetch(`${B}/api/teams`, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ ...payload, ...(managedBy ? { managedBy } : {}) }),
        })
          .then((x) => x.json())
          .catch((e) => ({ ok: false, error: String(e) }))
        setNote(
          r.ok ? T('tm.created', { name: r.team?.name || payload.name || '' }) : T('tm.err', { e: r.error || '' }),
        )
        refresh()
        return r
      },
      updateTeam: async (teamId: string, patch: Record<string, any>) => {
        const r = await fetch(`${B}/api/teams/${encodeURIComponent(teamId)}`, {
          method: 'PATCH',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(patch),
        })
          .then((x) => x.json())
          .catch((e) => ({ ok: false, error: String(e) }))
        setNote(r.ok ? T('tm.saved') : T('tm.err', { e: r.error || '' }))
        refresh()
        return r
      },
      toggleTeamEnabled: async (teamId: string, enabled: boolean) => {
        const r = await fetch(`${B}/api/teams/${encodeURIComponent(teamId)}/disable`, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ enabled }),
        })
          .then((x) => x.json())
          .catch((e) => ({ ok: false, error: String(e) }))
        setNote(r.ok ? T('tm.saved') : T('tm.err', { e: r.error || '' }))
        refresh()
        return r
      },
      setApprovalMode: async (mode: 'ask' | 'dispatcher' | 'auto') => {
        const r = await fetch(`${B}/api/approval-mode`, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ actor: state.actor || '', mode }),
        })
          .then((x) => x.json())
          .catch((e) => ({ ok: false, error: String(e) }))
        setNote(r.ok ? T('au.mode.ok', { m: mode }) : T('err.op', { e: r.error || '' }))
        refresh()
        return r
      },
      setPermissionPrefs: async (silent: Record<string, boolean>) => {
        const r = await fetch(`${B}/api/permission-prefs`, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ silent }),
        })
          .then((x) => x.json())
          .catch((e) => ({ ok: false, error: String(e) }))
        setNote(r.ok ? T('au.prefs.saved') : T('err.op', { e: r.error || '' }))
        refresh()
        return r
      },
      loadOptions: async () =>
        fetch(`${B}/api/options?sessionId=${encodeURIComponent(sessionId)}`, {
          credentials: 'same-origin',
        })
          .then((x) => x.json())
          .catch(() => ({ ok: false, options: { workspaces: [], models: [] } })),
      startDispatcher: async (goal?: string) => {
        setLaunching(true)
        const r = await fetch(`${B}/api/session/start-dispatcher`, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ sessionId, goal: String(goal || '').trim() || undefined }),
        })
          .then((x) => x.json())
          .catch((e) => ({ ok: false, error: String(e) }))
        setLaunching(false)
        if (r.ok && r.sessionId) {
          setNote(T('launch.ok', { id: r.sessionId }))
          try {
            openSession(r.sessionId)
          } catch {
            /* ignore */
          }
        } else {
          setNote(T('launch.err', { e: r.error || '' }))
        }
        return r
      },
    }),
    [openSession, sessionId, state.actor, refresh],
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
    counts?: { posts: number; members: number; audit?: number },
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
            ['audit', T('tab.audit'), counts && counts.audit],
          ] as Array<['overview' | 'board' | 'members' | 'graph' | 'audit', string, number | undefined]>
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
        note && (
          <p key="n" className="sw-warn">
            {note}
          </p>
        ),
        <p key={1} className="sw-sub">
          {T('none.1')}
        </p>,
        <p key={2} className="sw-sub">
          {T('none.2')}
        </p>,
        <div key="launch" className="sw-launch" data-sw="launcher">
          <b>{T('launch.title')}</b>
          <input
            type="text"
            data-launch-goal="1"
            placeholder={T('launch.placeholder')}
            value={launchGoal}
            onChange={(e) => setLaunchGoal(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !launching) go.startDispatcher(launchGoal)
            }}
          />
          <div className="sw-row">
            <button
              type="button"
              className="sw-btn go"
              data-launch-dispatcher="1"
              disabled={launching}
              onClick={() => go.startDispatcher(launchGoal)}
            >
              {launching ? T('launch.busy') : T('launch.btn')}
            </button>
          </div>
          <div className="sw-sub">{T('launch.hint')}</div>
        </div>,
      ],
      titleBar('', false),
    )
  }

  const model = derive(state)
  const liveOn = (state.tasks || []).some((t: any) => ['running', 'queued', 'blocked', 'verifying'].includes(t.status))
  const teamTitle = (state.teams || []).map((t: any) => t.name || t.id).join(' · ')
  const overviewReplay = replay(model, model.posts.length)
  const body =
    tab === 'overview' ? (
      <Overview model={model} state={state} go={go} filter={filter} setFilter={setFilter} live={overviewReplay} />
    ) : tab === 'board' ? (
      <Board model={model} state={state} go={go} />
    ) : tab === 'members' ? (
      <Members model={model} state={state} go={go} />
    ) : tab === 'audit' ? (
      <AuditPanel state={state} go={go} />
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
      {
        posts: model.posts.length,
        members: model.members.length + 1,
        audit: (state.audit || []).length || undefined,
      },
      state.sb && (state.sb.approvalMode === 'auto' || state.sb.approvalMode === 'dispatcher')
        ? state.sb.approvalMode
        : '',
    ),
  )
}
