import { useEffect, useState } from 'react'

import type { Stacked } from './event-copies'
import { placeOverlaps, type Span } from './event-overlap'

/** How far in, in pixels, an event sits for each event it is drawn over. */
const OVERLAP_INDENT = 12
/** The height of an event's title and time. An event drawn over another must start below these. */
const EVENT_HEADER_PX = 40
/** Events that share the width reach this far under the next one, as a share of their own width. */
const SHARED_OVERLAP = 0.5
/** How far, in pixels, each card of a stack of copies sits in from the card under it. */
const STACK_STEP = 6
/** More copies of one event than anyone has; keeps the cards of a stack between two overlap layers. */
const MAX_STACK = 16
const HALF_HOUR_MS = 30 * 60 * 1000
/** A timed event as FullCalendar hands it over when it draws one. */
interface Timed {
  start: Date | null
  end: Date | null
  extendedProps: Record<string, unknown>
}

export interface OverlapLayout {
  /** A timed event came on screen. */
  add: (eventEl: HTMLElement, event: Timed) => void
  remove: (eventEl: HTMLElement) => void
  /** Events changed their times without being drawn again. */
  changed: () => void
}

/**
 * Places the timed events that overlap, in place of FullCalendar's side-by-side columns. `slotHeight` is
 * the height of half an hour, in pixels.
 */
export function useOverlapLayout(slotHeight: () => number): OverlapLayout {
  const [made] = useState(() => createOverlapLayout(slotHeight))
  useEffect(() => made.stop, [made])
  return made.layout
}

function createOverlapLayout(slotHeight: () => number): { layout: OverlapLayout; stop: () => void } {
  // The timed events on screen, by their element, for placing those that overlap.
  const timedEvents = new Map<HTMLElement, Timed>()
  let overlapFrame: number | undefined
  /** Many events appear in one draw; they are placed once, before the next paint. */
  function overlapsChanged(): void {
    overlapFrame ??= requestAnimationFrame(() => {
      overlapFrame = undefined
      layOutOverlaps()
    })
  }

  /**
   * Places the events of each day column with placeOverlaps, in place of FullCalendar's side-by-side
   * columns. FullCalendar sets each event's box with inline styles; these are set as important, so they
   * stay when FullCalendar writes its own again.
   */
  function layOutOverlaps(): void {
    interface Card {
      box: HTMLElement
      span: Span
      stack: Stacked['stack']
    }
    const columns = new Map<Element, Card[]>()
    for (const [eventEl, { start, end, extendedProps }] of timedEvents) {
      const box = eventEl.parentElement
      const column = eventEl.closest('[data-date]')
      if (!box || !column || !start) continue
      const span = { start: start.getTime(), end: (end ?? start).getTime() }
      const stack = extendedProps['stack'] as Stacked['stack']
      columns.set(column, [...(columns.get(column) ?? []), { box, span, stack }])
    }
    // A slot is half an hour, so this is how long the title and time of an event are at the current zoom.
    const headerMs = (EVENT_HEADER_PX / slotHeight()) * HALF_HOUR_MS
    for (const cards of columns.values()) {
      // The copies of one event take one place, the top card's; the others go under it.
      const placed = cards.filter((card) => !card.stack || card.stack.place === 0)
      const placements = placeOverlaps(
        placed.map((card) => card.span),
        headerMs,
      )
      for (const [i, top] of placed.entries()) {
        const placement = placements[i]
        if (!placement) continue
        const { depth, column, columns: count } = placement
        const width = `(100% - ${depth * OVERLAP_INDENT}px) / ${count}`
        const after = count - column - 1
        const copies = top.stack ? cards.filter((card) => card.stack?.id === top.stack?.id) : [top]
        for (const { box, stack } of copies) {
          // Each card of a stack sits a step further in than the one under it, so every card's
          // colored edge shows. The top card is the furthest in.
          const above = copies.length - 1 - (stack?.place ?? 0)
          const set = (property: string, value: string): void => {
            box.style.setProperty(property, value, 'important')
          }
          set('inset-inline-start', `calc(${depth * OVERLAP_INDENT + above * STACK_STEP}px + ${column} * ${width})`)
          set('inset-inline-end', `calc(${Math.max(after - SHARED_OVERLAP, 0)} * ${width})`)
          set('margin-inline-end', '0')
          set('z-index', String((depth * count + column + 1) * MAX_STACK + above))
        }
      }
    }
  }

  return {
    layout: {
      add(eventEl, event) {
        timedEvents.set(eventEl, event)
        overlapsChanged()
      },
      remove(eventEl) {
        if (timedEvents.delete(eventEl)) overlapsChanged()
      },
      changed: overlapsChanged,
    },
    stop() {
      if (overlapFrame !== undefined) cancelAnimationFrame(overlapFrame)
    },
  }
}
