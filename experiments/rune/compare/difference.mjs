// Counts the pixels that differ between `<shot>.mycal.png` and `<shot>.rune.png`, says where they are in
// points, and draws them in `<shot>.diff.png`: red where a lot, orange where a little. Two engines draw the
// edges of a letter with small differences, so the pixels in the boxes of MyCal's texts are counted apart.
import { readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

// `pngjs` comes with Playwright's test tools; the app itself has no use for it.
const store = fileURLToPath(new URL('../../../node_modules/.pnpm/pngjs@7.0.0/node_modules/', import.meta.url))
const { PNG } = createRequire(store)('pngjs')

/** The largest step of a channel that no eye sees: rounding in the last places of a color. */
const SAME = 3
/** From here on it is another thing that is drawn, not a softer edge of the same one. */
const STRONG = 64
/** Differences this near, in points, are one region. */
const CELL = 8

export function difference(path) {
  const ours = PNG.sync.read(readFileSync(`${path}.rune.png`))
  const theirs = PNG.sync.read(readFileSync(`${path}.mycal.png`))
  const { width, height } = theirs
  if (ours.width !== width || ours.height !== height)
    throw new Error(`The sizes differ: ${ours.width}×${ours.height} and ${width}×${height}`)
  const picture = new PNG({ width, height })
  const letters = lettersOf(`${path}.boxes.json`, width, height)
  const across = Math.ceil(width / 2 / CELL)
  const cells = new Map()
  let some = 0
  let strong = 0
  let outside = 0
  for (let at = 0; at < width * height; at++) {
    const i = at * 4
    const step = Math.max(...[0, 1, 2].map((c) => Math.abs(ours.data[i + c] - theirs.data[i + c])))
    const grey = 200 + (theirs.data[i + 1] / 255) * 55
    const color = step <= SAME ? [grey, grey, grey] : step < STRONG ? [255, 160, 0] : [230, 0, 0]
    picture.data.set([...color, 255], i)
    if (step <= SAME) continue
    some++
    if (step >= STRONG) strong++
    if (letters[at] && step < STRONG) continue
    outside++
    const cell = Math.floor(Math.floor(at / width) / 2 / CELL) * across + Math.floor((at % width) / 2 / CELL)
    cells.set(cell, (cells.get(cell) ?? 0) + 1)
  }
  writeFileSync(`${path}.diff.png`, PNG.sync.write(picture))
  const percent = (count) => ((count / (width * height)) * 100).toFixed(3)
  return { part: percent(some), strong: percent(strong), outside: percent(outside), regions: together(cells, across) }
}

/** Which pixels lie in the box of a text. */
function lettersOf(file, width, height) {
  const inside = new Uint8Array(width * height)
  for (const { ink } of JSON.parse(readFileSync(file, 'utf8'))) {
    if (!ink) continue
    const [x, y, w, h] = ink.map((points) => points * 2)
    const [left, right] = [Math.max(0, Math.floor(x) - 1), Math.min(width, Math.ceil(x + w) + 1)]
    for (let row = Math.max(0, Math.floor(y) - 1); row < Math.min(height, y + h + 1); row++)
      if (right > left) inside.fill(1, row * width + left, row * width + right)
  }
  return inside
}

/** Joins the cells that touch, largest count first. */
function together(cells, across) {
  const regions = []
  while (cells.size > 0) {
    const [first] = cells.keys()
    const next = [first]
    let [left, top, right, bottom, count] = [Infinity, Infinity, 0, 0, 0]
    for (let cell = next.pop(); cell !== undefined; cell = next.pop()) {
      if (!cells.has(cell)) continue
      count += cells.get(cell)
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
    regions.push({ x: left * CELL, y: top * CELL, w: (right - left) * CELL, h: (bottom - top) * CELL, count })
  }
  return regions.sort((a, b) => b.count - a.count)
}
