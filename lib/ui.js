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
.avatar{width:28px;height:28px;object-fit:contain;flex:none;border-radius:8px;background:var(--panel2);border:1px solid var(--line);padding:2px;vertical-align:middle}
.avatar.lg{width:36px;height:36px;padding:3px}.avatar.sm{width:20px;height:20px;padding:1px;border-radius:6px}
.mrow{display:flex;gap:12px;align-items:flex-start}.mrow .avatar{margin-top:2px}
.av-pick{display:flex;flex-wrap:wrap;gap:8px;margin-top:6px}.av-pick button{background:var(--panel2);border:1px solid var(--line);border-radius:10px;padding:6px;cursor:pointer;color:var(--mute)}.av-pick button.on{border-color:var(--acc);color:var(--text);box-shadow:0 0 0 1px var(--acc)}.av-pick button img{display:block}.av-pick .lab{display:block;font-size:11px;margin-top:4px;text-align:center}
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
.brief{margin-top:6px;font-size:12px;color:var(--mute)}.brief b{color:var(--text);font-weight:500}
.vbox{display:flex;gap:6px;align-items:center;margin-top:6px}.vbox select{width:auto;padding:2px 6px;font-size:12px}
.gwrap{display:grid;grid-template-columns:minmax(0,1fr) 310px;gap:14px;align-items:start}
@media(max-width:900px){.gwrap{grid-template-columns:1fr}}
svg.graph{width:100%;height:auto;aspect-ratio:900/520;background:var(--panel);border:1px solid var(--line);border-radius:12px;touch-action:none;user-select:none;display:block}
svg.graph .node{cursor:grab}svg.graph .node.drag{cursor:grabbing}
svg.graph .node text{fill:var(--text);font-size:12px;text-anchor:middle;pointer-events:none}
svg.graph .node .sub{fill:var(--mute);font-size:10px}
svg.graph .edge path{fill:none;stroke:#4a5370;opacity:.85}
svg.graph .edge.acc path{stroke:var(--acc)}svg.graph .edge.ok path{stroke:var(--ok)}svg.graph .edge.bad path{stroke:var(--bad)}svg.graph .edge.warn path{stroke:var(--warn)}
svg.graph .edge text{fill:var(--mute);font-size:11px;text-anchor:middle}
svg.graph .edge.hot path{opacity:1;filter:drop-shadow(0 0 4px #9fb2ff)}svg.graph .edge.hot text{fill:var(--text)}
svg.graph .edge.dim{opacity:.25}
.replay{display:flex;gap:8px;align-items:center;margin-top:10px}.replay input[type=range]{flex:1;accent-color:var(--acc)}
.evl{max-height:340px;overflow:auto}.evl .ev{padding:6px 0;border-top:1px solid var(--line);font-size:12px}.evl .ev:first-child{border-top:0}
.evl .ev.cur{background:var(--panel2);border-radius:6px;padding:6px}
.legend{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}
.avatar.is-busy{border-color:var(--warn)}
@media (prefers-reduced-motion: reduce){
  .avatar.is-busy{border-color:var(--warn)}
}
`

export const TEAMS_PAGE_JS = String.raw`
const BASE = location.pathname.replace(/\/ui\/teams.*$/, '')
const API = BASE + '/api'
const MODE = { readonly: '只读', write: '可写', auto: '自动' }
const LIFE = { ephemeral: '短工', resident: '常驻' }
const THINK = [['', '默认'], ['off', '关闭'], ['low', '低'], ['medium', '中'], ['high', '高']]
const $app = document.getElementById('app')
let OPTIONS = { workspaces: [], presets: [], models: [] }
// The page is per session: ?session=<DSH session id> names a dispatcher session or one of its members; everything shown
// (teams, drafts, audit, graph) is that session's own dispatcher. There is no all-dispatchers view.
const SESSION = new URLSearchParams(location.search).get('session') || ''
let ACTOR = ''
let SCOPE_NOTE = ''
const AQ = () => (ACTOR ? '?actor=' + encodeURIComponent(ACTOR) : '')
async function resolveScope() {
  if (!SESSION) { SCOPE_NOTE = '合奏现在按会话查看：在 DSH 里打开调度员会话（或它派出的成员会话），点会话顶部的「合奏」标签。这个页面只管那个会话自己的小队，需要带上 ?session=会话ID。'; return false }
  const c = await j('/session-context?sessionId=' + encodeURIComponent(SESSION))
  if (c.kind === 'dispatcher' || c.kind === 'member') { ACTOR = c.actor; return true }
  SCOPE_NOTE = '这个会话不属于任何调度员的小队，没有可管理的小队。'
  return false
}
let timer = null
let NAV = 0 // bumped on every navigation; stale async renders check it and bail
let CLEANUP = null // view-owned resources (EventSource, play timer) released on navigation
let TEAMS = [] // last loaded teams (verify buttons offer their read-only members)
const AVATAR_IDS = ['baton', 'violin', 'cello', 'flute', 'trumpet', 'piano', 'tuning-fork', 'metronome']
const AVATAR_LABEL = { baton: '指挥棒', violin: '小提琴', cello: '大提琴', flute: '长笛', trumpet: '小号', piano: '钢琴', 'tuning-fork': '音叉', metronome: '节拍器' }
const WRITER_AV = ['violin', 'cello', 'flute', 'trumpet', 'piano']
function avatarOf(m, members) {
  const a = String((m && m.avatar) || '')
  if (AVATAR_IDS.indexOf(a) >= 0) return a
  if (m && m.kind === 'verifier') return 'tuning-fork'
  const peers = (members || []).filter((x) => x && x.kind !== 'verifier')
  let i = 0
  for (let k = 0; k < peers.length; k++) if (peers[k].role === (m && m.role)) { i = k; break }
  return WRITER_AV[i % 5]
}
function avatarSrc(id, ext) {
  return BASE + '/ui/avatars/' + encodeURIComponent(id) + (ext ? '.' + ext : '')
}
function avatarCanAnimate() {
  if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return false
  return !!(OPTIONS.avatars && OPTIONS.avatars.animated)
}
function avatarPlay(el, on) {
  if (!el) return
  const href = el.tagName === 'image' || el.tagName === 'IMAGE'
  const setSrc = (v) => { if (href) el.setAttribute('href', v); else el.src = v }
  const getSrc = () => href ? (el.getAttribute('href') || '') : (el.src || '')
  const stat = el.getAttribute('data-static')
  const webp = el.getAttribute('data-webp')
  const gif = el.getAttribute('data-gif')
  if (!on || !avatarCanAnimate()) {
    el.removeAttribute('data-live')
    el.onerror = null
    if (stat) setSrc(stat)
    return
  }
  el.setAttribute('data-live', '1')
  const tryGif = function () {
    el.onerror = function () { el.onerror = null; if (stat) setSrc(stat) }
    if (gif) setSrc(gif)
    else if (stat) setSrc(stat)
  }
  if (webp) {
    el.onerror = tryGif
    setSrc(webp)
  } else {
    tryGif()
  }
}
function bindAvatarMotion(root) {
  root = root || document
  const els = root.querySelectorAll ? root.querySelectorAll('img.avatar[data-static], image[data-static]') : []
  els.forEach(function (el) {
    if (el.getAttribute('data-avbound')) return
    el.setAttribute('data-avbound', '1')
    const host = el.closest('g.node') || el
    host.addEventListener('mouseenter', function () { avatarPlay(el, true) })
    host.addEventListener('mouseleave', function () {
      const busy = el.classList.contains('is-busy') || (host.classList && host.classList.contains('is-busy'))
      avatarPlay(el, busy)
    })
    if (el.classList.contains('is-busy') || (host.classList && host.classList.contains('is-busy'))) avatarPlay(el, true)
  })
}
function avatarImg(id, cls, busy) {
  const k = id || 'violin'
  const stat = avatarSrc(k)
  const play = !!(busy && (OPTIONS.avatars && OPTIONS.avatars.animated) && !(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches))
  const src = play ? avatarSrc(k, 'webp') : stat
  return '<img class="avatar' + (cls ? ' ' + cls : '') + (busy ? ' is-busy' : '') + '" data-avatar="' + esc(k) + '" data-static="' + stat + '" data-webp="' + avatarSrc(k, 'webp') + '" data-gif="' + avatarSrc(k, 'gif') + '" src="' + src + '" alt="' + esc(AVATAR_LABEL[k] || k) + '" width="28" height="28">'
}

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
  const stale = /[?&]pair=/.test(location.search) ? '<p class="hint warn">地址里带了配对码，但它无效：已经用过、已过期，或被后来生成的新配对码替换了（同一时间只有最新的一个配对码有效）。请重新获取最新的配对链接再打开。</p>' : ''
  $app.innerHTML = '<div class="empty"><h3>需要用户配对</h3>' + stale + '<p>这个页面还没有用户身份。DSH 启动时会在终端（标准输出）打印一次性配对链接：</p><p><code>…/dispatch-board/ui/teams?pair=一次性配对码</code></p><p class="mute">在这个浏览器里打开该链接即可（15 分钟内有效，只能用一次）。令牌只放在浏览器的 HttpOnly Cookie 里，页面脚本、调度员和 worker 都读不到。</p></div>'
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
  const [o, t] = await Promise.all([j('/options'), j('/teams' + AQ())])
  OPTIONS = o.options || OPTIONS
  TEAMS = t.items || []
  return t.items || []
}

// ---------- list ----------
async function viewList() {
  const nav = NAV
  const draw = async () => {
    const teams = await loadAll()
    const drafts = (await j('/requests' + AQ())).items || []
    const audit = (await j('/audit' + AQ())).items || []
    const prefs = await j('/permission-prefs')
    if (nav !== NAV) return
    let html = head('合奏 · 本会话的小队', '', '<button class="btn ghost" data-go="#/graph">协作图 / 回放</button><button class="btn" data-go="#/new">+ 新建小队</button>')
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
    bindAvatarMotion()
    bindDrafts()
    bindPrefs()
  }
  await draw()
  let busy = false
  if (nav === NAV) setTimer(() => { if (busy || document.querySelector('.dlg') || document.querySelector('[data-draft]') || document.querySelector('details[open]')) return; busy = true; draw().catch(() => {}).finally(() => { busy = false }) }) // no auto-redraw while a draft card is open (it holds unsaved edits)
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
    (isEdit ? '' : '<input type="hidden" id="f-mgr" value="' + esc(ACTOR) + '"><div class="hint">创建后归本会话的调度员托管，调度员不用再自己认领，也不会产生「自行加入范围」的汇报。</div>') +
    verifyGroupHtml(t) +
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
  bindVerifyGroup()
  $('f-save').onclick = async () => {
    const name = $('f-name').value.trim()
    if (!name) { toast('请填写名字', true); $('f-name').focus(); return }
    const project = projectVal()
    if (!project) { toast('请选择工作区', true); return }
    const verify = verifyFormValue(t)
    await onSave({ name, description: $('f-desc').value.trim(), project, enabled: isEdit ? enabledVal() : true, managedBy: (!isEdit && $('f-mgr') && $('f-mgr').value) || undefined, ...(verify ? { verify } : {}) })
  }
  pv()
}
async function viewNew() {
  const nav = NAV
  setTimer(null)
  await loadAll()
  if (nav !== NAV) return
  const t = { name: '', description: '', project: (OPTIONS.workspaces[0] || {}).path || '', members: [] }
  $app.innerHTML = head('创建小队', '#/') + teamFormHtml(t, false)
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
      (team.source === 'file' ? '<span class="chip">文件声明（修改以覆盖层保存）</span>' : '') + verifyPolicyChip(r.verifyPolicy) + '</div></div>'
    html += '<div class="section"><h2>成员 <span class="chip">' + (team.members || []).length + '</span><span class="sp"></span><button class="btn sm" data-go="#/team/' + eid + '/member/new">添加成员</button></h2><div class="card">'
    if (!(team.members || []).length) html += '<div class="mute">还没有成员。添加成员后，调度员才能把任务派给这支小队。</div>'
    html += (team.members || []).map((m) => {
      const b = busyOf(team, m.role), free = b.free !== false && !(b.running > 0)
      return '<div class="mrow">' + avatarImg(avatarOf(m, team.members), 'lg', !free) + '<div class="main"><div><span class="nm">' + esc(m.role) + '</span> <span class="chip">' + (LIFE[m.lifecycle] || '短工') + '</span> <span class="chip ' + (m.mode === 'auto' ? 'warn' : m.mode === 'readonly' ? 'ok' : '') + '">' + esc(modeText(m)) + '</span> <span class="chip">' + esc(modelText(m)) + '</span>' + (m.kind === 'verifier' ? ' <span class="chip acc" data-kind="verifier">验收成员</span>' : '') +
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
    bindAvatarMotion()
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
  let busy = false // never stack redraws: a slow /tasks must not pile up requests every 4 s
  if (nav === NAV) setTimer(() => { const a = document.activeElement; if (busy || (a && a.matches && a.matches('[data-vsel]')) || document.querySelector('details.rep[open]')) return; busy = true; draw().catch(() => {}).finally(() => { busy = false }) })
}
function taskTable(rows, emptyText) {
  if (!rows.length) return '<div class="empty" style="padding:18px">' + esc(emptyText) + '</div>'
  const S = { running: '运行中', queued: '排队', succeeded: '完成', failed: '失败', cancelled: '已取消', canceled: '已取消', 'pending-approval': '待审批', 'needs-takeover': '待接管' }
  return '<div class="card" style="padding:4px 8px"><table><thead><tr><th>任务</th><th>成员</th><th>状态</th><th>最近进展 / 成员汇报</th></tr></thead><tbody>' + rows.map((t) =>
    '<tr data-task="' + esc(t.id) + '"><td>' + esc(t.goal || t.title || t.id) + '<div class="small mute">' + esc(t.id) + '</div></td><td>' + (t.role ? avatarImg(avatarOf({ role: t.role, kind: t.kind === 'verify' ? 'verifier' : undefined, avatar: t.avatar }, (TEAMS.find((x) => x.id === t.teamId) || {}).members), 'sm', t.status === 'running') + ' ' + esc(t.role) : '—') + '</td><td><span class="chip ' + (t.status === 'succeeded' ? 'ok' : t.status === 'failed' ? 'bad' : 'warn') + '">' + esc(S[t.status] || t.status) + '</span>' + swarmChips(t) + '</td><td class="mute">' + esc((t.lastSummary || '').slice(0, 140)) + briefHtml(t) + verifyBox(t) + reportHtml(t) + '</td></tr>').join('') + '</tbody></table></div>'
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
    '<label class="f" style="display:flex;gap:8px;align-items:flex-start"><input type="checkbox" id="m-verifier"' + (m.kind === 'verifier' ? ' checked' : '') + ' style="margin-top:4px"><span>验收成员<div class="hint">复查别的成员完成的改动（看差异、跑测试），用 verdict 给出通过 / 不通过；问题会交回写手修。验收成员固定为只读，不能改文件；建议选与写手不同的模型。</div></span></label>' +
    '<label class="f"><span>头像</span><div class="av-pick" id="m-avatar" data-avatar="' + esc(m.avatar || '') + '">' + AVATAR_IDS.map((id) => '<button type="button" data-av="' + id + '" class="' + (m.avatar === id ? 'on' : '') + '">' + avatarImg(id) + '<span class="lab">' + esc(AVATAR_LABEL[id]) + '</span></button>').join('') + '</div><div class="hint">不选则按角色自动分配：写手循环小提琴 / 大提琴 / 长笛 / 小号 / 钢琴，验收成员为音叉。调度员固定指挥棒，监控为节拍器。</div></label>' +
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
    const avNow = $('m-avatar').dataset.avatar || avatarOf({ role: $('m-role').value, kind: $('m-verifier').checked ? 'verifier' : undefined }, team.members)
    $('pv').innerHTML = avatarImg(avNow, 'lg') + '<h3 style="margin:4px 0 4px">' + esc($('m-role').value || '未命名成员') + '</h3><div class="intro">' + esc($('m-desc').value || '（未写职责简介）') + '</div>' +
      '<div class="chips"><span class="chip">' + LIFE[st.lifecycle] + '</span><span class="chip ' + (st.mode === 'auto' ? 'warn' : '') + '">' + MODE[st.mode] + (st.mode === 'write' && $('m-globs').value.trim() ? '（' + esc($('m-globs').value.trim()) + '）' : '') + '</span><span class="chip">' + esc($('m-model').selectedOptions[0].textContent) + '</span></div>' +
      '<div class="small mute" style="margin-top:8px">目录：' + esc($('m-cwd').value.trim() || team.project || '—') + '</div>'
    bindAvatarMotion()
  }
  segBind('m-life', 'lifecycle', refresh); segBind('m-mode', 'mode', refresh)
  const syncVerifier = () => {
    const on = $('m-verifier').checked
    if (on) { st.mode = 'readonly'; document.querySelectorAll('#m-mode button').forEach((x) => x.classList.toggle('on', x.dataset.v === 'readonly')) }
    document.querySelectorAll('#m-mode button').forEach((x) => { x.disabled = on && x.dataset.v !== 'readonly' })
    refresh()
  }
  $('m-verifier').onchange = syncVerifier
  document.querySelectorAll('#m-avatar button').forEach((b) => b.onclick = () => {
    const on = b.classList.contains('on')
    document.querySelectorAll('#m-avatar button').forEach((x) => x.classList.remove('on'))
    if (!on) { b.classList.add('on'); $('m-avatar').dataset.avatar = b.dataset.av } else { $('m-avatar').dataset.avatar = '' }
    refresh()
  })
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
      kind: $('m-verifier').checked ? 'verifier' : undefined,
      avatar: $('m-avatar').dataset.avatar || undefined,
    }
    if (member.kind === 'verifier') { member.mode = 'readonly'; member.writeGlobs = undefined }
    const members = isEdit ? (team.members || []).map((x) => x.role === role ? member : x) : (team.members || []).concat([member])
    const u = await j('/teams/' + encodeURIComponent(teamId), { method: 'PATCH', body: { members } })
    if (u.ok) { toast('已保存'); go('#/team/' + encodeURIComponent(teamId)) } else toast(u.error || '保存失败', true)
  }
  refresh()
}

// ---------- swarm-inspired widgets: brief / verification / monitor chips, verify button ----------
const VST = { suggested: '待验收', verifying: '验收中', fixing: '验收未通过·修复中', passed: '验收通过', failed: '验收未通过', unknown: '验收无结论', error: '验收出错', skipped: '无改动·未验收', cancelled: '验收已取消', unavailable: '没有可用的验收成员' }
const VTONE = { passed: 'ok', failed: 'bad', error: 'bad', fixing: 'warn', verifying: 'acc', suggested: 'warn', unknown: 'warn', unavailable: 'bad' }
const MKIND = { stuck: '疑似卡住', 'idle-running': '成员已停但任务未结束', 'all-quiet': '全员空闲但有未了结的事' }
const VPOL = { off: '不验收', suggest: '建议验收', auto: '自动验收' }
function verifyPolicyChip(vp) {
  if (!vp) return ''
  return '<span class="chip ' + (vp.policy === 'auto' ? 'acc' : vp.policy === 'suggest' ? 'warn' : '') + '" data-verify-policy="' + esc(vp.policy) + '">' + esc(VPOL[vp.policy] || vp.policy) + (vp.policy !== 'off' ? '（最多 ' + esc(vp.maxRounds || 2) + ' 轮' + (vp.role ? '，' + esc(vp.role) : '') + '）' : '') + (vp.source === 'default' && vp.policy !== 'off' ? ' · 默认' : '') + '</span>'
}
function lastBriefCheck(t) { const c = (t.changes || []).slice().reverse().find((x) => x.briefCheck); return c ? c.briefCheck : null }
function swarmChips(t) {
  let h = ''
  if (t.kind === 'verify') h += ' <span class="chip acc" data-chip="verify-task">验收任务·第 ' + esc(t.round || 1) + ' 轮 → ' + esc(String(t.verifiesTaskId || '').slice(0, 13)) + '</span>'
  const bc = lastBriefCheck(t)
  if (bc && bc.flagged) {
    const paths = (bc.forbidden || []).concat(bc.outsideOwns || []).map((x) => x.path + (x.disclosed ? '' : '（未申报）'))
    h += ' <span class="chip bad" data-flag="brief" title="' + esc(paths.join('、')) + '">简报越界 ' + paths.length + '</span>'
  }
  const v = t.verification
  if (v && v.status) h += ' <span class="chip ' + (VTONE[v.status] || '') + '" data-chip="verification" data-vstatus="' + esc(v.status) + '">' + esc(VST[v.status] || v.status) + (v.round && ['verifying', 'fixing', 'passed', 'failed'].includes(v.status) ? ' ' + esc(v.round) + '/' + esc(v.maxRounds || v.round) : '') + '</span>'
  if (t.monitor && t.monitor.kind) h += ' <span class="chip warn" data-chip="monitor">监控：' + esc(MKIND[t.monitor.kind] || t.monitor.kind) + '</span>'
  return h
}
function briefHtml(t) {
  const b = t.brief
  if (!b) return ''
  const bits = []
  if ((b.owns || []).length) bits.push('<b>负责</b> ' + b.owns.map(esc).join('、'))
  if ((b.mustNotTouch || []).length) bits.push('<b>不要碰</b> ' + b.mustNotTouch.map(esc).join('、'))
  if (b.done) bits.push('<b>完成标准</b> ' + esc(b.done))
  return '<div class="brief" data-brief>' + bits.join(' · ') + '</div>'
}
function verifierChoices(t) {
  const v = t.verification || {}
  if ((v.candidates || []).length) return v.candidates.map((c) => ({ teamId: c.teamId, role: c.role, label: c.role + (c.kind === 'verifier' ? '（验收）' : '') + (c.sameModel ? ' · 同模型' : ''), pick: c.kind === 'verifier' && !c.sameModel }))
  const team = TEAMS.find((x) => x.id === t.teamId)
  return ((team && team.members) || []).filter((m) => m.mode === 'readonly' && m.role !== t.role).map((m) => ({ teamId: team.id, role: m.role, label: m.role + (m.kind === 'verifier' ? '（验收）' : ''), pick: m.kind === 'verifier' }))
}
function verifyBox(t) {
  if (t.kind === 'verify' || t.status !== 'succeeded') return ''
  const v = t.verification || {}
  if (['verifying', 'fixing', 'passed'].includes(v.status)) return ''
  const ch = verifierChoices(t)
  if (!ch.length) return ''
  const first = ch.findIndex((c) => c.pick)
  return '<div class="vbox"><select data-vsel="' + esc(t.id) + '">' + ch.map((c, i) => '<option value="' + esc(c.teamId + '|' + c.role) + '"' + (i === (first < 0 ? 0 : first) ? ' selected' : '') + '>' + esc(c.label) + '</option>').join('') + '</select><button class="btn ghost sm" data-verify="' + esc(t.id) + '">交给验收</button></div>'
}
$app.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-verify]')
  if (!b) return
  const id = b.getAttribute('data-verify')
  const sel = document.querySelector('[data-vsel="' + CSS.escape(id) + '"]')
  const [team, role] = String(sel ? sel.value : '').split('|')
  b.disabled = true
  const r = await j('/tasks/' + encodeURIComponent(id) + '/verify', { method: 'POST', body: { team, role } })
  if (r.ok) toast('已交给 ' + role + ' 验收' + ((r.warnings || []).length ? '：' + r.warnings[0] : '')); else { toast(r.error || '验收没有派出', true); b.disabled = false }
})
function verifyGroupHtml(t) {
  const hasV = (t.members || []).some((m) => m.kind === 'verifier')
  const cur = (t.verify && t.verify.policy) || (hasV ? 'auto' : 'off')
  const rounds = (t.verify && t.verify.maxRounds) || 2
  const ro = (t.members || []).filter((m) => m.mode === 'readonly')
  const seg = '<div class="seg" id="f-vp">' + [['off', '不验收'], ['suggest', '建议'], ['auto', '自动']].map(([v, l]) => '<button type="button" data-v="' + v + '" class="' + (v === cur ? 'on' : '') + '">' + l + '</button>').join('') + '</div>'
  return '<label class="f"><span>改动验收</span>' + seg +
    '<div class="row2" style="margin-top:8px"><select id="f-vrounds">' + [1, 2, 3].map((n) => '<option value="' + n + '"' + (n === rounds ? ' selected' : '') + '>最多 ' + n + ' 轮</option>').join('') + '</select>' +
    '<select id="f-vrole"><option value="">自动挑验收成员</option>' + ro.map((m) => '<option value="' + esc(m.role) + '"' + (t.verify && t.verify.role === m.role ? ' selected' : '') + '>' + esc(m.role) + (m.kind === 'verifier' ? '（验收）' : '') + '</option>').join('') + '</select></div>' +
    '<div class="hint">有验收成员时默认「自动」：写手完成后插件直接交给验收成员，不通过就把问题退回写手修，到轮数上限为止；验收结束前不会中途叫醒调度员。「建议」只提醒调度员安排验收。只有你能设置；调度员只能提出变更请求。</div></label>'
}
function verifyFormValue(t) {
  const on = document.querySelector('#f-vp button.on')
  if (!on) return null
  const hasV = (t.members || []).some((m) => m.kind === 'verifier')
  const v = { policy: on.dataset.v, maxRounds: Number(document.getElementById('f-vrounds').value) || 2 }
  const role = document.getElementById('f-vrole').value
  if (role) v.role = role
  const before = t.verify || { policy: hasV ? 'auto' : 'off', maxRounds: 2 }
  const same = before.policy === v.policy && (before.maxRounds || 2) === v.maxRounds && (before.role || '') === (v.role || '')
  return same ? null : v
}
function bindVerifyGroup() {
  document.querySelectorAll('#f-vp button').forEach((b) => b.onclick = () => { document.querySelectorAll('#f-vp button').forEach((x) => x.classList.remove('on')); b.classList.add('on') })
}

// ---------- interaction graph + replay (built from the plugin's event stream; labels only, no message bodies) ----------
const EDGE_TEXT = { message: '用户消息', reply: '回复用户', confirm: '用户确认', dispatch: '派单', note: '插话', cancel: '取消', reassign: '改派', report: '成员汇报', done: '完成', failed: '失败', verify: '送验收', resubmit: '复验', problems: '退回问题', verdict: '验收结论', 'approval-ask': '请求审批', approval: '审批结果', nudge: '监控提醒', other: '其他' }
const EDGE_TONE = { problems: 'bad', failed: 'bad', cancel: 'bad', nudge: 'warn', 'approval-ask': 'warn', approval: 'warn', verify: 'acc', resubmit: 'acc', verdict: 'ok', done: 'ok' }
const NODE_FILL = { user: '#3d54b8', dispatcher: '#6f8cff', monitor: '#b8862f', verifier: '#2f8f68', member: '#3a4157' }
const GW = 900, GH = 520
function gNode(id, info) {
  const known = info[id]
  if (known) return known
  if (id === 'user') return { id, kind: 'user', label: '用户' }
  if (id === 'dispatcher') return { id, kind: 'dispatcher', label: '调度员' }
  if (id === 'monitor') return { id, kind: 'monitor', label: '看板监控' }
  const m = /^m:([^/]*)\/(.*)$/.exec(id)
  return { id, kind: 'member', label: m ? m[2] : id, teamId: m && m[1] !== '-' ? m[1] : null }
}
function gBuild(rows, info) {
  const nodes = new Map(), edges = new Map()
  const touch = (id) => { if (!nodes.has(id)) nodes.set(id, { ...gNode(id, info), weight: 0 }); nodes.get(id).weight++ }
  for (const r of rows) {
    touch(r.from); touch(r.to)
    const k = r.from + '>' + r.to
    if (!edges.has(k)) edges.set(k, { id: k, from: r.from, to: r.to, weight: 0, kinds: {}, lastSeq: 0 })
    const e = edges.get(k); e.weight++; e.kinds[r.kind] = (e.kinds[r.kind] || 0) + 1; e.lastSeq = Math.max(e.lastSeq, r.seq || 0)
  }
  return { nodes: [...nodes.values()], edges: [...edges.values()] }
}
function gDefaultPos(ids) {
  const pos = { user: { x: 80, y: GH / 2 }, dispatcher: { x: 330, y: GH / 2 }, monitor: { x: 330, y: 64 } }
  const members = ids.filter((id) => !pos[id]).sort()
  members.forEach((id, i) => {
    const n = members.length, a = n === 1 ? 0 : (-0.95 + 1.9 * i / (n - 1))
    pos[id] = { x: 610 + Math.cos(a) * 170, y: GH / 2 + Math.sin(a) * 210 }
  })
  return pos
}
function gPath(a, b, bend) {
  const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2, dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy) || 1
  const cx = mx - dy / len * bend, cy = my + dx / len * bend
  const r = 26, t0 = r / len, t1 = 1 - (r + 6) / len
  const q = (t) => ({ x: (1 - t) * (1 - t) * a.x + 2 * (1 - t) * t * cx + t * t * b.x, y: (1 - t) * (1 - t) * a.y + 2 * (1 - t) * t * cy + t * t * b.y })
  const s = q(Math.max(0, t0)), e = q(Math.min(1, t1)), m = q(0.5)
  return { d: 'M' + s.x.toFixed(1) + ' ' + s.y.toFixed(1) + ' Q' + cx.toFixed(1) + ' ' + cy.toFixed(1) + ' ' + e.x.toFixed(1) + ' ' + e.y.toFixed(1), mx: m.x, my: m.y }
}
function nodeBusy(n) {
  if (!n || !n.role) return false
  if (n.kind === 'dispatcher' || n.kind === 'monitor' || n.kind === 'user') return false
  const team = (TEAMS || []).find((t) => t.id === n.teamId)
  if (!team) return false
  const b = busyOf(team, n.role)
  return !!(b.running > 0)
}
function gSvg(g, pos, hot) {
  const has = new Set(g.edges.map((e) => e.id))
  const tone = (e) => { let best = null, n = -1; for (const k in e.kinds) if (e.kinds[k] > n) { n = e.kinds[k]; best = k } return EDGE_TONE[best] || '' }
  let h = '<svg class="graph" id="gsvg" viewBox="0 0 ' + GW + ' ' + GH + '" xmlns="http://www.w3.org/2000/svg"><defs>' +
    ['', 'acc', 'ok', 'bad', 'warn'].map((t) => '<marker id="ar' + t + '" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="' + ({ '': '#4a5370', acc: '#6f8cff', ok: '#3ecf8e', bad: '#ef6a6a', warn: '#f0b64a' }[t]) + '"/></marker>').join('') + '</defs>'
  for (const e of g.edges) {
    const a = pos[e.from], b = pos[e.to]
    if (!a || !b) continue
    const p = gPath(a, b, has.has(e.to + '>' + e.from) ? 22 : 0)
    const tn = tone(e), w = 1.2 + Math.log2(1 + e.weight) * 1.6
    const isHot = hot && hot.from === e.from && hot.to === e.to
    const title = Object.keys(e.kinds).map((k) => (EDGE_TEXT[k] || k) + ' ×' + e.kinds[k]).join('，')
    h += '<g class="edge ' + tn + (isHot ? ' hot' : '') + (hot && !isHot ? ' dim' : '') + '" data-edge="' + esc(e.id) + '" data-weight="' + e.weight + '"><title>' + esc(title) + '</title><path d="' + p.d + '" stroke-width="' + w.toFixed(1) + '" marker-end="url(#ar' + tn + ')"/><text x="' + p.mx.toFixed(1) + '" y="' + (p.my - 5).toFixed(1) + '">' + e.weight + '</text></g>'
  }
  for (const n of g.nodes) {
    const p = pos[n.id]
    if (!p) continue
    const r = 18 + Math.min(12, Math.log2(1 + n.weight) * 2.4)
    const sub = n.kind === 'verifier' ? '验收' : n.kind === 'member' ? (n.teamId || '') : ''
    const av = n.avatar || (n.kind === 'dispatcher' ? 'baton' : n.kind === 'monitor' ? 'metronome' : n.kind === 'verifier' ? 'tuning-fork' : n.kind === 'member' ? avatarOf({ role: n.role, kind: n.kind, avatar: n.avatar }, []) : '')
    const sz = (r * 1.15).toFixed(1), off = (-r * 0.58).toFixed(1)
    const busy = nodeBusy(n)
    h += '<g class="node' + (busy ? ' is-busy' : '') + '" data-node="' + esc(n.id) + '" transform="translate(' + p.x.toFixed(1) + ' ' + p.y.toFixed(1) + ')"><title>' + esc(n.label + (n.model ? ' · ' + n.model : '') + (n.mode ? ' · ' + (MODE[n.mode] || n.mode) : '') + (av ? ' · ' + (AVATAR_LABEL[av] || av) : '') + (busy ? ' · 忙碌' : '')) + '</title>' +
      '<circle r="' + r.toFixed(1) + '" fill="' + (NODE_FILL[n.kind] || NODE_FILL.member) + '" stroke="' + (hot && (hot.from === n.id || hot.to === n.id) ? '#e6e9f2' : '#272c3a') + '" stroke-width="2"/>' +
      (av ? '<image href="' + avatarSrc(av) + '" x="' + off + '" y="' + off + '" width="' + sz + '" height="' + sz + '" data-avatar="' + esc(av) + '" data-static="' + avatarSrc(av) + '" data-webp="' + avatarSrc(av, 'webp') + '" data-gif="' + avatarSrc(av, 'gif') + '"' + (busy ? ' class="is-busy"' : '') + '/>' : '') +
      '<text y="' + (r + 15).toFixed(1) + '">' + esc(n.label) + '</text>' + (sub ? '<text class="sub" y="' + (r + 28).toFixed(1) + '">' + esc(sub) + '</text>' : '') + '</g>'
  }
  return h + '</svg>'
}
const hhmmss = (iso) => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleTimeString('zh-CN', { hour12: false }) }
async function viewGraph() {
  const nav = NAV
  await loadAll()
  if (nav !== NAV) return
  const ds = ACTOR ? [{ id: ACTOR, sessionId: ACTOR, label: '本会话的调度员', online: true }] : []
  const saved = ACTOR
  const G = { actor: (ds.find((d) => (d.sessionId || d.id) === saved) ? saved : (ds[0] ? (ds[0].sessionId || ds[0].id) : '')), rows: [], info: {}, cursor: 0, live: true, timer: null, es: null, poll: null, pos: {}, drag: null, lastSeq: 0, monitor: null, raf: 0 }
  const posKey = () => 'dsh-graph-pos:' + G.actor
  const loadPos = () => { try { G.pos = JSON.parse(localStorage.getItem(posKey()) || '{}') || {} } catch { G.pos = {} } }
  const savePos = () => { try { localStorage.setItem(posKey(), JSON.stringify(G.pos)) } catch {} }
  const qa = () => G.actor ? '?actor=' + encodeURIComponent(G.actor) : ''
  $app.innerHTML = head('合奏 · 协作图', '#/', '<span class="chip" id="g-actor" data-actor="' + esc(G.actor) + '">调度员：本会话</span><button class="btn ghost sm" id="g-reset">重排</button>') +
    '<div class="gwrap"><div><div id="g-svg"></div>' +
    '<div class="replay"><button class="btn ghost sm" id="g-play">▶ 回放</button><input type="range" id="g-slider" min="0" max="0" value="0"><span class="small mute" id="g-pos">0/0</span><button class="btn sm" id="g-live">实时</button></div>' +
    '<div class="legend">' + Object.entries(NODE_FILL).map(([k, c]) => '<span class="chip"><span class="dot" style="background:' + c + '"></span>' + ({ user: '用户', dispatcher: '调度员', monitor: '看板监控', verifier: '验收成员', member: '成员' }[k]) + '</span>').join('') + '<span class="chip">线越粗 = 来往越多；拖动节点可调整位置（保存在本机）</span></div></div>' +
    '<div><div class="card"><h4 style="margin:0 0 8px">看板监控</h4><div id="g-mon" class="small mute">读取中…</div></div>' +
    '<div class="card" style="margin-top:12px"><h4 style="margin:0 0 8px">事件 <span class="small mute" id="g-evn"></span></h4><div class="evl" id="g-ev"></div></div></div></div>'
  const $ = (id) => document.getElementById(id)
  const nameOf = (id) => gNode(id, G.info).label
  const draw = () => {
    G.raf = 0
    const upto = G.rows.slice(0, G.cursor)
    const g = gBuild(upto, G.info)
    const all = gBuild(G.rows, G.info)
    const def = gDefaultPos(all.nodes.map((n) => n.id))
    const pos = {}
    for (const n of all.nodes) pos[n.id] = G.pos[n.id] || def[n.id]
    const hot = !G.live && G.cursor > 0 ? G.rows[G.cursor - 1] : null
    $('g-svg').innerHTML = gSvg(g, pos, hot); bindAvatarMotion($('g-svg'))
    $('g-slider').max = String(G.rows.length); $('g-slider').value = String(G.cursor)
    $('g-pos').textContent = G.cursor + '/' + G.rows.length + (G.cursor && G.rows[G.cursor - 1] ? ' · ' + hhmmss(G.rows[G.cursor - 1].at) : '')
    $('g-live').className = 'btn sm' + (G.live ? '' : ' ghost')
    const evs = upto.slice(-40).reverse()
    $('g-evn').textContent = G.rows.length ? '共 ' + G.rows.length + ' 条' : ''
    $('g-ev').innerHTML = evs.length ? evs.map((r, i) => '<div class="ev' + (i === 0 && hot ? ' cur' : '') + '" data-seq="' + r.seq + '"><span class="mute">' + esc(hhmmss(r.at)) + '</span> ' + esc(nameOf(r.from)) + ' → ' + esc(nameOf(r.to)) + ' <span class="chip ' + (EDGE_TONE[r.kind] || '') + '">' + esc(EDGE_TEXT[r.kind] || r.kind) + '</span>' + (r.label ? '<div class="mute">' + esc(r.label) + (r.taskId ? ' · ' + esc(String(r.taskId).slice(0, 13)) : '') + '</div>' : '') + '</div>').join('') : '<div class="mute">还没有事件。调度员派单、成员汇报、验收、监控提醒都会出现在这里。</div>'
    bindDrag(pos)
  }
  const schedule = () => { if (!G.raf) G.raf = requestAnimationFrame(draw) }
  const bindDrag = (pos) => {
    const svg = $('gsvg')
    if (!svg) return
    const pt = (ev) => { const m = svg.getScreenCTM(); if (!m) return { x: 0, y: 0 }; const p = new DOMPoint(ev.clientX, ev.clientY).matrixTransform(m.inverse()); return { x: Math.max(20, Math.min(GW - 20, p.x)), y: Math.max(20, Math.min(GH - 34, p.y)) } }
    svg.querySelectorAll('.node').forEach((el) => el.addEventListener('pointerdown', (ev) => {
      ev.preventDefault()
      G.drag = { id: el.getAttribute('data-node') }
      el.classList.add('drag')
      svg.setPointerCapture(ev.pointerId)
    }))
    svg.addEventListener('pointermove', (ev) => {
      if (!G.drag) return
      G.pos[G.drag.id] = pt(ev)
      schedule()
    })
    const end = () => { if (G.drag) { G.drag = null; savePos() } }
    svg.addEventListener('pointerup', end)
    svg.addEventListener('pointercancel', end)
  }
  const loadMonitor = async () => {
    const m = await j('/monitor' + qa())
    if (nav !== NAV) return
    const cur = m.current || [], al = (m.alerts || []).slice(-8).reverse()
    $('g-mon').innerHTML = (m.enabled === false ? '<div class="hint warn">监控已关闭（配置 monitor: false）</div>' : '<div>每 ' + Math.round(((m.thresholds || {}).intervalMs || 15000) / 1000) + ' 秒检查一次；成员 ' + Math.round(((m.thresholds || {}).stallMs || 240000) / 60000) + ' 分钟没动静算疑似卡住。不花 token，只提醒调度员，不会自己动手。</div>') +
      (cur.length ? '<div style="margin-top:8px">' + cur.map((f) => '<div><span class="chip warn">' + esc(MKIND[f.kind] || f.kind) + '</span> ' + esc(f.line || '') + '</div>').join('') + '</div>' : '<div style="margin-top:8px">现在没有发现停滞。</div>') +
      (al.length ? '<div style="margin-top:8px">最近提醒：' + al.map((a) => '<div>' + esc(hhmmss(a.at)) + ' <span class="chip">' + esc(MKIND[a.kind] || a.kind) + '</span> ' + esc(a.line || '') + '</div>').join('') + '</div>' : '')
  }
  const load = async () => {
    const r = await j('/graph' + qa() + (qa() ? '&' : '?') + 'limit=2000')
    if (nav !== NAV) return
    G.rows = r.rows || []
    G.info = {}
    for (const n of ((r.graph || {}).nodes || [])) G.info[n.id] = n
    G.lastSeq = G.rows.reduce((m, x) => Math.max(m, x.seq || 0), 0)
    G.cursor = G.rows.length
    G.live = true
    loadPos()
    draw()
    loadMonitor()
  }
  const addRows = (rows) => {
    let added = 0
    for (const row of rows) { if (row && (row.seq || 0) > G.lastSeq) { G.rows.push(row); G.lastSeq = row.seq; added++ } }
    if (!added) return
    if (G.live) G.cursor = G.rows.length
    schedule()
  }
  const connect = () => {
    if (G.es) G.es.close()
    if (G.poll) { clearInterval(G.poll); G.poll = null }
    try {
      G.es = new EventSource(BASE + '/events' + qa())
      G.es.addEventListener('graph', (ev) => {
        let d = null
        try { d = JSON.parse(ev.data) } catch { return }
        if (!d || !d.row) return
        // a node seen for the first time: fetch its kind / model (verifier, mode) from the server's node list
        if (!G.info[d.row.from] || !G.info[d.row.to]) j('/graph' + qa() + (qa() ? '&' : '?') + 'limit=1').then((r) => { for (const n of ((r.graph || {}).nodes || [])) G.info[n.id] = G.info[n.id] || n; schedule() }).catch(() => {})
        addRows([d.row])
      })
      G.es.addEventListener('monitor', () => loadMonitor())
      G.es.onerror = () => { if (!G.poll) G.poll = setInterval(async () => { const r = await j('/graph' + qa() + (qa() ? '&' : '?') + 'since=' + G.lastSeq); if (nav === NAV) addRows(r.rows || []) }, 4000) }
    } catch { G.poll = setInterval(async () => { const r = await j('/graph' + qa() + (qa() ? '&' : '?') + 'since=' + G.lastSeq); if (nav === NAV) addRows(r.rows || []) }, 4000) }
  }
  const stopPlay = () => { if (G.timer) { clearInterval(G.timer); G.timer = null } $('g-play').textContent = '▶ 回放' }
  $('g-play').onclick = () => {
    if (G.timer) { stopPlay(); return }
    G.live = false
    if (G.cursor >= G.rows.length) G.cursor = 0
    $('g-play').textContent = '❚❚ 暂停'
    G.timer = setInterval(() => { if (G.cursor >= G.rows.length) { stopPlay(); draw(); return } G.cursor++; draw() }, 450)
    draw()
  }
  $('g-slider').oninput = (e) => { stopPlay(); G.live = false; G.cursor = Number(e.target.value) || 0; draw() }
  $('g-live').onclick = () => { stopPlay(); G.live = true; G.cursor = G.rows.length; draw() }
  $('g-reset').onclick = () => { G.pos = {}; savePos(); draw() }
  CLEANUP = () => { stopPlay(); if (G.es) G.es.close(); if (G.poll) clearInterval(G.poll); if (G.raf) cancelAnimationFrame(G.raf) }
  await load()
  if (nav === NAV) { connect(); setTimer(() => loadMonitor()) }
}

// ---------- router ----------
async function route() {
  NAV++
  setTimer(null)
  if (CLEANUP) { try { CLEANUP() } catch {} CLEANUP = null }
  const h = location.hash.replace(/^#/, '') || '/'
  const parts = h.split('/').filter(Boolean).map(decodeURIComponent)
  try {
    if (!(await resolveScope())) { setTimer(null); $app.innerHTML = '<div class="empty"><h3>合奏 · 小队</h3><p>' + esc(SCOPE_NOTE) + '</p></div>'; return }
    if (!parts.length) await viewList()
    else if (parts[0] === 'new') await viewNew()
    else if (parts[0] === 'graph') await viewGraph()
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
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>合奏</title><style>${TEAMS_PAGE_CSS}</style></head><body><div id="app"><div class="empty">加载中…</div></div><script>${TEAMS_PAGE_JS}</script></body></html>`
}

/** After a successful ?pair= GET: 200 (not 302) so a cross-site start can set a SameSite=Strict cookie,
 *  then a same-origin navigation (replace / meta refresh / link) sends that cookie. */
export function pairingSuccessHtml() {
  const href = '/dispatch-board/ui/teams'
  return '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">'
    + '<meta name="referrer" content="no-referrer">'
    + '<meta http-equiv="refresh" content="0;url=' + href + '">'
    + '<title>配对成功</title>'
    + '<script>location.replace(' + JSON.stringify(href) + ')</script>'
    + '</head><body><p>配对成功，正在打开看板…</p><p><a href="' + href + '">打开看板</a></p></body></html>'
}

/** Same-origin bounce into the DSH web shell. A file:// click on /?token=… would 303 with a
 *  SameSite=Strict cookie that Chrome will not send on the redirect hop. */
export function shellOpenHtml(token) {
  const t = String(token || '')
  if (!/^[A-Za-z0-9_-]{8,200}$/.test(t)) return null
  const href = '/?token=' + encodeURIComponent(t)
  return '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">'
    + '<meta name="referrer" content="no-referrer">'
    + '<meta http-equiv="refresh" content="0;url=' + href + '">'
    + '<title>打开聊天</title>'
    + '<script>location.replace(' + JSON.stringify(href) + ')</script>'
    + '</head><body><p>正在打开调度员聊天…</p><p><a href="' + href + '">打开聊天</a></p></body></html>'
}
