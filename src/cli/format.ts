import type { CommandEvent, ListedCalendar } from '../shared/commands'

const pad = (n: number): string => String(n).padStart(2, '0')
const dateText = (day: Date): string => `${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}`

/** Removes terminal escape sequences and control characters from untrusted event text before printing. */
// oxlint-disable-next-line no-control-regex -- Stripping ANSI escapes and C0/C1 control characters needs control ranges.
const ANSI_ESCAPE = /\u001B(?:\[[0-?]*[ -/]*[@-~]|\][^\u0007\u001B]*(?:\u0007|\u001B\\)|[@-Z\\-_])/gu
// oxlint-disable-next-line no-control-regex -- Stripping C0/C1 control characters needs control ranges.
const CONTROLS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/gu
const safeText = (text: string): string =>
  text
    .replaceAll(ANSI_ESCAPE, '')
    .replaceAll(/[\r\n\t]+/gu, ' ')
    .replaceAll(CONTROLS, '')

export function updateHint(
  version: string | undefined,
  json: boolean,
  streams: readonly { isTTY?: boolean }[],
): string | null {
  if (version === undefined || json || !streams.every((stream) => stream.isTTY === true)) return null
  return `MyCal ${safeText(version)} is ready. Choose Restart to Update in the menu bar.\n`
}

export const plusDays = (day: Date, days: number): Date =>
  new Date(day.getFullYear(), day.getMonth(), day.getDate() + days)

const rgbOf = (color: string): number[] | null => {
  const hex = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/iu.exec(color)
  return hex ? hex.slice(1).map((part) => Number.parseInt(part, 16)) : null
}

/** A calendar's name on its color, in black or white, whichever reads better on it. */
function badge(name: string, color: string, width: number, colored: boolean): string {
  const rgb = rgbOf(color)
  if (!colored || !rgb) return name.padEnd(width)
  const [r = 0, g = 0, b = 0] = rgb
  const text = 0.299 * r + 0.587 * g + 0.114 * b > 150 ? '30' : '97'
  return `\u001B[48;2;${rgb.join(';')};${text}m ${name.padEnd(width)} \u001B[0m`
}

/** A cell of a table; a calendar's cell has the calendar's color. */
interface Cell {
  text: string
  color?: string
}

/** Columns as wide as their widest cell, so nothing is cut: how to print one of the rows. */
function columns(rows: readonly (readonly Cell[])[], colored: boolean): (row: readonly Cell[]) => string {
  const widths = rows.reduce<number[]>(
    (widest, row) => row.map((cell, at) => Math.max(widest[at] ?? 0, cell.text.length)),
    [],
  )
  return (row) =>
    row
      .map((cell, at) =>
        cell.color === undefined
          ? cell.text.padEnd(widths[at] ?? 0)
          : badge(cell.text, cell.color, widths[at] ?? 0, colored),
      )
      .join('  ')
      .trimEnd()
}

export type TableEvent = Pick<
  CommandEvent,
  'calendar' | 'calendarColor' | 'title' | 'start' | 'end' | 'allDay' | 'location'
>

const clock = (iso: string): string => iso.slice(11, 16)
const calendarCell = (event: TableEvent): Cell => ({
  text: safeText(event.calendar),
  color: event.calendarColor,
})
const timeCell = (event: TableEvent): Cell => ({
  text: event.allDay ? 'All day' : `${clock(event.start)}–${clock(event.end)}`,
})
export const eventRow = (event: TableEvent): [Cell, Cell, Cell, Cell] => [
  calendarCell(event),
  timeCell(event),
  { text: safeText(event.title) },
  { text: safeText(event.location ?? '') },
]

/**
 * Events as a table, under a heading for each day when there are several: calendar, time, title and,
 * when an event has one, location. The columns line up across the days, and nothing is cut.
 */
export function eventTable(events: readonly TableEvent[], from: Date, days: number, colored: boolean): string {
  const line = columns(events.map(eventRow), colored)
  const blocks = Array.from({ length: days }, (_, at) => {
    const day = plusDays(from, at)
    const key = dateText(day)
    const own = events.filter((event) =>
      event.allDay ? event.start <= key && event.end > key : event.start.slice(0, 10) === key,
    )
    const body = own.length === 0 ? 'No events' : own.map((event) => line(eventRow(event))).join('\n')
    if (days === 1) return body
    return `${day.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}\n${body}`
  })
  return `${blocks.join('\n\n')}\n`
}

/** The next event as one row of the events table, with how long until it starts after its time. */
export function nextRow(event: TableEvent, startsIn: string, colored: boolean): string {
  const [calendar, time, title, location] = eventRow(event)
  const row = [calendar, time, { text: startsIn }, title, location]
  return `${columns([row], colored)(row)}\n`
}

/** The calendars as a table: name on its color, account and ID. */
export function calendarTable(calendars: readonly ListedCalendar[], colored: boolean): string {
  const rows = calendars.map((calendar) => [
    { text: safeText(calendar.title), color: calendar.color },
    { text: safeText(calendar.account ?? '') },
    { text: safeText(calendar.calendarId) },
  ])
  const line = columns(rows, colored)
  return rows.map((row) => `${line(row)}\n`).join('')
}
