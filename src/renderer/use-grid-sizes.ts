import { useEffect, useState } from 'react'

import { panGrid } from './scroll-sync'

interface Size {
  width: number
  height: number
}

interface Deps {
  /** The calendar's element, once it is on screen. */
  el: () => HTMLElement | null
  /** The grid or the rows got another size: the view must be drawn again with it. */
  onResized: () => void
  /** A size was reported that is the one already known: only the scroll position may be off. */
  onSettled: () => void
}

export interface GridSizes {
  /** The time grid's width without the hour labels. */
  gridWidth: () => number
  /** The size of the month view's rows area. */
  monthSize: () => Size
  /** Takes the element's size as a first guess, before FullCalendar draws into it. */
  measure: () => void
  /** Follows the size of the view that just appeared. `rows` finds and marks the scroller of a view with no time grid. */
  watch: (rows: () => HTMLElement | null) => void
}

/**
 * The sizes the view options are worked out from. The column width follows the grid's width: a window
 * resize, the sidebar, or wider hour labels. Call it once, with functions that stay the same.
 */
export function useGridSizes(deps: Deps): GridSizes {
  const [made] = useState(() => createGridSizes(deps))
  useEffect(() => made.stop, [made])
  return made.sizes
}

function createGridSizes({ el, onResized, onSettled }: Deps): { sizes: GridSizes; stop: () => void } {
  let gridWidth = 0
  let monthSize: Size = { width: 1, height: 1 }
  const observer = new ResizeObserver(() => {
    const root = el()
    const grid = root ? panGrid(root) : null
    const rows = root?.querySelector('[data-month-scroll]') ?? null
    const resized =
      (grid !== null && grid.clientWidth !== gridWidth) ||
      (rows !== null && (rows.clientWidth !== monthSize.width || rows.clientHeight !== monthSize.height))
    if (grid) gridWidth = grid.clientWidth
    if (rows) monthSize = { width: rows.clientWidth, height: rows.clientHeight }
    if (resized) onResized()
    else onSettled()
  })

  return {
    sizes: {
      gridWidth: () => gridWidth,
      monthSize: () => monthSize,
      measure() {
        const root = el()
        if (!root) return
        gridWidth = root.clientWidth
        monthSize = { width: root.clientWidth, height: root.clientHeight }
      },
      watch(rows) {
        observer.disconnect()
        const root = el()
        const grid = root ? panGrid(root) : null
        if (!grid) {
          const found = rows()
          if (!found) return
          observer.observe(found)
          // FullCalendar lays the months or weeks out again after their box got its new size. Then the
          // content is taller or shorter, and the scroll position has to be put back again.
          if (found.firstElementChild) observer.observe(found.firstElementChild)
          return
        }
        observer.observe(grid)
        // The grid's content gets its full width one step after the grid appears.
        if (grid.firstElementChild) observer.observe(grid.firstElementChild)
      },
    },
    stop() {
      observer.disconnect()
    },
  }
}
