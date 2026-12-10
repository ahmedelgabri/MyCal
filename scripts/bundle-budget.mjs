#!/usr/bin/env node
/**
 * Fails the build if startup-critical bundles grow past their size budgets, catching accidental
 * unminified output or heavy imports (such as `effect` in preload or `REQUEST_ARGS` in renderer).
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'

const KB = 1024
const ROOT = path.join(import.meta.dirname, '..')

/** Max allowed sizes in KB for startup-critical bundles loaded before the first event paints. */
const BUDGETS = {
  preloadKb: 15,
  mainEntryKb: 100,
  rendererEntryKb: 700,
  rendererInitialJsKb: 1050,
}

/** @param {string} file */
function sizeKb(file) {
  return statSync(file).size / KB
}

function initialRendererJsFiles() {
  const html = readFileSync(path.join(ROOT, 'out/renderer/index.html'), 'utf8')
  const refs = [...html.matchAll(/(?:src|href)="\.\/(assets\/[^"]+\.js)"/gu)]
    .map((match) => match[1])
    .filter((rel) => rel !== undefined)
  return [...new Set(refs)].map((rel) => path.join(ROOT, 'out/renderer', rel))
}

function rendererEntryFile() {
  const html = readFileSync(path.join(ROOT, 'out/renderer/index.html'), 'utf8')
  const match = /<script[^>]+src="\.\/(assets\/[^"]+\.js)"/u.exec(html)
  if (match?.[1] !== undefined) return path.join(ROOT, 'out/renderer', match[1])
  const fallback = readdirSync(path.join(ROOT, 'out/renderer/assets')).find((name) => /^index-.*\.js$/u.test(name))
  if (fallback === undefined) throw new Error('Missing renderer entry chunk in out/renderer/assets')
  return path.join(ROOT, 'out/renderer/assets', fallback)
}

const checks = [
  {
    name: 'preload entry (out/preload/index.cjs)',
    actual: sizeKb(path.join(ROOT, 'out/preload/index.cjs')),
    max: BUDGETS.preloadKb,
  },
  {
    name: 'main entry (out/main/index.js)',
    actual: sizeKb(path.join(ROOT, 'out/main/index.js')),
    max: BUDGETS.mainEntryKb,
  },
  { name: 'renderer entry', actual: sizeKb(rendererEntryFile()), max: BUDGETS.rendererEntryKb },
  {
    name: 'renderer initial JS (entry + modulepreload)',
    actual: initialRendererJsFiles().reduce((sum, file) => sum + sizeKb(file), 0),
    max: BUDGETS.rendererInitialJsKb,
  },
]

const failures = []
for (const { name, actual, max } of checks) {
  const status = actual <= max ? 'OK' : 'OVER'
  process.stdout.write(`[${status}] ${name}: ${actual.toFixed(1)} KB (budget ${max} KB)\n`)
  if (actual > max) failures.push(`${name}: ${actual.toFixed(1)} KB > ${max} KB`)
}

if (failures.length > 0) {
  process.stderr.write(`\nBundle budget exceeded:\n- ${failures.join('\n- ')}\n`)
  process.exit(1)
}
