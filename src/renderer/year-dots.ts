import { startMs } from '../shared/event-time'
import type { CalendarEvent } from '../shared/types'
import { dayOf, dayText } from './grid/days'

/** A dot and the step from one to the next, in pixels, and the most dots a day shows. */
const DOTS = { size: 3, step: 4.5, most: 3 }
const DOT_BOX_WIDTH = (DOTS.most - 1) * DOTS.step + DOTS.size

/** Class name on a day cell in the year view, so the dot rules address each day without redrawing it. */
export const dotClass = (day: string): string => `nt-dots-${day}`

function pushColor(days: Map<string, string[]>, key: string, color: string): void {
  const list = days.get(key)
  if (list) list.push(color)
  else days.set(key, [color])
}

/** First and last local day number touched by an event (inclusive). */
export function touchedDayRange(start: string, end: string): [from: number, to: number] {
  const firstMs = startMs({ start })
  // An event ends just before its end: one that ends at midnight does not touch the next day.
  const lastMs = Math.max(startMs({ start: end }) - 1, firstMs)
  const firstDay = dayOf(new Date(firstMs))
  const lastDay = lastMs === firstMs ? firstDay : dayOf(new Date(lastMs))
  return [firstDay, lastDay]
}

/**
 * For every day that has events, as `YYYY-MM-DD` on this Mac, the color of each event that touches it,
 * in the order of the events given.
 */
export function dotsByDay(events: (Pick<CalendarEvent, 'start' | 'end'> & { color: string })[]): Map<string, string[]> {
  const days = new Map<string, string[]>()
  for (const event of events) {
    const [firstDay, lastDay] = touchedDayRange(event.start, event.end)
    for (let day = firstDay; day <= lastDay; day += 1) {
      pushColor(days, dayText(day), event.color)
    }
  }
  return days
}

/** Up to three distinct colors in order of first appearance. */
function topDotColors(colors: readonly string[]): string[] {
  const shown: string[] = []
  for (const color of colors) {
    if (shown.includes(color)) continue
    shown.push(color)
    if (shown.length === DOTS.most) break
  }
  return shown
}

function dotLayers(shown: readonly string[]): string {
  const { size, step } = DOTS
  const width = (shown.length - 1) * step + size
  const offset = (DOT_BOX_WIDTH - width) / 2
  let layers = ''
  for (let place = 0; place < shown.length; place += 1) {
    if (place > 0) layers += ', '
    layers += `radial-gradient(circle, ${shown[place]} ${size / 2 - 0.25}px, transparent ${size / 2}px) ${offset + place * step}px 0 / ${size}px ${size}px no-repeat`
  }
  return layers
}

/**
 * One rule per day with events: a fixed-width box under the day's number with one dot per color among the
 * day's events (one per calendar, three at most). Centering dots inside the fixed box keeps dot changes
 * paint-only with no layout work.
 */
export function dotsCss(days: Map<string, string[]>): string {
  let css = ''
  for (const [day, colors] of days) {
    const shown = topDotColors(colors)
    if (shown.length === 0) continue
    css += `[data-year-scroll] .${dotClass(day)}::after { background: ${dotLayers(shown)}; }\n`
  }
  return css
}
