import { Effect } from 'effect'
import { useState } from 'react'

import { oncePerFrame, useScoped } from './dom-effects'
import type { Stacked } from './event-copies'
import { placeOverlaps, type Span } from './event-overlap'

/** How far in, in pixels, an event sits for each event it is drawn over. */
const OVERLAP_INDENT = 12
/** The height of an event's title and time. An event drawn over another must start below these. */
const EVENT_HEADER_PX = 40
/** Events that share the width reach this far under the next one, as a share of their own width. */
const SHARED_OVERLAP = 0.5
/** How far, in pixels, each card of a stack of copies sits in from the card under it. */
const STACK_STEP = 9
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
  useScoped(() => made.placing, [made])
  return made.layout
}

interface Card {
  box: HTMLElement
  span: Span
  stack: Stacked['stack']
}

function setImportant(style: CSSStyleDeclaration, property: string, value: string): void {
  if (style.getPropertyValue(property) === value && style.getPropertyPriority(property) === 'important') return
  style.setProperty(property, value, 'important')
}

function groupStacks(cards: Card[]): Map<string, Card[]> {
  const byStack = new Map<string, Card[]>()
  for (const card of cards) {
    if (!card.stack) continue
    const list = byStack.get(card.stack.id)
    if (list) list.push(card)
    else byStack.set(card.stack.id, [card])
  }
  return byStack
}

/** Places the cards of one day column. `headerMs` is how long an event's title and time are at the current zoom. */
function layOutColumn(cards: Card[], headerMs: number): void {
  // The copies of one event take one place, the top card's; the others go under it.
  const placed = cards.filter((card) => !card.stack || card.stack.place === 0)
  const byStack = groupStacks(cards)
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
    const copies = top.stack ? (byStack.get(top.stack.id) ?? [top]) : [top]
    const insetEnd = `calc(${Math.max(after - SHARED_OVERLAP, 0)} * ${width})`
    for (const { box, stack } of copies) {
      // Each card of a stack sits a step further in than the one under it, so every card's
      // colored edge shows. The top card is the furthest in.
      const above = copies.length - 1 - (stack?.place ?? 0)
      setImportant(
        box.style,
        'inset-inline-start',
        `calc(${depth * OVERLAP_INDENT + above * STACK_STEP}px + ${column} * ${width})`,
      )
      setImportant(box.style, 'inset-inline-end', insetEnd)
      setImportant(box.style, 'margin-inline-end', '0px')
      setImportant(box.style, 'z-index', String((depth * count + column + 1) * MAX_STACK + above))
    }
  }
}

function createOverlapLayout(slotHeight: () => number): { layout: OverlapLayout; placing: Effect.Effect<never> } {
  // The timed events on screen, by their element, for placing those that overlap.
  const timedEvents = new Map<HTMLElement, Timed>()
  // Many events appear in one draw; they are placed once, before the next paint.
  const frame = oncePerFrame()
  function overlapsChanged(): void {
    Effect.runSync(frame.ask)
  }

  /**
   * Places the events of each day column with placeOverlaps, in place of FullCalendar's side-by-side
   * columns. FullCalendar sets each event's box with inline styles; these are set as important, so they
   * stay when FullCalendar writes its own again.
   */
  function layOutOverlaps(): void {
    const columns = new Map<Element, Card[]>()
    for (const [eventEl, { start, end, extendedProps }] of timedEvents) {
      const box = eventEl.parentElement
      const column = eventEl.closest('[data-date]')
      if (!box || !column || !start) continue
      const span = { start: start.getTime(), end: (end ?? start).getTime() }
      const stack = extendedProps['stack'] as Stacked['stack']
      let list = columns.get(column)
      if (!list) {
        list = []
        columns.set(column, list)
      }
      list.push({ box, span, stack })
    }
    // A slot is half an hour, so this is how long the title and time of an event are at the current zoom.
    const headerMs = (EVENT_HEADER_PX / slotHeight()) * HALF_HOUR_MS
    for (const cards of columns.values()) layOutColumn(cards, headerMs)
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
    placing: frame.run(Effect.sync(layOutOverlaps)),
  }
}
