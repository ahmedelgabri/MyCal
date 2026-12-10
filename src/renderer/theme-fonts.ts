import { Effect } from 'effect'

import { reported } from './dom-effects'
import type { ThemeName } from './settings'

const loaded = new Set<ThemeName>(['classic'])

const loadPackage = (load: () => Promise<unknown>): Effect.Effect<boolean> =>
  reported(Effect.tryPromise(load)).pipe(
    Effect.as(true),
    Effect.catch(() => Effect.succeed(false)),
  )

/** Loads the variable fonts for a non-classic theme once, on demand. */
export const loadThemeFonts = (theme: ThemeName): Effect.Effect<void> =>
  Effect.suspend(() => {
    if (loaded.has(theme)) return Effect.void
    const task =
      theme === 'daylight'
        ? loadPackage(async () => import('@fontsource-variable/schibsted-grotesk'))
        : theme === 'pebble'
          ? loadPackage(async () => import('@fontsource-variable/figtree'))
          : Effect.all(
              [
                loadPackage(async () => import('@fontsource-variable/hanken-grotesk')),
                loadPackage(async () => import('@fontsource-variable/newsreader')),
              ],
              { concurrency: 'unbounded' },
            ).pipe(Effect.map((results) => results.every(Boolean)))
    return task.pipe(
      Effect.tap((ok) =>
        Effect.sync(() => {
          if (ok) loaded.add(theme)
        }),
      ),
      Effect.asVoid,
    )
  })

/** Loads every theme's fonts so the theme picker in Settings previews each face accurately. */
export const loadAllThemeFonts: Effect.Effect<void> = Effect.all(
  [loadThemeFonts('daylight'), loadThemeFonts('pebble'), loadThemeFonts('dial')],
  { concurrency: 'unbounded', discard: true },
)
