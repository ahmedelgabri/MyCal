import type { CommandEvent } from '../shared/commands'

const pad = (n: number): string => String(n).padStart(2, '0')
const dateText = (day: Date): string => `${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}`

export const plusDays = (day: Date, days: number): Date =>
  new Date(day.getFullYear(), day.getMonth(), day.getDate() + days)

const rgbOf = (color: string): number[] | null => {
  const hex = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/iu.exec(color)
  return hex ? hex.slice(1).map((part) => Number.parseInt(part, 16)) : null
}

/** A dot in a color; nothing when the output is not colored. */
export function dot(color: string, colored: boolean): string {
  const rgb = rgbOf(color)
  return colored && rgb ? `\u001B[38;2;${rgb.join(';')}m●\u001B[0m ` : ''
}

/** A calendar's name on its color, in black or white, whichever reads better on it. */
function badge(name: string, color: string, width: number, colored: boolean): string {
  const rgb = rgbOf(color)
  if (!colored || !rgb) return name.padEnd(width)
  const [r = 0, g = 0, b = 0] = rgb
  const text = 0.299 * r + 0.587 * g + 0.114 * b > 150 ? '30' : '97'
  return `\u001B[48;2;${rgb.join(';')};${text}m ${name.padEnd(width)} \u001B[0m`
}

const clock = (iso: string): string => iso.slice(11, 16)
const ALL_DAY = 'All day'
const TIME_WIDTH = '00:00–00:00'.length

/**
 * Events as a table, under a heading for each day when there are several: calendar, time, title and,
 * when an event has one, location. The columns line up across the days, and nothing is cut.
 */
export function eventTable(events: readonly CommandEvent[], from: Date, days: number, colored: boolean): string {
  const calendarWidth = Math.max(0, ...events.map((event) => event.calendar.length))
  const titleWidth = Math.max(0, ...events.map((event) => event.title.length))
  const row = (event: CommandEvent): string => {
    const when = event.allDay ? ALL_DAY : `${clock(event.start)}–${clock(event.end)}`
    const cells = [
      badge(event.calendar, event.calendarColor, calendarWidth, colored),
      when.padEnd(TIME_WIDTH),
      event.title.padEnd(titleWidth),
      event.location ?? '',
    ]
    return cells.join('  ').trimEnd()
  }
  const blocks = Array.from({ length: days }, (_, at) => {
    const day = plusDays(from, at)
    const key = dateText(day)
    const own = events.filter((event) =>
      event.allDay ? event.start <= key && event.end > key : event.start.slice(0, 10) === key,
    )
    const body = own.length === 0 ? 'No events' : own.map(row).join('\n')
    if (days === 1) return body
    return `${day.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}\n${body}`
  })
  return `${blocks.join('\n\n')}\n`
}
