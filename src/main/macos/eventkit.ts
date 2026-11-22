import { execFile, spawn, type ChildProcess } from 'node:child_process'

import { startMs } from '../../shared/event-time'
import { hasText } from '../../shared/text'
import type {
  CalendarEvent,
  Contact,
  CurrentRepeat,
  EditScope,
  EventChange,
  EventFields,
  Guest,
  InviteResponse,
  MacAccess,
  MacPlace,
  MacCalendars,
  RepeatRule,
  SourceError,
} from '../../shared/types'
import { wallClockShift } from '../providers/edits'
import type { TimeRange } from '../providers/types'
import { errorMessage } from '../settle'

/** How long a helper command may take. */
const HELPER_TIMEOUT_MS = 15_000
/**
 * How long a request for the Mac's place may take, its question included. macOS does not always answer:
 * with MyCal off in Location Services it showed no question and reported nothing, and the switch waited
 * for ever. Ended, the request fails, and the window says where to allow MyCal.
 */
const PLACE_TIMEOUT_MS = 30_000

/** `timeoutMs` 0 sets no limit. */
export async function run(path: string, args: string[], timeoutMs: number, input?: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(path, args, { timeout: timeoutMs, maxBuffer: 32 * 1024 * 1024 }, (err, stdout, stderr) => {
      // The helper explains failures on stderr; that beats Node's generic "Command failed".
      if (err) reject(new Error(stderr.trim() || err.message))
      else resolve(stdout)
    })
    // Read commands ignore their input and can exit before it is written, which closes the pipe (EPIPE).
    // That is expected; a real failure still shows in the exit code and stderr above.
    child.stdin?.on('error', (error: NodeJS.ErrnoException) => {
      if (error.code !== 'EPIPE') reject(error)
    })
    child.stdin?.end(input ?? '')
  })
}

/** The JSON the Swift helper prints. Dates are ISO 8601 instants. */
export interface HelperEvent {
  id: string
  uid?: string
  calendarId: string
  title: string
  start: string
  end: string
  allDay: boolean
  busy: boolean
  response?: InviteResponse
  guests?: Guest[]
  /** Alert times in minutes before the start. */
  reminders?: number[]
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
const calendarIdOf = (sourceId: string): string => sourceId.slice('mac:'.length)
/** Event IDs are `<EventKit identifier>@<occurrence start>`; the helper needs the identifier alone. */
const eventIdentifierOf = (id: string): string => id.slice(0, id.lastIndexOf('@'))

/**
 * The ID an occurrence has once it starts at `start`: its event's identifier, and the start in whole
 * seconds since 1970, as the helper writes it. An all-day start is the Mac's midnight of that day.
 */
export const occurrenceId = (id: string, start: string): string =>
  `${eventIdentifierOf(id)}@${Math.floor(startMs({ start }) / 1000)}`

export type HelperFields = Omit<EventFields, 'description' | 'repeat'> & {
  notes: string | undefined
  repeat?: RepeatRule
  /** Makes a series a single event. */
  stopRepeating?: true
}

/** The helper's field names; notes are only sent when changed, so Calendar keeps rich notes untouched. */
export function helperFields(fields: EventFields, previous?: EventFields): HelperFields {
  const { description, repeat, ...rest } = fields
  const changed = previous === undefined || description !== previous.description
  return {
    ...rest,
    ...(repeat ? { repeat } : {}),
    ...(repeat === null ? { stopRepeating: true as const } : {}),
    notes: changed ? (description ?? '') : undefined,
  }
}

export interface EventKit {
  calendars: () => Promise<MacCalendars>
  /** Shows the macOS prompt the first time; later calls only report the status. */
  requestAccess: () => Promise<MacCalendars>
  /** Whether MyCal may read macOS Contacts. With `ask`, macOS shows its prompt the first time. */
  contactsAccess: (ask: boolean) => Promise<MacAccess>
  /** Where this Mac is. With `ask`, macOS shows its prompt the first time; without, it is read only when allowed before. */
  place: (ask: boolean) => Promise<MacPlace>
  /** People in macOS Contacts whose name or mail address has the text. Nothing without access. */
  searchContacts: (text: string, limit: number) => Promise<Contact[]>
  /** How an event repeats, read from its series. */
  repeatOf: (id: string, occurrenceStart: string) => Promise<CurrentRepeat>
  /**
   * Calls `onChange` when anything changes in macOS Calendar, from any app. Does nothing without access
   * or while it already watches, so it is safe to call again after access was granted.
   */
  watch: (onChange: () => void) => void
  setCalendarColor: (sourceId: string, color: string) => Promise<void>
  createEvent: (sourceId: string, fields: EventFields) => Promise<CalendarEvent>
  /** Returns the event's ID after the change; it includes the start time, so a move changes it. */
  updateEvent: (change: EventChange) => Promise<string>
  deleteEvent: (id: string, occurrenceStart: string, scope: EditScope) => Promise<void>
  /** Returns the event's ID on the new calendar. */
  moveEvent: (id: string, occurrenceStart: string, targetSourceId: string) => Promise<string>
  /** Without access this returns nothing rather than an error; the sidebar shows how to grant it. */
  events: (range: TimeRange) => Promise<{ events: CalendarEvent[]; errors: SourceError[] }>
}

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
    ...(hasText(event.uid) ? { uid: event.uid } : {}),
    sourceId: macSourceId(event.calendarId),
    title: hasText(event.title) ? event.title : '(no title)',
    start: startText,
    end: endText,
    allDay: event.allDay,
    busy: event.busy,
    ...(event.response === undefined ? {} : { response: event.response }),
    ...(event.guests === undefined || event.guests.length === 0 ? {} : { guests: event.guests }),
    ...(event.reminders === undefined || event.reminders.length === 0 ? {} : { reminders: event.reminders }),
    recurring: event.recurring,
    editable: event.editable,
    location: hasText(event.location) ? event.location : undefined,
    description: hasText(event.notes) ? event.notes : undefined,
    url: hasText(event.url) ? event.url : undefined,
  }
}

const WATCH_SETTLE_MS = 300

/**
 * A watcher that stops is started again after `delayMs`, but only if it ran for `minUptimeMs`: one that
 * stops at once has no access to calendars, and would stop at once again.
 */
export interface WatchRestart {
  minUptimeMs: number
  delayMs: number
}

const WATCH_RESTART: WatchRestart = { minUptimeMs: 5000, delayMs: 5000 }

export function createEventKit(
  helperPath: string,
  restart = WATCH_RESTART,
  timeoutMs = HELPER_TIMEOUT_MS,
  placeTimeoutMs = PLACE_TIMEOUT_MS,
): EventKit {
  const supported = process.platform === 'darwin'

  async function call<T>(args: string[], request?: unknown, limitMs = timeoutMs): Promise<T> {
    const input = request === undefined ? undefined : JSON.stringify(request)
    return JSON.parse(await run(helperPath, args, limitMs, input)) as T
  }
  const helper = async <T>(...args: string[]): Promise<T> => call<T>(args)
  const write = async <T>(command: string, request: unknown): Promise<T> => call<T>([command], request)
  /** Runs a command that shows a macOS question. The user answers when they answer, so nothing ends it. */
  const ask = async <T>(command: string): Promise<T> => call<T>([command], undefined, 0)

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

  let watcher: ChildProcess | undefined

  return {
    calendars,

    watch(onChange) {
      if (!supported || watcher) return
      // The helper prints a line per change and stops when its input closes, which happens when MyCal quits.
      const child = spawn(helperPath, ['watch'], { stdio: ['pipe', 'pipe', 'ignore'] })
      watcher = child
      const started = Date.now()
      let settled: ReturnType<typeof setTimeout> | undefined
      child.stdout.on('data', () => {
        // One edit in Calendar arrives as a burst of changes.
        clearTimeout(settled)
        settled = setTimeout(onChange, WATCH_SETTLE_MS)
      })
      const stopped = (): void => {
        if (watcher !== child) return
        watcher = undefined
        // Without access the helper exits at once; the next call from outside tries again.
        if (Date.now() - started < restart.minUptimeMs) return
        setTimeout(() => {
          this.watch(onChange)
        }, restart.delayMs)
      }
      child.on('exit', stopped)
      child.on('error', stopped)
    },

    async requestAccess(): Promise<MacCalendars> {
      if (supported) await ask('request-access')
      return calendars()
    },

    async setCalendarColor(sourceId: string, color: string): Promise<void> {
      await write('set-color', { calendarId: calendarIdOf(sourceId), color })
    },

    async createEvent(sourceId: string, fields: EventFields): Promise<CalendarEvent> {
      const created = await write<HelperEvent>('create', {
        calendarId: calendarIdOf(sourceId),
        fields: helperFields(fields),
      })
      return normalizeMacEvent(created)
    },

    async updateEvent({ id, previous, fields, scope }: EventChange): Promise<string> {
      const shift = scope === 'all' ? wallClockShift(previous, fields) : { start: 0, end: 0 }
      const updated = await write<HelperEvent>('update', {
        eventId: eventIdentifierOf(id),
        occurrenceStart: previous.start,
        scope,
        fields: helperFields(fields, previous),
        startShift: shift.start / 1000,
        endShift: shift.end / 1000,
      })
      return updated.id
    },

    async moveEvent(id: string, occurrenceStart: string, targetSourceId: string): Promise<string> {
      const moved = await write<HelperEvent>('move', {
        eventId: eventIdentifierOf(id),
        occurrenceStart,
        calendarId: calendarIdOf(targetSourceId),
      })
      return moved.id
    },

    async contactsAccess(shouldAsk: boolean): Promise<MacAccess> {
      if (!supported) return 'unsupported'
      const answer = shouldAsk
        ? ask<{ status: MacAccess }>('contacts-request')
        : helper<{ status: MacAccess }>('contacts-status')
      return (await answer).status
    },

    async place(shouldAsk: boolean): Promise<MacPlace> {
      if (!supported) return { access: 'unsupported' }
      const { status } = await helper<{ status: MacAccess }>('location-status')
      if (status !== 'granted' && !(shouldAsk && status === 'notDetermined')) return { access: status }
      const found = await call<{ status: MacAccess; latitude?: number; longitude?: number }>(
        ['location'],
        undefined,
        placeTimeoutMs,
      )
      return { access: found.status, latitude: found.latitude, longitude: found.longitude }
    },

    async searchContacts(text: string, limit: number): Promise<Contact[]> {
      if (!supported) return []
      // The text goes in through stdin, like event text, so it is not in the process list.
      return write<Contact[]>('contacts', { text, limit })
    },

    async repeatOf(id: string, occurrenceStart: string): Promise<CurrentRepeat> {
      const found = await helper<{ rule?: RepeatRule; other: boolean }>('rule', eventIdentifierOf(id), occurrenceStart)
      return found.other ? 'other' : (found.rule ?? null)
    },

    async deleteEvent(id: string, occurrenceStart: string, scope: EditScope): Promise<void> {
      await write('delete', { eventId: eventIdentifierOf(id), occurrenceStart, scope })
    },

    async events(range: TimeRange): Promise<{ events: CalendarEvent[]; errors: SourceError[] }> {
      try {
        if ((await access()) !== 'granted') return { events: [], errors: [] }
        const events = await helper<HelperEvent[]>('events', range.start.toISOString(), range.end.toISOString())
        return { events: events.map((event) => normalizeMacEvent(event)), errors: [] }
      } catch (error) {
        return { events: [], errors: [{ sourceId: 'mac', message: errorMessage(error) }] }
      }
    },
  }
}
