#!/usr/bin/env node
/**
 * Fails the build if startup-critical bundles grow past their size budgets, catching accidental
 * unminified output or heavy imports (such as `effect` in preload or `REQUEST_ARGS` in renderer).
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'

const KB = 1024
const tauri = process.argv.includes('--tauri')
const renderer = tauri ? 'src-tauri/target/web' : 'out/renderer'
const ROOT = path.join(import.meta.dirname, '..')

/** Max allowed sizes in KB for startup-critical bundles loaded before the first event paints. */
const BUDGETS = {
  preloadKb: 15,
  mainEntryKb: 40,
  mainInitialJsKb: 510,
  rendererEntryKb: 650,
  rendererInitialJsKb: 890,
  rendererInitialCssKb: 115,
}

/** @param {string} file */
function sizeKb(file) {
  return statSync(file).size / KB
}

/**
 * @param {string} file
 * @returns {string[]}
 */
function relativeImports(file) {
  const source = readFileSync(file, 'utf8')
  const imports = []
  for (const match of source.matchAll(/\bfrom\s*["'](\.[^"']+\.js)["']/gu)) {
    const rel = match[1]
    if (rel !== undefined) imports.push(path.join(path.dirname(file), rel))
  }
  return imports
}

/**
 * Walks static relative ESM imports from `entry` so transitive chunks (like `effect/Schema`) are
 * counted in the startup budget rather than hidden behind a small entry file.
 *
 * @param {string} entry
 * @returns {string[]}
 */
function staticImportGraph(entry) {
  /** @type {Set<string>} */
  const seen = new Set()
  const stack = [entry]
  while (stack.length > 0) {
    const file = stack.pop()
    if (file === undefined || seen.has(file)) continue
    seen.add(file)
    stack.push(...relativeImports(file))
  }
  return [...seen]
}

/**
 * @param {'js' | 'css'} ext
 * @returns {string[]}
 */
function initialRendererFiles(ext) {
  const html = readFileSync(path.join(ROOT, renderer, 'index.html'), 'utf8')
  const pattern = new RegExp(`(?:src|href)="\\.?/(assets/[^"]+\\.${ext})"`, 'gu')
  const refs = [...html.matchAll(pattern)].map((match) => match[1]).filter((rel) => rel !== undefined)
  if (refs.length === 0) throw new Error(`Missing initial ${ext} in ${renderer}`)
  return [...new Set(refs)].map((rel) => path.join(ROOT, renderer, rel))
}

function rendererEntryFile() {
  const html = readFileSync(path.join(ROOT, renderer, 'index.html'), 'utf8')
  const match = /<script[^>]+src="\.?\/(assets\/[^"]+\.js)"/u.exec(html)
  if (match?.[1] !== undefined) return path.join(ROOT, renderer, match[1])
  const fallback = readdirSync(path.join(ROOT, renderer, 'assets')).find((name) => /^index-.*\.js$/u.test(name))
  if (fallback === undefined) throw new Error('Missing renderer entry chunk in renderer assets')
  return path.join(ROOT, renderer, 'assets', fallback)
}

const mainEntry = path.join(ROOT, 'out/main/index.js')
const checks = [
  ...(tauri
    ? []
    : [
        {
          name: 'preload entry (out/preload/index.cjs)',
          actual: sizeKb(path.join(ROOT, 'out/preload/index.cjs')),
          max: BUDGETS.preloadKb,
        },
        {
          name: 'main entry (out/main/index.js)',
          actual: sizeKb(mainEntry),
          max: BUDGETS.mainEntryKb,
        },
        {
          name: 'main initial JS (static import graph)',
          actual: staticImportGraph(mainEntry).reduce((sum, file) => sum + sizeKb(file), 0),
          max: BUDGETS.mainInitialJsKb,
        },
      ]),
  { name: 'renderer entry', actual: sizeKb(rendererEntryFile()), max: BUDGETS.rendererEntryKb },
  {
    name: 'renderer initial JS (entry + modulepreload)',
    actual: initialRendererFiles('js').reduce((sum, file) => sum + sizeKb(file), 0),
    max: BUDGETS.rendererInitialJsKb,
  },
  {
    name: 'renderer initial CSS',
    actual: initialRendererFiles('css').reduce((sum, file) => sum + sizeKb(file), 0),
    max: BUDGETS.rendererInitialCssKb,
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
