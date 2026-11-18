import { startMs } from '../shared/event-time'
import type { CalendarEvent } from '../shared/types'

/** A dot and the room it takes, in pixels, and the most dots a day shows in a row and in rows. */
export const DOTS = { size: 5, step: 7, perRow: 8, rows: 2 }

/** How many dots fit in a row and how many rows fit, for the size of a day cell. */
export interface DotFit {
  perRow: number
  rows: number
}

/** The dots that fit under the number in a day cell with this much room, at least one. */
export function dotFit(width: number, height: number): DotFit {
  return {
    perRow: Math.min(Math.max(Math.floor(width / DOTS.step), 1), DOTS.perRow),
    rows: Math.min(Math.max(Math.floor(height / DOTS.step), 1), DOTS.rows),
  }
}

const DAY_MS = 24 * 60 * 60 * 1000
const dayKey = (date: Date): string =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`

/**
 * For every day that has events, as `YYYY-MM-DD` on this Mac, the color of each event that touches it,
 * in the order of the events given.
 */
export function dotsByDay(events: (Pick<CalendarEvent, 'start' | 'end'> & { color: string })[]): Map<string, string[]> {
  const days = new Map<string, string[]>()
  for (const event of events) {
    const first = new Date(startMs(event))
    // An event ends just before its end: one that ends at midnight does not touch the next day.
    const last = Math.max(startMs({ start: event.end }) - 1, first.getTime())
    for (
      let day = new Date(first.getFullYear(), first.getMonth(), first.getDate());
      day.getTime() <= last;
      day = new Date(day.getTime() + DAY_MS)
    ) {
      const key = dayKey(day)
      days.set(key, [...(days.get(key) ?? []), event.color])
    }
  }
  return days
}

/**
 * The style of one day's dots: a box under the day's number with one dot per event in the event's
 * color, row by row. A day with more events than fit shows the dots that fit and a plus sign in the
 * last place.
 */
export function dotStyle(colors: string[], { perRow, rows }: DotFit = DOTS): string {
  const { size, step } = DOTS
  const places = perRow * rows
  const shown = colors.length > places ? colors.slice(0, places - 1) : colors
  const at = (place: number): string => `${(place % perRow) * step}px ${Math.floor(place / perRow) * step}px`
  const layers = shown.map(
    (color, place) =>
      `radial-gradient(circle, ${color} ${size / 2 - 0.5}px, transparent ${size / 2}px) ${at(place)} / ${size}px ${size}px no-repeat`,
  )
  if (shown.length < colors.length) {
    // The plus sign: two bars across the middle of the last place.
    const bar = 'linear-gradient(var(--muted-foreground), var(--muted-foreground))'
    const [x, y] = at(places - 1).split(' ') as [string, string]
    layers.push(
      `${bar} ${x} calc(${y} + ${(size - 1) / 2}px) / ${size}px 1px no-repeat`,
      `${bar} calc(${x} + ${(size - 1) / 2}px) ${y} / 1px ${size}px no-repeat`,
    )
  }
  const usedRows = Math.ceil(Math.min(colors.length, places) / perRow)
  const width = Math.min(colors.length, perRow) * step
  return `width: ${width}px; height: ${usedRows * step}px; background: ${layers.join(', ')};`
}

/** The style sheet that puts each day's dots under its number in the year view. */
export function dotsCss(days: Map<string, string[]>, fit: DotFit = DOTS): string {
  // Many days have the same dots, so they share one rule.
  const byStyle = new Map<string, string[]>()
  for (const [day, colors] of days) {
    const style = dotStyle(colors, fit)
    byStyle.set(style, [...(byStyle.get(style) ?? []), `[data-year-scroll] [data-date="${day}"] .nt-day-top::after`])
  }
  return [...byStyle].map(([style, cells]) => `${cells.join(',')} { ${style} }`).join('\n')
}
