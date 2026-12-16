import { Effect } from 'effect'
import { useState } from 'react'

import { observeSizes, oncePerFrame, useLatestRun } from './dom-effects'
import { panGrid } from './scroll-sync'
import { readSetting, writeSetting } from './storage'

/** Remembered width of the time-axis column so the first FullCalendar mount gets the exact column width. */
const AXIS_WIDTH_KEY = 'grid-axis-width'
const DEFAULT_AXIS_WIDTH = 84

interface Size {
  width: number
  height: number
}

interface Deps {
  rememberAxisWidth: boolean
  /** The calendar's element, once it is on screen. */
  el: () => HTMLElement | null
  /** The grid or the rows got another size: the view must be drawn again with it. */
  onResized: Effect.Effect<void>
  /** A size was reported that is the one already known: only the scroll position may be off. */
  onSettled: Effect.Effect<void>
}

export interface GridSizes {
  /** The time grid's width without the hour labels. */
  gridWidth: () => number
  /** The size of the month view's rows area. */
  monthSize: () => Size
  /** Takes the element's size as a first guess, before FullCalendar draws into it. */
  measure: Effect.Effect<void>
  /** Follows the size of the view that just appeared. `rows` finds and marks the scroller of a view with no time grid. */
  watch: (rows: Effect.Effect<HTMLElement | null>) => Effect.Effect<void>
}

/**
 * The sizes the view options are worked out from. The column width follows the grid's width: a window
 * resize, the sidebar, or wider hour labels. Call it once, with functions that stay the same.
 */
export function useGridSizes(deps: Deps): GridSizes {
  // Each view's sizes are followed until the next view appears, or the component goes.
  const follow = useLatestRun()
  const [sizes] = useState(() => createGridSizes(deps, follow))
  return sizes
}

function savedAxisWidth(): number {
  const raw = readSetting(AXIS_WIDTH_KEY)
  const parsed = raw === null ? Number.NaN : Number(raw)
  return Number.isFinite(parsed) && parsed >= 0 && parsed < 400 ? parsed : DEFAULT_AXIS_WIDTH
}

function createGridSizes(
  { el, onResized, onSettled, rememberAxisWidth }: Deps,
  follow: (effect: Effect.Effect<void>) => void,
): GridSizes {
  let gridWidth = 0
  let monthSize: Size = { width: 1, height: 1 }
  let lastAxisWidth = rememberAxisWidth ? savedAxisWidth() : DEFAULT_AXIS_WIDTH
  const resized = Effect.gen(function* () {
    const root = el()
    const grid = root ? panGrid(root) : null
    const rows = root?.querySelector('[data-month-scroll]') ?? null
    if (rememberAxisWidth && root && grid) {
      const axis = root.clientWidth - grid.clientWidth
      if (axis >= 0 && axis < 400 && axis !== lastAxisWidth) {
        lastAxisWidth = axis
        writeSetting(AXIS_WIDTH_KEY, String(axis))
      }
    }
    const changed =
      (grid !== null && grid.clientWidth !== gridWidth) ||
      (rows !== null && (rows.clientWidth !== monthSize.width || rows.clientHeight !== monthSize.height))
    if (grid) gridWidth = grid.clientWidth
    if (rows) monthSize = { width: rows.clientWidth, height: rows.clientHeight }
    yield* changed ? onResized : onSettled
  })
  const sizesOf = (targets: (Element | null)[]): Effect.Effect<never> =>
    Effect.scoped(
      Effect.gen(function* () {
        const frame = oncePerFrame()
        let settled = false
        yield* Effect.forkScoped(frame.run(resized))
        yield* observeSizes(
          targets.filter((target) => target !== null),
          Effect.suspend(() => {
            // Settle the initial mount synchronously so panning places the view in the same frame;
            // coalesce subsequent resizes (window drag, sidebar toggle) onto one animation frame.
            if (!settled) {
              settled = true
              return resized
            }
            return frame.ask
          }),
        )
        return yield* Effect.never
      }),
    )

  return {
    gridWidth: () => gridWidth,
    monthSize: () => monthSize,
    measure: Effect.sync(() => {
      const root = el()
      if (!root) return
      gridWidth = Math.max(root.clientWidth - lastAxisWidth, 1)
      monthSize = { width: root.clientWidth, height: root.clientHeight }
    }),
    watch: (rows) =>
      Effect.gen(function* () {
        const root = el()
        const grid = root ? panGrid(root) : null
        if (grid) {
          // The grid's content gets its full width one step after the grid appears.
          follow(sizesOf([grid, grid.firstElementChild]))
          return
        }
        const found = yield* rows
        // FullCalendar lays the months or weeks out again after their box got its new size. Then the
        // content is taller or shorter, and the scroll position has to be put back again.
        follow(found ? sizesOf([found, found.firstElementChild]) : Effect.void)
      }),
  }
}
