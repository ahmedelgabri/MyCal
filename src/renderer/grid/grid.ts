import type { CSSProperties, Ref } from 'react'

import type { Settings } from '../settings'
import type { Draft, DrawnEvent } from './drawn'

/** A place in a grid: a day, and the minutes from its midnight, or none for the whole day. */
export interface Hit {
  day: number
  minutes: number | null
}

/** How the calendar steers the grid on screen. */
export interface GridHandle {
  goTo: (date: Date) => void
  step: (direction: -1 | 1) => void
  /** Where the view starts: its first day, month or year. */
  shown: () => Date
  /** Scrolls the hours so this many minutes after midnight are at the top. */
  scrollToTime?: (minutes: number) => void
  /** The place nearest to a point on screen. */
  hit: (x: number, y: number) => Hit | null
  /** What scrolls, with the edges that a drag scrolls at. */
  scroller: () => { el: HTMLElement; area: DOMRect } | null
}

/** Opens the list of a day's events beside its “N more”. */
export type ShowMore = (day: number, items: readonly DrawnEvent[], anchor: DOMRect) => void

/** What the grids that draw events have in common. */
export interface EventGridProps {
  ref: Ref<GridHandle>
  /** The date to open on. A new one goes there. */
  opens: Date
  settings: Settings
  items: readonly DrawnEvent[]
  draft: Draft | null
  /** The days in view, from the first to the one after the last, and the date they stand for. */
  report: (from: number, to: number, current: Date) => void
  onMore: ShowMore
}

/** The height of an event over whole days, with the line of ground under it. */
export const BAR = 23

/** How long a scroll must be still before it counts as over. */
export const REST_MS = 120

export const cssVars = (vars: Record<`--${string}`, string | number>): CSSProperties => vars

/** In a day cell only the top copy of an event is drawn. */
export const isTopCopy = ({ stack }: DrawnEvent): boolean => (stack?.place ?? 0) === 0

/** Browsers keep positions in this part of a pixel, so whole multiples of a size in it add up without a gap. */
const SUBPIXEL = 64

/** The size of one of `count` equal parts of `length`. */
export const partOf = (length: number, count: number): number => Math.floor((length / count) * SUBPIXEL) / SUBPIXEL
