// Draws MyCal and MyCal Rune with the same data, the same clock and the same size, and counts the
// pixels that differ. Usage: node compare.mjs [--mycal] [--rune] [shot…]; without a flag, both.
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

// The stories make their dates in the time zone of the process, so it is set before they load.
process.env.TZ = 'Europe/Amsterdam'
const { NOW, SHOTS, answers } = await import('./shots.mjs')

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '../../..')
const out = join(here, '../target/compare')
const require = createRequire(join(root, 'package.json'))
const args = process.argv.slice(2)
const names = args.filter((arg) => !arg.startsWith('--'))
const only = args.filter((arg) => arg.startsWith('--'))
const wants = (flag) => only.length === 0 || only.includes(flag)
const shots = SHOTS.filter(({ name }) => names.length === 0 || names.some((part) => name.startsWith(part)))

mkdirSync(out, { recursive: true })
const data = Object.fromEntries([...new Set(shots.map((shot) => shot.data))].map((name) => [name, answers(name)]))
writeFileSync(join(out, 'shots.json'), JSON.stringify({ shots, answers: data, now: NOW }))

if (wants('--mycal')) {
  execFileSync(require('electron'), [join(here, 'reference.cjs'), out], { stdio: 'inherit' })
}
