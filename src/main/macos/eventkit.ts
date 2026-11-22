import { execFile, spawn } from 'node:child_process'

import { Effect, Schedule } from 'effect'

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
import { HelperFailed, HelperTimedOut } from '../errors'
import { wallClockShift } from '../providers/edits'
import type { TimeRange } from '../providers/types'

/** How long a helper command may take. */
const HELPER_TIMEOUT_MS = 15_000
/**
 * How long a request for the Mac's place may take, its question included. macOS does not always answer:
 * with MyCal off in Location Services it showed no question and reported nothing, and the switch waited
 * for ever. Ended, the request fails, and the window says where to allow MyCal.
 */
const PLACE_TIMEOUT_MS = 30_000

export type HelperError = HelperFailed | HelperTimedOut

/** Runs the helper once. Interrupted, as by a time limit, it ends the helper through the abort signal. */
export const runHelper = (path: string, args: string[], input?: string): Effect.Effect<string, HelperFailed> =>
  Effect.callback<string, HelperFailed>((resume, signal) => {
    const command = args[0] ?? ''
    const child = execFile(path, args, { maxBuffer: 32 * 1024 * 1024, signal }, (err, stdout, stderr) => {
      if (err) resume(Effect.fail(new HelperFailed({ command, message: stderr.trim() || err.message })))
      else resume(Effect.succeed(stdout))
    })
    // Read commands ignore their input and can exit before it is written, which closes the pipe (EPIPE).
    // That is expected; a real failure still shows in the exit code and stderr above.
    child.stdin?.on('error', (error: NodeJS.ErrnoException) => {
      if (error.code !== 'EPIPE') resume(Effect.fail(new HelperFailed({ command, message: error.message })))
    })
    child.stdin?.end(input ?? '')
  })

/** A time limit for one helper command. 0 sets none: a macOS question waits for the user. */
const within =
  (command: string, ms: number) =>
  <A>(effect: Effect.Effect<A, HelperFailed>): Effect.Effect<A, HelperError> =>
    ms === 0
      ? effect
      : effect.pipe(
          Effect.timeoutOrElse({
            duration: ms,
            orElse: () =>
              Effect.fail(
                new HelperTimedOut({ command, message: `The helper's ${command} took longer than ${ms} ms.` }),
              ),
          }),
        )

/** `runHelper` with a time limit, as a Promise, for code that is not on Effect yet. `timeoutMs` 0 sets no limit. */
export async function run(path: string, args: string[], timeoutMs: number, input?: string): Promise<string> {
  return Effect.runPromise(runHelper(path, args, input).pipe(within(args[0] ?? '', timeoutMs)))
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

/** The same operations as effects, with the helper's errors typed. */
export type EventKitEffects = {
  [K in keyof EventKit]: EventKit[K] extends (...args: infer P) => Promise<infer R>
    ? (...args: P) => Effect.Effect<R, HelperError>
    : EventKit[K]
}

export function makeEventKit(
  helperPath: string,
  restart = WATCH_RESTART,
  timeoutMs = HELPER_TIMEOUT_MS,
  placeTimeoutMs = PLACE_TIMEOUT_MS,
): EventKitEffects {
  const supported = process.platform === 'darwin'

  const call = <T>(args: string[], request?: unknown, limitMs = timeoutMs): Effect.Effect<T, HelperError> => {
    const command = args[0] ?? ''
    return runHelper(helperPath, args, request === undefined ? undefined : JSON.stringify(request)).pipe(
      within(command, limitMs),
      Effect.flatMap((out) =>
        Effect.try({
          try: () => JSON.parse(out) as T,
          catch: () => new HelperFailed({ command, message: `The helper's ${command} gave no JSON.` }),
        }),
      ),
    )
  }
  const helper = <T>(...args: string[]): Effect.Effect<T, HelperError> => call<T>(args)
  const write = <T>(command: string, request: unknown): Effect.Effect<T, HelperError> => call<T>([command], request)
  /** Runs a command that shows a macOS question. The user answers when they answer, so nothing ends it. */
  const ask = <T>(command: string): Effect.Effect<T, HelperError> => call<T>([command], undefined, 0)

  const access = (): Effect.Effect<MacAccess, HelperError> =>
    supported
      ? helper<{ status: MacAccess }>('status').pipe(Effect.map(({ status }) => status))
      : Effect.succeed('unsupported')

  const calendars = (): Effect.Effect<MacCalendars, HelperError> =>
    Effect.gen(function* () {
      const current = yield* access()
      if (current !== 'granted') return { access: current, calendars: [] }
      const list = yield* helper<HelperCalendar[]>('calendars')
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
    })

  /** One run of the watcher: calls `onChange` after each burst of changes, and ends with how long it ran. */
  const watchOnce = (onChange: () => void): Effect.Effect<number> =>
    Effect.callback<number>((resume, signal) => {
      // The helper prints a line per change and stops when its input closes, which happens when MyCal quits.
      const child = spawn(helperPath, ['watch'], { stdio: ['pipe', 'pipe', 'ignore'], signal })
      const started = Date.now()
      let settled: ReturnType<typeof setTimeout> | undefined
      child.stdout.on('data', () => {
        // One edit in Calendar arrives as a burst of changes.
        clearTimeout(settled)
        settled = setTimeout(onChange, WATCH_SETTLE_MS)
      })
      const stopped = (): void => {
        resume(Effect.succeed(Date.now() - started))
      }
      child.on('exit', stopped)
      child.on('error', stopped)
    })
  let watching = false

  return {
    calendars,

    watch(onChange) {
      if (!supported || watching) return
      watching = true
      // Without access the helper exits at once; then it is not started again, and the next call from
      // outside tries again. One that ran long enough is started again after a pause.
      Effect.runFork(
        watchOnce(onChange).pipe(
          Effect.repeat({ while: (ranMs) => ranMs >= restart.minUptimeMs, schedule: Schedule.spaced(restart.delayMs) }),
          Effect.ensuring(
            Effect.sync(() => {
              watching = false
            }),
          ),
        ),
      )
    },

    requestAccess: () =>
      Effect.gen(function* () {
        if (supported) yield* ask('request-access')
        return yield* calendars()
      }),

    setCalendarColor: (sourceId, color) =>
      write('set-color', { calendarId: calendarIdOf(sourceId), color }).pipe(Effect.asVoid),

    createEvent: (sourceId, fields) =>
      write<HelperEvent>('create', { calendarId: calendarIdOf(sourceId), fields: helperFields(fields) }).pipe(
        Effect.map((created) => normalizeMacEvent(created)),
      ),

    updateEvent: ({ id, previous, fields, scope }) => {
      const shift = scope === 'all' ? wallClockShift(previous, fields) : { start: 0, end: 0 }
      return write<HelperEvent>('update', {
        eventId: eventIdentifierOf(id),
        occurrenceStart: previous.start,
        scope,
        fields: helperFields(fields, previous),
        startShift: shift.start / 1000,
        endShift: shift.end / 1000,
      }).pipe(Effect.map((updated) => updated.id))
    },

    moveEvent: (id, occurrenceStart, targetSourceId) =>
      write<HelperEvent>('move', {
        eventId: eventIdentifierOf(id),
        occurrenceStart,
        calendarId: calendarIdOf(targetSourceId),
      }).pipe(Effect.map((moved) => moved.id)),

    contactsAccess: (shouldAsk) => {
      if (!supported) return Effect.succeed('unsupported')
      const answer = shouldAsk
        ? ask<{ status: MacAccess }>('contacts-request')
        : helper<{ status: MacAccess }>('contacts-status')
      return answer.pipe(Effect.map(({ status }) => status))
    },

    place: (shouldAsk) =>
      Effect.gen(function* () {
        if (!supported) return { access: 'unsupported' as const }
        const { status } = yield* helper<{ status: MacAccess }>('location-status')
        if (status !== 'granted' && !(shouldAsk && status === 'notDetermined')) return { access: status }
        const found = yield* call<{ status: MacAccess; latitude?: number; longitude?: number }>(
          ['location'],
          undefined,
          placeTimeoutMs,
        )
        return { access: found.status, latitude: found.latitude, longitude: found.longitude }
      }),

    // The text goes in through stdin, like event text, so it is not in the process list.
    searchContacts: (text, limit) => (supported ? write<Contact[]>('contacts', { text, limit }) : Effect.succeed([])),

    repeatOf: (id, occurrenceStart) =>
      helper<{ rule?: RepeatRule; other: boolean }>('rule', eventIdentifierOf(id), occurrenceStart).pipe(
        Effect.map((found): CurrentRepeat => (found.other ? 'other' : (found.rule ?? null))),
      ),

    deleteEvent: (id, occurrenceStart, scope) =>
      write('delete', { eventId: eventIdentifierOf(id), occurrenceStart, scope }).pipe(Effect.asVoid),

    events: (range) =>
      Effect.gen(function* () {
        if ((yield* access()) !== 'granted') return { events: [], errors: [] }
        const events = yield* helper<HelperEvent[]>('events', range.start.toISOString(), range.end.toISOString())
        return { events: events.map((event) => normalizeMacEvent(event)), errors: [] }
      }).pipe(
        Effect.catch((error: HelperError) =>
          Effect.succeed({ events: [], errors: [{ sourceId: 'mac', message: error.message }] }),
        ),
      ),
  }
}

/** The helper as Promises, for code that is not on Effect yet. */
export function createEventKit(
  helperPath: string,
  restart = WATCH_RESTART,
  timeoutMs = HELPER_TIMEOUT_MS,
  placeTimeoutMs = PLACE_TIMEOUT_MS,
): EventKit {
  const kit = makeEventKit(helperPath, restart, timeoutMs, placeTimeoutMs)
  return {
    calendars: async () => Effect.runPromise(kit.calendars()),
    watch: kit.watch,
    requestAccess: async () => Effect.runPromise(kit.requestAccess()),
    setCalendarColor: async (sourceId, color) => Effect.runPromise(kit.setCalendarColor(sourceId, color)),
    createEvent: async (sourceId, fields) => Effect.runPromise(kit.createEvent(sourceId, fields)),
    updateEvent: async (change) => Effect.runPromise(kit.updateEvent(change)),
    moveEvent: async (id, start, target) => Effect.runPromise(kit.moveEvent(id, start, target)),
    contactsAccess: async (shouldAsk) => Effect.runPromise(kit.contactsAccess(shouldAsk)),
    place: async (shouldAsk) => Effect.runPromise(kit.place(shouldAsk)),
    searchContacts: async (text, limit) => Effect.runPromise(kit.searchContacts(text, limit)),
    repeatOf: async (id, start) => Effect.runPromise(kit.repeatOf(id, start)),
    deleteEvent: async (id, start, scope) => Effect.runPromise(kit.deleteEvent(id, start, scope)),
    events: async (range) => Effect.runPromise(kit.events(range)),
  }
}
