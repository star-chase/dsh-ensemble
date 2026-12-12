#!/usr/bin/env node
/**
 * Unit checks for the swarm-inspired pieces (pure modules, no DSH, no model):
 * lib/brief.js, lib/verify.js, lib/monitor.js, lib/graph.js and the verdict part of lib/report.js.
 * Prints one JSON line per check: {"name": ..., "ok": ..., "evidence": ...}; exit code 1 if any failed.
 * Usage: node scripts/test-swarm-units.mjs [--json]
 */
import { mkdtempSync, rmSync, readFileSync, writeFileSync, mkdirSync, readdirSync, unlinkSync, symlinkSync } from 'node:fs'
import { execSync } from 'node:child_process'
const readdirSyncSafe = (d) => { try { return readdirSync(d) } catch { return [] } }
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const lib = (m) => import(join(here, '..', 'lib', m))
const brief = await lib('brief.js')
const verify = await lib('verify.js')
const monitor = await lib('monitor.js')
const graph = await lib('graph.js')
const report = await lib('report.js')
const avatars = await lib('avatars.js')
const snapshot = await lib('snapshot.js')

const results = []
const rec = (name, ok, evidence) => { results.push({ name, ok: !!ok, evidence }) }
const safe = (name, fn) => { try { fn() } catch (error) { rec(name, false, { threw: String(error && error.stack || error).slice(0, 300) }) } }
const asyncSafe = async (name, fn) => { try { await fn() } catch (error) { rec(name, false, { threw: String(error && error.stack || error).slice(0, 300) }) } }

// ---------------- brief ----------------
safe('brief_unit_normalize_paths_and_prose', () => {
  const n = brief.normalizeBrief({ owns: ['/p/shopkit/pricing.py', 'tests/', 'shopkit/pricing.py'], mustNotTouch: 'README.md、不要动公共 API', done: '  pytest 全过  ' }, { cwd: '/p' })
  rec('brief_unit_normalize_paths_and_prose', n.ok && JSON.stringify(n.brief.owns) === '["shopkit/pricing.py","tests/"]' && JSON.stringify(n.brief.mustNotTouch) === '["README.md","不要动公共 API"]' && n.brief.done === 'pytest 全过', n)
})
safe('brief_unit_empty_and_invalid', () => {
  const a = brief.normalizeBrief(undefined)
  const b = brief.normalizeBrief({ owns: [], done: '' })
  const c = brief.normalizeBrief('just text')
  rec('brief_unit_empty_and_invalid', a.ok && a.brief === null && b.ok && b.brief === null && c.ok === false, { a, b, c })
})
safe('brief_unit_caps_and_conflict', () => {
  const many = Array.from({ length: 30 }, (_, i) => `f${i}.py`)
  const n = brief.normalizeBrief({ owns: [...many, 'x.py'], mustNotTouch: ['x.py'] })
  rec('brief_unit_caps_and_conflict', n.ok && n.brief.owns.length === 20 && !n.brief.owns.includes('x.py') && n.warnings.some((w) => w.includes('20')), { owns: n.brief.owns.length, warnings: n.warnings })
})
safe('brief_unit_path_entry_detection', () => {
  const yes = ['a.py', 'src/', '**/*.md', 'docs/guide', 'Makefile.am']
  const no = ['不要动公共 API', 'tests', 'the public api', '']
  rec('brief_unit_path_entry_detection', yes.every(brief.isPathEntry) && !no.some(brief.isPathEntry), { yes: yes.map(brief.isPathEntry), no: no.map(brief.isPathEntry) })
})
safe('brief_unit_entry_covers', () => {
  const cases = [['src/', 'src/a/b.py', true], ['src', 'src/a.py', true], ['src', 'srcx/a.py', false], ['**/*.md', 'README.md', true], ['**/*.md', 'docs/x.md', true], ['docs/*.md', 'docs/sub/x.md', false], ['a.py', 'a.py', true], ['a.py', 'b/a.py', false]]
  const got = cases.map(([e, p]) => brief.entryCovers(e, p))
  rec('brief_unit_entry_covers', got.every((g, i) => g === cases[i][2]), { got })
})
safe('brief_unit_check_flags_forbidden_and_outside_owns', () => {
  const b = brief.normalizeBrief({ owns: ['shopkit/pricing.py', 'tests/'], mustNotTouch: ['README.md', 'setup.cfg'] }).brief
  const rep = { filesChanged: [{ path: 'shopkit/pricing.py' }, { path: 'setup.py' }], outOfScope: [{ path: 'setup.cfg', why: '必须' }] }
  const c = brief.checkBrief(b, ['shopkit/pricing.py', 'tests/test_p.py', 'README.md', 'setup.cfg', 'setup.py'], rep)
  const f = Object.fromEntries(c.forbidden.map((x) => [x.path, x.disclosed]))
  const o = Object.fromEntries(c.outsideOwns.map((x) => [x.path, x.disclosed]))
  rec('brief_unit_check_flags_forbidden_and_outside_owns', c.checked && c.flagged && f['README.md'] === null && f['setup.cfg'] === 'outOfScope' && o['setup.py'] === 'filesChanged' && !('tests/test_p.py' in o) && c.undisclosed === 2, c)
})
safe('brief_unit_check_prose_only_is_not_checked', () => {
  const b = brief.normalizeBrief({ owns: ['计算逻辑'], mustNotTouch: ['公共 API'], done: '测试过' }).brief
  const c = brief.checkBrief(b, ['a.py'], null)
  rec('brief_unit_check_prose_only_is_not_checked', !c.checked && !c.flagged && brief.briefCheckLine(c) === '', c)
})
safe('brief_unit_lines_and_prompt_block', () => {
  const b = brief.normalizeBrief({ owns: ['a.py'], mustNotTouch: ['README.md'], done: '把 x 改成 42，并且所有测试通过。然后再写很长很长的一段说明' + '很长'.repeat(60) }).brief
  const line = brief.briefLine(b)
  const blk = brief.briefPromptBlock(b, { peers: [{ role: 'docs', line: '负责 README.md' }] })
  const chk = brief.briefCheckLine(brief.checkBrief(b, ['README.md'], null))
  rec('brief_unit_lines_and_prompt_block', line.length <= 120 && !line.includes('…') && blk.includes('【任务简报') && blk.includes('不要碰：README.md') && blk.includes('outOfScope') && blk.includes('docs：负责 README.md') && chk.includes('README.md（未申报）'), { line, chk, blk: blk.slice(0, 200) })
})
safe('brief_unit_owns_overlap', () => {
  const a = brief.ownsOverlap(['shopkit/', 'a.py'], ['shopkit/pricing.py'])
  const b = brief.ownsOverlap(['**/*.md'], ['docs/x.md'])
  const c = brief.ownsOverlap(['a.py'], ['b.py'])
  rec('brief_unit_owns_overlap', JSON.stringify(a) === '["shopkit/"]' && JSON.stringify(b) === '["**/*.md"]' && c.length === 0, { a, b, c })
})

// ---------------- report (verdict) ----------------
safe('verify_unit_report_verdict_fields', () => {
  const r = report.normalizeReport({ status: 'done', summary: '复查', verdict: 'FAIL', problems: [{ path: '/p/a.py', desc: 'x 不对' }, { desc: '' }], tests: 'pytest：1 failed' }, { cwd: '/p' })
  const bad = report.normalizeReport({ status: 'done', summary: 'x', verdict: 'maybe' })
  const plain = report.normalizeReport({ status: 'done', summary: 'x' })
  const line = report.reportLine(r.report)
  rec('verify_unit_report_verdict_fields', r.ok && r.report.verdict === 'fail' && r.report.problems.length === 1 && r.report.problems[0].path === 'a.py' && r.report.tests && !bad.ok && plain.ok && !('verdict' in plain.report) && line.startsWith('验收[未通过]') && line.includes('问题 1 项') && report.reportLine(plain.report).startsWith('成员汇报[完成]'), { report: r.report, line, bad })
})

// ---------------- verify ----------------
safe('verify_unit_policy_normalize', () => {
  const a = verify.normalizeVerifyPolicy('auto')
  const b = verify.normalizeVerifyPolicy({ policy: 'suggest', maxRounds: 9, role: ' checker ' })
  const c = verify.normalizeVerifyPolicy({ policy: 'always' })
  const d = verify.normalizeVerifyPolicy({ policy: 'auto', maxRounds: 0 })
  rec('verify_unit_policy_normalize', a.policy === 'auto' && a.maxRounds === 2 && b.maxRounds === 3 && b.role === 'checker' && c === undefined && d.maxRounds === 2 && verify.normalizeVerifyPolicy(null) === undefined, { a, b, c, d })
})
safe('verify_unit_effective_policy_precedence', () => {
  const withV = { members: [{ role: 'w', mode: 'write' }, { role: 'v', mode: 'readonly', kind: 'verifier' }] }
  const noV = { members: [{ role: 'w', mode: 'write' }, { role: 'r', mode: 'readonly' }] }
  const auto = { ...withV, verify: { policy: 'auto', role: 'v' } }
  const off = { ...withV, verify: { policy: 'off' } }
  const got = {
    defaultWithVerifier: verify.effectivePolicy(withV).policy,
    defaultWithout: verify.effectivePolicy(noV).policy,
    taskVerifyWith: verify.effectivePolicy(noV, { role: 'r', teamId: 't' }),
    defaultAutoBeatsSkip: verify.effectivePolicy(withV, { skip: true }).policy,
    userAutoBeatsSkip: verify.effectivePolicy(auto, { skip: true }).policy,
    userOff: verify.effectivePolicy(off).policy,
    userOffButTaskVerifyWith: verify.effectivePolicy(off, { role: 'v' }).policy,
  }
  rec('verify_unit_effective_policy_precedence', got.defaultWithVerifier === 'auto' && got.defaultWithout === 'off' && got.taskVerifyWith.policy === 'auto' && got.taskVerifyWith.role === 'r' && got.defaultAutoBeatsSkip === 'auto' && got.userAutoBeatsSkip === 'auto' && got.userOff === 'off' && got.userOffButTaskVerifyWith === 'auto', got)
})
safe('verify_unit_can_verify_only_readonly', () => {
  const got = [verify.canVerify({ mode: 'readonly' }), verify.canVerify({ mode: 'readonly', kind: 'verifier' }), verify.canVerify({ mode: 'write', kind: 'verifier' }), verify.canVerify({ mode: 'auto' }), verify.canVerify(null)]
  rec('verify_unit_can_verify_only_readonly', JSON.stringify(got) === '[true,true,false,false,false]', got)
})
safe('verify_unit_candidates_order_and_exclusions', () => {
  const teams = [
    { id: 't1', project: '/p', members: [
      { role: 'writer', mode: 'write', model: 'm-strong' },
      { role: 'same', mode: 'readonly', kind: 'verifier', model: 'm-strong' },
      { role: 'diff', mode: 'readonly', kind: 'verifier', model: 'm-alt' },
      { role: 'reader', mode: 'readonly', model: 'm-alt' },
      { role: 'wv', mode: 'write', kind: 'verifier', model: 'm-alt' },
      { role: 'elsewhere', mode: 'readonly', kind: 'verifier', cwd: '/other', model: 'm-alt' },
    ] },
    { id: 't2', project: '/', members: [{ role: 'outer', mode: 'readonly', kind: 'verifier', model: 'm-alt' }] },
    { id: 't3', project: '/p', enabled: false, members: [{ role: 'off', mode: 'readonly', kind: 'verifier' }] },
  ]
  const modelKeyOf = (_t, m) => `mock/${m.model || 'default'}`
  const c = verify.verifierCandidates({ teams, writer: { teamId: 't1', role: 'writer', cwd: '/p/sub', modelKey: 'mock/m-strong' }, modelKeyOf })
  const order = c.map((x) => `${x.teamId}/${x.role}`)
  rec('verify_unit_candidates_order_and_exclusions', JSON.stringify(order) === '["t1/diff","t1/reader","t1/same","t2/outer"]' && c.find((x) => x.role === 'same').sameModel === true, { order })
  const pick1 = verify.pickAutoVerifier(c, {})
  const pick2 = verify.pickAutoVerifier(c, { role: 'same' })
  const pick3 = verify.pickAutoVerifier(c.filter((x) => x.kind !== 'verifier'), {})
  rec('verify_unit_auto_pick_prefers_different_model_verifier', pick1?.role === 'diff' && pick2?.role === 'same' && pick3 === null, { pick1, pick2, pick3 })
})
safe('verify_unit_cwd_covers', () => {
  const got = [verify.cwdCovers('/p', '/p'), verify.cwdCovers('/p/', '/p/a'), verify.cwdCovers('/p', '/pa'), verify.cwdCovers(null, '/p'), verify.cwdCovers('/p/a', '/p')]
  rec('verify_unit_cwd_covers', JSON.stringify(got) === '[true,true,false,false,false]', got)
})
safe('verify_unit_prompts', () => {
  const W = { id: 'task-1', role: 'fixer', goal: '修 a.py 的取值', brief: { owns: ['a.py'], mustNotTouch: ['README.md'], done: 'x == 42' } }
  const vp = verify.composeVerifyPrompt({ writer: W, round: 2, maxRounds: 2, writerReportLine: '成员汇报[完成]：改了 a.py', changedFiles: ['a.py'], previous: [{ problems: [{ path: 'a.py', desc: 'x 不对' }] }], focus: '边界值' })
  const fp = verify.composeFixPrompt({ writer: W, round: 1, maxRounds: 2, verifierRole: 'checker', entry: { problems: [{ path: 'a.py', desc: 'x 应为 42' }], summary: '测试失败', tests: 'pytest：1 failed' } })
  const okV = vp.startsWith('【验收任务·第 2/2 轮】') && vp.includes('verdict=pass') && vp.includes('不要修改任何文件') && vp.includes('简报·不要碰：README.md') && vp.includes('上一轮提出的问题') && vp.includes('边界值') && vp.includes('a.py')
  const okF = fp.startsWith('【验收未通过·第 1 轮反馈】') && fp.includes('a.py：x 应为 42') && fp.includes('最多 2 轮') && !fp.includes('【验收任务')
  // the prompts must not trip the mock's (and real members') approval / cwd-probe wording
  const clean = !/审批|高风险|dsh-risk|工作目录|\bpwd\b/.test(vp + fp)
  rec('verify_unit_prompts', okV && okF && clean, { okV, okF, clean })
})
safe('verify_unit_labels_and_verdict_line', () => {
  const l1 = verify.verificationLabel({ status: 'fixing', round: 1, maxRounds: 2 })
  const l2 = verify.verificationLabel({ status: 'passed', round: 2, maxRounds: 2 })
  const l3 = verify.verificationLabel({ status: 'suggested' })
  const vl = verify.verdictLine({ verdict: 'fail', summary: '测试失败。还有很多细节' + '细节'.repeat(80), problems: [{ path: 'a.py', desc: 'x 不对' }], verifierChanged: ['b.py'] })
  rec('verify_unit_labels_and_verdict_line', l1 === '验收未通过·修复中（第 1/2 轮）' && l2 === '验收通过（第 2/2 轮）' && l3 === '待验收' && vl.startsWith('验收未通过：测试失败。') && vl.includes('a.py：x 不对') && vl.includes('验收成员改动了文件 b.py') && !vl.includes('…'), { l1, l2, l3, vl })
})


await asyncSafe('snapshot_unit_second_task_does_not_attribute_prior_approved_delete', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'snap-xtask-'))
  try {
    mkdirSync(join(dir, 'ask-approve-cache'))
    mkdirSync(join(dir, 'src'))
    writeFileSync(join(dir, 'ask-approve-cache/a.tmp'), 'stale-cache\n')
    writeFileSync(join(dir, 'src/app.py'), 'x = 1\n')
    const git = (cmd) => execSync(cmd, { cwd: dir, stdio: 'pipe', encoding: 'utf8' })
    git('git init')
    git('git config user.email star-chase@users.noreply.github.com')
    git('git config user.name star-chase')
    git('git add -A')
    git('git commit -m init -q')

    // Task 1 already ran and the user approved its deletion of ask-approve-cache/a.tmp
    const before1 = await snapshot.takeSnapshot(dir)
    unlinkSync(join(dir, 'ask-approve-cache/a.tmp'))
    const after1 = await snapshot.takeSnapshot(dir)
    const diff1 = snapshot.diffSnapshots(before1, after1)
    rec('snapshot_unit_first_task_records_approved_delete', diff1.deleted.includes('ask-approve-cache/a.tmp') && !diff1.modified.includes('src/app.py'), diff1)

    // Task 2 starts after that approved delete; it only edits src/app.py
    const before2 = await snapshot.takeSnapshot(dir)
    writeFileSync(join(dir, 'src/app.py'), 'x = 2\n')
    const after2 = await snapshot.takeSnapshot(dir)
    const diff2 = snapshot.diffSnapshots(before2, after2)
    const status = git('git status --porcelain')
    rec('snapshot_unit_second_task_does_not_attribute_prior_approved_delete',
      diff2.modified.includes('src/app.py')
      && !diff2.deleted.includes('ask-approve-cache/a.tmp')
      && !diff2.added.includes('ask-approve-cache/a.tmp')
      && !diff2.modified.includes('ask-approve-cache/a.tmp')
      && status.includes('ask-approve-cache/a.tmp'), // git vs HEAD still shows the earlier delete — the bug's bait
      { diff2, status })

    const changed2 = [...diff2.added, ...diff2.modified, ...diff2.deleted]
    const W = { id: 'task-2', role: 'writer', goal: '改 src/app.py 的取值' }
    const vp = verify.composeVerifyPrompt({ writer: W, round: 1, maxRounds: 2, writerReportLine: '成员汇报[完成]：改了 src/app.py', changedFiles: changed2 })
    const fp = verify.composeFixPrompt({ writer: W, round: 1, maxRounds: 2, verifierRole: 'checker', entry: { problems: [{ path: 'src/app.py', desc: 'x 应为 2' }], summary: '取值不对' } })
    const mentionsPrior = vp.includes('ask-approve-cache/a.tmp') || fp.includes('ask-approve-cache/a.tmp')
    const verifyScoped = vp.includes('插件文件快照') && vp.includes('本任务') && vp.includes('git status') && (vp.includes('更早任务') || vp.includes('已经确认'))
    const noRestore = (fp.includes('git checkout') || fp.includes('git restore')) && (fp.includes('更早任务') || fp.includes('已经确认')) && (fp.includes('删除') || fp.includes('还原'))
    const clean = !/审批|高风险|dsh-risk|工作目录|\bpwd\b/.test(vp + fp)
    rec('verify_unit_second_task_verification_must_not_flag_prior_approved_delete',
      changed2.includes('src/app.py') && !changed2.includes('ask-approve-cache/a.tmp') && !mentionsPrior && verifyScoped && noRestore && clean,
      { changed2, mentionsPrior, verifyScoped, noRestore, clean, vpHead: vp.slice(0, 400), fpHead: fp.slice(0, 350) })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

// ---------------- monitor ----------------
const opts = { ...monitor.MONITOR_DEFAULTS, stallMs: 1000, quietMs: 1000 }
const now = 100000
const mk = (o) => ({ id: 't', status: 'running', workerSessionId: 's', dispatcherId: 'D', role: 'fixer', startedAt: new Date(now - 50000).toISOString(), ...o })
const base = (over) => ({ now, tasks: [], activityOf: () => undefined, agentStatus: () => null, pendingSessions: new Set(), dispatcherOf: () => ({ sessionId: 'F', status: 'idle', lastAt: now - 5000 }), floor: 0, opts, ...over })
safe('monitor_unit_stuck_member', () => {
  const f = monitor.evaluateStalls(base({ tasks: [mk({})], activityOf: () => ({ at: now - 5000 }), agentStatus: () => 'running' }))
  const g = monitor.evaluateStalls(base({ tasks: [mk({})], activityOf: () => ({ at: now - 500 }), agentStatus: () => 'running' }))
  rec('monitor_unit_stuck_member', f.length === 1 && f[0].kind === 'stuck' && f[0].key.startsWith('stuck:t:') && g.length === 0, { f, g })
})
safe('monitor_unit_idle_running_and_gone', () => {
  const f = monitor.evaluateStalls(base({ tasks: [mk({})], activityOf: () => ({ at: now - 5000 }), agentStatus: () => 'idle' }))
  const g = monitor.evaluateStalls(base({ tasks: [mk({})], activityOf: () => ({ at: now - 5000 }), agentStatus: () => null }))
  rec('monitor_unit_idle_running_and_gone', f[0]?.kind === 'idle-running' && !f[0].gone && g[0]?.kind === 'idle-running' && g[0].gone === true, { f, g })
})
safe('monitor_unit_pending_approval_is_not_a_stall', () => {
  const f = monitor.evaluateStalls(base({ tasks: [mk({})], activityOf: () => ({ at: now - 50000 }), agentStatus: () => 'running', pendingSessions: new Set(['s']) }))
  rec('monitor_unit_pending_approval_is_not_a_stall', f.length === 0, f)
})
safe('monitor_unit_all_quiet', () => {
  const tasks = [mk({ id: 'q1', status: 'queued', workerSessionId: null }), mk({ id: 'v1', status: 'succeeded', verification: { status: 'suggested' } }), mk({ id: 'ok', status: 'succeeded', verification: { status: 'passed' } })]
  const f = monitor.evaluateStalls(base({ tasks }))
  const busyD = monitor.evaluateStalls(base({ tasks, dispatcherOf: () => ({ sessionId: 'F', status: 'running', lastAt: now - 5000 }) }))
  const recentD = monitor.evaluateStalls(base({ tasks, dispatcherOf: () => ({ sessionId: 'F', status: 'idle', lastAt: now - 100 }) }))
  const memberBusy = monitor.evaluateStalls(base({ tasks: [...tasks, mk({ id: 'run', workerSessionId: 'w2' })], activityOf: (sid) => (sid === 'w2' ? { at: now - 100 } : undefined), agentStatus: (sid) => (sid === 'w2' ? 'running' : null) }))
  rec('monitor_unit_all_quiet', f.length === 1 && f[0].kind === 'all-quiet' && JSON.stringify(f[0].taskIds.sort()) === '["q1","v1"]' && busyD.length === 0 && recentD.length === 0 && memberBusy.length === 0, { f, busyD, recentD, memberBusy })
})
safe('monitor_unit_floor_and_episode_key', () => {
  const f1 = monitor.evaluateStalls(base({ tasks: [mk({})], activityOf: () => ({ at: now - 5000 }), agentStatus: () => 'running', floor: now - 200 }))
  const a = monitor.evaluateStalls(base({ tasks: [mk({})], activityOf: () => ({ at: now - 5000 }), agentStatus: () => 'running' }))
  const b = monitor.evaluateStalls(base({ tasks: [mk({})], activityOf: () => ({ at: now - 3000 }), agentStatus: () => 'running' }))
  rec('monitor_unit_floor_and_episode_key', f1.length === 0 && a[0].key !== b[0].key, { a: a[0]?.key, b: b[0]?.key })
})
safe('monitor_unit_notice_text', () => {
  const t = monitor.monitorNotice([{ kind: 'stuck', taskId: 'task-1', role: 'fixer', sinceMs: 300000 }, { kind: 'all-quiet', dispatcherId: 'D', sinceMs: 200000, items: Array.from({ length: 6 }, (_, i) => ({ taskId: `task-${i}`, role: 'r', why: 'queued' })) }])
  rec('monitor_unit_notice_text', t.startsWith('[dispatch-monitor] 看板监控：') && t.includes('5 分钟') && t.includes('等 6 项') && t.includes('不要因此重复派单') && t.length < 600 && !t.includes('…'), { t })
})
safe('monitor_unit_options', () => {
  const o = monitor.monitorOptions({ monitor: false, monitorStallMs: 5000, monitorQuietMs: 'x' })
  rec('monitor_unit_options', o.enabled === false && o.stallMs === 5000 && o.quietMs === monitor.MONITOR_DEFAULTS.quietMs, o)
})

// ---------------- graph ----------------
safe('graph_unit_log_ring_persist_reload', () => {
  const dir = mkdtempSync(join(tmpdir(), 'swarm-graph-'))
  try {
    const file = join(dir, 'interactions.json')
    const seen = []
    const log = graph.createInteractionLog({ file, max: 5, onRecord: (r) => seen.push(r.seq) })
    for (let i = 0; i < 7; i += 1) log.record({ from: 'dispatcher', to: `m:t/r${i % 2}`, kind: 'dispatch', dispatcherId: i % 2 ? 'D1' : 'D2', taskId: `task-${i}` })
    const bad = log.record({ from: '', to: 'x' })
    log.flush()
    const again = graph.createInteractionLog({ file })
    const rows = again.list({})
    const d1 = again.list({ dispatcherId: 'D1' })
    const lim = again.list({ limit: 2 })
    const since = again.list({ since: 6 })
    const persistedBefore = again.size()
    const next = again.record({ from: 'user', to: 'dispatcher', kind: 'message', label: 'x'.repeat(200) })
    const hasDb = readdirSyncSafe(dir).includes('board.db')
    log.close?.(); again.close?.()
    rec('graph_unit_log_ring_persist_reload', bad === null && seen.length === 7 && rows.length === 5 && rows[0].seq === 3 && d1.every((r) => r.dispatcherId === 'D1') && lim.length === 2 && since.length === 1 && next.seq === 8 && next.label.length === 80 && persistedBefore === 5 && hasDb, { rows: rows.map((r) => r.seq), d1: d1.length, since: since.length, next: next.seq, persistedBefore, hasDb })
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
safe('graph_unit_build_weights_and_nodes', () => {
  const rows = [
    { seq: 1, from: 'user', to: 'dispatcher', kind: 'message' },
    { seq: 2, from: 'dispatcher', to: 'm:t/fixer', kind: 'dispatch' },
    { seq: 3, from: 'm:t/fixer', to: 'm:t/checker', kind: 'verify' },
    { seq: 4, from: 'm:t/checker', to: 'm:t/fixer', kind: 'problems' },
    { seq: 5, from: 'm:t/fixer', to: 'm:t/checker', kind: 'resubmit' },
    { seq: 6, from: 'm:t/checker', to: 'dispatcher', kind: 'verdict' },
    { seq: 7, from: 'monitor', to: 'dispatcher', kind: 'nudge' },
    { seq: 8, from: 'dispatcher', to: 'm:t/fixer', kind: 'note' },
  ]
  const g = graph.buildGraph(rows, { memberInfo: (teamId, role) => (role === 'checker' ? { verifier: true } : {}) })
  const e = Object.fromEntries(g.edges.map((x) => [x.id, x]))
  const n = Object.fromEntries(g.nodes.map((x) => [x.id, x]))
  rec('graph_unit_build_weights_and_nodes', g.nodes.length === 5 && e['dispatcher\u2192m:t/fixer'].weight === 2 && e['dispatcher\u2192m:t/fixer'].kinds.note === 1 && e['m:t/fixer\u2192m:t/checker'].weight === 2 && e['m:t/fixer\u2192m:t/checker'].lastSeq === 5 && n['m:t/checker'].kind === 'verifier' && n['monitor'].kind === 'monitor' && n['m:t/fixer'].label === 'fixer' && n.dispatcher.weight === 5, { nodes: g.nodes.map((x) => [x.id, x.kind, x.weight]), edges: g.edges.map((x) => [x.id, x.weight]) })
})
safe('graph_unit_unknown_kind_and_node', () => {
  const r = graph.normalizeRow({ from: 'x', to: 'm:-/-', kind: 'weird' })
  const n = graph.nodeOf('m:-/-')
  rec('graph_unit_unknown_kind_and_node', r.kind === 'other' && n.role === 'worker' && n.teamId === null, { r, n })
})

// ---------------- avatars ----------------
safe('avatar_unit_ids_and_defaults', () => {
  const ids = avatars.AVATAR_IDS
  const all = new Set(ids)
  const want18 = ['baton', 'violin', 'cello', 'flute', 'trumpet', 'piano', 'tuning-fork', 'metronome', 'viola', 'double-bass', 'harp', 'clarinet', 'oboe', 'french-horn', 'trombone', 'timpani', 'saxophone', 'xylophone']
  const team = [{ role: 'fixer' }, { role: 'tester' }, { role: 'docs' }, { role: 'checker', kind: 'verifier' }, { role: 'planner' }]
  const got = {
    n: ids.length, uniq: all.size, sameSet: JSON.stringify([...ids].sort()) === JSON.stringify([...want18].sort()),
    pool: avatars.MEMBER_POOL.length, core: avatars.CORE_IDS.every((c) => all.has(c)),
    roleMap: avatars.assignAvatars(team, { available: all }),
    stored: avatars.defaultAvatarFor({ role: 'a', avatar: 'piano' }, team),
    bad: avatars.normalizeAvatar('../piano'),
    nodeD: avatars.avatarForNode('dispatcher'),
    nodeM: avatars.avatarForNode('monitor'),
    labelsAll: ids.every((i) => avatars.AVATAR_LABELS[i]),
  }
  rec('avatar_unit_ids_and_defaults', got.n === 18 && got.uniq === 18 && got.sameSet && got.pool === 16 && got.core && JSON.stringify(got.roleMap) === JSON.stringify(['violin', 'xylophone', 'flute', 'tuning-fork', 'viola']) && got.stored === 'piano' && got.bad === undefined && got.nodeD === 'baton' && got.nodeM === 'metronome' && got.labelsAll && avatars.avatarSvg('baton').includes('<svg') && avatars.avatarSvg('harp').includes('<svg') && !avatars.avatarSvg('baton').includes('`'), got)
})
safe('avatar_unit_assignment_16_never_repeats_and_is_stable', () => {
  const all = new Set(avatars.AVATAR_IDS)
  const mk = (n) => Array.from({ length: n }, (_, i) => ({ role: 'm' + (i + 1) }))
  const t16 = mk(16)
  const a = avatars.assignAvatars(t16, { available: all })
  const b = avatars.assignAvatars(t16, { available: all })
  const a8 = avatars.assignAvatars(mk(8), { available: all })
  const reserved = a.filter((x) => avatars.RESERVED_IDS.includes(x))
  // append-only: the first 8 keep their instruments when the team grows
  const prefixStable = JSON.stringify(a.slice(0, 8)) === JSON.stringify(a8)
  // roles that map first, in every order, still never repeat
  const roles = ['fixer', 'backend', 'frontend', 'tester', 'docs', 'designer', 'ops', 'planner', 'researcher', 'security', 'perf', 'release', 'editor', 'notifier', 'qa', 'dev'].map((r) => ({ role: r }))
  const r = avatars.assignAvatars([{ role: 'checker', kind: 'verifier' }, ...roles.slice(0, 15)], { available: all })
  const t17 = avatars.assignAvatars(mk(20), { available: all })
  // a stored avatar is kept and reserved
  const keep = avatars.assignAvatars([{ role: 'x1' }, { role: 'fixer', avatar: 'harp' }, { role: 'x3' }], { available: all })
  rec('avatar_unit_assignment_16_never_repeats_and_is_stable', new Set(a).size === 16 && JSON.stringify(a) === JSON.stringify(b) && reserved.length === 0 && prefixStable && new Set(r).size === 16 && r[0] === 'tuning-fork' && t17.length === 20 && t17.every((x) => all.has(x)) && keep[1] === 'harp' && keep[0] !== 'harp' && keep[2] !== 'harp' && avatars.defaultAvatarFor({ role: 'm3' }, t16, { available: all }) === a[2], { a, r, keep })
})
safe('avatar_unit_assignment_falls_back_to_installed_set', () => {
  const core = new Set(avatars.CORE_IDS)
  const team = [{ role: 'fixer' }, { role: 'tester' }, { role: 'docs' }, { role: 'checker', kind: 'verifier' }, { role: 'planner' }, { role: 'ops' }, { role: 'x' }]
  const a = avatars.assignAvatars(team, { available: core })
  const some = avatars.assignAvatars(team, { available: new Set([...core, 'xylophone', 'viola']) })
  const dir = mkdtempSync(join(tmpdir(), 'avfb-'))
  try {
    writeFileSync(join(dir, 'violin.png'), Buffer.from('89504e470d0a1a0a', 'hex'))
    const miss = avatars.readAvatar(dir, 'viola', { builtinFallback: false })
    const missBuiltin = avatars.readAvatar(join(dir, 'nothing-here'), 'harp', { builtinFallback: true })
    const noAnim = avatars.readAvatar(dir, 'viola', { variant: 'webp' })
    const ro = avatars.availableIds({ dir, now: 1e15 })
    const ok = a.every((x) => core.has(x) && !avatars.RESERVED_IDS.includes(x)) && a[1] !== 'xylophone' && some[1] === 'xylophone' && some[4] === 'viola' && miss?.id === 'violin' && miss.type === 'image/png' && missBuiltin?.type === 'image/svg+xml' && noAnim === null && ro.has('violin') && !ro.has('viola') && ro.has('baton')
    rec('avatar_unit_assignment_falls_back_to_installed_set', ok, { a, some, miss: miss && miss.id })
  } finally { avatars.resetAvatarAvailability(); rmSync(dir, { recursive: true, force: true }) }
})
safe('avatar_unit_set_resolution_and_traversal', () => {
  const dir = mkdtempSync(join(tmpdir(), 'avset-'))
  try {
    writeFileSync(join(dir, 'piano.png'), Buffer.from('89504e470d0a1a0a', 'hex'))
    writeFileSync(join(dir, 'violin.svg'), '<svg xmlns="http://www.w3.org/2000/svg"></svg>')
    const set = avatars.resolveAvatarDir(dir)
    const piano = avatars.avatarFile(set.dir, 'piano')
    const violin = avatars.avatarFile(set.dir, 'violin')
    const missing = avatars.readAvatar(set.dir, 'flute') // falls back to builtin
    const trav = avatars.avatarFile(set.dir, '../piano')
    rec('avatar_unit_set_resolution_and_traversal', set.builtin === false && piano?.type === 'image/png' && violin?.type === 'image/svg+xml' && missing?.type === 'image/svg+xml' && missing.body.length > 50 && trav === null && avatars.resolveAvatarDir('builtin').builtin === true, { piano: piano && piano.type, violin: violin && violin.type, missingType: missing && missing.type, trav, builtin: avatars.resolveAvatarDir('builtin') })
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
safe('avatar_unit_default_is_neon_builtin_still_works', () => {
  const def = avatars.resolveAvatarDir()
  const empty = avatars.resolveAvatarDir('')
  const nil = avatars.resolveAvatarDir(null)
  const neon = avatars.resolveAvatarDir('neon')
  const builtin = avatars.resolveAvatarDir('builtin')
  const descN = avatars.describeAvatarSet('neon')
  const descB = avatars.describeAvatarSet('builtin')
  const blob = JSON.stringify(descN) + JSON.stringify(descB)
  const noPath = !blob.includes('/workspace') && !blob.includes(avatars.PLUGIN_ROOT) && !('dir' in descN) && !('dir' in descB)
  rec('avatar_unit_default_is_neon_builtin_still_works', avatars.DEFAULT_AVATAR_SET === 'neon' && def.id === 'neon' && def.bundled && empty.id === 'neon' && nil.id === 'neon' && neon.id === 'neon' && neon.bundled && neon.builtin === false && builtin.id === 'builtin' && builtin.bundled && builtin.builtin === true && descN.id === 'neon' && descN.animated === true && descB.id === 'builtin' && descB.animated === false && noPath, { def: def.id, empty: empty.id, builtin: builtin.id, descN: { id: descN.id, animated: descN.animated }, descB: { id: descB.id, animated: descB.animated }, noPath })
})
safe('avatar_unit_variants_and_traversal', () => {
  const dir = mkdtempSync(join(tmpdir(), 'avvar-'))
  try {
    writeFileSync(join(dir, 'piano.png'), Buffer.from('89504e470d0a1a0a', 'hex'))
    writeFileSync(join(dir, 'piano.webp'), Buffer.from('RIFF....WEBP', 'utf8'))
    writeFileSync(join(dir, 'piano.gif'), Buffer.from('GIF89a', 'utf8'))
    const webp = avatars.avatarFile(dir, 'piano', { variant: 'webp' })
    const gif = avatars.avatarFile(dir, 'piano', { variant: 'gif' })
    const st = avatars.avatarFile(dir, 'piano', { variant: 'static' })
    const travW = avatars.avatarFile(dir, '../piano', { variant: 'webp' })
    const travG = avatars.avatarFile(dir, '../piano', { variant: 'gif' })
    const noAnim = avatars.readAvatar(dir, 'violin', { variant: 'webp', builtinFallback: true })
    const v = avatars.avatarVariants(dir, 'piano')
    const desc = avatars.describeAvatarSet(dir)
    rec('avatar_unit_variants_and_traversal', webp?.type === 'image/webp' && gif?.type === 'image/gif' && st?.type === 'image/png' && travW === null && travG === null && noAnim === null && v.webp && v.gif && v.staticExt === 'png' && desc.id === 'custom' && desc.animated === true && !JSON.stringify(desc).includes(dir), { webp: webp && webp.type, gif: gif && gif.type, travW, travG, noAnim, v, descId: desc.id })
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
safe('avatar_unit_neon_bundle_files', () => {
  const set = avatars.resolveAvatarDir('neon')
  const missing = []
  const sizes = {}
  for (const id of avatars.AVATAR_IDS) {
    const v = avatars.avatarVariants(set.dir, id)
    const png = avatars.readAvatar(set.dir, id, { variant: 'static', builtinFallback: false })
    const webp = avatars.readAvatar(set.dir, id, { variant: 'webp' })
    const gif = avatars.readAvatar(set.dir, id, { variant: 'gif' })
    sizes[id] = { png: png && png.body.length, webp: webp && webp.body.length, gif: gif && gif.body.length, ext: png && png.ext, types: [png && png.type, webp && webp.type, gif && gif.type] }
    if (!v || !v.static || v.staticExt !== 'png' || !v.webp || !v.gif || !png || png.type !== 'image/png' || !webp || webp.type !== 'image/webp' || !gif || gif.type !== 'image/gif') missing.push(id)
  }
  rec('avatar_unit_neon_bundle_files', missing.length === 0 && set.id === 'neon', { missing, sizes })
})

// ---------------- auth origin (pairing navigation) ----------------
const authMod = await lib('auth.js')
safe('auth_unit_origin_toplevel_nav_from_file_allowed', () => {
  const auth = authMod.createAuth({ print: () => {} })
  const req = (headers) => ({ headers: { host: '127.0.0.1:3075', ...headers } })
  const fileClick = auth.originOk(req({
    origin: 'null',
    'sec-fetch-site': 'cross-site',
    'sec-fetch-mode': 'navigate',
    'sec-fetch-dest': 'document',
    'sec-fetch-user': '?1',
  }))
  const fileClickNoOrigin = auth.originOk(req({
    'sec-fetch-site': 'cross-site',
    'sec-fetch-mode': 'navigate',
    'sec-fetch-dest': 'document',
    'sec-fetch-user': '?1',
  }))
  const addressBar = auth.originOk(req({
    'sec-fetch-site': 'none',
    'sec-fetch-mode': 'navigate',
    'sec-fetch-dest': 'document',
  }))
  const sameOrigin = auth.originOk(req({
    origin: 'http://127.0.0.1:3075',
    'sec-fetch-site': 'same-origin',
    'sec-fetch-mode': 'cors',
    'sec-fetch-dest': 'empty',
  }))
  rec('auth_unit_origin_toplevel_nav_from_file_allowed', fileClick && fileClickNoOrigin && addressBar && sameOrigin, { fileClick, fileClickNoOrigin, addressBar, sameOrigin })
})
safe('auth_unit_origin_cross_site_api_and_iframe_rejected', () => {
  const auth = authMod.createAuth({ print: () => {} })
  const req = (headers) => ({ headers: { host: '127.0.0.1:3075', ...headers } })
  const apiFetch = auth.originOk(req({
    'sec-fetch-site': 'cross-site',
    'sec-fetch-mode': 'cors',
    'sec-fetch-dest': 'empty',
  }))
  const apiNullOrigin = auth.originOk(req({
    origin: 'null',
    'sec-fetch-site': 'cross-site',
    'sec-fetch-mode': 'cors',
    'sec-fetch-dest': 'empty',
  }))
  const evilOrigin = auth.originOk(req({
    origin: 'http://evil.example',
    'sec-fetch-site': 'cross-site',
    'sec-fetch-mode': 'navigate',
    'sec-fetch-dest': 'document',
  }))
  const iframe = auth.originOk(req({
    origin: 'null',
    'sec-fetch-site': 'cross-site',
    'sec-fetch-mode': 'navigate',
    'sec-fetch-dest': 'iframe',
  }))
  const badHost = auth.hostOk(req({ host: 'evil.example' }))
  rec('auth_unit_origin_cross_site_api_and_iframe_rejected', !apiFetch && !apiNullOrigin && !evilOrigin && !iframe && !badHost, { apiFetch, apiNullOrigin, evilOrigin, iframe, badHost })
})

// ---------------- pairing (scripts only; no pairing page) ----------------
safe('auth_unit_pair_single_pending_code_and_stale_hint', () => {
  const auth = authMod.createAuth({ print: () => {} })
  const a = auth.issuePairing({ silent: true })
  const b = auth.issuePairing({ silent: true }) // replaces a
  const oldRejected = auth.consumePairing(a) === false
  const newOk = auth.consumePairing(b) === true
  const reuse = auth.consumePairing(b) === false
  rec('auth_unit_pair_single_pending_code_and_stale_hint', oldRejected && newOk && reuse, { oldRejected, newOk, reuse })
})

// ---- per-session 「合奏」 tab data (lib/swarm-view.js)
const swarm = await lib('swarm-view.js')
safe('swarm_view_unit_human_text_and_goal', () => {
  const h = swarm.humanText
  const wrapped = h('【用户最新指令（优先）】\n用户说：「修一下折扣」\n')
  const sys = ['[dispatch-milestone] x', 'Current runtime context. foo', '【别的系统提示】', '<system-reminder>\nThe following information describes your current session:\n\nCurrent working directory: "/tmp".\n</system-reminder>'].map(h)
  const { goal, posts } = swarm.buildSwarmBoard({
    rows: [{ seq: 1, at: '2026-01-01T00:00:03Z', from: 'dispatcher', to: 'm:t/fixer', kind: 'dispatch', taskId: 'T1', label: 'x' }],
    tasks: [{ id: 'T1', goal: '修折扣', role: 'fixer', teamId: 't', brief: { owns: ['calc.py'], done: '通过' }, createdAt: '2026-01-01T00:00:03Z' }],
    events: [
      { type: 'user/message', text: '你好', at: '2026-01-01T00:00:00Z' },
      { type: 'user/message', text: 'calc.py 的折扣算错了，帮我修一下', at: '2026-01-01T00:00:01Z' },
      { type: 'user/message', text: '[dispatch-milestone] 完成', at: '2026-01-01T00:00:02Z' },
      { type: 'assistant/message', text: '', at: '2026-01-01T00:00:02Z' },
      { type: 'assistant/message', text: '好的，已派给 fixer', at: '2026-01-01T00:00:04Z' },
    ],
  })
  rec('swarm_view_unit_human_text_and_goal', wrapped === '修一下折扣' && sys.every((x) => x === '') && goal && goal.text.includes('折扣') && !goal.text.includes('你好')
    && posts.length === 4 && posts.map((p) => p.n).join() === '1,2,3,4' && posts[2].kind === 'dispatch' && posts[2].text.includes('`calc.py`') && posts[2].thread === 'T1', { goal, kinds: posts.map((p) => p.kind) })
})
safe('swarm_view_unit_verify_rounds_are_own_threads', () => {
  const tasks = [
    { id: 'W', goal: 'g', role: 'fixer', teamId: 't', verification: { status: 'passed', history: [{ round: 1, verifyTaskId: 'V1', verdict: 'fail', problems: [{ path: 'a.py', desc: '少了小数' }], summary: '不行', at: '2026-01-01T00:00:05Z' }, { round: 2, verifyTaskId: 'V2', verdict: 'pass', problems: [], summary: '行了', tests: '4 passed', at: '2026-01-01T00:00:09Z' }] } },
    { id: 'V1', kind: 'verify', verifiesTaskId: 'W', role: 'checker', teamId: 't', round: 1, report: { status: 'done', summary: 'r1' } },
    { id: 'V2', kind: 'verify', verifiesTaskId: 'W', role: 'checker', teamId: 't', round: 2, report: { status: 'done', summary: 'r2' } },
  ]
  const rows = [
    { at: '2026-01-01T00:00:05Z', from: 'm:t/checker', to: 'dispatcher', kind: 'report', taskId: 'V1', label: '验收 fail' },
    { at: '2026-01-01T00:00:06Z', from: 'm:t/checker', to: 'm:t/fixer', kind: 'problems', taskId: 'W', label: '第1轮 1 个问题' },
    { at: '2026-01-01T00:00:09Z', from: 'm:t/checker', to: 'dispatcher', kind: 'report', taskId: 'V2', label: '验收 pass' },
    { at: '2026-01-01T00:00:10Z', from: 'm:t/checker', to: 'dispatcher', kind: 'verdict', taskId: 'W', label: '验收通过' },
  ]
  const { posts } = swarm.buildSwarmBoard({ rows, tasks, events: [] })
  rec('swarm_view_unit_verify_rounds_are_own_threads', posts.length === 3 && posts[0].thread === 'V1' && posts[0].tag === '未通过' && posts[1].tag === '验收问题' && posts[1].thread === 'W'
    && posts[1].text.includes('`a.py`') && posts[2].thread === 'V2' && posts[2].tag === '通过' && posts[2].text.includes('4 passed'), { tags: posts.map((p) => p.tag), threads: posts.map((p) => p.thread) })
})
safe('swarm_view_unit_member_add_remove_are_posts', () => {
  const rows = [
    { at: '2026-01-01T00:00:01Z', from: 'dispatcher', to: 'm:t/scribe', kind: 'member-add', teamId: 't', label: '新增成员 scribe（write：notes/**）' },
    { at: '2026-01-01T00:00:02Z', from: 'dispatcher', to: 'm:t/scribe', kind: 'member-remove', teamId: 't', label: '移除成员 scribe（先取消 1 个任务）' },
  ]
  const { posts } = swarm.buildSwarmBoard({ rows, tasks: [], events: [] })
  rec('swarm_view_unit_member_add_remove_are_posts', posts.length === 2 && posts[0].tag === '新成员' && posts[1].tag === '移除成员' && posts[0].from === 'dispatcher' && posts[0].to[0] === 'm:t/scribe' && posts[1].text.includes('先取消'), { posts })
  const g = graph.EDGE_KINDS
  rec('graph_unit_member_kinds_known', !!g['member-add'] && !!g['member-remove'], g)
})

// ---------------- client i18n (lib/client.js, evaluated without a browser) ----------------
const clientSrc = readFileSync(join(here, '..', 'lib', 'client.js'), 'utf8')
const i18nSrc = clientSrc.slice(clientSrc.search(/(?:const|var) DICT\b/), clientSrc.search(/(?:const|var) VST = new Proxy/))
const makeI18n = ({ nav = 'en-US', dsh = null } = {}) => {
  const ls = { v: null, getItem() { return this.v }, setItem(k, v) { this.v = v }, removeItem() { this.v = null } }
  const hooks = { useState: (x) => [x, () => {}], useEffect: () => {} }
  const i = new Function('localStorage', 'navigator', 'useState', 'useEffect', i18nSrc + '\nreturn { DICT, T, TAG_EN, srvText, tagLabel, curLang, langStore, SRV_EN }')(ls, { language: nav, languages: [nav] }, hooks.useState, hooks.useEffect)
  if (dsh) i.langStore.dsh = { active: dsh }
  return i
}
safe('i18n_unit_dictionaries_have_the_same_keys_and_placeholders', () => {
  const { DICT } = makeI18n()
  const zk = Object.keys(DICT.zh).sort(), ek = Object.keys(DICT.en).sort()
  const ph = (s) => (s.match(/\{\w+\}/g) || []).sort().join(',')
  const bad = zk.filter((k) => DICT.en[k] == null || ph(DICT.zh[k]) !== ph(DICT.en[k])).concat(ek.filter((k) => DICT.zh[k] == null))
  rec('i18n_unit_dictionaries_have_the_same_keys_and_placeholders', zk.length > 100 && !bad.length, { keys: zk.length, bad })
})
safe('i18n_unit_every_T_key_used_in_the_client_exists', () => {
  const { DICT } = makeI18n()
  const used = [...clientSrc.matchAll(/\bT\(['"]([\w.\-]+)['"]/g)].map((m) => m[1])
  const missing = [...new Set(used)].filter((k) => !k.endsWith('.')).filter((k) => DICT.zh[k] == null || DICT.en[k] == null)
  const dyn = ['st.running', 'st.queued', 'st.succeeded', 'st.failed', 'st.cancelled', 'st.needs-takeover', 'vst.suggested', 'vst.passed', 'vst.unavailable', 'mode.readonly', 'mode.write', 'mode.auto'].filter((k) => DICT.zh[k] == null || DICT.en[k] == null)
  rec('i18n_unit_every_T_key_used_in_the_client_exists', used.length > 80 && !missing.length && !dyn.length, { used: used.length, missing, dyn })
})
safe('i18n_unit_language_follows_dsh_then_browser_and_reacts_live', () => {
  const i = makeI18n({ nav: 'en-US' })
  const live = (() => { i.langStore.dsh = { active: 'zh' }; const a = i.curLang(); i.langStore.dsh = { active: 'en' }; const b = i.curLang(); i.langStore.dsh = { active: 'zh-CN' }; return a === 'zh' && b === 'en' && i.curLang() === 'zh' })()
  rec('i18n_unit_language_follows_dsh_then_browser_and_reacts_live',
    makeI18n({ nav: 'zh-CN' }).curLang() === 'zh' && makeI18n({ nav: 'zh-TW' }).curLang() === 'zh' && makeI18n({ nav: 'en-GB' }).curLang() === 'en' && makeI18n({ nav: 'fr-FR' }).curLang() === 'en'
    && makeI18n({ dsh: 'en', nav: 'zh-CN' }).curLang() === 'en' && makeI18n({ dsh: 'zh', nav: 'en-US' }).curLang() === 'zh' && live
    && !/dsh-ensemble:lang|pickLang|LANG_KEY|langSwitch/.test(clientSrc), 'ok')
})
safe('i18n_unit_T_interpolation_and_fallback', () => {
  const zh = makeI18n({ dsh: 'zh' }), en = makeI18n({ dsh: 'en' })
  rec('i18n_unit_T_interpolation_and_fallback', zh.T('ov.tasksdone', { a: 2, b: 3 }) === '2 / 3 个任务完成' && en.T('ov.tasksdone', { a: 2, b: 3 }) === '2 / 3 tasks done' && en.T('no.such.key') === 'no.such.key' && en.T('verify.title', { role: 'checker', n: 2 }) === 'Verify · checker round 2', 'ok')
})
safe('i18n_unit_every_stored_tag_has_an_english_label_and_bodies_translate', () => {
  const { TAG_EN, tagLabel, srvText } = makeI18n({ dsh: 'en' })
  const src = readFileSync(join(here, '..', 'lib', 'swarm-view.js'), 'utf8')
  const tags = [...new Set([...src.matchAll(/['"]([\u4e00-\u9fff]{2,5})['"]/g)].map((m) => m[1]))].filter((t) => /^(派单|插话|取消|改派|交验收|复验|验收问题|完成|失败|监控|请求审批|审批决定|新成员|移除成员|受阻|部分完成|通过|未通过|无结论|汇报|验收)$/.test(t))
  const missing = tags.filter((t) => !TAG_EN[t])
  const body = srvText('负责：`a.py`、`b.py`\n不要碰：`c.py`\n完成标准：pytest\n改了：\n- x\n没做完：y\n测试：`pytest`')
  rec('i18n_unit_every_stored_tag_has_an_english_label_and_bodies_translate', tags.length >= 15 && !missing.length && tagLabel('派单') === 'Dispatch' && makeI18n({ dsh: 'zh' }).tagLabel('派单') === '派单' && body.includes('Owns: `a.py`, `b.py`') && body.includes('Must not touch:') && body.includes('Done when: pytest') && body.includes('Changed:') && body.includes('Tests: `pytest`'), { tags: tags.length, missing, body })
})
// ---------------- ownership ----------------
const own = await lib('ownership.js')
safe('ownership_unit_task_owner_is_dispatcher_else_source_session', () => {
  const t1 = { id: 't1', dispatcherId: 'alice', sourceSessionId: 's-a' }
  const t2 = { id: 't2', sourceSessionId: 's-b' }
  const ok = own.checkOwner('alice', { task: t1 }) && own.checkOwner('s-b', { task: t2 })
  const no = own.checkOwner('bob', { task: t1 }) || own.checkOwner('alice', { task: t2 }) || own.checkOwner('s-a', { task: t1 }) // dispatcherId wins over sourceSessionId
  rec('ownership_unit_task_owner_is_dispatcher_else_source_session', ok && !no, { ok, no })
})
safe('ownership_unit_bound_sessions_count_as_the_identity', () => {
  rec('ownership_unit_bound_sessions_count_as_the_identity', own.checkOwner('alice', { task: { dispatcherId: 's-old' } }, { boundSessions: ['s-old', 's-new'] }) && !own.checkOwner('alice', { task: { dispatcherId: 's-other' } }, { boundSessions: ['s-old'] }), null)
})
safe('ownership_unit_team_and_approval_follow_their_owner', () => {
  const teams = { a: { id: 'a', ownerId: 'alice' }, free: { id: 'free' } }
  const opts = { getTeam: (id) => teams[id] || null }
  const task = { id: 't', teamId: 'a', dispatcherId: 'alice' }
  const appr = own.subjectFromApproval({ id: 'ap1', sessionId: 'w1' }, task)
  rec('ownership_unit_team_and_approval_follow_their_owner',
    own.checkOwner('alice', { teamId: 'a' }, opts) && !own.checkOwner('bob', { teamId: 'a' }, opts)
    && !own.checkOwner('alice', { teamId: 'free' }, opts) && !own.checkOwner('bob', { teamId: 'free' }, opts)
    && own.checkOwner('alice', appr, opts) && !own.checkOwner('bob', appr, opts)
    && !own.checkOwner('alice', { sessionId: 'external' }, opts) && !own.checkOwner('', { teamId: 'a' }, opts), null)
})
safe('ownership_unit_owned_by_any_and_deny_code', () => {
  const d = own.denyOwner({ taskId: 'x' })
  rec('ownership_unit_owned_by_any_and_deny_code', own.isOwnedByAny({ task: { dispatcherId: 'a' } }) && !own.isOwnedByAny({ sessionId: 'ext' }) && own.isOwnedByAny({ teamId: 'a' }, { getTeam: () => ({ ownerId: 'x' }) }) && d.code === 'not-owner' && d.ok === false && d.taskId === 'x', d)
})
safe('ownership_unit_paths_overlap_both_ways', () => {
  rec('ownership_unit_paths_overlap_both_ways', own.pathsOverlap('/w/p', '/w/p') && own.pathsOverlap('/w/p', '/w/p/sub') && own.pathsOverlap('/w/p/sub', '/w/p/') && !own.pathsOverlap('/w/p', '/w/pq') && !own.pathsOverlap('', '/w'), null)
})
{
  const { createStore } = await lib('store.js')
  const dir = mkdtempSync(join(tmpdir(), 'own-unit-'))
  try {
    writeFileSync(join(dir, 'scopes.json'), JSON.stringify({ items: { 'sess-old': { teams: ['t'], projects: ['/x'], sessions: [] } } }))
    writeFileSync(join(dir, 'dispatchers.json'), JSON.stringify({ items: { alice: { id: 'alice', sessionId: 's1', scope: { teams: ['t'] } } }, bindings: { s1: 'alice' } }))
    const store = createStore(dir)
    const gone = !readdirSyncSafe(dir).includes('scopes.json')
    const noScope = !('scope' in (store.getDispatcher('alice') || {}))
    const noImplicit = !store.getDispatcher('sess-old')
    const team = store.upsertTeam({ id: 'tt', name: 'T', ownerId: 'alice', members: [] })
    const kept = store.upsertTeam({ ...team, name: 'T2' }).ownerId === 'alice'
    rec('ownership_unit_legacy_scope_state_dropped_on_read', gone && noScope && noImplicit && !('getScope' in store) && !('patchScope' in store), { gone, noScope, noImplicit })
    rec('ownership_unit_team_owner_survives_updates', team.ownerId === 'alice' && kept, { owner: team.ownerId })
    store.upsertTask({ id: 'k1', dispatcherId: 'old-sess', status: 'running' })
    store.upsertTeam({ id: 'tk', name: 'K', ownerId: 'old-sess', members: [] })
    store.ensureDispatcher('old-sess', { sessionId: 'old-sess' })
    store.bindSession('old-sess', 'alice')
    rec('ownership_unit_rebinding_moves_ownership_to_the_new_identity', store.getTask('k1').dispatcherId === 'alice' && store.getTeam('tk').ownerId === 'alice', { task: store.getTask('k1').dispatcherId, team: store.getTeam('tk').ownerId })
  } catch (error) {
    rec('ownership_unit_legacy_scope_state_dropped_on_read', false, { threw: String(error && error.stack || error).slice(0, 300) })
  } finally { rmSync(dir, { recursive: true, force: true }) }
}
// ---------------- P0/P1 security, storage, isolation & client regression checks ----------------
const modesMod = await lib('modes.js')
const memMod = await lib('memory.js')

safe('modes_unit_default_risk_patterns_cover_real_destructive_commands', () => {
  const res = modesMod.DEFAULT_RISK_PATTERNS.map((p) => new RegExp(p, 'i'))
  const hit = (cmd) => res.some((re) => re.test(cmd))
  const risky = ['rm -rf build', 'rm -r old', 'git reset --hard HEAD~1', 'git clean -fd', 'git push --force origin main', 'drop table users;', 'TRUNCATE TABLE orders', 'sudo apt update', 'dd if=/dev/zero of=x', 'chmod -R 777 .']
  const calm = ['echo hello', 'git status', 'ls -la', 'pytest -q', 'cat README.md']
  const patchYml = readFileSync(join(here, '..', 'cordis.patch.yml'), 'utf8')
  const timeoutOk = /holdTimeoutMs:\s*600000/.test(patchYml) && !/^\s*riskPatterns:\s*\['dsh-risk'\]/m.test(patchYml)
  rec('modes_unit_default_risk_patterns_cover_real_destructive_commands', risky.every(hit) && !calm.some(hit) && timeoutOk, { risky: risky.map(hit), calm: calm.map(hit), timeoutOk })
})

safe('modes_unit_multiline_and_cd_bash_targets_and_checkToolCall', () => {
  const t1 = modesMod.bashWriteTargets('echo hi\nrm -rf /outside/file')
  const t2 = modesMod.bashWriteTargets('cd /outside\nrm -rf secret.txt')
  const t3 = modesMod.bashWriteTargets('echo hi > ok.txt\nrm -rf /outside/dir')
  const d1 = modesMod.checkToolCall({ mode: 'write', cwd: '/work/proj', toolName: 'bash', args: { command: 'echo hi\nrm -rf /outside/file' } })
  const d2 = modesMod.checkToolCall({ mode: 'write', cwd: '/work/proj', toolName: 'bash', args: { command: 'cd /outside\nrm -rf secret.txt' } })
  const ok = modesMod.checkToolCall({ mode: 'write', cwd: '/work/proj', toolName: 'bash', args: { command: 'echo hi > ok.txt\nrm -rf sub/tmp' } })
  rec('modes_unit_multiline_and_cd_bash_targets_and_checkToolCall',
    t1.includes('/outside/file') && t2.includes('/outside/secret.txt') && t3.includes('ok.txt') && t3.includes('/outside/dir')
    && d1?.code === 'outside-cwd' && d2?.code === 'outside-cwd' && ok === null,
    { t1, t2, t3, d1, d2, ok })
})

safe('modes_unit_insideCwd_blocks_symlink_escape', () => {
  const root = mkdtempSync(join(tmpdir(), 'sym-unit-'))
  try {
    const cwd = join(root, 'workspace')
    const outside = join(root, 'outside')
    mkdirSync(cwd, { recursive: true })
    mkdirSync(outside, { recursive: true })
    writeFileSync(join(outside, 'secret.txt'), 'secret')
    symlinkSync(outside, join(cwd, 'escape'))
    const escapedExisting = modesMod.insideCwd(cwd, join(cwd, 'escape', 'secret.txt'))
    const escapedNew = modesMod.insideCwd(cwd, join(cwd, 'escape', 'new-file.txt'))
    const normal = modesMod.insideCwd(cwd, join(cwd, 'nested', 'ok.txt'))
    const denied = modesMod.checkToolCall({ mode: 'write', cwd, toolName: 'write', args: { target_file: join(cwd, 'escape', 'pwn.txt') } })
    rec('modes_unit_insideCwd_blocks_symlink_escape', !escapedExisting && !escapedNew && normal && denied?.code === 'outside-cwd', { escapedExisting, escapedNew, normal, denied })
  } finally { rmSync(root, { recursive: true, force: true }) }
})

safe('modes_unit_analyzeBashForDispatcher_rejects_interpreters_and_substitutions', () => {
  const good = modesMod.analyzeBashForDispatcher('rm -rf /proj/cache', { cwd: '/proj' })
  const goodCd = modesMod.analyzeBashForDispatcher('cd /proj/sub && rm -rf tmp', { cwd: '/proj' })
  const py = modesMod.analyzeBashForDispatcher('echo hi > ok.txt && python3 -c "import os; os.remove(\'/outside\')"', { cwd: '/proj' })
  const sub = modesMod.analyzeBashForDispatcher('rm -rf $(echo /outside)', { cwd: '/proj' })
  const findDel = modesMod.analyzeBashForDispatcher('find /outside -delete', { cwd: '/proj' })
  const multi = modesMod.analyzeBashForDispatcher('echo hi > ok.txt\nrm -rf /outside/dir', { cwd: '/proj' })
  rec('modes_unit_analyzeBashForDispatcher_rejects_interpreters_and_substitutions',
    good.verifiable && good.targets.includes('/proj/cache')
    && goodCd.verifiable && goodCd.targets.includes('/proj/sub/tmp')
    && !py.verifiable && !sub.verifiable && !findDel.verifiable
    && multi.verifiable && multi.targets.includes('/outside/dir'),
    { good, goodCd, py, sub, findDel, multi })
})

safe('auth_unit_trusted_cidrs_for_docker_bridge', () => {
  const req = (addr) => ({ socket: { remoteAddress: addr } })
  const empty = authMod.parseTrustedCidrs([])
  const dockerRules = authMod.parseTrustedCidrs(['172.18.0.2/16', 'bad-cidr/99', '10.0.0.5'])
  const loopOk = authMod.isClientAllowed(req('127.0.0.1'), empty) && authMod.isClientAllowed(req('::1'), empty) && authMod.isClientAllowed(req('::ffff:127.0.0.1'), empty)
  const bridgeBlockedByDefault = !authMod.isClientAllowed(req('172.18.0.1'), empty) && !authMod.isClientAllowed(req('::ffff:172.18.0.1'), empty)
  const bridgeAllowed = authMod.isClientAllowed(req('172.18.0.1'), dockerRules) && authMod.isClientAllowed(req('::ffff:172.18.0.1'), dockerRules) && authMod.isClientAllowed(req('10.0.0.5'), dockerRules)
  const othersBlocked = !authMod.isClientAllowed(req('172.19.0.1'), dockerRules) && !authMod.isClientAllowed(req('8.8.8.8'), dockerRules)
  rec('auth_unit_trusted_cidrs_for_docker_bridge', loopOk && bridgeBlockedByDefault && bridgeAllowed && othersBlocked, { loopOk, bridgeBlockedByDefault, bridgeAllowed, othersBlocked })
})

{
  const { createStore, isSafeStorageId } = await lib('store.js')
  const dir = mkdtempSync(join(tmpdir(), 'store-safe-'))
  try {
    writeFileSync(join(dir, 'tasks.json'), '{not-valid-json')
    const store = createStore(dir)
    const filesAfterBoot = readdirSyncSafe(dir)
    const backedUp = filesAfterBoot.some((f) => f.startsWith('tasks.json.corrupt.'))
    store.upsertTask({ id: 't1', status: 'running' })
    const noTmpLeft = !readdirSyncSafe(dir).some((f) => f.endsWith('.tmp'))
    const badIds = ['../evil', 'a/b', 'a\\b', '..hidden', '', 'x\0y']
    const goodIds = ['team-demo', 'req-1234abcd', '小队_1']
    let overlayThrew = false; try { store.overlayPath('../evil') } catch { overlayThrew = true }
    let blockedThrew = false; try { store.blockedPath('a/b') } catch { blockedThrew = true }
    let draftThrew = false; try { store.putDraft({ id: '../evil' }) } catch { draftThrew = true }
    // Cross-dispatcher preference and convention isolation
    store.remember('lang', 'zh', 'a', 'dispA')
    store.setConvention('*', 'dispA-only-rule', null, 'dispA')
    const aPrefs = store.preferences('dispA')
    const bPrefs = store.preferences('dispB')
    const aConv = store.getConvention('/proj', 'dispA')
    const bConv = store.getConvention('/proj', 'dispB')
    const bMem = memMod.buildMemoryText(store, { project: '/proj', dispatcherId: 'dispB' })
    const aMem = memMod.buildMemoryText(store, { project: '/proj', dispatcherId: 'dispA' })
    rec('store_unit_atomic_corrupt_backup_id_guard_and_isolation',
      backedUp && noTmpLeft
      && badIds.every((x) => !isSafeStorageId(x)) && goodIds.every((x) => isSafeStorageId(x))
      && overlayThrew && blockedThrew && draftThrew
      && aPrefs.lang?.value === 'zh' && !bPrefs.lang
      && aConv === 'dispA-only-rule' && bConv === null
      && aMem.includes('dispA-only-rule') && !bMem.includes('dispA-only-rule') && !bMem.includes('lang: zh'),
      { backedUp, noTmpLeft, overlayThrew, blockedThrew, draftThrew, aConv, bConv })
  } catch (error) {
    rec('store_unit_atomic_corrupt_backup_id_guard_and_isolation', false, { threw: String(error && error.stack || error).slice(0, 300) })
  } finally { rmSync(dir, { recursive: true, force: true }) }
}

safe('client_unit_sse_actor_bundled_refresh_tier3_cards_and_css', () => {
  const hasActorSse = /new EventSource\(B \+ ['"]\/events['"] \+ q\(actor\)\)/.test(clientSrc) && !/new EventSource\(B \+ ['"]\/events['"]\)/.test(clientSrc)
  const has30sPoll = /POLL_FALLBACK_MS = (?:30000|3e4)/.test(clientSrc)
  const hasTier3 = ['delete_team', 'risky_task', 'member_change'].every((k) => new RegExp(`kind === ['"]${k}['"]`).test(clientSrc))
  const hasApprovalDetails = clientSrc.includes('data-approval-cmd') && /T\(['"]ov\.ap\.member['"]/.test(clientSrc)
  const cssFixed = !clientSrc.includes('!important}}{margin-left:auto') && clientSrc.includes('.sw-links{margin-left:auto')
  const effectWrap = /ctx\.effect\(\s*\(\)\s*=>\s*ctx\.slots\.inject\(\s*['"]conversation\.view['"]/.test(clientSrc)
  rec('client_unit_sse_actor_bundled_refresh_tier3_cards_and_css', hasActorSse && has30sPoll && hasTier3 && hasApprovalDetails && cssFixed && effectWrap, { hasActorSse, has30sPoll, hasTier3, hasApprovalDetails, cssFixed, effectWrap })
})

// ---------------- Phase 2: SQLite migration & Git-aware snapshot ----------------
{
  const { createStore } = await lib('store.js')
  const { createInteractionLog } = await lib('graph.js')
  const dir = mkdtempSync(join(tmpdir(), 'sqlite-migrate-'))
  try {
    writeFileSync(join(dir, 'tasks.json'), JSON.stringify({ items: [{ id: 'task-legacy-1', goal: 'legacy task', status: 'succeeded', dispatcherId: 'disp-1', workerSessionId: 'w-1' }] }))
    writeFileSync(join(dir, 'teams.json'), JSON.stringify({ items: [{ id: 'team-legacy', name: 'Legacy', project: '/proj', ownerId: 'disp-1', scope: { teams: ['x'] }, members: [{ role: 'dev', mode: 'write' }] }] }))
    writeFileSync(join(dir, 'preferences.json'), JSON.stringify({ items: { globalKey: { value: 'g' } }, byDispatcher: { 'disp-1': { lang: { value: 'zh' } } } }))
    writeFileSync(join(dir, 'conventions.json'), JSON.stringify({ items: { '*': { text: 'global-conv' } }, byDispatcher: { 'disp-1': { '/proj': { text: 'proj-conv' } } } }))
    writeFileSync(join(dir, 'dispatchers.json'), JSON.stringify({ items: { 'disp-1': { id: 'disp-1', sessionId: 's-1', scope: { teams: ['x'] } } }, bindings: { 's-1': 'disp-1' } }))
    writeFileSync(join(dir, 'audit.json'), JSON.stringify({ items: [{ id: 'audit-old', dispatcherId: 'disp-1', action: 'disable_team', summary: 'old', reported: false }] }))
    writeFileSync(join(dir, 'permission-prefs.json'), JSON.stringify({ silent: { quiet_approvals: true } }))
    writeFileSync(join(dir, 'team-drafts.json'), JSON.stringify({ items: [{ id: 'req-1', status: 'pending', dispatcherId: 'disp-1', kind: 'team' }] }))
    writeFileSync(join(dir, 'interactions.json'), JSON.stringify({ rows: [{ seq: 3, from: 'user', to: 'dispatcher', kind: 'message', dispatcherId: 'disp-1', label: 'hi' }] }))

    const s1 = createStore(dir)
    const g1 = createInteractionLog({ file: join(dir, 'interactions.json'), db: s1.db })
    const migratedOk =
      s1.getTask('task-legacy-1')?.goal === 'legacy task'
      && s1.getTeam('team-legacy')?.name === 'Legacy'
      && !('scope' in (s1.getTeam('team-legacy') || {}))
      && !('scope' in (s1.getDispatcher('disp-1') || {}))
      && s1.preferences('disp-1').lang?.value === 'zh'
      && s1.getConvention('/proj', 'disp-1') === 'proj-conv'
      && s1.listAudit().length === 1
      && s1.permissionPrefs().silent?.quiet_approvals === true
      && s1.getDraft('req-1')?.status === 'pending'
      && g1.size() === 1
      && g1.list({ dispatcherId: 'disp-1' })[0]?.seq === 3
    s1.upsertTask({ id: 'task-new-2', goal: 'sqlite native', status: 'running', dispatcherId: 'disp-1' })
    g1.record({ from: 'dispatcher', to: 'm:team-legacy/dev', kind: 'dispatch', dispatcherId: 'disp-1', taskId: 'task-new-2' })
    s1.close()

    const s2 = createStore(dir)
    const g2 = createInteractionLog({ file: join(dir, 'interactions.json'), db: s2.db })
    const reopenOk =
      s2.getTask('task-new-2')?.goal === 'sqlite native'
      && s2.getTask('task-legacy-1')?.status === 'succeeded'
      && g2.size() === 2
      && g2.list({ dispatcherId: 'disp-1', since: 3 }).length === 1
      && readdirSyncSafe(dir).includes('board.db')
      && readdirSyncSafe(dir).includes('tasks.json.migrated')
    s2.close()
    rec('sqlite_unit_migration_from_legacy_json_and_reopen', migratedOk && reopenOk, { migratedOk, reopenOk })
  } catch (error) {
    rec('sqlite_unit_migration_from_legacy_json_and_reopen', false, { threw: String(error && error.stack || error).slice(0, 300) })
  } finally { rmSync(dir, { recursive: true, force: true }) }
}

{
  const { execFileSync } = await import('node:child_process')
  const { takeSnapshot, diffSnapshots, pruneSnapshotFiles } = await lib('snapshot.js')
  const repo = mkdtempSync(join(tmpdir(), 'snap-git-'))
  const snapDir = mkdtempSync(join(tmpdir(), 'snap-prune-'))
  try {
    execFileSync('git', ['init', '-q'], { cwd: repo })
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: repo })
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: repo })
    writeFileSync(join(repo, 'a.txt'), 'alpha\n')
    writeFileSync(join(repo, 'b.txt'), 'beta\n')
    mkdirSync(join(repo, 'dist'), { recursive: true })
    writeFileSync(join(repo, 'dist', 'bundle.js'), 'ignored\n')
    execFileSync('git', ['add', 'a.txt', 'b.txt'], { cwd: repo })
    execFileSync('git', ['commit', '-q', '-m', 'init'], { cwd: repo })

    const s0 = await takeSnapshot(repo)
    writeFileSync(join(repo, 'a.txt'), 'alpha-edited\n')
    writeFileSync(join(repo, 'new.txt'), 'untracked\n')
    unlinkSync(join(repo, 'b.txt'))
    const s1 = await takeSnapshot(repo)
    const d1 = diffSnapshots(s0, s1)

    // Revert a.txt back to exact committed bytes: hash must match ls-files blob SHA-1 (no false modification)
    writeFileSync(join(repo, 'a.txt'), 'alpha\n')
    const s2 = await takeSnapshot(repo)
    const d02 = diffSnapshots(s0, s2)
    // Subsequent task starting from s1 sees only changes made after s1, never prior deleted b.txt
    const d12 = diffSnapshots(s1, s2)

    // Prune test: 4 finished tasks + 1 active task, retain 2 finished -> removes 2 oldest finished tasks
    for (const id of ['task-a', 'task-b', 'task-c', 'task-d', 'task-active']) {
      writeFileSync(join(snapDir, `${id}.0.json`), '{}')
      writeFileSync(join(snapDir, `${id}.state.json`), '{}')
    }
    const removed = await pruneSnapshotFiles(snapDir, new Set(['task-active']), 2)
    const left = readdirSyncSafe(snapDir)

    const ok =
      s0.mode === 'git' && s1.mode === 'git'
      && !('dist/bundle.js' in s0.files)
      && JSON.stringify(d1) === JSON.stringify({ added: ['new.txt'], modified: ['a.txt'], deleted: ['b.txt'] })
      && JSON.stringify(d02) === JSON.stringify({ added: ['new.txt'], modified: [], deleted: ['b.txt'] })
      && JSON.stringify(d12) === JSON.stringify({ added: [], modified: ['a.txt'], deleted: [] })
      && removed === 4 && left.includes('task-active.0.json') && left.length === 6
    rec('snapshot_unit_git_fast_path_accuracy_revert_and_prune', ok, { mode: s0.mode, d1, d02, d12, removed, left: left.length })
  } catch (error) {
    rec('snapshot_unit_git_fast_path_accuracy_revert_and_prune', false, { threw: String(error && error.stack || error).slice(0, 300) })
  } finally {
    rmSync(repo, { recursive: true, force: true })
    rmSync(snapDir, { recursive: true, force: true })
  }
}

// ---------------- Phase 3: DSH adapter, token budget breaker, /ensemble command, worktree, P2 cleanups ----------------
{
  const { createDshAdapter } = await lib('dsh-adapter.js')
  const aNoPreset = createDshAdapter({ agents: { get: () => null }, sessionController: {} })
  const aFalsyPreset = createDshAdapter({ agents: { get: () => null }, sessionController: {}, permissionPresets: { optionOf: () => null } })
  const aLivePreset = createDshAdapter({
    agents: { get: (id) => (id === 's1' ? { session: { header: { cwd: '/proj' } } } : null) },
    sessionController: {},
    permissionPresets: { optionOf: (k) => (k === 'auto' ? { id: 'auto' } : null), current: () => 'read-only' },
    tokenMeter: { measure: () => ({ totalTokens: 1200, surfaceTokens: 900 }) },
  })
  const pol = aLivePreset.resolveSandboxPolicy(aLivePreset.getSession('s1'))
  const polMissing = aNoPreset.resolveSandboxPolicy(null)
  const tok = aLivePreset.measureTokens('s1')
  rec(
    'adapter_unit_auto_preset_live_sandbox_and_tokens',
    !aNoPreset.autoPresetLive() && !aFalsyPreset.autoPresetLive() && aLivePreset.autoPresetLive()
      && pol.mode === 'read-only' && pol.workspaceRoot === '/proj'
      && polMissing.mode === 'read-only'
      && tok?.totalTokens === 1200 && tok?.surfaceTokens === 900,
    { pol, polMissing, tok },
  )
}

{
  // Regression: cordis ctx throws on property access when a service is not injected.
  const { createDshAdapter } = await lib('dsh-adapter.js')
  const throwing = new Proxy({ agents: { get: () => null }, sessionController: {} }, {
    get(target, prop) {
      if (prop === 'commands') throw new Error('cannot get property "commands" without inject')
      return target[prop]
    },
  })
  let a, off, threw = null
  try { a = createDshAdapter(throwing); off = a.registerCommand({ name: 'x' }) } catch (e) { threw = String(e) }
  rec('adapter_unit_register_command_survives_missing_commands_inject', !threw && typeof off === 'function' && off() === undefined, { threw })
}

{
  // Slash commands must reach DSH in its real shape: { name, description, input:{hint}, handler({agent, rawInput}) }.
  const { createDshAdapter } = await lib('dsh-adapter.js')
  const { registerEnsembleCommands } = await lib('commands.js')
  const defs = []
  const registry = { register: (d) => { defs.push(d); return () => {} } }
  const adapter = createDshAdapter({ agents: { get: () => null }, sessionController: {} })
  const board = { store: {}, adapter, listTeams: async () => ({ items: [] }), listTasks: async () => ({ items: [] }),
    listApprovals: () => [], approvalModeOf: () => 'ask', budgetSummary: () => ({ ok: true, totalTokens: 0, taskCount: 0 }) }
  registerEnsembleCommands({ adapter, board, registry })
  const ens = defs.find((d) => d.name === 'ensemble')
  const res = ens && await ens.handler({ agent: { session: { id: 's1' } }, rawInput: ' help' })
  rec('commands_unit_real_dsh_registry_shape_and_handler',
    defs.length === 4 && defs.every((d) => typeof d.handler === 'function' && typeof d.description === 'string' && !('execute' in d))
      && ens.input && typeof ens.input.hint === 'string' && res?.kind === 'success' && /斜杠命令/.test(res.text), { names: defs.map((d) => d.name), res })
}

{
  const { createStore } = await lib('store.js')
  const { createDshAdapter } = await lib('dsh-adapter.js')
  const { createBudgetTracker } = await lib('budget.js')
  const dir = mkdtempSync(join(tmpdir(), 'budget-unit-'))
  try {
    const store = createStore(dir)
    let curTokens = 400
    const adapter = createDshAdapter({
      agents: { get: (id) => (id === 'w1' ? { session: { id: 'w1' } } : null) },
      sessionController: {},
      tokenMeter: { measure: () => ({ totalTokens: curTokens, surfaceTokens: curTokens }) },
    })
    store.upsertTask({ id: 'task-b1', status: 'running', role: 'dev', dispatcherId: 'D1', workerSessionId: 'w1' })
    const tripped = []
    const budget = createBudgetTracker({
      adapter,
      store,
      config: { taskTokenBudget: 1000, dispatcherTokenBudget: 1200 },
      onTaskLimitExceeded: (task, usage, limit) => { tripped.push({ id: task.id, total: usage.totalTokens, limit }) },
    })
    const r1 = await budget.recordSessionUsage('w1')
    const chk1 = budget.checkDispatcherBudget('D1')
    curTokens = 1250
    const r2 = await budget.recordSessionUsage('w1')
    const r3 = await budget.recordSessionUsage('w1') // must not double-trip
    const chk2 = budget.checkDispatcherBudget('D1')
    const sum = budget.summary({ dispatcherId: 'D1' })
    const auditHit = store.listAudit().some((a) => a.action === 'token_budget_exceeded')
    store.close()
    rec(
      'budget_unit_tracker_and_circuit_breaker',
      !r1.tripped && chk1.ok && r2.tripped && !r3.tripped && tripped.length === 1 && !chk2.ok && sum.totalTokens === 1250 && sum.exceededTasks.includes('task-b1') && auditHit,
      { r1, r2, chk1, chk2, tripped, sum: { total: sum.totalTokens, exceeded: sum.exceededTasks }, auditHit },
    )
  } finally { rmSync(dir, { recursive: true, force: true }) }
}

{
  const { executeEnsembleCommand, executeSlashCommand, registerEnsembleCommands } = await lib('commands.js')
  const { createDshAdapter } = await lib('dsh-adapter.js')
  const registered = []
  const createdSessions = []
  const queuedPrompts = []
  const adapter = createDshAdapter({
    agents: { get: (id) => (id === 's-std' ? { session: { id: 's-std', header: { cwd: '/work', agentPreset: 'default' } } } : null) },
    sessionController: {
      async create(opts) {
        const sid = `disp-${createdSessions.length + 1}`
        createdSessions.push({ sid, ...opts })
        return { sessionId: sid, ...opts }
      },
      async prompt(req) {
        queuedPrompts.push(req)
        return { ok: true }
      },
    },
    commands: { register: (spec) => { registered.push(spec); return () => {} } },
  })
  const decided = []
  let pendingList = [
    { id: 'ap-1111', role: 'dev', toolName: 'bash', command: 'rm -rf tmp' },
    { id: 'ap-2222', role: 'dev', toolName: 'bash', command: 'git clean -fd' },
  ]
  let curMode = 'ask'
  const modeCalls = []
  const fakeBoard = {
    adapter,
    listTeams: async ({ actor }) => ({ items: actor === 's-std' ? [] : [{ id: 't1' }] }),
    listTasks: async ({ actor }) => ({ items: actor === 's-std' ? [] : [{ id: 'task-1', role: 'dev', status: 'running', goal: 'fix bug' }] }),
    listApprovals: () => ({ items: pendingList, recentlyResolved: [] }),
    decideApproval: (id, allow, opts) => {
      decided.push({ id, allow, by: opts?.by })
      pendingList = pendingList.filter((x) => x.id !== id)
      return { ok: true, id, allow }
    },
    approvalModeOf: () => curMode,
    setApprovalMode: ({ mode, via }) => {
      modeCalls.push({ mode, via })
      if (via !== 'slash') return { ok: false, error: 'user-request-required' }
      const previous = curMode
      curMode = mode
      return { ok: true, mode, previous, warning: 'switched' }
    },
    budgetSummary: () => ({ ok: true, totalTokens: 500, taskTokenBudget: 2000, dispatcherTokenBudget: 0, taskCount: 1, exceededTasks: [] }),
  }
  const dispose = registerEnsembleCommands({ adapter, board: fakeBoard })
  const st = await executeEnsembleCommand({ board: fakeBoard, sessionId: 's1', argsText: 'status' })
  const bg = await executeEnsembleCommand({ board: fakeBoard, sessionId: 's1', argsText: 'budget' })
  const hp = await executeEnsembleCommand({ board: fakeBoard, sessionId: 's1', argsText: 'help' })
  // /ensemble from standard session starts a dispatcher in one step
  const autoStart = await executeSlashCommand({ board: fakeBoard, adapter, sessionId: 's-std', rawText: '/ensemble' })
  const goalStart = await executeSlashCommand({ board: fakeBoard, adapter, sessionId: 's1', rawText: '/ensemble start fix unit tests' })
  // /approve ambiguity, prefix match, /reject all
  const ambig = await executeSlashCommand({ board: fakeBoard, sessionId: 's1', rawText: '/approve' })
  const byPrefix = await executeSlashCommand({ board: fakeBoard, sessionId: 's1', rawText: '/approve ap-11' })
  const autoSingle = await executeSlashCommand({ board: fakeBoard, sessionId: 's1', rawText: '/reject' })
  // /mode direct via slash + no false positive on natural language
  const modeSwitch = await executeSlashCommand({ board: fakeBoard, sessionId: 's1', rawText: '/mode dispatcher' })
  const naturalIgnored = await executeSlashCommand({ board: fakeBoard, sessionId: 's1', rawText: '请批准一下刚才那个改动' })
  dispose()
  const regNames = registered.map((r) => r.name).sort().join(',')
  rec(
    'commands_unit_ensemble_slash_command',
    regNames === 'approve,ensemble,mode,reject'
      && st.ok && st.text.includes('小队 1 个') && st.text.includes('task-1')
      && bg.ok && bg.text.includes('500 tokens')
      && hp.ok && hp.text.includes('/approve') && hp.text.includes('/mode')
      && autoStart?.ok && autoStart.subcommand === 'start' && autoStart.data?.sessionId === 'disp-1'
      && goalStart?.ok && goalStart.data?.sessionId === 'disp-2' && queuedPrompts.some((p) => p.sessionId === 'disp-2' && p.content?.[0]?.text === 'fix unit tests')
      && ambig && !ambig.ok && ambig.data?.code === 'ambiguous-approval'
      && byPrefix?.ok && decided.some((d) => d.id === 'ap-1111' && d.allow === true && d.by === 'human')
      && autoSingle?.ok && decided.some((d) => d.id === 'ap-2222' && d.allow === false && d.by === 'human')
      && modeSwitch?.ok && curMode === 'dispatcher' && modeCalls.some((c) => c.mode === 'dispatcher' && c.via === 'slash')
      && naturalIgnored === null,
    { regNames, autoStart: autoStart?.subcommand, decided, curMode, naturalIgnored },
  )
}

{
  // Non-fast-forward merge on a machine with no git identity (fresh container): must not fail as a fake "conflict".
  const { execFileSync } = await import('node:child_process')
  const { createTaskWorktree, mergeTaskWorktree } = await lib('worktree.js')
  const repo = mkdtempSync(join(tmpdir(), 'wt-noid-'))
  const wtRoot = mkdtempSync(join(tmpdir(), 'wt-noid-root-'))
  const saved = { G: process.env.GIT_CONFIG_GLOBAL, S: process.env.GIT_CONFIG_NOSYSTEM, H: process.env.HOME }
  const id = ['-c', 'user.name=Setup', '-c', 'user.email=setup@example.com']
  try {
    process.env.GIT_CONFIG_GLOBAL = '/dev/null'; process.env.GIT_CONFIG_NOSYSTEM = '1'; process.env.HOME = repo
    const env = { ...process.env, EMAIL: '', GIT_AUTHOR_NAME: '', GIT_COMMITTER_NAME: '' }
    delete env.EMAIL; delete env.GIT_AUTHOR_NAME; delete env.GIT_COMMITTER_NAME
    execFileSync('git', ['init', '-q'], { cwd: repo, env })
    writeFileSync(join(repo, 'a.txt'), 'a\n')
    execFileSync('git', [...id, 'add', 'a.txt'], { cwd: repo, env })
    execFileSync('git', [...id, 'commit', '-q', '-m', 'init'], { cwd: repo, env })
    const c = await createTaskWorktree({ repoDir: repo, worktreesRoot: wtRoot, taskId: 'task-noid' })
    writeFileSync(join(c.worktree.path, 'b.txt'), 'b\n')
    writeFileSync(join(repo, 'c.txt'), 'c\n') // main moves on: merge cannot fast-forward
    execFileSync('git', [...id, 'add', 'c.txt'], { cwd: repo, env })
    execFileSync('git', [...id, 'commit', '-q', '-m', 'main moves'], { cwd: repo, env })
    const m = await mergeTaskWorktree(c.worktree, { commitMessage: 'merge noid' })
    const parents = execFileSync('git', ['log', '-1', '--format=%P'], { cwd: repo, env }).toString().trim().split(' ').length
    rec('worktree_unit_non_ff_merge_without_git_identity', m.ok === true && parents === 2 && readdirSync(repo).includes('b.txt'), { ok: m.ok, code: m.code, error: m.error && m.error.slice(0, 120), parents })
  } finally {
    for (const [k, v] of [['GIT_CONFIG_GLOBAL', saved.G], ['GIT_CONFIG_NOSYSTEM', saved.S], ['HOME', saved.H]]) { if (v === undefined) delete process.env[k]; else process.env[k] = v }
    rmSync(repo, { recursive: true, force: true }); rmSync(wtRoot, { recursive: true, force: true })
  }
}

{
  const { execFileSync } = await import('node:child_process')
  const { createTaskWorktree, inspectTaskWorktree, mergeTaskWorktree, discardTaskWorktree } = await lib('worktree.js')
  const repo = mkdtempSync(join(tmpdir(), 'wt-repo-'))
  const wtRoot = mkdtempSync(join(tmpdir(), 'wt-root-'))
  try {
    execFileSync('git', ['init', '-q'], { cwd: repo })
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: repo })
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: repo })
    writeFileSync(join(repo, 'app.txt'), 'v1\n')
    execFileSync('git', ['add', 'app.txt'], { cwd: repo })
    execFileSync('git', ['commit', '-q', '-m', 'init'], { cwd: repo })

    const c1 = await createTaskWorktree({ repoDir: repo, worktreesRoot: wtRoot, taskId: 'task-wt1' })
    const c2 = await createTaskWorktree({ repoDir: repo, worktreesRoot: wtRoot, taskId: 'task-wt2' })
    writeFileSync(join(c1.worktree.path, 'feature.txt'), 'from-worktree\n')
    writeFileSync(join(c2.worktree.path, 'scratch.txt'), 'discard-me\n')
    const insp = await inspectTaskWorktree(c1.worktree)
    // Main repo still clean before merge
    const isolatedBeforeMerge = !readdirSyncSafe(repo).includes('feature.txt')
    const merged = await mergeTaskWorktree(c1.worktree, { commitMessage: 'merge feature' })
    const landedInMain = readFileSync(join(repo, 'feature.txt'), 'utf8') === 'from-worktree\n'
    const discarded = await discardTaskWorktree(c2.worktree)
    const notInMain = !readdirSyncSafe(repo).includes('scratch.txt')
    rec(
      'worktree_unit_create_inspect_merge_and_discard',
      c1.ok && c2.ok && insp.ok && insp.dirtyFiles.includes('feature.txt') && isolatedBeforeMerge && merged.ok && landedInMain && discarded.ok && notInMain,
      { c1: c1.ok, insp, isolatedBeforeMerge, merged, landedInMain, discarded, notInMain },
    )
  } catch (error) {
    rec('worktree_unit_create_inspect_merge_and_discard', false, { threw: String(error && error.stack || error).slice(0, 300) })
  } finally {
    rmSync(repo, { recursive: true, force: true })
    rmSync(wtRoot, { recursive: true, force: true })
  }
}

{
  const { execFileSync } = await import('node:child_process')
  const { existsSync } = await import('node:fs')
  const {
    createTaskWorktree,
    inspectTaskWorktree,
    exportWorktreePatch,
    mergeTaskWorktree,
    discardTaskWorktree,
  } = await lib('worktree.js')
  const repo = mkdtempSync(join(tmpdir(), 'wt-full-repo-'))
  const wtRoot = mkdtempSync(join(tmpdir(), 'wt-full-root-'))
  const patchDir = mkdtempSync(join(tmpdir(), 'wt-full-patch-'))
  try {
    execFileSync('git', ['init', '-q'], { cwd: repo })
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: repo })
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: repo })
    mkdirSync(join(repo, 'packages', 'app'), { recursive: true })
    writeFileSync(join(repo, 'app.txt'), 'line1\nline2\n')
    writeFileSync(join(repo, 'packages', 'app', 'index.js'), 'export const v = 1\n')
    execFileSync('git', ['add', '.'], { cwd: repo })
    execFileSync('git', ['commit', '-q', '-m', 'init'], { cwd: repo })

    const c1 = await createTaskWorktree({ repoDir: join(repo, 'packages', 'app'), worktreesRoot: wtRoot, taskId: 'task-wt-a' })
    const c2 = await createTaskWorktree({ repoDir: repo, worktreesRoot: wtRoot, taskId: 'task-wt-b' })
    // Verify subdir awareness
    const subdirOk = c1.ok && c1.worktree.relSubdir === 'packages/app' && c1.worktree.cwd === join(c1.worktree.path, 'packages/app') && existsSync(c1.worktree.cwd)
    // Writer A modifies tracked file + adds untracked file
    writeFileSync(join(c1.worktree.path, 'app.txt'), 'line1\nfrom-worker-a\n')
    writeFileSync(join(c1.worktree.cwd, 'extra.js'), 'export const extra = 42\n')
    // Writer B makes a conflicting edit to app.txt
    writeFileSync(join(c2.worktree.path, 'app.txt'), 'line1\nfrom-worker-b\n')

    const inspA = await inspectTaskWorktree(c1.worktree, { includeDiff: true })
    const pathsA = (inspA.files || []).map((f) => f.path)
    const diffHasUntracked = inspA.ok
      && pathsA.includes('app.txt')
      && pathsA.includes('packages/app/extra.js')
      && inspA.mergeable === true
      && inspA.conflicts.length === 0
      && inspA.diff.includes('export const extra = 42')
      && inspA.diff.includes('from-worker-a')

    // Patch export + verify patch applies cleanly to untouched main
    const patched = await exportWorktreePatch(c1.worktree, { patchesDir: patchDir, taskId: 'task-wt-a', title: 'Add extra export' })
    let patchAppliesClean = false
    if (patched.ok && existsSync(patched.patchFile)) {
      execFileSync('git', ['apply', '--check', patched.patchFile], { cwd: repo })
      patchAppliesClean = true
    }

    // Dirty main guard refuses merge
    writeFileSync(join(repo, 'app.txt'), 'uncommitted-main\n')
    const dirtyBlocked = await mergeTaskWorktree(c1.worktree, { strategy: 'squash', commitMessage: 'squash A' })
    execFileSync('git', ['checkout', '--', 'app.txt'], { cwd: repo })

    // Squash merge succeeds cleanly
    const mergedA = await mergeTaskWorktree(c1.worktree, { strategy: 'squash', commitMessage: 'squash A' })
    const landedA = mergedA.ok
      && mergedA.strategy === 'squash'
      && Boolean(mergedA.mergeCommit)
      && readFileSync(join(repo, 'packages', 'app', 'extra.js'), 'utf8').includes('42')

    // Now B conflicts against updated main: pre-check catches it and merge refuses cleanly
    const inspB = await inspectTaskWorktree(c2.worktree)
    const conflictDetected = inspB.ok && inspB.mergeable === false && inspB.conflicts.includes('app.txt')
    const conflictMerge = await mergeTaskWorktree(c2.worktree, { commitMessage: 'try merge B' })
    const mainCleanAfterConflict = execFileSync('git', ['status', '--porcelain'], { cwd: repo, encoding: 'utf8' }).trim() === ''
    await discardTaskWorktree(c2.worktree)

    rec(
      'worktree_unit_untracked_diff_conflict_check_patch_and_squash',
      subdirOk
        && diffHasUntracked
        && patched.ok && patchAppliesClean && Boolean(patched.prTitle) && Boolean(patched.applyCommand)
        && !dirtyBlocked.ok && dirtyBlocked.code === 'main-dirty'
        && landedA
        && conflictDetected
        && !conflictMerge.ok && conflictMerge.code === 'merge-conflict'
        && mainCleanAfterConflict,
      { subdirOk, diffHasUntracked, patchAppliesClean, dirtyBlocked: dirtyBlocked.code, landedA, conflictDetected, conflictMerge: conflictMerge.code, mainCleanAfterConflict },
    )
  } catch (error) {
    rec('worktree_unit_untracked_diff_conflict_check_patch_and_squash', false, { threw: String(error && error.stack || error).slice(0, 300) })
  } finally {
    rmSync(repo, { recursive: true, force: true })
    rmSync(wtRoot, { recursive: true, force: true })
    rmSync(patchDir, { recursive: true, force: true })
  }
}

{
  const { execFileSync } = await import('node:child_process')
  const { existsSync } = await import('node:fs')
  const { createStore } = await lib('store.js')
  const { createBoard } = await lib('board.js')
  const { executeEnsembleCommand } = await lib('commands.js')
  const repo = mkdtempSync(join(tmpdir(), 'wt-board-repo-'))
  const dataDir = mkdtempSync(join(tmpdir(), 'wt-board-data-'))
  try {
    execFileSync('git', ['init', '-q'], { cwd: repo })
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: repo })
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: repo })
    writeFileSync(join(repo, 'core.js'), 'export const x = 1\n')
    execFileSync('git', ['add', '.'], { cwd: repo })
    execFileSync('git', ['commit', '-q', '-m', 'init'], { cwd: repo })

    const sessions = new Map()
    const prompts = new Map()
    let seq = 0
    sessions.set('disp-wt', { id: 'disp-wt', session: { id: 'disp-wt', header: { cwd: repo }, events: [] } })
    const ctx = {
      agents: { get: (id) => sessions.get(id) || null },
      sessionController: {
        async create({ cwd, agentPreset }) {
          const id = `wt-sess-${++seq}`
          sessions.set(id, { id, session: { id, header: { cwd, agentPreset }, events: [] } })
          return { sessionId: id, cwd, agentPreset }
        },
        async prompt(req) {
          const sid = typeof req === 'string' ? req : req?.sessionId
          const text = typeof req === 'string' ? '' : (req?.content || []).map((c) => c?.text || '').join('\n')
          const list = prompts.get(sid) || []
          list.push(text)
          prompts.set(sid, list)
          return { ok: true }
        },
        async cancel() { return { ok: true } },
        async archive() { return { ok: true } },
        async list() { return [] },
      },
    }
    const store = createStore(dataDir)
    const board = createBoard({ ctx, store, config: {} })
    await board.createTeam({
      id: 'team-wt',
      name: 'Worktree Team',
      project: repo,
      ownerId: 'disp-wt',
      worktreeIsolation: true,
      verify: { policy: 'auto', maxRounds: 2 },
      members: [
        { role: 'dev', mode: 'write', lifecycle: 'resident', description: 'writes code' },
        { role: 'checker', mode: 'readonly', kind: 'verifier', lifecycle: 'resident', description: 'reviews code' },
      ],
    })
    // 1. Writer launches in isolated worktree (ephemeral even though member is resident!)
    const created = await board.createTask({ actor: 'disp-wt', team: 'team-wt', role: 'dev', goal: 'update core.js' })
    const wtTask = created.task
    const writerInWt = created.ok
      && wtTask.worktree?.status === 'active'
      && wtTask.cwd === wtTask.worktree.cwd
      && wtTask.workerMode === 'ephemeral'
    // Simulate writer editing inside isolated worktree
    writeFileSync(join(wtTask.worktree.path, 'core.js'), 'export const x = 2\n')
    const mainUntouched = readFileSync(join(repo, 'core.js'), 'utf8') === 'export const x = 1\n'

    // 2. Writer finishes -> auto-verifier is accepted (no cwd-mismatch!) and runs inside writer's worktree
    await board.memberReport({ sessionId: wtTask.workerSessionId, status: 'done', summary: 'bumped x to 2' })
    await board.pushMilestone(store.getTask(wtTask.id), 'done', 'completed')
    const afterWriter = store.getTask(wtTask.id)
    const verifyTaskId = afterWriter.verification?.current
    const verifyTask = verifyTaskId ? store.getTask(verifyTaskId) : null
    const verifierPrompt = verifyTask ? (prompts.get(verifyTask.workerSessionId) || []).join('\n') : ''
    const verifierInWt = Boolean(verifyTask)
      && verifyTask.cwd === wtTask.worktree.cwd
      && verifyTask.workerMode === 'ephemeral'
      && verifierPrompt.includes(wtTask.worktree.branch)
      && verifierPrompt.includes('git diff')

    // Complete verification with pass
    await board.memberReport({ sessionId: verifyTask.workerSessionId, status: 'done', verdict: 'pass', summary: 'looks good' })
    await board.pushMilestone(store.getTask(verifyTask.id), 'pass', 'completed')
    const verifiedPass = store.getTask(wtTask.id)?.verification?.status === 'passed'

    // 3. /ensemble worktrees lists active worktree
    const wtCmd = await executeEnsembleCommand({ board, sessionId: 'disp-wt', argsText: 'worktrees' })
    const cmdOk = wtCmd.ok && wtCmd.text.includes(wtTask.worktree.branch) && wtCmd.data?.items?.length === 1

    // 4. Patch export works via board
    const patchRes = await board.exportTaskWorktreePatch(wtTask.id, { actor: 'disp-wt' })
    const patchOk = patchRes.ok && existsSync(patchRes.patchFile) && store.getTask(wtTask.id)?.worktree?.patchFile === patchRes.patchFile

    // 5. Dispatcher merge triggers Tier-3 user confirm card (ask mode, user hasn't asked to merge)
    const reqMerge = await board.mergeTaskWorktree(wtTask.id, { actor: 'disp-wt', strategy: 'squash' })
    const draftItem = board.listDrafts().items.find((d) => d.id === reqMerge.requestId)
    const tier3Gated = !reqMerge.ok
      && reqMerge.code === 'needs-user-confirm'
      && draftItem?.kind === 'worktree_merge'
      && Array.isArray(draftItem?.files) && draftItem.files.includes('core.js')

    // 6. User confirms Tier-3 card (no actor) -> executes real merge into main repo!
    const confirmed = await board.confirmDraft({ id: reqMerge.requestId })
    const mergedTask = store.getTask(wtTask.id)
    const mergedCleanly = confirmed.ok
      && mergedTask.worktree.status === 'merged'
      && Boolean(mergedTask.worktree.mergeCommit)
      && readFileSync(join(repo, 'core.js'), 'utf8') === 'export const x = 2\n'
      && board.graphView({ actor: 'disp-wt' }).rows.some((e) => e.kind === 'worktree-merge')

    // 7. Per-task worktree override + direct user discard (no actor, like UI button)
    await board.createTeam({
      id: 'team-plain',
      name: 'Plain Team',
      project: repo,
      ownerId: 'disp-wt',
      members: [{ role: 'dev', mode: 'write' }],
    })
    const t2 = await board.createTask({ actor: 'disp-wt', team: 'team-plain', role: 'dev', goal: 'experimental edit', worktree: true })
    writeFileSync(join(t2.task.worktree.path, 'temp.txt'), 'throwaway\n')
    const disc = await board.discardTaskWorktree(t2.task.id)
    const discardOk = t2.ok && t2.task.worktree?.status === 'active' && disc.ok && store.getTask(t2.task.id)?.worktree?.status === 'discarded' && !existsSync(join(repo, 'temp.txt'))

    store.close()
    rec(
      'worktree_unit_board_verify_tier3_confirm_patch_discard_and_cmd',
      writerInWt && mainUntouched && verifierInWt && verifiedPass && cmdOk && patchOk && tier3Gated && mergedCleanly && discardOk,
      { writerInWt, mainUntouched, verifierInWt, verifiedPass, cmdOk, patchOk, tier3Gated, mergedCleanly, discardOk },
    )
  } catch (error) {
    rec('worktree_unit_board_verify_tier3_confirm_patch_discard_and_cmd', false, { threw: String(error && error.stack || error).slice(0, 300) })
  } finally {
    rmSync(repo, { recursive: true, force: true })
    rmSync(dataDir, { recursive: true, force: true })
  }
}

safe('worktree_unit_client_diff_and_tier3_ui_wired', () => {
  const hasTier3Wt = ['worktree_merge', 'worktree_discard'].every((k) => new RegExp(`kind === ['"]${k}['"]`).test(clientSrc))
  const hasButtons = ['data-wt-diff', 'data-wt-merge', 'data-wt-squash', 'data-wt-patch', 'data-wt-discard'].every((s) => clientSrc.includes(s))
  const wtStart = clientSrc.indexOf('wtInspect:')
  const wtEnd = clientSrc.indexOf('confirmDraftWithEdits:', wtStart)
  const wtBlock = wtStart >= 0 && wtEnd > wtStart ? clientSrc.slice(wtStart, wtEnd) : ''
  const userOnlyRoutes = wtBlock.includes('/worktree?diff=1') && wtBlock.includes('/worktree/merge') && wtBlock.includes('/worktree/patch') && wtBlock.includes('/worktree/discard') && !wtBlock.includes('actor')
  rec('worktree_unit_client_diff_and_tier3_ui_wired', hasTier3Wt && hasButtons && userOnlyRoutes, { hasTier3Wt, hasButtons, userOnlyRoutes })
})

{
  const { createStore } = await lib('store.js')
  const { createBoard } = await lib('board.js')
  const dir = mkdtempSync(join(tmpdir(), 'mgmt-board-'))
  try {
    const store = createStore(dir)
    const sessions = new Map()
    sessions.set('disp-m1', { id: 'disp-m1', session: { id: 'disp-m1', header: { cwd: store.workspacesDir, agentPreset: 'dispatch-front' }, events: [] } })
    const ctx = {
      agents: { get: (id) => sessions.get(id) || null },
      sessionController: {
        async create({ cwd, agentPreset }) {
          const id = `m-sess-${sessions.size + 1}`
          sessions.set(id, { id, session: { id, header: { cwd, agentPreset }, events: [] } })
          return { sessionId: id, cwd, agentPreset }
        },
        async prompt() { return { ok: true } },
        async cancel() { return { ok: true } },
        async list() { return [] },
      },
    }
    const board = createBoard({ ctx, store, config: {} })
    // 1. Draft a team and confirm with user edits (writeGlobs, model, provider, lifecycle, worktreeIsolation)
    const drafted = await board.draftTeam({
      actor: 'disp-m1',
      name: 'Original Team',
      members: [{ role: 'dev', mode: 'write', description: 'codes' }],
    })
    const confirmed = await board.confirmDraft({
      id: drafted.draft.id,
      edits: {
        name: 'Edited Team',
        worktreeIsolation: true,
        verify: { policy: 'suggest', maxRounds: 3 },
        members: [{ role: 'dev', mode: 'write', writeGlobs: ['src/**', 'tests/**'], provider: 'openai', model: 'gpt-5', lifecycle: 'resident' }],
      },
    })
    const team = confirmed.team
    const dev = team?.members?.find((m) => m.role === 'dev')
    const draftEditsOk = drafted.ok && confirmed.ok
      && team.name === 'Edited Team'
      && team.worktreeIsolation === true
      && team.verify?.policy === 'suggest' && team.verify?.maxRounds === 3
      && JSON.stringify(dev?.writeGlobs) === '["src/**","tests/**"]'
      && dev?.provider === 'openai' && dev?.model === 'gpt-5' && dev?.lifecycle === 'resident'

    // 2. Approval mode via slash/http succeeds without fuzzy NL regex, while tool still requires explicit user text
    const toolBlocked = board.setApprovalMode({ actor: 'disp-m1', mode: 'dispatcher' })
    const slashOk = board.setApprovalMode({ actor: 'disp-m1', mode: 'dispatcher', via: 'slash' })
    const httpOk = board.setApprovalMode({ actor: 'disp-m1', mode: 'ask', via: 'http' })

    // 3. Approval settlement persists approval_decided in SQLite audit log
    store.upsertTask({ id: 'task-ap1', status: 'running', role: 'dev', teamId: team.id, dispatcherId: 'disp-m1', sourceSessionId: 'disp-m1', workerSessionId: 'w-ap1' })
    board.onApprovalSettled({ id: 'ap-hist-1', status: 'allowed', by: 'human', how: 'http-approve', sessionId: 'w-ap1', role: 'dev', toolName: 'bash', command: 'rm -rf build' })
    const auditItems = board.listAudit({ actor: 'disp-m1' }).items
    const auditRecorded = auditItems.some((a) => a.action === 'approval_decided' && a.detail?.approvalId === 'ap-hist-1')
      && auditItems.some((a) => a.action === 'approval_mode_changed' && a.detail?.via === 'slash')

    // 4. One-step dispatcher launcher works via board.startDispatcher
    const launched = await board.startDispatcher({ sessionId: 'disp-m1', goal: 'audit repo' })
    const launchOk = launched.ok && Boolean(launched.sessionId) && launched.preset === 'dispatch-front'

    store.close()
    rec(
      'board_unit_draft_edits_mode_via_slash_audit_history_and_launcher',
      draftEditsOk && !toolBlocked.ok && toolBlocked.code === 'user-request-required' && slashOk.ok && httpOk.ok && auditRecorded && launchOk,
      { draftEditsOk, toolBlocked: toolBlocked.code, slashOk: slashOk.ok, httpOk: httpOk.ok, auditRecorded, launchOk },
    )
  } catch (error) {
    rec('board_unit_draft_edits_mode_via_slash_audit_history_and_launcher', false, { threw: String(error && error.stack || error).slice(0, 300) })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

safe('client_unit_management_ui_draft_editor_and_audit_panel', () => {
  const hasDraftEditor = ['data-edit-draft', 'data-draft-editor', 'data-confirm-edited'].every((s) => clientSrc.includes(s))
  const hasTeamMgmt = ['data-team-create-btn', 'data-team-create-form', 'data-team-editor', 'data-member-editor', 'data-member-add-form'].every((s) => clientSrc.includes(s))
  const hasAuditPanel = ['"audit-panel"', '"approval-history"', '"audit-log"', 'data-set-mode', 'data-pref-toggle'].every((s) => clientSrc.includes(s))
  const hasLauncher = ['"launcher"', 'data-launch-dispatcher', '/api/session/start-dispatcher'].every((s) => clientSrc.includes(s))
  const confirmStart = clientSrc.indexOf('confirmDraftWithEdits:')
  const confirmEnd = clientSrc.indexOf('createTeam:', confirmStart)
  const confirmNoActor = confirmStart >= 0 && confirmEnd > confirmStart && !clientSrc.slice(confirmStart, confirmEnd).includes('actor')
  const updateStart = clientSrc.indexOf('updateTeam:')
  const updateEnd = clientSrc.indexOf('setApprovalMode:', updateStart)
  const teamNoActor = updateStart >= 0 && updateEnd > updateStart && !clientSrc.slice(updateStart, updateEnd).includes('actor')
  rec(
    'client_unit_management_ui_draft_editor_and_audit_panel',
    hasDraftEditor && hasTeamMgmt && hasAuditPanel && hasLauncher && confirmNoActor && teamNoActor,
    { hasDraftEditor, hasTeamMgmt, hasAuditPanel, hasLauncher, confirmNoActor, teamNoActor },
  )
})

{
  const dag = await lib('dag.js')
  safe('dag_unit_cycle_detection_topo_waves_and_handoff_prompt', () => {
    const wf = dag.validateWorkflowSpec([
      { key: 'docs', stage: '文档', goal: 'update docs', dependsOn: ['integrate'] },
      { key: 'impl-a', stage: '实现', goal: 'module A', dependsOn: ['design'] },
      { key: 'research', stage: '调研', goal: 'audit codebase' },
      { key: 'impl-b', stage: '实现', goal: 'module B', dependsOn: ['design'] },
      { key: 'integrate', stage: '集成测试', goal: 'run e2e', dependsOn: ['impl-a', 'impl-b'] },
      { key: 'design', stage: '设计', goal: 'write spec', dependsOn: ['research'] },
    ])
    const waveMap = wf.ok ? Object.fromEntries(wf.steps.map((s) => [s.key, s.wave])) : {}
    const cyc = dag.validateWorkflowSpec([
      { key: 'a', goal: 'A', dependsOn: ['b'] },
      { key: 'b', goal: 'B', dependsOn: ['a'] },
    ])
    const selfDep = dag.validateWorkflowSpec([{ key: 'a', goal: 'A', dependsOn: ['a'] }])
    const unk = dag.validateWorkflowSpec([{ key: 'a', goal: 'A', dependsOn: ['missing'] }])
    const hf = dag.extractHandoff(
      {
        id: 'task-r1',
        stepKey: 'research',
        stage: '调研',
        role: 'analyst',
        goal: 'audit api',
        report: { summary: 'found 2 bottlenecks', filesChanged: [{ path: 'docs/audit.md', why: 'report' }], tests: 'pytest ok' },
        verification: { status: 'passed' },
      },
      ['docs/audit.md', 'src/api.ts'],
    )
    const block = dag.composeHandoffBlock([hf])
    rec(
      'dag_unit_cycle_detection_topo_waves_and_handoff_prompt',
      wf.ok
        && waveMap.research === 0
        && waveMap.design === 1
        && waveMap['impl-a'] === 2 && waveMap['impl-b'] === 2
        && waveMap.integrate === 3
        && waveMap.docs === 4
        && !cyc.ok && cyc.code === 'dep-cycle'
        && !selfDep.ok && selfDep.code === 'dep-cycle'
        && !unk.ok && unk.code === 'unknown-dep'
        && block.includes('上游前置任务产物交接')
        && block.includes('found 2 bottlenecks')
        && block.includes('docs/audit.md')
        && block.includes('已验收通过'),
      { waveMap, cyc: cyc.code, selfDep: selfDep.code, unk: unk.code },
    )
  })
}

{
  const { createStore } = await lib('store.js')
  const { createBoard } = await lib('board.js')
  const { executeSlashCommand } = await lib('commands.js')
  const proj = mkdtempSync(join(tmpdir(), 'dag-proj-'))
  const dataDir = mkdtempSync(join(tmpdir(), 'dag-data-'))
  try {
    writeFileSync(join(proj, 'README.md'), 'init\n')
    const sessions = new Map()
    const prompts = new Map()
    let seq = 0
    sessions.set('disp-dag', { id: 'disp-dag', session: { id: 'disp-dag', header: { cwd: proj, agentPreset: 'dispatch-front' }, events: [] } })
    const ctx = {
      agents: { get: (id) => sessions.get(id) || null },
      sessionController: {
        async create({ cwd, agentPreset }) {
          const id = `dag-sess-${++seq}`
          sessions.set(id, { id, session: { id, header: { cwd, agentPreset }, events: [] } })
          return { sessionId: id, cwd, agentPreset }
        },
        async prompt(req) {
          const sid = typeof req === 'string' ? req : req?.sessionId
          const text = typeof req === 'string' ? '' : (req?.content || []).map((c) => c?.text || '').join('\n')
          const list = prompts.get(sid) || []
          list.push(text)
          prompts.set(sid, list)
          return { ok: true }
        },
        async cancel() { return { ok: true } },
        async archive() { return { ok: true } },
        async list() { return [] },
      },
    }
    const store = createStore(dataDir)
    const board = createBoard({ ctx, store, config: {} })
    await board.createTeam({
      id: 'team-dag',
      name: 'Orchestra',
      project: proj,
      ownerId: 'disp-dag',
      verify: { policy: 'off', maxRounds: 2 },
      members: [
        { role: 'analyst', mode: 'write', maxConcurrent: 2, description: 'research' },
        { role: 'dev-a', mode: 'write', maxConcurrent: 2, description: 'module A' },
        { role: 'dev-b', mode: 'write', maxConcurrent: 2, description: 'module B' },
        { role: 'qa', mode: 'write', maxConcurrent: 2, description: 'integration test' },
        { role: 'checker', mode: 'readonly', kind: 'verifier', description: 'verifier' },
      ],
    })

    // 1. Launch diamond workflow: research -> [impl-a (with verifyWith: checker), impl-b] -> integrate
    const wf = await board.createWorkflow({
      actor: 'disp-dag',
      name: 'Diamond Delivery',
      team: 'team-dag',
      steps: [
        { key: 'research', stage: '调研', role: 'analyst', goal: 'audit architecture' },
        { key: 'impl-a', stage: '实现', role: 'dev-a', goal: 'build module A', dependsOn: ['research'], verifyWith: 'checker' },
        { key: 'impl-b', stage: '实现', role: 'dev-b', goal: 'build module B', dependsOn: ['research'] },
        { key: 'integrate', stage: '集成测试', role: 'qa', goal: 'run integration tests', dependsOn: ['impl-a', 'impl-b'] },
      ],
    })
    const ids = wf.keyToTaskId || {}
    const tResearch = store.getTask(ids.research)
    const tA0 = store.getTask(ids['impl-a'])
    const tB0 = store.getTask(ids['impl-b'])
    const tInt0 = store.getTask(ids.integrate)
    const initOk = wf.ok
      && tResearch?.status === 'running'
      && tA0?.status === 'blocked' && tA0.blockedBy.includes(ids.research)
      && tB0?.status === 'blocked' && tB0.blockedBy.includes(ids.research)
      && tInt0?.status === 'blocked' && tInt0.blockedBy.length === 2

    // 2. Finish research (writing notes.md) -> impl-a & impl-b BOTH unlock in parallel with handoff prompt!
    writeFileSync(join(proj, 'notes.md'), 'arch findings\n')
    await board.memberReport({ sessionId: tResearch.workerSessionId, status: 'done', summary: 'research complete: split A and B' })
    await board.pushMilestone(store.getTask(ids.research), 'research done', 'completed')
    const tA1 = store.getTask(ids['impl-a'])
    const tB1 = store.getTask(ids['impl-b'])
    const promptA = (prompts.get(tA1?.workerSessionId) || []).join('\n')
    const promptB = (prompts.get(tB1?.workerSessionId) || []).join('\n')
    const wave2Unlocked = tA1?.status === 'running' && tB1?.status === 'running'
      && promptA.includes('research complete: split A and B') && promptA.includes('notes.md')
      && promptB.includes('research complete: split A and B') && promptB.includes('notes.md')

    // 3. Finish impl-a (triggers verifier!) & impl-b -> integrate MUST stay blocked while impl-a is verifying!
    writeFileSync(join(proj, 'mod-a.js'), 'export const a = 1\n')
    await board.memberReport({ sessionId: tA1.workerSessionId, status: 'done', summary: 'module A implemented' })
    await board.pushMilestone(store.getTask(ids['impl-a']), 'A done', 'completed')
    writeFileSync(join(proj, 'mod-b.js'), 'export const b = 2\n')
    await board.memberReport({ sessionId: tB1.workerSessionId, status: 'done', summary: 'module B implemented' })
    await board.pushMilestone(store.getTask(ids['impl-b']), 'B done', 'completed')
    const tIntWhileVerifying = store.getTask(ids.integrate)
    const tAVerifyId = store.getTask(ids['impl-a'])?.verification?.current
    const waitsForVerify = Boolean(tAVerifyId) && tIntWhileVerifying?.status === 'blocked'

    // 4. Verifier passes impl-a -> integrate automatically unlocks with BOTH handoffs!
    const vTask = store.getTask(tAVerifyId)
    await board.memberReport({ sessionId: vTask.workerSessionId, status: 'done', verdict: 'pass', summary: 'A verified ok' })
    await board.pushMilestone(store.getTask(vTask.id), 'pass', 'completed')
    const tInt2 = store.getTask(ids.integrate)
    const promptInt = (prompts.get(tInt2?.workerSessionId) || []).join('\n')
    const wave3Unlocked = tInt2?.status === 'running'
      && tInt2.handoffs?.length === 2
      && promptInt.includes('module A implemented')
      && promptInt.includes('module B implemented')
      && board.graphView({ actor: 'disp-dag' }).rows.some((e) => e.kind === 'handoff')

    // 5. /ensemble dag slash command + board.dagView
    const dagCmd = await executeSlashCommand({ board, sessionId: 'disp-dag', rawText: '/ensemble dag' })
    const dagCmdOk = dagCmd?.ok && dagCmd.text.includes('工作流 DAG') && dagCmd.data?.waves?.length === 3

    // 6. Failure cascade: step1 -> step2 -> step3; cancel step1 -> step2 & step3 auto-fail!
    const fChain = await board.createWorkflow({
      actor: 'disp-dag',
      team: 'team-dag',
      steps: [
        { key: 's1', role: 'analyst', goal: 'step 1' },
        { key: 's2', role: 'dev-a', goal: 'step 2', dependsOn: ['s1'] },
        { key: 's3', role: 'qa', goal: 'step 3', dependsOn: ['s2'] },
      ],
    })
    await board.cancelTask(fChain.keyToTaskId.s1, 'aborted', { actor: 'disp-dag' })
    const s2After = store.getTask(fChain.keyToTaskId.s2)
    const s3After = store.getTask(fChain.keyToTaskId.s3)
    const cascadeOk = s2After?.status === 'failed' && s2After?.depFailure?.taskId === fChain.keyToTaskId.s1
      && s3After?.status === 'failed' && s3After?.depFailure?.taskId === fChain.keyToTaskId.s2

    store.close()
    rec(
      'dag_unit_board_diamond_workflow_auto_unlock_handoff_verify_and_cascade',
      initOk && wave2Unlocked && waitsForVerify && wave3Unlocked && dagCmdOk && cascadeOk,
      { initOk, wave2Unlocked, waitsForVerify, wave3Unlocked, dagCmdOk, cascadeOk },
    )
  } catch (error) {
    rec('dag_unit_board_diamond_workflow_auto_unlock_handoff_verify_and_cascade', false, { threw: String(error && error.stack || error).slice(0, 300) })
  } finally {
    rmSync(proj, { recursive: true, force: true })
    rmSync(dataDir, { recursive: true, force: true })
  }
}

safe('dag_unit_client_workflow_view_and_i18n_wired', () => {
  const hasDagUi = ['"dag-view"', 'data-graph-view', 'data-dag-node', 'data-dag-edge', 'data-handoffs', 'data-blocked-by'].every((s) => clientSrc.includes(s))
  const hasBlockedStatus = clientSrc.includes("'st.blocked'") || clientSrc.includes('"st.blocked"')
  rec('dag_unit_client_workflow_view_and_i18n_wired', hasDagUi && hasBlockedStatus, { hasDagUi, hasBlockedStatus })
})

{
  const svMod = await lib('swarm-view.js')
  safe('p2_unit_unified_verdict_and_nudge_dedupe', () => {
    const rAccept = report.normalizeReport({ status: 'done', summary: 'ok', verdict: 'accepted' })
    const rNeedsFix = report.normalizeReport({ status: 'done', summary: 'bad', verdict: 'needs_fix' })
    const rZhPass = report.normalizeReport({ status: 'done', summary: 'ok', verdict: '验收通过' })
    const rZhFail = report.normalizeReport({ status: 'done', summary: 'bad', verdict: '验收未通过' })
    const vSame = verify.normalizeVerdict('accepted') === 'pass' && verify.normalizeVerdict('needs_fix') === 'fail'
    const b = svMod.buildSwarmBoard({
      events: [{ type: 'user/message', at: '2026-01-01T00:00:05.000Z', text: '[dispatch-monitor] 任务卡住了' }],
      rows: [
        { seq: 1, at: '2026-01-01T00:00:05.500Z', from: 'monitor', to: 'dispatcher', kind: 'nudge', label: '任务卡住' },
        { seq: 2, at: '2026-01-01T00:02:00.000Z', from: 'monitor', to: 'dispatcher', kind: 'nudge', label: '另一条无事件监控' },
      ],
      tasks: [],
    })
    const nudges = b.posts.filter((p) => p.kind === 'nudge')
    rec(
      'p2_unit_unified_verdict_and_nudge_dedupe',
      rAccept.ok && rAccept.report.verdict === 'pass'
        && rNeedsFix.ok && rNeedsFix.report.verdict === 'fail'
        && rZhPass.ok && rZhPass.report.verdict === 'pass'
        && rZhFail.ok && rZhFail.report.verdict === 'fail'
        && vSame
        && nudges.length === 2 && nudges[0].text.includes('任务卡住了') && nudges[1].text.includes('另一条无事件监控'),
      { nudges: nudges.map((x) => x.text) },
    )
  })
}

// ---------------- member_report summary length ----------------
{
  const { createStore } = await lib('store.js')
  const { createBoard } = await lib('board.js')
  const proj = mkdtempSync(join(tmpdir(), 'sumlen-proj-'))
  const dataDir = mkdtempSync(join(tmpdir(), 'sumlen-data-'))
  let store
  try {
    const sessions = new Map()
    let seq = 0
    sessions.set('disp-sum', { id: 'disp-sum', session: { id: 'disp-sum', header: { cwd: proj }, events: [] } })
    const ctx = {
      agents: { get: (id) => sessions.get(id) || null },
      sessionController: {
        async create({ cwd, agentPreset }) {
          const id = `sum-sess-${++seq}`
          sessions.set(id, { id, session: { id, header: { cwd, agentPreset }, events: [] } })
          return { sessionId: id, cwd, agentPreset }
        },
        async prompt() { return { ok: true } },
        async cancel() { return { ok: true } },
        async archive() { return { ok: true } },
        async list() { return [] },
      },
    }
    store = createStore(dataDir)
    const board = createBoard({ ctx, store, config: {} })
    await board.createTeam({
      id: 'team-sum',
      name: 'Summary Team',
      project: proj,
      ownerId: 'disp-sum',
      verify: { policy: 'off', maxRounds: 1 },
      members: [{ role: 'dev', mode: 'write', maxConcurrent: 3, description: 'writes code' }],
    })
    const max = report.MEMBER_SUMMARY_MAX_CHARS
    const mk = async (goal) => (await board.createTask({ actor: 'disp-sum', team: 'team-sum', role: 'dev', goal })).task
    const snap = (id) => JSON.stringify(store.getTask(id))

    // 1. over the limit: rejected, nothing stored, task unchanged
    const t1 = await mk('too long summary')
    const before1 = snap(t1.id)
    const long = '改'.repeat(max + 1)
    const r1 = await board.memberReport({ sessionId: t1.workerSessionId, status: 'done', summary: `  ${long}  ` })
    const after1 = store.getTask(t1.id)
    rec(
      'member_report_summary_over_limit_rejected_task_unchanged',
      max === 200 && r1.ok === false && r1.code === 'summary-too-long'
        && r1.error.includes(`${max + 1} 字`) && r1.error.includes(`上限 ${max} 字`)
        && !after1.report && !(after1.reports || []).length
        && after1.status === t1.status && snap(t1.id) === before1,
      { r1, statusBefore: t1.status, statusAfter: after1.status, unchanged: snap(t1.id) === before1 },
    )

    // 2. exactly at the limit (surrounding whitespace ignored): accepted
    const t2 = await mk('exactly at limit')
    const exact = '好'.repeat(max)
    const r2 = await board.memberReport({ sessionId: t2.workerSessionId, status: 'done', summary: `\n${exact} \n` })
    const after2 = store.getTask(t2.id)
    rec(
      'member_report_summary_at_limit_accepted',
      r2.ok === true && r2.recorded === true && after2.report?.summary === exact && after2.status === t2.status,
      { r2, len: after2.report?.summary?.length, status: after2.status },
    )

    // 3. normal short summary: accepted as before
    const t3 = await mk('short summary')
    const r3 = await board.memberReport({ sessionId: t3.workerSessionId, status: 'done', summary: '修复登录空指针，3 个测试全部通过' })
    const after3 = store.getTask(t3.id)
    rec(
      'member_report_summary_short_accepted',
      r3.ok === true && r3.recorded === true && after3.report?.summary === '修复登录空指针，3 个测试全部通过',
      { r3, report: after3.report },
    )

    // 4. after a rejection the member can resubmit a short summary
    const r4 = await board.memberReport({ sessionId: t1.workerSessionId, status: 'done', summary: '精简后的总结' })
    rec(
      'member_report_summary_retry_after_rejection_accepted',
      r4.ok === true && store.getTask(t1.id).report?.summary === '精简后的总结',
      { r4 },
    )
  } catch (error) {
    rec('member_report_summary_length', false, { threw: String(error && error.stack || error).slice(0, 600) })
  } finally {
    try { store?.close() } catch {}
    rmSync(proj, { recursive: true, force: true })
    rmSync(dataDir, { recursive: true, force: true })
  }
}

const failed = results.filter((r) => !r.ok)
if (process.argv.includes('--json')) console.log(JSON.stringify(results))
else for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'} ${r.name}${r.ok ? '' : '  ' + JSON.stringify(r.evidence).slice(0, 600)}`)
if (!process.argv.includes('--json')) console.log(`\n${results.length - failed.length}/${results.length} passed`)
process.exit(failed.length ? 1 : 0)
