import { Effect, Exit, Fiber, FiberHandle, Option, Schema, Scope, Semaphore } from 'effect'
import type { BrowserWindow, Rectangle } from 'electron'

import { readJson, writeJson } from './json-file'
import { orElseLogged } from './settle'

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
export function initialWindowState(
  saved: WindowState | undefined,
  workAreas: Rectangle[],
): { bounds: Partial<Rectangle> & Pick<Rectangle, 'width' | 'height'>; maximized: boolean } {
  if (!saved) return { bounds: { width: 1280, height: 820 }, maximized: true }

  const { bounds } = saved
  const visible = workAreas.some(
    (area) =>
      Math.min(bounds.x + bounds.width, area.x + area.width) - Math.max(bounds.x, area.x) >= MIN_VISIBLE &&
      Math.min(bounds.y + bounds.height, area.y + area.height) - Math.max(bounds.y, area.y) >= MIN_VISIBLE,
  )
  return {
    bounds: visible ? bounds : { width: bounds.width, height: bounds.height },
    maximized: saved.maximized,
  }
}

/** The window's last size and place; none, or one MyCal cannot read, means the default size. */
export const loadWindowState = (file: string): Effect.Effect<WindowState | undefined> =>
  readJson(file, WindowStateSchema).pipe(
    orElseLogged('Not read: the window size', Option.none),
    Effect.map(Option.getOrUndefined),
  )

/** The window's size and place now; the normal ones, not those of a maximized window. */
const stateOf = (win: BrowserWindow): WindowState => ({ bounds: win.getNormalBounds(), maximized: win.isMaximized() })

/** Saves the window's state atomically; failing to only means the default size at the next start. */
const save = (file: string, state: WindowState): Effect.Effect<void> =>
  writeJson(file, state).pipe(Effect.ignore({ log: 'Warn', message: 'Not saved: the window size' }))

const SETTLE_MS = 500

/**
 * Saves the window's state once it has settled after a resize or a move, and once more on close. The saves
 * log as the effect that starts this does, so a failed one goes to problems.log also at quit.
 */
export const trackWindowState = (win: BrowserWindow, file: string): Effect.Effect<void> => {
  // Each change starts the wait again; the close saves at once, in place of a wait that runs. The scope closes
  // after the final save finishes so closing to the menu bar and reopening never leaks resources or drops it.
  const scope = Scope.makeUnsafe()
  const lock = Semaphore.makeUnsafe(1)
  const write = (state: WindowState): Effect.Effect<void> => Effect.uninterruptible(lock.withPermit(save(file, state)))
  return Effect.map(FiberHandle.makeRuntime<never>().pipe(Scope.provide(scope)), (saving) => {
    let finalSave: Fiber.Fiber<void> | undefined
    const saveNow = (): void => {
      if (!win.isDestroyed()) finalSave = saving(write(stateOf(win)))
    }
    const saveSoon = (): void => {
      saving(
        Effect.sleep(SETTLE_MS).pipe(
          Effect.andThen(Effect.suspend(() => (win.isDestroyed() ? Effect.void : write(stateOf(win))))),
        ),
      )
    }
    win.on('resize', saveSoon)
    win.on('move', saveSoon)
    win.on('close', saveNow)
    win.once('closed', () => {
      const wait = finalSave ? Fiber.await(finalSave) : Effect.void
      // oxlint-disable-next-line eslint/no-restricted-properties -- Window close callback outside the app runtime.
      Effect.runFork(wait.pipe(Effect.ensuring(Scope.close(scope, Exit.void))))
    })
  })
}
