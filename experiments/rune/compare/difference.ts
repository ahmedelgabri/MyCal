// Counts the pixels that differ between `<shot>.mycal.png` and `<shot>.rune.png`, says where they are in
// points, and draws them in `<shot>.diff.png`: red where a lot, orange where a little. Two engines draw the
// edges of a letter with small differences, so the pixels in the boxes of MyCal's texts are counted apart.
import { readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'

import type { Box } from './shots.ts'

interface Picture {
  width: number
  height: number
  data: Buffer
}

interface Pngs {
  PNG: {
    new (size: { width: number; height: number }): Picture
    sync: { read: (file: Buffer) => Picture; write: (picture: Picture) => Buffer }
  }
}

/** A part of the window where pixels differ, in points. */
interface Region {
  x: number
  y: number
  w: number
  h: number
  count: number
}

// `pngjs` comes with Playwright's test tools; the app itself has no use for it.
const store = path.join(import.meta.dirname, '../../../node_modules/.pnpm/pngjs@7.0.0/node_modules/')
const { PNG } = createRequire(store)('pngjs') as Pngs

/** The largest step of a channel that no eye sees: rounding in the last places of a color. */
const SAME = 3
/** From here on it is another thing that is drawn, not a softer edge of the same one. */
const STRONG = 64
/** Differences this near, in points, are one region. */
const CELL = 8

export function difference(shot: string): { part: string; strong: string; outside: string; regions: Region[] } {
  const ours = PNG.sync.read(readFileSync(`${shot}.rune.png`))
  const theirs = PNG.sync.read(readFileSync(`${shot}.mycal.png`))
  const { width, height } = theirs
  if (ours.width !== width || ours.height !== height)
    throw new Error(
      `The sizes differ: ${String(ours.width)}×${String(ours.height)} and ${String(width)}×${String(height)}`,
    )
  const picture = new PNG({ width, height })
  const letters = lettersOf(`${shot}.boxes.json`, width, height)
  const across = Math.ceil(width / 2 / CELL)
  const cells = new Map<number, number>()
  let some = 0
  let strong = 0
  let outside = 0
  for (let at = 0; at < width * height; at += 1) {
    const i = at * 4
    const channel = (c: number): number => Math.abs((ours.data[i + c] ?? 0) - (theirs.data[i + c] ?? 0))
    const step = Math.max(channel(0), channel(1), channel(2))
    picture.data.set([...colorOf(step, theirs.data[i + 1] ?? 0), 255], i)
    if (step <= SAME) continue
    some += 1
    if (step >= STRONG) strong += 1
    if (letters[at] === 1 && step < STRONG) continue
    outside += 1
    const cell = Math.floor(Math.floor(at / width) / 2 / CELL) * across + Math.floor((at % width) / 2 / CELL)
    cells.set(cell, (cells.get(cell) ?? 0) + 1)
  }
  writeFileSync(`${shot}.diff.png`, PNG.sync.write(picture))
  const percent = (count: number): string => ((count / (width * height)) * 100).toFixed(3)
  return { part: percent(some), strong: percent(strong), outside: percent(outside), regions: together(cells, across) }
}

function colorOf(step: number, green: number): number[] {
  if (step >= STRONG) return [230, 0, 0]
  if (step > SAME) return [255, 160, 0]
  const grey = 200 + (green / 255) * 55
  return [grey, grey, grey]
}

/** Which pixels lie in the box of a text. */
function lettersOf(file: string, width: number, height: number): Uint8Array {
  const inside = new Uint8Array(width * height)
  for (const { ink } of JSON.parse(readFileSync(file, 'utf8')) as Box[]) {
    if (!ink) continue
    const [x, y, w, h] = ink
    const [left, right] = [Math.max(0, Math.floor(x * 2) - 1), Math.min(width, Math.ceil((x + w) * 2) + 1)]
    if (right <= left) continue
    for (let row = Math.max(0, Math.floor(y * 2) - 1); row < Math.min(height, (y + h) * 2 + 1); row += 1)
      inside.fill(1, row * width + left, row * width + right)
  }
  return inside
}

/** Joins the cells that touch, largest count first. */
function together(cells: Map<number, number>, across: number): Region[] {
  const regions = []
  while (cells.size > 0) regions.push(joined(cells, across))
  return regions.toSorted((a, b) => b.count - a.count)
}

/** Takes the first cell and all that touch it out of the cells. */
function joined(cells: Map<number, number>, across: number): Region {
  const next = [...cells.keys()].slice(0, 1)
  let [left, top, right, bottom, count] = [Infinity, Infinity, 0, 0, 0]
  for (let cell = next.pop(); cell !== undefined; cell = next.pop()) {
    const own = cells.get(cell)
    if (own === undefined) continue
    count += own
    cells.delete(cell)
    const [x, y] = [cell % across, Math.floor(cell / across)]
    left = Math.min(left, x)
    top = Math.min(top, y)
    right = Math.max(right, x + 1)
    bottom = Math.max(bottom, y + 1)
    if (x > 0) next.push(cell - 1)
    if (x < across - 1) next.push(cell + 1)
    next.push(cell - across, cell + across)
  }
  return { x: left * CELL, y: top * CELL, w: (right - left) * CELL, h: (bottom - top) * CELL, count }
}
