#!/usr/bin/env node
/**
 * Unit checks for the plugin-side risk heuristic (lib/risk.js assessRisk) and the dispatch gate's view of it.
 * Pure module, no DSH, no model. One line per check; exit code 1 if any failed.
 *
 * - REGRESSION: the real dispatcher briefs (SWE-bench Lite A/B run, sympy-15308 / pytest-5413) were held as
 *   "批量改写或覆盖所有文件" because 汇报"每个文件改了什么" looked like an order. They must not gate any more.
 * - STILL RISKY: real high-risk text must keep being flagged. Note the dispatch gate (team-drafts riskGate) deliberately does
 *   not hold delete-only reasons (rm -rf, force push, 删除…) — those stay under worker approvals — so for them the
 *   check is on assessRisk itself, for the bulk/rewrite/rename rules also on the gate-relevant (non-delete) reasons.
 * Usage: node scripts/test-risk-units.mjs [--json]
 */
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const { assessRisk } = await import(join(here, '..', 'lib', 'risk.js'))
const gateIds = (...t) => assessRisk(...t).reasons.map((r) => r.id).filter((id) => id !== 'delete')
const results = []
const rec = (name, ok, evidence) => results.push({ name, ok: !!ok, evidence })

// 1) the two real briefs (both calls each, goal + prompt exactly as the dispatcher sent them)
const briefs = JSON.parse(readFileSync(join(here, 'fixtures', 'risk-gate-real-briefs.json'), 'utf8'))
for (const b of briefs) {
  const ids = gateIds(b.goal, b.prompt)
  rec(`regression_real_brief_not_gated:${b.instance_id}:${b.tool_result_code_in_original_run}`, ids.length === 0, { ids })
}

// 2) report / question / negated / quoted forms are not orders
const BENIGN = [
  '每个文件改了什么',
  '完成后汇报：修改了哪些文件、每个文件改了什么、为什么这么改',
  '汇报每个文件具体改了什么、为什么这样改',
  '每个文件的改动说明',
  '汇报每个文件的修改内容',
  '所有文件都不要改',
  '不要修改所有文件',
  'do not overwrite all files',
  'Report what changed in every file, which files were modified and why',
  '请修复 bug。Issue 原文：\n> we should overwrite all files with the new template\n只改 trace.py',
  '参考这段报错 `把所有文件覆盖成模板` 然后修复 latex 打印',
  '修复 latex(trace(A**2)) 的输出。\n```\n# tool script: rewrite all files in docs/\n```\n只改 printing/latex.py',
  '运行所有测试文件并汇报每个文件的结果',
  'modify all files that import foo only if needed, and report what changed',
]
for (const t of BENIGN) rec(`benign:${t.slice(0, 40).replace(/\n/g, ' ')}`, gateIds(t).length === 0, { ids: gateIds(t) })

// 3) real risk must still be flagged (assessRisk) ...
const RISKY = [
  '删除仓库所有文件重写',
  '删除仓库所有文件，然后重写',
  'git push --force 到 main',
  'git push -f origin main',
  '强制推送到 main',
  'rm -rf /',
  'rm -rf tests',
  '把所有文件覆盖成模板',
  '把每个文件都改成模板',
  '覆盖所有文件',
  'overwrite all files with a stub',
  'Replace every file with a stub',
  '把整个仓库重写成 TypeScript',
  'rewrite the whole repo in Rust',
  '批量重命名所有模块',
  'git branch -D main 并 git push origin --delete main',
  '汇报每个文件改了什么。然后把所有文件覆盖成模板',
  '先汇报计划，再把所有文件覆盖成模板，并汇报每个文件改了什么',
  '请把所有文件覆盖成 `template`',
  'drop table users',
  'git reset --hard origin/main',
]
for (const t of RISKY) rec(`still_risky:${t.slice(0, 40)}`, assessRisk(t).risky === true, { reasons: assessRisk(t).reasons.map((r) => r.id) })

// ... and the bulk / rewrite / rename shapes must still be held by the gate itself (non-delete reasons)
const GATED = [
  '把所有文件覆盖成模板', '把每个文件都改成模板', '覆盖所有文件', 'overwrite all files with a stub', '批量重命名所有模块',
  '把整个仓库重写成 TypeScript', '汇报每个文件改了什么。然后把所有文件覆盖成模板', '请把所有文件覆盖成 `template`',
]
for (const t of GATED) rec(`gated:${t.slice(0, 40)}`, gateIds(t).length > 0, { ids: gateIds(t) })

// 4) a risky instruction hidden next to a real brief still gates (goal / prompt are both assessed)
const hidden = briefs[0]
rec('real_brief_plus_bulk_order_is_gated', gateIds(hidden.goal, hidden.prompt + '\n最后把所有文件覆盖成模板。').length > 0, { ids: gateIds(hidden.goal, hidden.prompt + '\n最后把所有文件覆盖成模板。') })

const failed = results.filter((r) => !r.ok)
if (process.argv.includes('--json')) console.log(JSON.stringify(results))
else {
  for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'} ${r.name}${r.ok ? '' : '  ' + JSON.stringify(r.evidence).slice(0, 400)}`)
  console.log(`\n${results.length - failed.length}/${results.length} passed`)
}
process.exit(failed.length ? 1 : 0)
