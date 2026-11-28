window.__ModuleLoader__.load({
  id: 'dsh-ensemble',
  factory: async (require, exports, module, { injects: [locale, layout, sidebar] }) => {
    const { defineStore } = require('cordis-client')
    const { computed, createSignal, onMount, Show, For } = require('solid-js')
    const { html, css } = require('@deepseek-ai/dsh-client-solid-js')

    const MainPanelId = {
      kind: 'page',
      id: 'dsh-ensemble',
      label: computed(() => locale.i18n()['dsh-ensemble.panel'] ?? '合奏'),
    }

    function api(path) {
      return fetch(path, { credentials: 'same-origin' }).then((r) => {
        if (r.status === 401) throw new Error('未配对：在浏览器打开 DSH 启动时打印的一次性配对链接 /dispatch-board/ui/teams?pair=…')
        return r.json()
      })
    }

    function BoardPage() {
      const [dispatchers, setDispatchers] = createSignal([])
      const [actor, setActor] = createSignal('')
      const [teams, setTeams] = createSignal([])
      const [tasks, setTasks] = createSignal([])
      const [approvals, setApprovals] = createSignal([])
      const [scope, setScope] = createSignal({ teams: [], projects: [], sessions: [] })
      const [hint, setHint] = createSignal('连接中…')

      const qs = (path) => actor() ? `${path}${path.includes('?') ? '&' : '?'}actor=${encodeURIComponent(actor())}` : path

      const refresh = async () => {
        try {
          const overview = await api('/dispatch-board/api/overview')
          const d = overview.dispatchers || []
          setDispatchers(d)
          let current = actor()
          if (!current && d.length === 1) current = d[0].actor
          if (current && !d.some((x) => x.actor === current) && d[0]) current = d[0].actor
          if (current !== actor()) setActor(current || '')
          if (!current) {
            setTeams([])
            setTasks([])
            setApprovals([])
            setScope({ teams: [], projects: [], sessions: [] })
            setHint('范围为空（默认不管任何东西）。产品默认单调度员；把团队或会话加入范围后才会出现在这里。')
            return
          }
          const [t, a, s, h] = await Promise.all([
            api(`/dispatch-board/api/teams?actor=${encodeURIComponent(current)}`),
            api(`/dispatch-board/api/approvals?actor=${encodeURIComponent(current)}`),
            api(`/dispatch-board/api/scope?actor=${encodeURIComponent(current)}`),
            api('/dispatch-board/api/health'),
          ])
          const taskRes = await api(`/dispatch-board/api/tasks?actor=${encodeURIComponent(current)}`)
          setTeams(t.items || [])
          setTasks(taskRes.items || [])
          setApprovals(a.items || [])
          setScope((s && s.scope) || { teams: [], projects: [], sessions: [] })
          setHint(`调度员 ${current.slice(0, 16)}… · 团队 ${t.items?.length ?? 0} · 任务 ${taskRes.items?.length ?? 0} · 待审批 ${a.items?.length ?? 0} · ${h.ok ? 'ok' : '?'}`)
        } catch (error) {
          setHint(`面板读取失败：${error}`)
        }
      }

      const decide = async (id, allow) => {
        await fetch(qs(`/dispatch-board/api/approvals/${id}/${allow ? 'approve' : 'reject'}`), {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ actor: actor() }),
        })
        await refresh()
      }

      onMount(() => {
        refresh()
        const timer = setInterval(refresh, 4000)
        let es
        const connect = () => {
          if (es) es.close()
          const url = actor() ? `/dispatch-board/events?actor=${encodeURIComponent(actor())}` : '/dispatch-board/events'
          es = new EventSource(url)
          const bump = () => refresh()
          es.addEventListener('task', bump)
          es.addEventListener('milestone', bump)
          es.addEventListener('approval', bump)
          es.addEventListener('team', bump)
          es.addEventListener('scope', bump)
          es.addEventListener('monitor', bump)
          es.onmessage = bump
        }
        connect()
        return () => {
          clearInterval(timer)
          if (es) es.close()
        }
      })

      // swarm-inspired task info: public brief, verification state, monitor flag (same labels as the teams page)
      const VST = { suggested: '待验收', verifying: '验收中', fixing: '验收未通过·修复中', passed: '验收通过', failed: '验收未通过', unknown: '验收无结论', error: '验收出错', skipped: '无改动·未验收', cancelled: '验收已取消', unavailable: '没有可用的验收成员' }
      const MKIND = { stuck: '疑似卡住', 'idle-running': '成员已停但任务未结束', 'all-quiet': '全员空闲但有未了结的事' }
      const avUrl = (id, ext) => '/dispatch-board/ui/avatars/' + encodeURIComponent(id || 'violin') + (ext ? '.' + ext : '')
      const avReduce = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
      const avPlay = (img, on) => {
        if (!img || avReduce()) return
        const webp = img.getAttribute('data-webp')
        const gif = img.getAttribute('data-gif')
        const stat = img.getAttribute('data-static')
        if (on) {
          img.onerror = () => { img.onerror = () => { img.onerror = null; if (stat) img.src = stat }; if (gif) img.src = gif; else if (stat) img.src = stat }
          if (webp) img.src = webp
          else if (gif) img.src = gif
        } else {
          img.onerror = null
          if (stat) img.src = stat
        }
      }
      const avTag = (id, busy) => {
        const k = id || 'violin'
        const base = avUrl(k)
        const play = !!(busy && !avReduce())
        return html`<img class=${'avatar' + (busy ? ' is-busy' : '')} data-avatar=${k} data-static=${base} data-webp=${base + '.webp'} data-gif=${base + '.gif'} src=${play ? base + '.webp' : base} alt=""
          onMouseEnter=${(e) => avPlay(e.currentTarget, true)}
          onMouseLeave=${(e) => avPlay(e.currentTarget, !!e.currentTarget.classList.contains('is-busy'))} />`
      }
      const memberAv = (team, role, kind) => {
        const m = (team?.members || []).find((x) => x.role === role)
        if (m?.avatar) return m.avatar
        if (kind === 'verify' || m?.kind === 'verifier') return 'tuning-fork'
        return 'violin'
      }
      const swarmLine = (t) => {
        const bits = []
        if (t.kind === 'verify') bits.push(`验收任务·第 ${t.round || 1} 轮（${String(t.verifiesTaskId || '').slice(0, 13)}）`)
        if (t.brief) {
          const b = t.brief
          bits.push(`简报：${[(b.owns || []).length ? '负责 ' + b.owns.join('、') : '', (b.mustNotTouch || []).length ? '不要碰 ' + b.mustNotTouch.join('、') : '', b.done ? '完成标准 ' + b.done : ''].filter(Boolean).join('；')}`)
        }
        const bc = [...(t.changes || [])].reverse().find((c) => c.briefCheck)?.briefCheck
        if (bc?.flagged) bits.push(`简报越界 ${(bc.forbidden || []).length + (bc.outsideOwns || []).length} 处`)
        if (t.verification?.status) bits.push(VST[t.verification.status] || t.verification.status)
        if (t.monitor?.kind) bits.push(`监控：${MKIND[t.monitor.kind] || t.monitor.kind}`)
        return bits.join(' · ')
      }

      const scopeLine = () => {
        const s = scope()
        const bits = []
        if (s.teams?.length) bits.push(`团队 ${s.teams.join(', ')}`)
        if (s.projects?.length) bits.push(`项目 ${s.projects.join(', ')}`)
        if (s.sessions?.length) bits.push(`会话 ${s.sessions.length} 个`)
        return bits.length ? bits.join(' · ') : '空（不管任何东西）'
      }

      return html`<div class="wrap">
        <h1>合奏 <a class="glink" href="/dispatch-board/ui/teams#/graph" target="_blank" rel="noopener">协作图 / 回放</a></h1>
        <p class="hint">${hint()}</p>
        <h2>当前范围</h2>
        <${Show} when=${() => dispatchers().length > 1}>
          <label class="actor">调度员
            <select onChange=${(e) => { setActor(e.target.value); refresh() }}>
              <${For} each=${dispatchers}>${(d) => html`<option value=${d.actor} selected=${d.actor === actor()}>${d.dispatcherId && d.dispatcherId !== d.actor ? d.dispatcherId + ' · ' : ''}${d.actor}</option>`}</${For}>
            </select>
          </label>
        </${Show}>
        <p class="meta">${scopeLine()}</p>
        <h2>团队</h2>
        <${Show} when=${() => teams().length > 0} fallback=${html`<p class="empty">范围内没有团队。</p>`}>
          <ul class="list">
            <${For} each=${teams}>${(team) => html`<li>
              <div class="row">
                <strong>${team.name || team.id}</strong>
                <span class="status">${team.enabled === false ? '停用' : '启用'}${team.source === 'file' ? ' · 文件' : ''}${team.blocked ? ' · 已屏蔽' : ''} · 运行 ${team.load?.running ?? 0} / 排队 ${team.load?.queued ?? 0}</span>
              </div>
              <div class="meta">${team.project || '无项目目录'}${team.blockedMessage ? ' · ' + team.blockedMessage : ''}</div>
              <ul class="members">
                <${For} each=${() => Object.values(team.load?.members || {})}>${(m) => html`<li>${avTag(m.avatar || "violin", (m.running || 0) > 0)} ${m.role}${m.lifecycle ? ' · ' + (m.lifecycle === 'resident' ? '常驻' : '短工') : ''}${m.mode ? ' · ' + ({ readonly: '只读', write: '可写', auto: '自动' }[m.mode] || m.mode) + (m.writeGlobs?.length ? '(' + m.writeGlobs.join(',') + ')' : '') : ''} · 运行 ${m.running}/${m.maxConcurrent} · 排队 ${m.queued}</li>`}</${For}>
              </ul>
            </li>`}</${For}>
          </ul>
        </${Show}>
        <h2>任务</h2>
        <${Show} when=${() => tasks().length > 0} fallback=${html`<p class="empty">范围内暂无任务。</p>`}>
          <ul class="list">
            <${For} each=${tasks}>${(t) => html`<li>
              <div class="row">
                <strong>${t.id}</strong>
                <span class="status">${t.status}${t.role ? html`${avTag(memberAv(teams().find((x) => x.id === t.teamId), t.role, t.kind), t.status === 'running')} · ${t.role}` : ''}${t.teamId ? ' · ' + t.teamId : ''}${t.workerMode ? ' · ' + (t.workerMode === 'ephemeral' ? '短工会话' : '常驻会话') : ''}${t.needsTakeover || t.status === 'needs-takeover' ? ' · 待接管' : ''}</span>
              </div>
              <div>${t.goal || t.prompt || ''}</div>
              <div class="meta">worker ${t.workerSessionId || t.executionId || '—'} · ${t.lastSummary || '尚无节点'}</div>
              <${Show} when=${() => !!swarmLine(t)}><div class="meta swarm">${swarmLine(t)}</div></${Show}>
            </li>`}</${For}>
          </ul>
        </${Show}>
        <h2>审批队列</h2>
        <${Show} when=${() => approvals().length > 0} fallback=${html`<p class="empty">范围内没有待审批项。</p>`}>
          <ul class="list">
            <${For} each=${approvals}>${(item) => html`<li>
              <div class="row">
                <strong>${item.toolName || 'tool'}</strong>
                <span class="status">${item.status}</span>
              </div>
              <div class="meta">${item.reason || item.command || item.id}</div>
              <div class="actions">
                <button type="button" onClick=${() => decide(item.id, true)}>批准</button>
                <button type="button" class="reject" onClick=${() => decide(item.id, false)}>拒绝</button>
              </div>
            </li>`}</${For}>
          </ul>
        </${Show}>
      </div>`
    }

    css`
      .wrap { font-family: inherit; padding: 16px 20px; max-width: 720px; }
      .wrap h1 { font-size: 18px; margin: 0 0 8px; }
      .wrap h2 { font-size: 14px; margin: 16px 0 8px; }
      .hint, .empty, .meta { color: #666; font-size: 12px; }
      .actor { display: block; margin-bottom: 8px; font-size: 12px; }
      .list { list-style: none; padding: 0; margin: 0; display: flex; flex-direction: column; gap: 8px; }
      .list li { border: 1px solid #ddd; border-radius: 8px; padding: 10px 12px; }
      .members { margin: 6px 0 0; padding-left: 16px; font-size: 12px; color: #444; }
      .row { display: flex; justify-content: space-between; gap: 8px; margin-bottom: 4px; }
      .status { font-size: 12px; color: #333; }
      .avatar { width: 18px; height: 18px; vertical-align: middle; margin-right: 4px; object-fit: contain; }
      .actions { margin-top: 8px; display: flex; gap: 8px; }
      .actions button { padding: 4px 10px; }
      .actions .reject { color: #a40000; }
      .glink { font-size: 12px; font-weight: normal; margin-left: 8px; }
      .swarm { color: #555; }
    `

    sidebar.addPanelListItem({
      id: MainPanelId.id,
      label: MainPanelId.label,
    })

    layout.slots.main.define({
      type: 'keyed',
      key: MainPanelId,
      factory: (item) => ({
        key: item.id,
        title: item.label,
        render: () => html`<${BoardPage} />`,
      }),
    })

    // Team management (create/edit teams and members): the plugin serves a standalone dark page; embed it.
    const TeamsPanelId = {
      kind: 'page',
      id: 'dsh-ensemble-teams',
      label: computed(() => locale.i18n()['dsh-ensemble.teams'] ?? '合奏 · 小队'),
    }
    function TeamsPage() {
      return html`<iframe src="/dispatch-board/ui/teams" title="合奏 · 小队" style="border:0;width:100%;height:100%;min-height:640px;background:#0e1015"></iframe>`
    }
    sidebar.addPanelListItem({ id: TeamsPanelId.id, label: TeamsPanelId.label })
    layout.slots.main.define({
      type: 'keyed',
      key: TeamsPanelId,
      factory: (item) => ({
        key: item.id,
        title: item.label,
        render: () => html`<${TeamsPage} />`,
      }),
    })

    void defineStore
    void module
    void exports
  },
})
