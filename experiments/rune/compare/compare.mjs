// Draws MyCal and MyCal Rune with the same data, the same clock and the same size, and counts the
// pixels that differ. Usage: node compare.mjs [--mycal] [--rune] [shot…]; without a flag, both. MyCal Rune
// comes from `./vendor.sh` once and `cargo build --features tooling`: without the feature it opens a window and waits.
import { execFile, execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

import { difference } from './difference.mjs'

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
  // The colors of the page as CSS has them, whatever the screen of this Mac. A switch that the script
  // adds itself can come too late.
  execFileSync(require('electron'), ['--force-color-profile=srgb', join(here, 'reference.cjs'), out], { stdio: 'inherit' })
}

/** What the menu bar of MyCal sends, as the key that does the same. */
const MENU_KEYS = { onOpenSettings: ',', onOpenCommandMenu: 'k' }
/** The time between two steps: the longest motion is over then. */
const STEP = 0.6
/** The steps of a picture as Rune's `--script` has them, with the places that MyCal's window had. */
const script = (steps) => {
  let next = 0.5
  return steps.flatMap(({ click, right, hover, down, drag, key, menu, type, wheel, by, x, y }, index) => {
    const t = next
    // Rune types letter by letter.
    next += STEP + (type?.length ?? 0) * 0.04
    if (click) return { t, type: 'tap', x, y }
    if (right) return { t, type: 'tap', x, y, button: 'secondary' }
    if (hover) return { t, type: 'move', x, y }
    if (wheel) return { t, type: 'wheel', x, y, dx: 0, dy: -by }
    if (drag) {
      // In two moves, as MyCal's window had it.
      const from = steps[index - 1]
      const half = { t, type: 'move', x: (from.x + x) / 2, y: (from.y + y) / 2 }
      return [half, { t: t + 0.2, type: 'move', x, y }]
    }
    if (down) return { t, type: 'down', x, y }
    if (menu) return { t, type: 'key', name: MENU_KEYS[menu], cmd: true }
    return key ? { t, type: 'key', name: key } : { t, type: 'type', text: type }
  })
}

if (wants('--rune')) {
  const app = join(here, '../target/debug/mycal-rune')
  const draw = async ({ name, dark, size, during, late = 0 }) => {
    const file = (ending) => join(out, `${name}.${ending}`)
    const steps = script(JSON.parse(readFileSync(file('steps.json'), 'utf8')))
    // The motion begins with the last step: that click takes no time, and Rune draws the first part of
    // the motion in the frame of the click.
    if (during !== undefined && steps.at(-1).type === 'tap') steps.at(-1).hold = 0
    const when = during === undefined ? ['--settle'] : ['--fps', '100', '--at', String(steps.at(-1).t + (during + late) / 1000 - 0.01)]
    writeFileSync(file('script.json'), JSON.stringify(steps))
    const { stderr } = await promisify(execFile)(
      app,
      [
        ...['--snap', file('rune.png'), '--tree', file('tree.json'), '--script', file('script.json'), ...when],
        ...['--size', size.join('x'), '--scale', '2', '--theme', dark ? 'dark' : 'light'],
      ],
      {
        env: { ...process.env, MYCAL_RUNE_FIXTURES: join(out, 'shots.json'), MYCAL_RUNE_SHOT: name },
        timeout: 60_000,
      },
    )
    process.stderr.write(stderr.replace(/^rune: .*\n/gm, ''))
  }
  const left = [...shots]
  const work = async () => {
    for (let shot = left.shift(); shot; shot = left.shift()) await draw(shot)
  }
  await Promise.all(Array.from({ length: 5 }, work))
}

for (const { name } of shots) {
  if (!existsSync(join(out, `${name}.rune.png`))) continue
  const { part, strong, outside, regions } = difference(join(out, name))
  console.log(`${name}: ${part} % of the pixels differ, ${strong} % by a lot; ${outside} % are not a soft edge of a letter`)
  for (const { x, y, w, h, count } of regions.slice(0, names.length > 0 ? 40 : 3)) console.log(`  ${x},${y} ${w}×${h}: ${count}`)
}
