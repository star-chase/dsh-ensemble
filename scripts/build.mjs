#!/usr/bin/env node
/**
 * Build script for dsh-ensemble:
 *   1. Transpiles TypeScript host modules under src/host/** -> lib/** (plain ESM, zero extra runtime deps).
 *   2. Bundles modular TSX + CSS client under src/client/index.tsx -> lib/client.js wrapped in
 *      DSH's `window.__ModuleLoader__.load({ id: 'dsh-ensemble', factory })` contract.
 *
 * Usage: node scripts/build.mjs [--client-only | --host-only]
 */
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const args = new Set(process.argv.slice(2))
const buildHostOnly = args.has('--host-only')
const buildClientOnly = args.has('--client-only')

function walkTs(dir, out = []) {
  if (!existsSync(dir)) return out
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) walkTs(full, out)
    else if (entry.isFile() && /\.(ts|tsx)$/.test(entry.name) && !entry.name.endsWith('.d.ts')) out.push(full)
  }
  return out
}

async function buildHost() {
  const hostSrc = join(root, 'src', 'host')
  const files = walkTs(hostSrc)
  if (!files.length) return 0
  // Transpile each TS file 1-to-1 into lib/ preserving directory layout under src/host/:
  //   src/host/index.ts         -> lib/index.js
  //   src/host/board.ts         -> lib/board.js
  //   src/host/board/*.ts       -> lib/board/*.js
  //   src/host/http-router.ts   -> lib/host/http-router.js  (Wait: mirror src/host/* -> lib/* directly!)
  const entryPoints = {}
  for (const f of files) {
    const rel = relative(hostSrc, f).replace(/\.(ts|tsx)$/, '')
    entryPoints[rel] = f
  }
  await build({
    entryPoints,
    outdir: join(root, 'lib'),
    bundle: false,
    format: 'esm',
    platform: 'node',
    target: 'node22',
    charset: 'utf8',
    sourcemap: false,
    logLevel: 'info',
  })
  return files.length
}

async function buildClient() {
  const entry = join(root, 'src', 'client', 'index.tsx')
  if (!existsSync(entry)) return false
  const result = await build({
    entryPoints: [entry],
    bundle: true,
    write: false,
    format: 'cjs',
    platform: 'browser',
    target: 'es2022',
    jsx: 'transform',
    jsxFactory: 'h',
    jsxFragment: 'React.Fragment',
    external: ['react', 'react-dom'],
    loader: { '.css': 'text' },
    charset: 'utf8',
    minify: false,
    logLevel: 'info',
  })
  const inner = result.outputFiles[0].text
  const wrapped = `/*
 * dsh-ensemble web client for @deepseek-ai/dsh@0.2.2-rc.5 (built from src/client/* via scripts/build.mjs).
 * Contract: window.__ModuleLoader__.load({ id, factory }) returning { inject, apply(ctx) }.
 */
window.__ModuleLoader__.load({
  id: 'dsh-ensemble',
  factory: (require) => {
    var module = { exports: {} }
    var exports = module.exports
${inner
  .split('\n')
  .map((ln) => (ln ? '    ' + ln : ''))
  .join('\n')}
    return module.exports
  },
})
`
  mkdirSync(join(root, 'lib'), { recursive: true })
  writeFileSync(join(root, 'lib', 'client.js'), wrapped, 'utf8')
  return true
}

const hostCount = buildClientOnly ? 0 : await buildHost()
const clientBuilt = buildHostOnly ? false : await buildClient()
console.log(`build ok: host=${hostCount} file(s), client=${clientBuilt ? 'lib/client.js' : 'skipped'}`)
