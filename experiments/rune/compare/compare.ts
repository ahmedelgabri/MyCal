// Draws MyCal and MyCal Alpha with the same data, the same clock and the same size, and counts the
// pixels that differ. Usage: node compare.ts [--mycal] [--rune] [shot…]; without a flag, both. MyCal Alpha
// comes from `./vendor.sh` once and `cargo build --features tooling`: without the feature it opens a window and waits.
import { execFile, execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { promisify } from 'node:util'

import { difference } from './difference.ts'
import type { Shot, Step } from './shots.ts'

// The stories make their dates in the time zone of the process, so it is set before they load.
process.env.TZ = 'Europe/Amsterdam'
const { NOW, SHOTS, answers } = await import('./shots.ts')

const here = import.meta.dirname
const out = path.join(here, '../target/compare')
const args = process.argv.slice(2)
const names = args.filter((arg) => !arg.startsWith('--'))
const only = args.filter((arg) => arg.startsWith('--'))
const wants = (flag: string): boolean => only.length === 0 || only.includes(flag)
const shots = SHOTS.filter(({ name }) => names.length === 0 || names.some((part) => name.startsWith(part)))

mkdirSync(out, { recursive: true })
const data = Object.fromEntries(shots.map((shot) => [shot.data, answers(shot.data)]))
writeFileSync(path.join(out, 'shots.json'), JSON.stringify({ shots, answers: data, now: NOW }))

if (wants('--mycal')) {
  const electron = createRequire(path.join(here, '../../../package.json'))('electron') as string
  // The colors of the page as CSS has them, whatever the screen of this Mac. A switch that the script
  // adds itself can come too late.
  execFileSync(electron, ['--force-color-profile=srgb', path.join(here, 'reference.ts'), out], { stdio: 'inherit' })
}

/** One line of Rune's `--script`. */
interface Input {
  t: number
  type: string
  x?: number | undefined
  y?: number | undefined
  dx?: number
  dy?: number
  button?: string
  name?: string
  cmd?: boolean
  text?: string | undefined
  hold?: number
}

/** What the menu bar of MyCal sends, as the key that does the same. */
const MENU_KEYS = { onOpenSettings: ',', onOpenCommandMenu: 'k' }
/** The time between two steps: the longest motion is over then. */
const STEP = 0.6

/** A step as Rune's script has it, at the place that it had in MyCal's window. */
function inputs(step: Step, before: Step | undefined, t: number): Input[] {
  const { x = 0, y = 0 } = step
  if (step.click !== undefined) return [{ t, type: 'tap', x, y }]
  if (step.right !== undefined) return [{ t, type: 'tap', x, y, button: 'secondary' }]
  if (step.hover !== undefined) return [{ t, type: 'move', x, y }]
  if (step.wheel !== undefined) return [{ t, type: 'wheel', x, y, dx: 0, dy: -(step.by ?? 0) }]
  if (step.down !== undefined) return [{ t, type: 'down', x, y }]
  if (step.menu !== undefined) return [{ t, type: 'key', name: MENU_KEYS[step.menu], cmd: true }]
  if (step.key !== undefined) return [{ t, type: 'key', name: step.key }]
  if (step.drag === undefined) return [{ t, type: 'type', text: step.type }]
  // In two moves, as MyCal's window had it.
  const from = { x: before?.x ?? 0, y: before?.y ?? 0 }
  return [
    { t, type: 'move', x: (from.x + x) / 2, y: (from.y + y) / 2 },
    { t: t + 0.2, type: 'move', x, y },
  ]
}

function script(steps: Step[]): Input[] {
  let next = 0.5
  return steps.flatMap((step, index) => {
    const t = next
    // Rune types letter by letter.
    next += STEP + (step.type?.length ?? 0) * 0.04
    return inputs(step, steps[index - 1], t)
  })
}

const app = path.join(here, '../target/debug/mycal-alpha')

async function draw({ name, dark, size, during, late = 0 }: Shot): Promise<void> {
  const file = (ending: string): string => path.join(out, `${name}.${ending}`)
  const lines = script(JSON.parse(readFileSync(file('steps.json'), 'utf8')) as Step[])
  const last = lines.at(-1)
  const when = ['--settle']
  if (during !== undefined && last !== undefined) {
    // The motion begins with the last step: that click takes no time, and Rune draws the first part of
    // the motion in the frame of the click.
    if (last.type === 'tap') last.hold = 0
    when.splice(0, 1, '--fps', '100', '--at', String(last.t + (during + late) / 1000 - 0.01))
  }
  writeFileSync(file('script.json'), JSON.stringify(lines))
  // oxlint-disable-next-line typescript/strict-void-return -- Node exposes a custom Promise overload for execFile.
  const { stderr } = await promisify(execFile)(
    app,
    ['--snap', file('rune.png'), '--tree', file('tree.json'), '--script', file('script.json')].concat(when, [
      '--size',
      size.join('x'),
      '--scale',
      '2',
      '--theme',
      dark ? 'dark' : 'light',
    ]),
    {
      env: { ...process.env, MYCAL_ALPHA_FIXTURES: path.join(out, 'shots.json'), MYCAL_ALPHA_SHOT: name },
      timeout: 60_000,
    },
  )
  process.stderr.write(stderr.replaceAll(/^rune: .*\n/gmu, ''))
}

if (wants('--rune')) {
  const left = [...shots]
  const work = async (): Promise<void> => {
    const shot = left.shift()
    if (shot === undefined) return
    await draw(shot)
    await work()
  }
  await Promise.all(Array.from({ length: 5 }, work))
}

const say = (line: string): void => {
  process.stdout.write(`${line}\n`)
}
for (const { name } of shots) {
  if (!existsSync(path.join(out, `${name}.rune.png`))) continue
  const { part, strong, outside, regions } = difference(path.join(out, name))
  say(`${name}: ${part} % of the pixels differ, ${strong} % by a lot; ${outside} % are not a soft edge of a letter`)
  for (const { x, y, w, h, count } of regions.slice(0, names.length > 0 ? 40 : 3))
    say(`  ${String(x)},${String(y)} ${String(w)}×${String(h)}: ${String(count)}`)
}
