// Standalone team-management page (dark, Chinese labels). Served by the plugin at
// /dispatch-board/ui/teams and embedded in the DSH shell through an iframe panel.
// Vanilla JS on purpose: no build step, no shell dependency, renders in a plain browser.

export const TEAMS_PAGE_CSS = `
:root{--bg:#0e1015;--panel:#161922;--panel2:#1c202b;--line:#272c3a;--text:#e6e9f2;--mute:#8d95aa;--acc:#6f8cff;--acc2:#3d54b8;--ok:#3ecf8e;--warn:#f0b64a;--bad:#ef6a6a}
*{box-sizing:border-box}html,body{margin:0;background:var(--bg);color:var(--text);font:14px/1.5 -apple-system,"PingFang SC","Microsoft YaHei",system-ui,sans-serif}
a{color:var(--acc);text-decoration:none}
#app{max-width:1080px;margin:0 auto;padding:22px 24px 60px}
.top{display:flex;align-items:center;gap:12px;margin-bottom:18px}
.top h1{font-size:20px;margin:0;font-weight:600}.top .sp{flex:1}
.back{background:none;border:1px solid var(--line);color:var(--text);border-radius:8px;padding:6px 12px;cursor:pointer}
.btn{background:var(--acc);color:#fff;border:0;border-radius:8px;padding:8px 16px;cursor:pointer;font-size:14px}
.btn:hover{background:#839cff}.btn.ghost{background:transparent;border:1px solid var(--line);color:var(--text)}
.btn.ghost:hover{border-color:var(--acc)}.btn.danger{background:transparent;border:1px solid #6b2f35;color:var(--bad)}
.btn.danger:hover{background:#3a1d22}.btn.sm{padding:4px 10px;font-size:12px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(310px,1fr));gap:14px}
.card{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:16px}
.card.click{cursor:pointer;transition:border-color .15s}.card.click:hover{border-color:var(--acc)}
.card h3{margin:0 0 4px;font-size:16px}.mute{color:var(--mute)}.small{font-size:12px}
.intro{color:var(--mute);margin:4px 0 10px;min-height:20px;word-break:break-word}
.chips{display:flex;flex-wrap:wrap;gap:6px;margin:8px 0 0}
.chip{display:inline-block;padding:2px 9px;border-radius:99px;background:var(--panel2);border:1px solid var(--line);font-size:12px;color:var(--mute)}
.chip.ok{color:var(--ok);border-color:#255b45}.chip.warn{color:var(--warn);border-color:#6b5524}.chip.bad{color:var(--bad);border-color:#6b2f35}.chip.acc{color:var(--acc);border-color:#34428a}
.empty{border:1px dashed var(--line);border-radius:12px;padding:36px;text-align:center;color:var(--mute)}
.section{margin-top:22px}.section>h2{font-size:15px;margin:0 0 10px;display:flex;align-items:center;gap:10px}.section>h2 .sp{flex:1}
.cols{display:grid;grid-template-columns:minmax(0,1fr) 340px;gap:20px;align-items:start}
@media(max-width:820px){.cols{grid-template-columns:1fr}}
.form .group{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:16px;margin-bottom:14px}
.form .group>h3{margin:0 0 12px;font-size:14px;color:var(--mute);font-weight:500}
label.f{display:block;margin-bottom:12px}label.f>span{display:block;margin-bottom:5px;font-size:13px}
label.f>span b{color:var(--bad)}
input[type=text],input[type=number],select,textarea{width:100%;background:var(--panel2);border:1px solid var(--line);border-radius:8px;color:var(--text);padding:8px 10px;font:inherit;outline:none}
input:focus,select:focus,textarea:focus{border-color:var(--acc)}textarea{min-height:80px;resize:vertical}
input:disabled{opacity:.5}
.row2{display:grid;grid-template-columns:1fr 1fr;gap:12px}
.seg{display:inline-flex;border:1px solid var(--line);border-radius:8px;overflow:hidden}
.seg button{background:var(--panel2);border:0;color:var(--mute);padding:6px 14px;cursor:pointer;border-right:1px solid var(--line)}
.seg button:last-child{border-right:0}.seg button.on{background:var(--acc2);color:#fff}
.hint{font-size:12px;color:var(--mute);margin-top:4px}.hint.warn{color:var(--warn)}
.actions{display:flex;gap:10px;margin-top:6px}
.preview{position:sticky;top:16px}.preview h4{margin:0 0 10px;font-size:13px;color:var(--mute);font-weight:500}
.mrow{display:flex;align-items:flex-start;gap:12px;padding:12px 0;border-top:1px solid var(--line)}.mrow:first-child{border-top:0}
.mrow .main{flex:1;min-width:0}.mrow .nm{font-weight:600}.mrow .ds{color:var(--mute);font-size:12px;margin-top:2px}
.dot{display:inline-block;width:8px;height:8px;border-radius:50%;margin-right:5px;background:var(--ok)}.dot.busy{background:var(--warn)}
table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:8px 10px;border-top:1px solid var(--line);font-size:13px;vertical-align:top}
th{color:var(--mute);font-weight:500;border-top:0}
.dlg{position:fixed;inset:0;background:rgba(0,0,0,.6);display:flex;align-items:center;justify-content:center;z-index:9}
.dlg>div{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:20px;max-width:440px;width:92%}
.toast{position:fixed;bottom:20px;left:50%;transform:translateX(-50%);background:var(--panel2);border:1px solid var(--line);padding:9px 16px;border-radius:8px;z-index:10}
.toast.bad{border-color:#6b2f35;color:var(--bad)}
.danger-zone{margin-top:26px;border:1px solid #4a2429;border-radius:12px;padding:14px 16px;display:flex;align-items:center;gap:12px}.danger-zone .sp{flex:1}
code{background:var(--panel2);padding:1px 5px;border-radius:4px;font-size:12px}
`

export const TEAMS_PAGE_JS = String.raw`
const BASE = location.pathname.replace(/\/ui\/teams.*$/, '')
const API = BASE + '/api'
const MODE = { readonly: '只读', write: '可写', auto: '自动' }
const LIFE = { ephemeral: '短工', resident: '常驻' }
const THINK = [['', '默认'], ['off', '关闭'], ['low', '低'], ['medium', '中'], ['high', '高']]
const $app = document.getElementById('app')
let OPTIONS = { workspaces: [], presets: [], models: [] }
let timer = null
let NAV = 0 // bumped on every navigation; stale async renders check it and bail

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
const j = async (path, opts) => {
  const r = await fetch(API + path, { credentials: 'same-origin', headers: { 'content-type': 'application/json' }, ...opts, body: opts && opts.body ? JSON.stringify(opts.body) : undefined })
  let data = {}
  try { data = await r.json() } catch {}
  if (r.status === 401) { needPair(); throw PAIR }
  return { status: r.status, ...data }
}
const PAIR = new Error('pairing-required')
function needPair() {
  clearInterval(timer)
  $app.innerHTML = '<div class="empty"><h3>需要用户配对</h3><p>这个页面还没有用户身份。DSH 启动时会在终端（标准输出）打印一次性配对链接：</p><p><code>…/dispatch-board/ui/teams?pair=一次性配对码</code></p><p class="mute">在这个浏览器里打开该链接即可（15 分钟内有效，只能用一次）。令牌只放在浏览器的 HttpOnly Cookie 里，页面脚本、调度员和 worker 都读不到。</p></div>'
}
function toast(text, bad) {
  const el = document.createElement('div')
  el.className = 'toast' + (bad ? ' bad' : '')
  el.textContent = text
  document.body.appendChild(el)
  setTimeout(() => el.remove(), bad ? 5000 : 2200)
}
function confirmDialog(title, body, okText, onOk) {
  const el = document.createElement('div')
  el.className = 'dlg'
  el.innerHTML = '<div><h3 style="margin:0 0 8px">' + esc(title) + '</h3><p class="mute">' + esc(body) + '</p><div class="actions" style="justify-content:flex-end"><button class="btn ghost" data-x>取消</button><button class="btn danger" data-ok>' + esc(okText) + '</button></div></div>'
  el.querySelector('[data-x]').onclick = () => el.remove()
  el.querySelector('[data-ok]').onclick = async () => { el.remove(); await onOk() }
  document.body.appendChild(el)
}
const managerText = (t) => (t.managedBy && t.managedBy.length)
  ? '托管：' + t.managedBy.map((m) => String(m.dispatcherId || m.actor).slice(0, 14)).join('、')
  : '未托管'
const modeText = (m) => (MODE[m.mode] || m.mode || '可写') + (m.mode === 'write' && m.writeGlobs && m.writeGlobs.length ? '（' + m.writeGlobs.join(', ') + '）' : '')
const modelText = (m) => m.model ? (m.provider ? m.provider + '/' : '') + m.model : '默认模型'
const busyOf = (team, role) => (team.load && team.load.members && team.load.members[role]) || {}
const wsLabel = (p) => { const w = OPTIONS.workspaces.find((x) => x.path === p); return w ? w.label + ' · ' + p : (p || '未设置') }

function setTimer(fn) { clearInterval(timer); timer = fn ? setInterval(fn, 4000) : null }
function go(hash) { location.hash = hash }
function head(title, backHash, actionsHtml) {
  return '<div class="top">' + (backHash ? '<button class="back" data-go="' + esc(backHash) + '">← 返回</button>' : '') +
    '<h1>' + esc(title) + '</h1><div class="sp"></div>' + (actionsHtml || '') + '</div>'
}
$app.addEventListener('click', (e) => {
  const g = e.target.closest('[data-go]')
  if (g) { go(g.getAttribute('data-go')); return }
})

async function loadAll() {
  const [o, t] = await Promise.all([j('/options'), j('/teams')])
  OPTIONS = o.options || OPTIONS
  return t.items || []
}

// ---------- list ----------
async function viewList() {
  const nav = NAV
  const draw = async () => {
    const teams = await loadAll()
    const drafts = (await j('/requests')).items || []
    const audit = (await j('/audit')).items || []
    const prefs = await j('/permission-prefs')
    if (nav !== NAV) return
    let html = head('智能体小队', '', '<button class="btn" data-go="#/new">+ 新建小队</button>')
    if (drafts.length) html += draftCards(drafts)
    html += auditPanel(audit, prefs)
    if (!teams.length) html += '<div class="empty">还没有小队。点右上角「新建小队」，或让调度员根据一句话起草一个。</div>'
    else html += '<div class="grid">' + teams.map((t) => {
      const running = (t.load && t.load.running) || 0, queued = (t.load && t.load.queued) || 0
      return '<div class="card click" data-go="#/team/' + encodeURIComponent(t.id) + '"><h3>' + esc(t.name || t.id) + '</h3>' +
        '<div class="intro">' + esc(t.description || '暂无简介') + '</div>' +
        '<div class="small mute">' + esc(wsLabel(t.project)) + '</div>' +
        '<div class="chips"><span class="chip">' + (t.members || []).length + ' 名成员</span>' +
        '<span class="chip ' + (t.managedBy && t.managedBy.length ? 'acc' : '') + '">' + esc(managerText(t)) + '</span>' +
        (running ? '<span class="chip warn">运行 ' + running + '</span>' : '') + (queued ? '<span class="chip warn">排队 ' + queued + '</span>' : '') +
        (t.enabled === false ? '<span class="chip bad">已停用</span>' : '') + (t.source === 'file' ? '<span class="chip">文件声明</span>' : '') + '</div></div>'
    }).join('') + '</div>'
    $app.innerHTML = html
    bindDrafts()
    bindPrefs()
  }
  await draw()
  if (nav === NAV) setTimer(() => { if (!document.querySelector('.dlg') && !document.querySelector('[data-draft]') && !document.querySelector('details[open]')) draw() }) // no auto-redraw while a draft card is open (it holds unsaved edits)
}

const KIND = { risky_task: '高风险任务', team: '创建小队', delete_team: '删除小队', member_change: '加成员 / 提权限', scope_transfer: '接管他人资源' }
const modeSelect = (cls, cur) => '<select class="' + cls + '" style="width:auto;padding:2px 6px"><option value="readonly"' + (cur === 'readonly' ? ' selected' : '') + '>只读</option><option value="write"' + (cur === 'write' ? ' selected' : '') + '>可写</option><option value="auto"' + (cur === 'auto' ? ' selected' : '') + '>自动（风险高）</option></select>'
function draftCard(d) {
  const kind = d.kind || 'team'
  const by = ' · 发起者：' + esc(String(d.dispatcherId || '').slice(0, 14)) + (d.reason ? ' · 理由：' + esc(d.reason) : '')
  const wrap = (inner, okText, danger) => '<div class="card" data-draft="' + esc(d.id) + '" data-kind="' + kind + '" style="margin-bottom:12px;border-color:' + (danger ? '#7a3535' : '#6b5524') + '">' + inner +
    '<div class="actions"><button class="btn' + (danger ? ' danger' : '') + '" data-confirm-draft="' + esc(d.id) + '">' + okText + '</button><button class="btn ghost" data-reject-draft="' + esc(d.id) + '">放弃</button></div></div>'
  if (kind === 'risky_task') {
    const inp = d.input || {}
    return wrap('<h3>' + esc(d.summary) + ' <span class="chip bad">需要你确认</span></h3>' +
      '<div class="chips">' + (d.reasons || []).map((r) => '<span class="chip warn">' + esc(r.label) + (r.match ? '：' + esc(r.match) : '') + '</span>').join('') + '</div>' +
      '<div class="small mute" style="margin-top:6px">' + (inp.team || inp.teamId ? '团队 ' + esc(d.teamName || inp.team || inp.teamId) + (inp.role ? ' / ' + esc(inp.role) : '') + ' · ' : '') + '发起者：' + esc(String(d.dispatcherId || '').slice(0, 14)) + '</div>' +
      '<div class="intro" style="margin-top:6px">' + esc(String(inp.prompt || inp.goal || inp.note || '').slice(0, 400)) + '</div>' +
      (d.userText ? '<div class="small mute">你的原话：' + esc(d.userText) + '</div>' : '') +
      '<div class="hint warn">确认后插件才会真正派出该任务；放弃则调度员会被告知不要重复提交。</div>', '确认执行', true)
  }
  if (kind === 'delete_team') return wrap('<h3>' + esc(d.summary) + ' <span class="chip bad">需要你确认</span></h3><div class="small mute">' + by.slice(3) + '</div>', '确认删除', true)
  if (kind === 'scope_transfer') return wrap('<h3>' + esc(d.summary) + ' <span class="chip warn">需要你确认</span></h3><div class="small mute">现归属：' + (Object.entries(d.owners || {}).map(([k, v]) => esc(k) + ' → ' + esc(String(v).slice(0, 14))).join('；') || '无主（无需接管）') + by + '</div><div class="hint warn">确认后，原调度员会释放这些资源并转给发起者。</div>', '确认接管')
  if (kind === 'member_change') {
    const rows = (d.add || []).map((m) => '<div class="mrow" data-role="' + esc(m.role) + '"><div class="main"><span class="nm">' + esc(m.role) + '</span> <span class="chip">新成员</span> ' + modeSelect('d-mode', m.mode) + (m.clamped ? ' <span class="chip warn">权限已收紧</span>' : '') + '<div class="ds">' + esc(m.description || '') + '</div></div></div>').join('') +
      (d.modes || []).map((m) => '<div class="mrow" data-role="' + esc(m.role) + '"><div class="main"><span class="nm">' + esc(m.role) + '</span> <span class="chip warn">权限 ' + esc(MODE[m.from] || m.from) + ' →</span> ' + modeSelect('d-mode', m.mode) + '</div></div>').join('')
    return wrap('<h3>' + esc(d.summary) + ' <span class="chip warn">需要你确认</span></h3><div class="small mute">' + by.slice(3) + '</div><div style="margin-top:8px">' + rows + '</div>', '确认')
  }
  return wrap('<h3><input type="text" class="d-name" value="' + esc(d.team.name) + '" style="width:60%"> <span class="chip warn">草稿</span></h3>' +
    '<div class="intro">' + esc(d.team.description || '') + '</div>' +
    '<div class="small mute">工作区：' + esc(d.team.project || '—') + by + (d.prompt ? ' · 需求：' + esc(d.prompt.slice(0, 80)) : '') + '</div>' +
    '<div style="margin-top:8px">' + (d.team.members || []).map((m) => '<div class="mrow" data-role="' + esc(m.role) + '"><div class="main"><span class="nm">' + esc(m.role) + '</span> <span class="chip">' + (LIFE[m.lifecycle] || '短工') + '</span> ' + modeSelect('d-mode', m.mode) +
      (m.clamped ? ' <span class="chip warn">权限已收紧</span>' : '') + (m.writeGlobs && m.writeGlobs.length ? ' <span class="chip">' + esc(m.writeGlobs.join(', ')) + '</span>' : '') +
      '<div class="ds">' + esc(m.description || '') + (m.cwd ? ' · 目录 ' + esc(m.cwd) : '') + '</div></div></div>').join('') + '</div>' +
    (d.notes && d.notes.length ? '<div class="hint warn">' + d.notes.map(esc).join('；') + '</div>' : ''), '确认创建')
}
function draftCards(drafts) {
  return '<div class="section" style="margin-top:0;margin-bottom:18px"><h2>待你确认的请求 <span class="chip warn">' + drafts.length + '</span></h2>' + drafts.map(draftCard).join('') + '</div>'
}
function bindDrafts() {
  document.querySelectorAll('[data-confirm-draft]').forEach((b) => b.onclick = async (e) => {
    e.stopPropagation()
    const card = b.closest('[data-draft]')
    const nm = card.querySelector('.d-name')
    const team = { members: [...card.querySelectorAll('.mrow')].map((r) => ({ role: r.dataset.role, mode: r.querySelector('.d-mode').value })) }
    if (nm) team.name = nm.value.trim()
    const r = await j('/requests/' + encodeURIComponent(b.dataset.confirmDraft) + '/confirm', { method: 'POST', body: { team } })
    if (r.ok) { toast('已确认' + (r.scoped ? '，并加入调度员范围' : '')); viewList() } else toast(r.error || '确认失败', true)
  })
  document.querySelectorAll('[data-reject-draft]').forEach((b) => b.onclick = async (e) => {
    e.stopPropagation()
    const r = await j('/requests/' + encodeURIComponent(b.dataset.rejectDraft) + '/reject', { method: 'POST', body: {} })
    if (r.ok) { toast('已放弃'); viewList() } else toast(r.error || '操作失败', true)
  })
}
const ACT = { disable_team: '停用/启用小队', scope_add: '把无主资源加入范围' }
function auditPanel(audit, prefs) {
  const silent = (prefs && prefs.silent) || {}
  const toggles = [['disable_team', '调度员停用小队后，不必再提醒我'], ['scope_add', '调度员把无主资源加入范围后，不必再提醒我'], ['quiet_approvals', '批准类事件不必逐条向我汇报']]
  return '<div class="section" style="margin-bottom:18px"><h2>调度员自行执行的操作</h2>' +
    (audit.length ? audit.slice(0, 8).map((a) => '<div class="small" style="margin:4px 0"><span class="chip">' + esc(ACT[a.action] || a.action) + '</span> ' + esc(a.summary) + ' <span class="mute">· ' + esc(String(a.at || '').slice(5, 16).replace('T', ' ')) + (a.reported ? ' · 已通知' : (a.silent ? ' · 按你的设置不再提醒' : ' · 待通知')) + '</span></div>').join('') : '<div class="small mute">暂无。</div>') +
    '<details style="margin-top:8px"><summary class="small">汇报偏好（只有你能改；默认全部严格）</summary>' +
    toggles.map(([k, label]) => '<label class="small" style="display:block;margin:6px 0"><input type="checkbox" data-pref="' + k + '"' + (silent[k] ? ' checked' : '') + '> ' + esc(label) + '</label>').join('') +
    '<div class="small mute">创建小队、加成员、提权限、删除小队、接管他人资源永远需要你确认，不能放宽。</div></details></div>'
}
function bindPrefs() {
  document.querySelectorAll('[data-pref]').forEach((c) => c.onchange = async () => {
    const r = await j('/permission-prefs', { method: 'POST', body: { silent: { [c.dataset.pref]: c.checked } } })
    if (r.ok) toast('已保存'); else toast(r.error || '保存失败', true)
  })
}

// ---------- team form (create / edit) ----------
function autoIntro(name, members, project) {
  const who = (members || []).map((m) => m.role + (m.description ? '（' + m.description + '）' : '')).join('、')
  return (name || '这支小队') + (who ? '：由 ' + who + ' 组成' : '：负责一类相对固定的工作') + '，在 ' + (project ? project.split('/').filter(Boolean).pop() : '指定工作区') + ' 工作区内协作完成任务。'
}
function teamFormHtml(t, isEdit) {
  const cur = t.project || ''
  const known = OPTIONS.workspaces.some((w) => w.path === cur)
  const opts = OPTIONS.workspaces.map((w) => '<option value="' + esc(w.path) + '"' + (w.path === cur ? ' selected' : '') + '>' + esc(w.label) + ' — ' + esc(w.path) + '</option>').join('')
  return '<div class="cols"><div class="form">' +
    '<div class="group"><h3>基本信息</h3>' +
    '<label class="f"><span>名字 <b>*</b></span><input type="text" id="f-name" maxlength="60" placeholder="例如：文档小队" value="' + esc(t.name || '') + '"></label>' +
    '<label class="f"><span>简介</span><textarea id="f-desc" maxlength="600" placeholder="这支小队负责什么（调度员和你都能看到）">' + esc(t.description || '') + '</textarea>' +
    '<div class="actions" style="margin-top:6px"><button type="button" class="btn ghost sm" id="f-auto">自动生成简介</button><span class="hint" style="align-self:center">按名字、成员、工作区套模板，不调用模型</span></div></label></div>' +
    '<div class="group"><h3>运行环境</h3>' +
    '<label class="f"><span>工作区</span><select id="f-ws">' + opts + '<option value="__custom"' + ((!known && cur) ? ' selected' : '') + '>自定义路径…</option></select>' +
    '<input type="text" id="f-ws-custom" style="margin-top:8px;display:' + ((!known && cur) ? 'block' : 'none') + '" placeholder="/绝对/路径" value="' + esc(!known ? cur : '') + '">' +
    '<div class="hint">成员默认在这里运行；单个成员也可以在成员表单里固定自己的工作目录。</div></label>' +
    (isEdit ? '' : '<label class="f"><span>托管调度员（可选）</span><select id="f-mgr"><option value="">不托管（以后由调度员认领或另行指定）</option>' + (OPTIONS.dispatchers || []).map((d) => '<option value="' + esc(d.id) + '">' + esc(d.label) + (d.online ? ' · 在线' : ' · 离线') + '</option>').join('') + '</select><div class="hint">创建时直接放进该调度员的范围，调度员不用再自己认领，也不会产生「自行加入范围」的汇报。</div></label>') +
    (isEdit ? '<label class="f"><span>状态</span><div class="seg" id="f-enabled"><button type="button" data-v="1" class="' + (t.enabled !== false ? 'on' : '') + '">启用</button><button type="button" data-v="0" class="' + (t.enabled === false ? 'on' : '') + '">停用</button></div></label>' : '') + '</div>' +
    '<div class="actions"><button class="btn" id="f-save">' + (isEdit ? '保存' : '创建') + '</button><button class="btn ghost" id="f-cancel">取消</button></div>' +
    '</div><div class="card preview"><h4>预览</h4><div id="pv"></div></div></div>'
}
function bindTeamForm(t, isEdit, onSave, cancelHash) {
  const $ = (id) => document.getElementById(id)
  const projectVal = () => $('f-ws').value === '__custom' ? $('f-ws-custom').value.trim() : $('f-ws').value
  const enabledVal = () => { const on = document.querySelector('#f-enabled button.on'); return on ? on.dataset.v === '1' : true }
  const pv = () => {
    $('pv').innerHTML = '<h3 style="margin:0 0 4px">' + esc($('f-name').value || '未命名小队') + '</h3><div class="intro">' + esc($('f-desc').value || '暂无简介') + '</div>' +
      '<div class="small mute">' + esc(wsLabel(projectVal())) + '</div><div class="chips"><span class="chip">' + (t.members || []).length + ' 名成员</span><span class="chip">' + (isEdit ? esc(managerText(t)) : '新建后未托管') + '</span></div>'
  }
  $('f-ws').onchange = () => { $('f-ws-custom').style.display = $('f-ws').value === '__custom' ? 'block' : 'none'; pv() }
  for (const id of ['f-name', 'f-desc', 'f-ws-custom']) $(id).oninput = pv
  document.querySelectorAll('#f-enabled button').forEach((b) => b.onclick = () => { document.querySelectorAll('#f-enabled button').forEach((x) => x.classList.remove('on')); b.classList.add('on') })
  $('f-auto').onclick = () => { $('f-desc').value = autoIntro($('f-name').value.trim(), t.members, projectVal()); pv() }
  $('f-cancel').onclick = () => go(cancelHash)
  $('f-save').onclick = async () => {
    const name = $('f-name').value.trim()
    if (!name) { toast('请填写名字', true); $('f-name').focus(); return }
    const project = projectVal()
    if (!project) { toast('请选择工作区', true); return }
    await onSave({ name, description: $('f-desc').value.trim(), project, enabled: isEdit ? enabledVal() : true, managedBy: (!isEdit && $('f-mgr') && $('f-mgr').value) || undefined })
  }
  pv()
}
async function viewNew() {
  const nav = NAV
  setTimer(null)
  await loadAll()
  if (nav !== NAV) return
  const t = { name: '', description: '', project: (OPTIONS.workspaces[0] || {}).path || '', members: [] }
  $app.innerHTML = head('创建智能体小队', '#/') + teamFormHtml(t, false)
  bindTeamForm(t, false, async (v) => {
    const r = await j('/teams', { method: 'POST', body: { ...v, members: [] } })
    if (r.ok) { toast('小队已创建'); go('#/team/' + encodeURIComponent(r.team.id)) } else toast(r.error || '创建失败', true)
  }, '#/')
}
async function viewEdit(id) {
  const nav = NAV
  setTimer(null)
  await loadAll()
  const r = await j('/teams/' + encodeURIComponent(id))
  if (nav !== NAV) return
  if (!r.ok) { $app.innerHTML = head('小队不存在', '#/') + '<div class="empty">' + esc(r.error || '') + '</div>'; return }
  const t = { ...r.team, managedBy: r.managedBy }
  $app.innerHTML = head('编辑小队', '#/team/' + encodeURIComponent(id)) + teamFormHtml(t, true)
  bindTeamForm(t, true, async (v) => {
    const u = await j('/teams/' + encodeURIComponent(id), { method: 'PATCH', body: v })
    if (u.ok) { toast('已保存'); go('#/team/' + encodeURIComponent(id)) } else toast(u.error || '保存失败', true)
  }, '#/team/' + encodeURIComponent(id))
}

// ---------- detail ----------
async function viewTeam(id) {
  const nav = NAV
  const draw = async () => {
    await loadAll()
    const r = await j('/teams/' + encodeURIComponent(id))
    if (nav !== NAV) return
    if (!r.ok) { $app.innerHTML = head('小队不存在', '#/') + '<div class="empty">' + esc(r.error || '') + '</div>'; return }
    const team = { ...r.team, load: r.load, managedBy: r.managedBy }
    const tr = await j('/tasks')
    if (nav !== NAV) return
    const tasks = (tr.items || []).filter((x) => x.teamId === id).sort((a, b) => String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || '')))
    const active = tasks.filter((x) => ['running', 'queued', 'pending-approval', 'needs-takeover'].includes(x.status))
    const history = tasks.filter((x) => !active.includes(x))
    const eid = encodeURIComponent(id)
    let html = head(team.name || team.id, '#/', '<button class="btn ghost" data-go="#/team/' + eid + '/edit">编辑小队</button>')
    html += '<div class="card"><div class="intro" style="margin-top:0">' + esc(team.description || '暂无简介') + '</div>' +
      '<div class="small mute">' + esc(wsLabel(team.project)) + '</div><div class="chips">' +
      '<span class="chip ' + (team.managedBy && team.managedBy.length ? 'acc' : '') + '">' + esc(managerText(team)) + '</span>' +
      (team.enabled === false ? '<span class="chip bad">已停用</span>' : '<span class="chip ok">已启用</span>') +
      (team.source === 'file' ? '<span class="chip">文件声明（修改以覆盖层保存）</span>' : '') + '</div></div>'
    html += '<div class="section"><h2>成员 <span class="chip">' + (team.members || []).length + '</span><span class="sp"></span><button class="btn sm" data-go="#/team/' + eid + '/member/new">添加成员</button></h2><div class="card">'
    if (!(team.members || []).length) html += '<div class="mute">还没有成员。添加成员后，调度员才能把任务派给这支小队。</div>'
    html += (team.members || []).map((m) => {
      const b = busyOf(team, m.role), free = b.free !== false && !(b.running > 0)
      return '<div class="mrow"><div class="main"><div><span class="nm">' + esc(m.role) + '</span> <span class="chip">' + (LIFE[m.lifecycle] || '短工') + '</span> <span class="chip ' + (m.mode === 'auto' ? 'warn' : m.mode === 'readonly' ? 'ok' : '') + '">' + esc(modeText(m)) + '</span> <span class="chip">' + esc(modelText(m)) + '</span>' +
        (m.thinking ? ' <span class="chip">思考 ' + esc((THINK.find((x) => x[0] === m.thinking) || [0, m.thinking])[1]) + '</span>' : '') + '</div>' +
        '<div class="ds">' + esc(m.description || '（未写职责简介）') + '</div><div class="ds">目录：' + esc(m.cwd || '小队工作区（' + (team.project || '—') + '）') + '</div></div>' +
        '<div style="text-align:right"><div class="small"><span class="dot ' + (free ? '' : 'busy') + '"></span>' + (free ? '空闲' : '忙碌（运行 ' + (b.running || 0) + '/' + (m.maxConcurrent || 1) + (b.queued ? '，排队 ' + b.queued : '') + '）') + '</div>' +
        '<div class="actions" style="justify-content:flex-end;margin-top:6px"><button class="btn ghost sm" data-go="#/team/' + eid + '/member/' + encodeURIComponent(m.role) + '">编辑</button><button class="btn danger sm" data-del-member="' + esc(m.role) + '">删除</button></div></div></div>'
    }).join('') + '</div></div>'
    html += '<div class="section"><h2>运行中 <span class="chip ' + (active.length ? 'warn' : '') + '">' + active.length + '</span></h2>' + taskTable(active, '当前没有运行或排队的任务。') + '</div>'
    html += '<div class="section"><h2>运行记录 <span class="chip">' + history.length + '</span></h2>' + taskTable(history.slice(0, 30), '还没有已结束的任务。') + '</div>'
    html += '<div class="danger-zone"><div><b>删除小队</b><div class="small mute">' + (team.source === 'file' ? '由文件声明：只会写入屏蔽并停用，需自行改文件才会真正移除。' : '删除后不可恢复；正在运行的任务不会被删除。') + '</div></div><div class="sp"></div><button class="btn danger" id="del-team">删除小队</button></div>'
    if (document.querySelector('.dlg')) return
    $app.innerHTML = html
    document.querySelectorAll('[data-del-member]').forEach((b) => b.onclick = () => {
      const role = b.dataset.delMember
      confirmDialog('删除成员 ' + role, '成员定义将从小队移除；已在运行的任务不受影响。', '删除', async () => {
        const members = (team.members || []).filter((m) => m.role !== role)
        const u = await j('/teams/' + eid, { method: 'PATCH', body: { members } })
        if (u.ok) { toast('成员已删除'); draw() } else toast(u.error || '删除失败', true)
      })
    })
    document.getElementById('del-team').onclick = () => confirmDialog('删除小队 ' + (team.name || team.id), team.source === 'file' ? '该小队由文件声明，将写入屏蔽并停用。' : '确定删除这支小队？', '删除', async () => {
      const d = await j('/teams/' + eid, { method: 'DELETE', body: { confirm: true } })
      if (d.ok) { toast(d.blocked ? (d.message || '已屏蔽（文件声明的小队）') : '小队已删除'); go('#/') } else toast(d.error || '删除失败', true)
    })
  }
  await draw()
  if (nav === NAV) setTimer(draw)
}
function taskTable(rows, emptyText) {
  if (!rows.length) return '<div class="empty" style="padding:18px">' + esc(emptyText) + '</div>'
  const S = { running: '运行中', queued: '排队', succeeded: '完成', failed: '失败', cancelled: '已取消', canceled: '已取消', 'pending-approval': '待审批', 'needs-takeover': '待接管' }
  return '<div class="card" style="padding:4px 8px"><table><thead><tr><th>任务</th><th>成员</th><th>状态</th><th>最近进展 / 成员汇报</th></tr></thead><tbody>' + rows.map((t) =>
    '<tr data-task="' + esc(t.id) + '"><td>' + esc(t.goal || t.title || t.id) + '<div class="small mute">' + esc(t.id) + '</div></td><td>' + esc(t.role || '—') + '</td><td><span class="chip ' + (t.status === 'succeeded' ? 'ok' : t.status === 'failed' ? 'bad' : 'warn') + '">' + esc(S[t.status] || t.status) + '</span></td><td class="mute">' + esc((t.lastSummary || '').slice(0, 140)) + reportHtml(t) + '</td></tr>').join('') + '</tbody></table></div>'
}
const RSTAT = { done: '完成', blocked: '卡住', cancelled: '已停', progress: '进展' }
// The member's own report (member_report tool) next to what the plugin's file snapshot found, shown on the task card.
function reportHtml(t) {
  const r = t.report
  const chg = t.changes || []
  const finished = ['succeeded', 'failed', 'cancelled', 'canceled'].includes(t.status)
  const flagged = chg.some((c) => c.mismatch)
  const touched = chg.some((c) => (c.added.length + c.modified.length + c.deleted.length) > 0)
  if (!r && !touched) return finished ? '<div class="small" data-report="none"><span class="chip warn">成员未提交汇报</span></div>' : ''
  const li = (arr) => arr.map((f) => '<li><code>' + esc(f.path || f.desc) + '</code>' + (f.why ? ' — ' + esc(f.why) : '') + '</li>').join('')
  let h = '<details class="rep" data-report="' + esc(r ? r.status : 'none') + '"' + (flagged ? ' open' : '') + '><summary>'
  h += r ? '<span class="chip ' + (r.status === 'done' ? 'ok' : r.status === 'blocked' ? 'bad' : 'warn') + '">汇报：' + esc(RSTAT[r.status] || r.status) + '</span> ' + esc(String(r.summary || '').slice(0, 90))
    : '<span class="chip warn">无成员汇报</span> 以文件快照差异为准'
  if (flagged) h += ' <span class="chip bad" data-flag="mismatch">汇报与实际不符</span>'
  h += '</summary>'
  if (r) {
    h += '<div class="small" style="margin-top:6px;color:var(--text)">' + esc(r.summary || '') + '</div>'
    if ((r.filesChanged || []).length) h += '<div class="small" style="margin-top:6px">成员自报改动的文件</div><ul class="small">' + li(r.filesChanged) + '</ul>'
    if ((r.outOfScope || []).length) h += '<div class="small" style="margin-top:6px;color:var(--warn)">自报的越界改动</div><ul class="small">' + li(r.outOfScope) + '</ul>'
    if (r.unfinished) h += '<div class="small" style="margin-top:6px">未完成：' + esc(r.unfinished) + '</div>'
    if (r.notes) h += '<div class="small mute" style="margin-top:6px">备注：' + esc(r.notes) + '</div>'
  }
  for (const c of chg) {
    const all = [].concat(c.added.map((x) => '+ ' + x), c.modified.map((x) => '~ ' + x), c.deleted.map((x) => '- ' + x))
    h += '<div class="small" style="margin-top:8px" data-seg="' + c.seg + '">文件快照（' + esc(c.role || '成员') + '，' + esc({ finish: '收工', cancel: '取消', reassign: '改派前' }[c.endedBy] || c.endedBy) + '）：' + (all.length ? all.length + ' 个文件有变化' : '没有文件变化') + (c.truncated ? '（目录过大，快照被截断）' : '') + '</div>'
    if (all.length) h += '<ul class="small"><li>' + all.map(esc).join('</li><li>') + '</li></ul>'
    if (c.unreported.length) h += '<div class="small" style="color:var(--bad)" data-flag="unreported">汇报未提及: ' + c.unreported.map(esc).join('、') + '</div>'
    if (c.reportedUnchanged.length) h += '<div class="small" style="color:var(--bad)" data-flag="phantom">汇报称改了但未发现改动: ' + c.reportedUnchanged.map(esc).join('、') + '</div>'
  }
  return h + '</details>'
}

// ---------- member form ----------
async function viewMember(teamId, role) {
  const nav = NAV
  setTimer(null)
  await loadAll()
  const r = await j('/teams/' + encodeURIComponent(teamId))
  if (nav !== NAV) return
  if (!r.ok) { $app.innerHTML = head('小队不存在', '#/') + '<div class="empty">' + esc(r.error || '') + '</div>'; return }
  const team = r.team
  const isEdit = role !== 'new'
  const m = isEdit ? ((team.members || []).find((x) => x.role === role) || {}) : { lifecycle: 'ephemeral', mode: 'write', maxConcurrent: 1, preset: (OPTIONS.presets[0] || 'dispatch-worker') }
  if (isEdit && !m.role) { $app.innerHTML = head('成员不存在', '#/team/' + encodeURIComponent(teamId)) + '<div class="empty">没有成员 ' + esc(role) + '</div>'; return }
  const st = { lifecycle: m.lifecycle || 'ephemeral', mode: m.mode || 'write' }
  const modelVal = m.model ? (m.provider || '') + '|' + m.model : ''
  const modelOpts = ['<option value="">默认模型</option>'].concat(OPTIONS.models.map((x) => { const v = x.provider + '|' + x.model; return '<option value="' + esc(v) + '"' + (v === modelVal ? ' selected' : '') + '>' + esc(x.provider + '/' + x.model) + '</option>' })).join('')
  const presetOpts = OPTIONS.presets.map((p) => '<option value="' + esc(p) + '"' + (p === m.preset ? ' selected' : '') + '>' + esc(p) + '</option>').join('')
  const thinkOpts = THINK.map(([v, l]) => '<option value="' + v + '"' + (v === (m.thinking || '') ? ' selected' : '') + '>' + l + '</option>').join('')
  const seg = (id, items, cur) => '<div class="seg" id="' + id + '">' + items.map(([v, l]) => '<button type="button" data-v="' + v + '" class="' + (v === cur ? 'on' : '') + '">' + l + '</button>').join('') + '</div>'
  $app.innerHTML = head(isEdit ? '编辑成员 · ' + role : '添加成员', '#/team/' + encodeURIComponent(teamId)) + '<div class="cols"><div class="form">' +
    '<div class="group"><h3>基本信息</h3>' +
    '<label class="f"><span>名字 <b>*</b></span><input type="text" id="m-role" maxlength="40" placeholder="例如：writer" value="' + esc(m.role || '') + '"' + (isEdit ? ' disabled' : '') + '>' + (isEdit ? '<div class="hint">名字是成员标识，创建后不可改；要改名请删除后重建。</div>' : '') + '</label>' +
    '<label class="f"><span>简介（职责说明，调度员据此选人）</span><textarea id="m-desc" maxlength="400" placeholder="这个成员擅长什么、不该做什么">' + esc(m.description || '') + '</textarea></label>' +
    '<label class="f"><span>生命周期</span>' + seg('m-life', [['ephemeral', '短工'], ['resident', '常驻']], st.lifecycle) + '<div class="hint">短工：每个任务新建会话，结束归档；常驻：复用同一个会话。</div></label></div>' +
    '<div class="group"><h3>能力与权限</h3><div class="row2">' +
    '<label class="f"><span>预设</span><select id="m-preset">' + presetOpts + '</select></label>' +
    '<label class="f"><span>模型</span><select id="m-model">' + modelOpts + '</select></label></div><div class="row2">' +
    '<label class="f"><span>思考档位</span><select id="m-think">' + thinkOpts + '</select></label>' +
    '<label class="f"><span>并发上限</span><input type="number" id="m-conc" min="1" max="8" value="' + esc(m.maxConcurrent || 1) + '"></label></div>' +
    '<label class="f"><span>权限</span>' + seg('m-mode', [['readonly', '只读'], ['write', '可写'], ['auto', '自动']], st.mode) + '<div class="hint" id="m-mode-hint"></div></label>' +
    '<label class="f" id="m-globs-wrap"><span>可写范围（globs，逗号分隔，留空 = 工作目录内都可写）</span><input type="text" id="m-globs" placeholder="**/*.md, docs/**" value="' + esc((m.writeGlobs || []).join(', ')) + '"></label></div>' +
    '<div class="group"><h3>运行环境</h3><label class="f"><span>工作目录</span><input type="text" id="m-cwd" placeholder="留空 = 小队工作区 ' + esc(team.project || '') + '" value="' + esc(m.cwd || '') + '">' +
    '<div class="hint">成员创建时固定，调度员派任务时不能改。' + (isEdit ? '<span class="warn"> 修改后常驻会话会在下次派单时重建。</span>' : '') + '</div></label></div>' +
    '<div class="actions"><button class="btn" id="m-save">' + (isEdit ? '保存' : '添加') + '</button><button class="btn ghost" id="m-cancel">取消</button></div></div>' +
    '<div class="card preview"><h4>预览</h4><div id="pv"></div></div></div>'
  const $ = (id) => document.getElementById(id)
  const segBind = (id, key, after) => document.querySelectorAll('#' + id + ' button').forEach((b) => b.onclick = () => { document.querySelectorAll('#' + id + ' button').forEach((x) => x.classList.remove('on')); b.classList.add('on'); st[key] = b.dataset.v; after() })
  const refresh = () => {
    $('m-globs-wrap').style.display = st.mode === 'write' ? 'block' : 'none'
    const h = $('m-mode-hint')
    h.className = 'hint' + (st.mode === 'auto' ? ' warn' : '')
    h.textContent = { readonly: '只能读文件和跑只读命令，不能改任何东西。', write: '可以改工作目录里的文件；越权命令仍走审批。', auto: '放宽审批：只在受限沙箱内自动放行，风险最高，请谨慎。' }[st.mode]
    $('pv').innerHTML = '<h3 style="margin:0 0 4px">' + esc($('m-role').value || '未命名成员') + '</h3><div class="intro">' + esc($('m-desc').value || '（未写职责简介）') + '</div>' +
      '<div class="chips"><span class="chip">' + LIFE[st.lifecycle] + '</span><span class="chip ' + (st.mode === 'auto' ? 'warn' : '') + '">' + MODE[st.mode] + (st.mode === 'write' && $('m-globs').value.trim() ? '（' + esc($('m-globs').value.trim()) + '）' : '') + '</span><span class="chip">' + esc($('m-model').selectedOptions[0].textContent) + '</span></div>' +
      '<div class="small mute" style="margin-top:8px">目录：' + esc($('m-cwd').value.trim() || team.project || '—') + '</div>'
  }
  segBind('m-life', 'lifecycle', refresh); segBind('m-mode', 'mode', refresh)
  for (const id of ['m-role', 'm-desc', 'm-globs', 'm-cwd']) $(id).oninput = refresh
  for (const id of ['m-model', 'm-preset', 'm-think']) $(id).onchange = refresh
  $('m-cancel').onclick = () => go('#/team/' + encodeURIComponent(teamId))
  $('m-save').onclick = async () => {
    const name = $('m-role').value.trim()
    if (!name) { toast('请填写名字', true); $('m-role').focus(); return }
    if (!isEdit && (team.members || []).some((x) => x.role === name)) { toast('已有同名成员', true); return }
    const [provider, model] = $('m-model').value ? $('m-model').value.split('|') : [undefined, undefined]
    const member = {
      ...m, role: name, description: $('m-desc').value.trim() || undefined, lifecycle: st.lifecycle, mode: st.mode,
      writeGlobs: st.mode === 'write' ? $('m-globs').value.split(',').map((x) => x.trim()).filter(Boolean) : undefined,
      preset: $('m-preset').value, provider, model, thinking: $('m-think').value || undefined,
      maxConcurrent: Number($('m-conc').value) || 1, cwd: $('m-cwd').value.trim() || undefined,
    }
    const members = isEdit ? (team.members || []).map((x) => x.role === role ? member : x) : (team.members || []).concat([member])
    const u = await j('/teams/' + encodeURIComponent(teamId), { method: 'PATCH', body: { members } })
    if (u.ok) { toast('已保存'); go('#/team/' + encodeURIComponent(teamId)) } else toast(u.error || '保存失败', true)
  }
  refresh()
}

// ---------- router ----------
async function route() {
  NAV++
  setTimer(null)
  const h = location.hash.replace(/^#/, '') || '/'
  const parts = h.split('/').filter(Boolean).map(decodeURIComponent)
  try {
    if (!parts.length) await viewList()
    else if (parts[0] === 'new') await viewNew()
    else if (parts[0] === 'team' && parts.length === 2) await viewTeam(parts[1])
    else if (parts[0] === 'team' && parts[2] === 'edit') await viewEdit(parts[1])
    else if (parts[0] === 'team' && parts[2] === 'member') await viewMember(parts[1], parts[3] || 'new')
    else await viewList()
  } catch (error) { if (error !== PAIR) $app.innerHTML = '<div class="empty">页面出错：' + esc(error) + '</div>' }
}
window.addEventListener('hashchange', route)
route()
`

export function teamsPageHtml() {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>智能体小队</title><style>${TEAMS_PAGE_CSS}</style></head><body><div id="app"><div class="empty">加载中…</div></div><script>${TEAMS_PAGE_JS}</script></body></html>`
}
