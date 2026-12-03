/**
 * Members & Teams management tab: searchable roster of dispatcher & team members,
 * plus full UI for creating teams, editing team settings (verify policy / worktree isolation),
 * and adding/editing/removing members (mode, writeGlobs, provider/model, lifecycle, cwd, verifier).
 */
import { useState } from 'react'
import { h } from '../h.js'
import { MODE, T } from '../i18n.js'
import { clip } from '../model.js'
import { Avatar } from './Shared.js'

function parseGlobs(raw: string): string[] | undefined {
  const list = String(raw || '')
    .split(/[,，\n]/)
    .map((s) => s.trim())
    .filter(Boolean)
  return list.length ? list : undefined
}

function emptyMemberDraft(role = '') {
  return {
    role,
    description: '',
    mode: 'write',
    writeGlobs: '',
    provider: '',
    model: '',
    lifecycle: 'ephemeral',
    cwd: '',
    kind: '',
  }
}

function toMemberPayload(d: any) {
  const verifier = d.kind === 'verifier'
  const mode = verifier ? 'readonly' : d.mode || 'write'
  return {
    role: String(d.role || '').trim(),
    description: String(d.description || '').trim() || undefined,
    mode,
    writeGlobs: mode === 'write' ? parseGlobs(d.writeGlobs) : undefined,
    provider: String(d.provider || '').trim() || undefined,
    model: String(d.model || '').trim() || undefined,
    lifecycle: d.lifecycle === 'resident' ? 'resident' : 'ephemeral',
    cwd: String(d.cwd || '').trim() || undefined,
    kind: verifier ? 'verifier' : undefined,
  }
}

export function Members({ model, state, go }: { model: any; state: any; go: any }) {
  const { members, people, latestBy } = model
  const [qs, setQs] = useState('')
  const [opts, setOpts] = useState<{ workspaces: any[]; models: any[] } | null>(null)
  const [creatingTeam, setCreatingTeam] = useState(false)
  const [newTeam, setNewTeam] = useState<any>({
    name: '',
    description: '',
    project: '',
    verifyPolicy: 'off',
    verifyMaxRounds: 2,
    worktreeIsolation: false,
    members: [emptyMemberDraft('fixer')],
  })
  const [editingTeam, setEditingTeam] = useState<Record<string, any>>({})
  const [addingMember, setAddingMember] = useState<Record<string, any>>({})
  const [editingMember, setEditingMember] = useState<Record<string, any>>({})
  const [busy, setBusy] = useState(false)

  const ensureOptions = async () => {
    if (opts) return opts
    const res = await go.loadOptions()
    const loaded = res?.options || { workspaces: [], models: [] }
    setOpts(loaded)
    return loaded
  }

  const openCreateTeam = async () => {
    const next = !creatingTeam
    setCreatingTeam(next)
    if (!next) return
    const loaded = await ensureOptions()
    if (!newTeam.project && loaded.workspaces?.[0]?.path) {
      setNewTeam((prev: any) => ({ ...prev, project: prev.project || loaded.workspaces[0].path }))
    }
  }

  const submitCreateTeam = async () => {
    const name = String(newTeam.name || '').trim()
    const cleanMembers = (newTeam.members || []).map(toMemberPayload).filter((m: any) => m.role)
    if (!name || !cleanMembers.length) return
    setBusy(true)
    const r = await go.createTeam({
      name,
      description: String(newTeam.description || '').trim() || undefined,
      project: String(newTeam.project || '').trim() || undefined,
      verify: { policy: newTeam.verifyPolicy || 'off', maxRounds: Number(newTeam.verifyMaxRounds) || 2 },
      worktreeIsolation: Boolean(newTeam.worktreeIsolation),
      members: cleanMembers,
    })
    setBusy(false)
    if (r?.ok) {
      setCreatingTeam(false)
      setNewTeam({
        name: '',
        description: '',
        project: opts?.workspaces?.[0]?.path || '',
        verifyPolicy: 'off',
        verifyMaxRounds: 2,
        worktreeIsolation: false,
        members: [emptyMemberDraft('fixer')],
      })
    }
  }

  const toggleEditTeam = (team: any) => {
    if (editingTeam[team.id]) {
      setEditingTeam((prev) => {
        const next = { ...prev }
        delete next[team.id]
        return next
      })
      return
    }
    setEditingTeam((prev) => ({
      ...prev,
      [team.id]: {
        name: team.name || team.id,
        description: team.description || '',
        verifyPolicy: team.verify?.policy || 'off',
        verifyMaxRounds: Number(team.verify?.maxRounds) || 2,
        worktreeIsolation: Boolean(team.worktreeIsolation),
      },
    }))
  }

  const saveEditTeam = async (team: any) => {
    const ed = editingTeam[team.id]
    if (!ed) return
    setBusy(true)
    const r = await go.updateTeam(team.id, {
      name: String(ed.name || '').trim() || team.name,
      description: String(ed.description || '').trim() || undefined,
      verify: { policy: ed.verifyPolicy || 'off', maxRounds: Number(ed.verifyMaxRounds) || 2 },
      worktreeIsolation: Boolean(ed.worktreeIsolation),
    })
    setBusy(false)
    if (r?.ok) toggleEditTeam(team)
  }

  const toggleAddMember = async (team: any) => {
    if (addingMember[team.id]) {
      setAddingMember((prev) => {
        const next = { ...prev }
        delete next[team.id]
        return next
      })
      return
    }
    await ensureOptions()
    setAddingMember((prev) => ({ ...prev, [team.id]: emptyMemberDraft('') }))
  }

  const saveAddMember = async (team: any) => {
    const d = addingMember[team.id]
    const payload = toMemberPayload(d)
    if (!payload.role) return
    setBusy(true)
    const r = await go.updateTeam(team.id, { members: [...(team.members || []), payload] })
    setBusy(false)
    if (r?.ok) toggleAddMember(team)
  }

  const toggleEditMember = async (team: any, rawMember: any) => {
    const key = `${team.id}/${rawMember.role}`
    if (editingMember[key]) {
      setEditingMember((prev) => {
        const next = { ...prev }
        delete next[key]
        return next
      })
      return
    }
    await ensureOptions()
    setEditingMember((prev) => ({
      ...prev,
      [key]: {
        role: rawMember.role,
        description: rawMember.description || '',
        mode: rawMember.mode || 'write',
        writeGlobs: Array.isArray(rawMember.writeGlobs) ? rawMember.writeGlobs.join(', ') : '',
        provider: rawMember.provider || '',
        model: rawMember.model || '',
        lifecycle: rawMember.lifecycle || 'ephemeral',
        cwd: rawMember.cwd || '',
        kind: rawMember.kind || '',
      },
    }))
  }

  const saveEditMember = async (team: any, role: string) => {
    const key = `${team.id}/${role}`
    const ed = editingMember[key]
    if (!ed) return
    const updated = toMemberPayload(ed)
    const nextMembers = (team.members || []).map((x: any) => (x.role === role ? { ...x, ...updated, role } : x))
    setBusy(true)
    const r = await go.updateTeam(team.id, { members: nextMembers })
    setBusy(false)
    if (r?.ok) {
      setEditingMember((prev) => {
        const next = { ...prev }
        delete next[key]
        return next
      })
    }
  }

  const removeMember = async (team: any, role: string) => {
    const nextMembers = (team.members || []).filter((x: any) => x.role !== role)
    setBusy(true)
    await go.updateTeam(team.id, { members: nextMembers })
    setBusy(false)
  }

  const hit = (m: any) => !qs || `${m.name} ${m.role} ${m.model}`.toLowerCase().includes(qs.toLowerCase())
  const disp = people.get('dispatcher')
  const line = (k: string) => {
    const p = latestBy.get(k)
    return p ? `#${p.n} · ${clip(p.text.replace(/[*`]/g, ''), 140)}` : T('ov.silent')
  }

  const renderMemberFields = (
    draft: any,
    onChange: (patch: Record<string, any>) => void,
    { editableRole = false }: { editableRole?: boolean } = {},
  ) => (
    <div className="sw-fgrid">
      {editableRole && (
        <label className="sw-field">
          <span>{T('tm.role')}</span>
          <input value={draft.role} placeholder="fixer" onChange={(e) => onChange({ role: e.target.value })} />
        </label>
      )}
      <label className="sw-field">
        <span>{T('tm.mode')}</span>
        <select
          value={draft.kind === 'verifier' ? 'readonly' : draft.mode}
          disabled={draft.kind === 'verifier'}
          onChange={(e) => onChange({ mode: e.target.value })}
        >
          <option value="readonly">{T('mode.readonly')}</option>
          <option value="write">{T('mode.write')}</option>
          <option value="auto">{T('mode.auto')}</option>
        </select>
      </label>
      <label className="sw-field">
        <span>{T('tm.globs')}</span>
        <input
          value={draft.writeGlobs}
          disabled={draft.mode !== 'write' || draft.kind === 'verifier'}
          placeholder="src/**, tests/**"
          onChange={(e) => onChange({ writeGlobs: e.target.value })}
        />
      </label>
      <label className="sw-field">
        <span>{T('tm.provider')}</span>
        <input value={draft.provider} onChange={(e) => onChange({ provider: e.target.value })} />
      </label>
      <label className="sw-field">
        <span>{T('tm.model')}</span>
        <input list="sw-model-opts" value={draft.model} onChange={(e) => onChange({ model: e.target.value })} />
      </label>
      <label className="sw-field">
        <span>{T('tm.lifecycle')}</span>
        <select value={draft.lifecycle} onChange={(e) => onChange({ lifecycle: e.target.value })}>
          <option value="ephemeral">{T('mb.temp')}</option>
          <option value="resident">{T('mb.resident')}</option>
        </select>
      </label>
      <label className="sw-field">
        <span>{T('tm.cwd')}</span>
        <input value={draft.cwd} onChange={(e) => onChange({ cwd: e.target.value })} />
      </label>
      <label className="sw-field">
        <span>{T('ov.field.desc')}</span>
        <input value={draft.description} onChange={(e) => onChange({ description: e.target.value })} />
      </label>
      <label className="sw-check" style={{ alignSelf: 'end', paddingBottom: 4 }}>
        <input
          type="checkbox"
          checked={draft.kind === 'verifier'}
          onChange={(e) =>
            onChange({
              kind: e.target.checked ? 'verifier' : '',
              ...(e.target.checked ? { mode: 'readonly' } : {}),
            })
          }
        />
        <span>{T('tm.verifier')}</span>
      </label>
    </div>
  )

  const card = (m: any, teamObj?: any, rawMember?: any) => {
    const editKey = teamObj && rawMember ? `${teamObj.id}/${rawMember.role}` : ''
    const ed = editKey ? editingMember[editKey] : null
    return (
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
          {teamObj &&
            rawMember && [
              <button
                key="edit"
                type="button"
                className="sw-btn"
                data-member-edit={editKey}
                onClick={() => toggleEditMember(teamObj, rawMember)}
              >
                {ed ? T('tm.cancel') : T('tm.editmember')}
              </button>,
              <button
                key="rm"
                type="button"
                className="sw-btn rej"
                data-member-remove={editKey}
                disabled={busy}
                onClick={() => removeMember(teamObj, rawMember.role)}
              >
                {T('tm.removemember')}
              </button>,
            ]}
          <button
            type="button"
            className="sw-btn go"
            disabled={!m.session || m.session === state.sessionId}
            onClick={() => go.open(m.session)}
          >
            {m.session === state.sessionId ? T('ov.current') : T('mb.chat')}
          </button>
        </div>
        {ed && (
          <div className="sw-form" data-member-editor={editKey}>
            {renderMemberFields(ed, (patch) =>
              setEditingMember((prev) => ({ ...prev, [editKey]: { ...prev[editKey], ...patch } })),
            )}
            <div className="sw-row">
              <button
                type="button"
                className="sw-btn go"
                data-member-save={editKey}
                disabled={busy}
                onClick={() => saveEditMember(teamObj, rawMember.role)}
              >
                {T('tm.save')}
              </button>
              <button type="button" className="sw-btn" onClick={() => toggleEditMember(teamObj, rawMember)}>
                {T('tm.cancel')}
              </button>
            </div>
          </div>
        )}
      </div>
    )
  }

  const teamsList: any[] = state.teams || []

  return (
    <div>
      {opts && (
        <datalist id="sw-model-opts">
          {(opts.models || []).map((m: any, i: number) => (
            <option key={i} value={m.model} />
          ))}
        </datalist>
      )}
      {opts && (
        <datalist id="sw-ws-opts">
          {(opts.workspaces || []).map((w: any, i: number) => (
            <option key={i} value={w.path}>
              {w.label}
            </option>
          ))}
        </datalist>
      )}
      <div className="sw-tools">
        <input type="search" placeholder={T('mb.search')} value={qs} onChange={(e) => setQs(e.target.value)} />
        <button type="button" className="sw-btn go" data-team-create-btn="1" onClick={openCreateTeam}>
          {creatingTeam ? T('tm.cancel') : T('tm.new')}
        </button>
      </div>

      {creatingTeam && (
        <div className="sw-card" style={{ marginBottom: 12 }} data-team-create-form="1">
          <div className="sw-h" style={{ margin: '0 0 8px' }}>
            {T('tm.create')}
          </div>
          <div className="sw-fgrid">
            <label className="sw-field">
              <span>{T('ov.field.name')}</span>
              <input
                value={newTeam.name}
                placeholder="repo-team"
                onChange={(e) => setNewTeam((p: any) => ({ ...p, name: e.target.value }))}
              />
            </label>
            <label className="sw-field">
              <span>{T('ov.field.project')}</span>
              <input
                list="sw-ws-opts"
                value={newTeam.project}
                onChange={(e) => setNewTeam((p: any) => ({ ...p, project: e.target.value }))}
              />
            </label>
            <label className="sw-field">
              <span>{T('ov.field.verify')}</span>
              <select
                value={newTeam.verifyPolicy}
                onChange={(e) => setNewTeam((p: any) => ({ ...p, verifyPolicy: e.target.value }))}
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
                value={newTeam.verifyMaxRounds}
                onChange={(e) => setNewTeam((p: any) => ({ ...p, verifyMaxRounds: Number(e.target.value) || 2 }))}
              />
            </label>
          </div>
          <label className="sw-field" style={{ marginTop: 6 }}>
            <span>{T('ov.field.desc')}</span>
            <input
              value={newTeam.description}
              onChange={(e) => setNewTeam((p: any) => ({ ...p, description: e.target.value }))}
            />
          </label>
          <label className="sw-check" style={{ marginTop: 6 }}>
            <input
              type="checkbox"
              checked={Boolean(newTeam.worktreeIsolation)}
              onChange={(e) => setNewTeam((p: any) => ({ ...p, worktreeIsolation: e.target.checked }))}
            />
            <span>{T('ov.field.wt')}</span>
          </label>
          <div style={{ marginTop: 8, display: 'flex', flexDirection: 'column', gap: 8 }}>
            {(newTeam.members || []).map((md: any, idx: number) => (
              <div key={idx} className="sw-fmember">
                {renderMemberFields(
                  md,
                  (patch) =>
                    setNewTeam((p: any) => ({
                      ...p,
                      members: p.members.map((x: any, i: number) => (i === idx ? { ...x, ...patch } : x)),
                    })),
                  { editableRole: true },
                )}
                {newTeam.members.length > 1 && (
                  <div className="sw-row">
                    <button
                      type="button"
                      className="sw-btn rej"
                      onClick={() =>
                        setNewTeam((p: any) => ({
                          ...p,
                          members: p.members.filter((_: any, i: number) => i !== idx),
                        }))
                      }
                    >
                      {T('tm.removemember')}
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
          <div className="sw-row" style={{ marginTop: 8 }}>
            <button
              type="button"
              className="sw-btn"
              onClick={() => setNewTeam((p: any) => ({ ...p, members: [...p.members, emptyMemberDraft('')] }))}
            >
              {T('tm.addmember')}
            </button>
            <span className="sw-grow" />
            <button
              type="button"
              className="sw-btn go"
              data-team-create-submit="1"
              disabled={busy || !String(newTeam.name || '').trim()}
              onClick={submitCreateTeam}
            >
              {T('tm.create')}
            </button>
            <button type="button" className="sw-btn" onClick={() => setCreatingTeam(false)}>
              {T('tm.cancel')}
            </button>
          </div>
        </div>
      )}

      {hit(disp) && card({ ...disp, role: T('mb.dispatcher', { role: disp.role }), running: 0, queued: 0, mode: null })}

      {teamsList.map((team: any) => {
        const teamMembers = members.filter((m: any) => m.team === team.id && hit(m))
        const rawByRole = new Map((team.members || []).map((x: any) => [x.role, x]))
        const te = editingTeam[team.id]
        const am = addingMember[team.id]
        return (
          <div key={team.id} style={{ marginTop: 10 }} data-team-section={team.id}>
            <div className="sw-row" style={{ marginBottom: 6, flexWrap: 'wrap' }} data-team-hdr={team.id}>
              <b>{team.name || team.id}</b>
              <span className="sw-sub">{team.project}</span>
              {team.enabled === false && <span className="sw-tag warn">{T('tm.disabled')}</span>}
              {team.worktreeIsolation && <span className="sw-tag acc">{T('wt.active')}</span>}
              {team.verify?.policy && team.verify.policy !== 'off' && (
                <span className="sw-tag">
                  {T('ov.field.verify')}: {team.verify.policy}
                </span>
              )}
              <span className="sw-grow" />
              <button type="button" className="sw-btn" data-team-edit={team.id} onClick={() => toggleEditTeam(team)}>
                {te ? T('tm.cancel') : T('tm.edit')}
              </button>
              <button type="button" className="sw-btn" data-member-add={team.id} onClick={() => toggleAddMember(team)}>
                {am ? T('tm.cancel') : T('tm.addmember')}
              </button>
              <button
                type="button"
                className={`sw-btn${team.enabled === false ? ' go' : ''}`}
                data-team-toggle={team.id}
                disabled={busy}
                onClick={() => go.toggleTeamEnabled(team.id, team.enabled === false)}
              >
                {team.enabled === false ? T('tm.enable') : T('tm.disable')}
              </button>
            </div>
            {te && (
              <div className="sw-form" style={{ marginBottom: 8 }} data-team-editor={team.id}>
                <div className="sw-fgrid">
                  <label className="sw-field">
                    <span>{T('ov.field.name')}</span>
                    <input
                      value={te.name}
                      onChange={(e) =>
                        setEditingTeam((p) => ({ ...p, [team.id]: { ...p[team.id], name: e.target.value } }))
                      }
                    />
                  </label>
                  <label className="sw-field">
                    <span>{T('ov.field.verify')}</span>
                    <select
                      value={te.verifyPolicy}
                      onChange={(e) =>
                        setEditingTeam((p) => ({ ...p, [team.id]: { ...p[team.id], verifyPolicy: e.target.value } }))
                      }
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
                      value={te.verifyMaxRounds}
                      onChange={(e) =>
                        setEditingTeam((p) => ({
                          ...p,
                          [team.id]: { ...p[team.id], verifyMaxRounds: Number(e.target.value) || 2 },
                        }))
                      }
                    />
                  </label>
                </div>
                <label className="sw-field">
                  <span>{T('ov.field.desc')}</span>
                  <input
                    value={te.description}
                    onChange={(e) =>
                      setEditingTeam((p) => ({ ...p, [team.id]: { ...p[team.id], description: e.target.value } }))
                    }
                  />
                </label>
                <label className="sw-check">
                  <input
                    type="checkbox"
                    checked={Boolean(te.worktreeIsolation)}
                    onChange={(e) =>
                      setEditingTeam((p) => ({
                        ...p,
                        [team.id]: { ...p[team.id], worktreeIsolation: e.target.checked },
                      }))
                    }
                  />
                  <span>{T('ov.field.wt')}</span>
                </label>
                <div className="sw-row">
                  <button
                    type="button"
                    className="sw-btn go"
                    data-team-save={team.id}
                    disabled={busy}
                    onClick={() => saveEditTeam(team)}
                  >
                    {T('tm.save')}
                  </button>
                  <button type="button" className="sw-btn" onClick={() => toggleEditTeam(team)}>
                    {T('tm.cancel')}
                  </button>
                </div>
              </div>
            )}
            {am && (
              <div className="sw-form" style={{ marginBottom: 8 }} data-member-add-form={team.id}>
                {renderMemberFields(
                  am,
                  (patch) => setAddingMember((p) => ({ ...p, [team.id]: { ...p[team.id], ...patch } })),
                  { editableRole: true },
                )}
                <div className="sw-row">
                  <button
                    type="button"
                    className="sw-btn go"
                    data-member-add-save={team.id}
                    disabled={busy || !String(am.role || '').trim()}
                    onClick={() => saveAddMember(team)}
                  >
                    {T('tm.save')}
                  </button>
                  <button type="button" className="sw-btn" onClick={() => toggleAddMember(team)}>
                    {T('tm.cancel')}
                  </button>
                </div>
              </div>
            )}
            {teamMembers.map((m: any) => card(m, team, rawByRole.get(m.name)))}
          </div>
        )
      })}
      {teamsList.length === 0 && <div className="sw-h">{T('mb.team', { n: 0 })}</div>}
    </div>
  )
}
