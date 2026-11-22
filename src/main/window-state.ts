import fs from 'node:fs/promises'

import { Effect, Option, Schema } from 'effect'
import type { BrowserWindow, Rectangle } from 'electron'

import { readJson } from './json-file'

const WindowStateSchema = Schema.Struct({
  bounds: Schema.Struct({ x: Schema.Number, y: Schema.Number, width: Schema.Number, height: Schema.Number }),
  maximized: Schema.Boolean,
})
export type WindowState = typeof WindowStateSchema.Type

const MIN_VISIBLE = 100

/**
 * Keeps the saved size, but drops the position when no display shows enough of
 * the window, for example after unplugging an external monitor. Electron then centers it.
 */
export function fitToDisplays(
  bounds: Rectangle,
  workAreas: Rectangle[],
): Partial<Rectangle> & Pick<Rectangle, 'width' | 'height'> {
  const visible = workAreas.some(
    (area) =>
      Math.min(bounds.x + bounds.width, area.x + area.width) - Math.max(bounds.x, area.x) >= MIN_VISIBLE &&
      Math.min(bounds.y + bounds.height, area.y + area.height) - Math.max(bounds.y, area.y) >= MIN_VISIBLE,
  )
  return visible ? bounds : { width: bounds.width, height: bounds.height }
}

/** The window's last size and place; none, or one MyCal cannot read, means the default size. */
export const loadWindowState = (file: string): Effect.Effect<WindowState | undefined> =>
  readJson(file, WindowStateSchema).pipe(Effect.orElseSucceed(Option.none), Effect.map(Option.getOrUndefined))

function ignoreWriteFailure(): void {
  // Failing to remember the window size only means the default size next launch.
}

/** Saves the normal (not maximized) bounds whenever the window settles, and once more on close. */
export function trackWindowState(win: BrowserWindow, file: string): void {
  let timer: NodeJS.Timeout | undefined

  const save = (): void => {
    const state: WindowState = { bounds: win.getNormalBounds(), maximized: win.isMaximized() }
    fs.writeFile(file, JSON.stringify(state)).catch(ignoreWriteFailure)
  }
  const saveSoon = (): void => {
    clearTimeout(timer)
    timer = setTimeout(save, 500)
  }

  win.on('resize', saveSoon)
  win.on('move', saveSoon)
  win.on('close', () => {
    clearTimeout(timer)
    save()
  })
}
