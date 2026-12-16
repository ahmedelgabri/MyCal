import { startMs } from '../shared/event-time'
import type { CalendarEvent } from '../shared/types'
import { localDate } from './editing'

/** A dot and the step from one to the next, in pixels, and the most dots a day shows. */
const DOTS = { size: 3, step: 4.5, most: 3 }

// A selector per date on the number itself avoids checking every day's ancestors against a year's worth of rules.
export const dotClass = (day: string): string => `nt-dots-${day}`

function pushColor(days: Map<string, string[]>, key: string, color: string): void {
  const list = days.get(key)
  if (list) list.push(color)
  else days.set(key, [color])
}

/**
 * For every day that has events, as `YYYY-MM-DD` on this Mac, the color of each event that touches it,
 * in the order of the events given.
 */
export function dotsByDay(events: (Pick<CalendarEvent, 'start' | 'end'> & { color: string })[]): Map<string, string[]> {
  const days = new Map<string, string[]>()
  for (const event of events) {
    const firstMs = startMs(event)
    const first = new Date(firstMs)
    // An event ends just before its end: one that ends at midnight does not touch the next day.
    const lastMs = Math.max(startMs({ start: event.end }) - 1, firstMs)
    const year = first.getFullYear()
    const month = first.getMonth()
    const date = first.getDate()
    const nextDayMs = new Date(year, month, date + 1).getTime()
    if (lastMs < nextDayMs) {
      pushColor(days, localDate(first), event.color)
      continue
    }
    // Step by calendar day so 23-hour spring-forward and 25-hour fall-back DST days never duplicate or skip a dot.
    for (
      let day = new Date(year, month, date), offset = 0;
      day.getTime() <= lastMs;
      offset += 1, day = new Date(year, month, date + offset)
    ) {
      pushColor(days, localDate(day), event.color)
    }
  }
  return days
}

/**
 * The style of one day's dots: a box under the day's number with one dot per color among the day's
 * events, which is one per calendar, and three at most. A year has no room to count events; it shows
 * where something is, and whose.
 */
function dotStyle(colors: string[]): string {
  const { size, step, most } = DOTS
  const shown: string[] = []
  for (const color of colors) {
    if (shown.includes(color)) continue
    shown.push(color)
    if (shown.length === most) break
  }
  const layers = shown.map(
    (color, place) =>
      `radial-gradient(circle, ${color} ${size / 2 - 0.25}px, transparent ${size / 2}px) ${place * step}px 0 / ${size}px ${size}px no-repeat`,
  )
  return `width: ${(shown.length - 1) * step + size}px; height: ${size}px; background: ${layers.join(', ')};`
}

/** The style sheet that puts each day's dots under its number in the year view. */
export function dotsCss(days: Map<string, string[]>): string {
  // Many days have the same dots, so they share one rule.
  const byStyle = new Map<string, string[]>()
  for (const [day, colors] of days) {
    const style = dotStyle(colors)
    const selector = `.${dotClass(day)}::after`
    const list = byStyle.get(style)
    if (list) list.push(selector)
    else byStyle.set(style, [selector])
  }
  return [...byStyle].map(([style, cells]) => `${cells.join(',')} { ${style} }`).join('\n')
}
