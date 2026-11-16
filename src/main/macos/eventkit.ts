import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { CalendarEvent, MacAccess, MacCalendars, SourceError } from '../../shared/types'
import type { TimeRange } from '../providers/types'

const run = promisify(execFile)

/** The JSON the Swift helper prints. Dates are ISO 8601 instants. */
export interface HelperEvent {
  id: string
  calendarId: string
  title: string
  start: string
  end: string
  allDay: boolean
  busy: boolean
  declined: boolean
  recurring: boolean
  editable: boolean
  location?: string
  notes?: string
  url?: string
}

interface HelperCalendar {
  id: string
  title: string
  source: string
  color: string
  writable: boolean
}

export const macSourceId = (calendarId: string): string => `mac:${calendarId}`

const localDate = (d: Date): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

export function normalizeMacEvent(event: HelperEvent): CalendarEvent {
  const start = new Date(event.start)
  const end = new Date(event.end)

  let startText = start.toISOString()
  let endText = end.toISOString()
  if (event.allDay) {
    // EventKit ends all-day events either at 23:59:59 or at the next midnight.
    // Stepping back one second covers both; the exclusive end is the day after.
    const lastDay = new Date(end.getTime() - 1000)
    startText = localDate(start)
    endText = localDate(new Date(lastDay.getFullYear(), lastDay.getMonth(), lastDay.getDate() + 1))
  }

  return {
    id: event.id,
    sourceId: macSourceId(event.calendarId),
    title: event.title || '(no title)',
    start: startText,
    end: endText,
    allDay: event.allDay,
    busy: event.busy,
    declined: event.declined,
    recurring: event.recurring,
    editable: event.editable,
    location: event.location || undefined,
    description: event.notes || undefined,
    url: event.url || undefined,
  }
}

export function createEventKit(helperPath: string) {
  const supported = process.platform === 'darwin'

  async function helper<T>(...args: string[]): Promise<T> {
    const { stdout } = await run(helperPath, args, { timeout: 15_000, maxBuffer: 32 * 1024 * 1024 })
    return JSON.parse(stdout) as T
  }

  async function access(): Promise<MacAccess> {
    if (!supported) return 'unsupported'
    return (await helper<{ status: MacAccess }>('status')).status
  }

  async function calendars(): Promise<MacCalendars> {
    const current = await access()
    if (current !== 'granted') return { access: current, calendars: [] }

    const list = await helper<HelperCalendar[]>('calendars')
    return {
      access: current,
      calendars: list.map((c) => ({
        id: macSourceId(c.id),
        title: c.title,
        account: c.source,
        color: c.color,
        writable: c.writable,
      })),
    }
  }

  return {
    calendars,

    async requestAccess(): Promise<MacCalendars> {
      if (supported) await helper('request-access')
      return calendars()
    },

    /** Without access this returns nothing rather than an error; the sidebar shows how to grant it. */
    async events(range: TimeRange): Promise<{ events: CalendarEvent[]; errors: SourceError[] }> {
      try {
        if ((await access()) !== 'granted') return { events: [], errors: [] }
        const events = await helper<HelperEvent[]>('events', range.start.toISOString(), range.end.toISOString())
        return { events: events.map(normalizeMacEvent), errors: [] }
      } catch (err) {
        return { events: [], errors: [{ sourceId: 'mac', message: (err as Error).message }] }
      }
    },
  }
}
