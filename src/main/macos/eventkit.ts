import { execFile, spawn } from 'node:child_process'

import { Clock, Effect, Fiber, FiberHandle, Ref, Schedule, Schema, type Scope, Struct } from 'effect'

import { HelperFailed, HelperTimedOut, type NotSupported } from '../../shared/errors'
import { startMs } from '../../shared/event-time'
import { hasText } from '../../shared/text'
import {
  CalendarEventSchema,
  ContactSchema,
  MacAccessSchema,
  RepeatRuleSchema,
  type CalendarEvent,
  type Contact,
  type CurrentRepeat,
  type EditScope,
  type EventChange,
  type EventFields,
  type MacAccess,
  type MacPlace,
  type MacCalendars,
  type RepeatRule,
  type SourceError,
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

const helperDecoders = new WeakMap<
  Schema.Decoder<unknown>,
  (input: unknown) => Effect.Effect<unknown, Schema.SchemaError>
>()

const helperDecoderFor = <A>(schema: Schema.Decoder<A>): ((input: unknown) => Effect.Effect<A, Schema.SchemaError>) => {
  let read = helperDecoders.get(schema)
  if (read === undefined) {
    read = Schema.decodeUnknownEffect(Schema.fromJsonString(schema))
    helperDecoders.set(schema, read)
  }
  return read as (input: unknown) => Effect.Effect<A, Schema.SchemaError>
}

/** Runs the helper once and reads the JSON it prints, as `schema` reads it. */
export const helperJson = <A>(
  path: string,
  args: string[],
  schema: Schema.Decoder<A>,
  input?: string,
): Effect.Effect<A, HelperFailed> => {
  const command = args[0] ?? ''
  const read = helperDecoderFor(schema)
  return runHelper(path, args, input).pipe(
    Effect.flatMap((out) =>
      read(out).pipe(
        Effect.mapError(
          (error) =>
            new HelperFailed({ command, message: `MyCal cannot read the helper's ${command}: ${errorMessage(error)}` }),
        ),
      ),
    ),
  )
}

/** A time limit for one helper command. 0 sets none: a macOS question waits for the user. */
const within =
  (command: string, ms: number) =>
  <A, E>(effect: Effect.Effect<A, E>): Effect.Effect<A, E | HelperTimedOut> =>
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

/** An event as the Swift helper prints it, with MyCal's names. Dates are ISO 8601 instants. */
const HelperEventSchema = Schema.Struct({
  ...Struct.pick(CalendarEventSchema.fields, [
    'id',
    'uid',
    'title',
    'start',
    'end',
    'allDay',
    'busy',
    'response',
    'guests',
    'reminders',
    'recurring',
    'editable',
    'location',
    'url',
  ]),
  calendarId: Schema.String,
  notes: Schema.optional(Schema.String),
})
export type HelperEvent = typeof HelperEventSchema.Type

const HelperCalendarSchema = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  source: Schema.String,
  color: Schema.String,
  writable: Schema.Boolean,
})

/** Whether macOS lets MyCal in, as the helper answers a status or a request. */
const StatusSchema = Schema.Struct({ status: MacAccessSchema })
/** How an event repeats: its rule, or `other` for a rule the edit form has no fields for. */
const RuleSchema = Schema.Struct({ rule: Schema.optional(RepeatRuleSchema), other: Schema.Boolean })

const macSourceId = (calendarId: string): string => `mac:${calendarId}`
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

/** Asks macOS where this Mac is: MyCal's location module, or the fake helper in tests. See location.ts. */
export interface Locator {
  /** The place when MyCal may know it. With `ask`, macOS shows its question the first time; without, it never does. */
  locate: (ask: boolean) => Effect.Effect<MacPlace, HelperError>
  /** Places and addresses Apple Maps has for the text. The text goes to Apple. */
  places: (text: string) => Effect.Effect<MapPlace[], HelperError>
}

/** A place Apple Maps found: its name, and where it is, such as its street and town. */
const MapPlaceSchema = Schema.Struct({ title: Schema.String, subtitle: Schema.String })
export type MapPlace = typeof MapPlaceSchema.Type
export const MapPlacesSchema = Schema.mutable(Schema.Array(MapPlaceSchema))

export interface EventKit {
  /** @deprecated Calendars on this Mac go away on 1 January 2027 (#233). Remove this with them. */
  calendars: () => Effect.Effect<MacCalendars, HelperError>
  /**
   * Shows the macOS prompt the first time; later calls only report the status.
   *
   * @deprecated Calendars on this Mac go away on 1 January 2027 (#233). Remove this with them.
   */
  requestAccess: () => Effect.Effect<MacCalendars, HelperError>
  /** Whether MyCal may read macOS Contacts. With `ask`, macOS shows its prompt the first time. */
  contactsAccess: (ask: boolean) => Effect.Effect<MacAccess, HelperError>
  /** Where this Mac is. With `ask`, macOS shows its prompt the first time; without, it is read only when allowed before. */
  place: (ask: boolean) => Effect.Effect<MacPlace, HelperError>
  /** People in macOS Contacts whose name or mail address has the text. Nothing without access. */
  searchContacts: (text: string, limit: number) => Effect.Effect<Contact[], HelperError>
  /** Places Apple Maps has for the text, each once. Nothing when it does not answer in time. */
  searchMapPlaces: (text: string) => Effect.Effect<MapPlace[]>
  /**
   * How an event repeats, read from its series.
   *
   * @deprecated Calendars on this Mac go away on 1 January 2027 (#233). Remove this with them.
   */
  repeatOf: (id: string, occurrenceStart: string) => Effect.Effect<CurrentRepeat, HelperError>
  /**
   * Calls `onChange` when anything changes in macOS Calendar, from any app. Does nothing without access
   * or while it already watches, so it is safe to run again after access was granted. The watcher ends
   * with the scope the helper was made in.
   *
   * @deprecated Calendars on this Mac go away on 1 January 2027 (#233). Remove this with them.
   */
  watch: (onChange: () => void) => Effect.Effect<void>
  /** @deprecated Calendars on this Mac go away on 1 January 2027 (#233). Remove this with them. */
  setCalendarColor: (sourceId: string, color: string) => Effect.Effect<void, HelperError>
  /** @deprecated Calendars on this Mac go away on 1 January 2027 (#233). Remove this with them. */
  createEvent: (sourceId: string, fields: EventFields) => Effect.Effect<CalendarEvent, HelperError>
  /**
   * Returns the event's ID after the change; it includes the start time, so a move changes it.
   *
   * @deprecated Calendars on this Mac go away on 1 January 2027 (#233). Remove this with them.
   */
  updateEvent: (change: EventChange) => Effect.Effect<string, HelperError | NotSupported>
  /** @deprecated Calendars on this Mac go away on 1 January 2027 (#233). Remove this with them. */
  deleteEvent: (id: string, occurrenceStart: string, scope: EditScope) => Effect.Effect<void, HelperError>
  /**
   * Returns the event's ID on the new calendar.
   *
   * @deprecated Calendars on this Mac go away on 1 January 2027 (#233). Remove this with them.
   */
  moveEvent: (id: string, occurrenceStart: string, targetSourceId: string) => Effect.Effect<string, HelperError>
  /**
   * Without access this returns nothing rather than an error; the sidebar shows how to grant it.
   *
   * @deprecated Calendars on this Mac go away on 1 January 2027 (#233). Remove this with them.
   */
  events: (range: TimeRange) => Effect.Effect<{ events: CalendarEvent[]; errors: SourceError[] }>
}

const localDate = (d: Date): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

/** @deprecated Calendars on this Mac go away on 1 January 2027 (#233). Remove this with them. */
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
interface WatchRestart {
  minUptimeMs: number
  delayMs: number
}

const WATCH_RESTART: WatchRestart = { minUptimeMs: 5000, delayMs: 5000 }

/** Remembers the last macOS Calendar access status across launches so cold starts skip a helper spawn when unused. */
export interface AccessCache {
  initial?: MacAccess
  save: (access: MacAccess) => Effect.Effect<void>
}

export const makeEventKit = (
  helperPath: string,
  locator: Locator,
  restart = WATCH_RESTART,
  timeoutMs = HELPER_TIMEOUT_MS,
  placeTimeoutMs = PLACE_TIMEOUT_MS,
  accessCache?: AccessCache,
): Effect.Effect<EventKit, never, Scope.Scope> =>
  Effect.map(Effect.scope, (lifetime) =>
    eventKitIn(lifetime, helperPath, locator, restart, timeoutMs, placeTimeoutMs, accessCache),
  )

const HelperEventsSchema = Schema.Array(HelperEventSchema)
const HelperCalendarsSchema = Schema.Array(HelperCalendarSchema)
const ContactsSchema = Schema.mutable(Schema.Array(ContactSchema))

const eventRangeMs = (event: CalendarEvent): { start: number; end: number } => ({
  start: Date.parse(event.allDay ? `${event.start}T00:00:00` : event.start),
  end: Date.parse(event.allDay ? `${event.end}T00:00:00` : event.end),
})

function eventKitIn(
  lifetime: Scope.Scope,
  helperPath: string,
  locator: Locator,
  restart: WatchRestart,
  timeoutMs: number,
  placeTimeoutMs: number,
  accessCache?: AccessCache,
): EventKit {
  const supported = process.platform === 'darwin'
  let cachedAccess: MacAccess | undefined = supported ? accessCache?.initial : 'unsupported'
  let accessInFlight: Fiber.Fiber<MacAccess, HelperError> | undefined
  // Cached EventKit ranges while `watch` is running, invalidated on EKEventStoreChanged or local writes.
  const rangeCache = Ref.makeUnsafe<{
    version: number
    ranges: { start: number; end: number; events: CalendarEvent[] }[]
  }>({
    version: 0,
    ranges: [],
  })
  const clearEventCache = Ref.update(rangeCache, ({ version }) => ({ version: version + 1, ranges: [] }))

  const call = <A>(
    schema: Schema.Decoder<A>,
    args: string[],
    request?: unknown,
    limitMs = timeoutMs,
  ): Effect.Effect<A, HelperError> => {
    const input = request === undefined ? undefined : JSON.stringify(request)
    return helperJson(helperPath, args, schema, input).pipe(within(args[0] ?? '', limitMs))
  }
  const helper = <A>(schema: Schema.Decoder<A>, ...args: string[]): Effect.Effect<A, HelperError> => call(schema, args)
  const write = <A>(command: string, schema: Schema.Decoder<A>, request: unknown): Effect.Effect<A, HelperError> =>
    call(schema, [command], request)
  /** Runs a command that shows a macOS question. The user answers when they answer, so nothing ends it. */
  const ask = <A>(command: string, schema: Schema.Decoder<A>): Effect.Effect<A, HelperError> =>
    call(schema, [command], undefined, 0)

  /**
   * Queries the helper for calendar access, coalescing concurrent callers and remembering the result.
   * Checks `pollUnsafe()` instead of clearing in `ensuring` so a fast-ending fiber never leaves a stale handle.
   */
  const freshAccess = (): Effect.Effect<MacAccess, HelperError> =>
    Effect.suspend(() => {
      if (!supported) return Effect.succeed('unsupported' as const)
      if (accessInFlight && accessInFlight.pollUnsafe() === undefined) return Fiber.join(accessInFlight)
      return helper(StatusSchema, 'status').pipe(
        Effect.map(({ status }) => status),
        Effect.tap((status) => {
          const changed = status !== cachedAccess
          cachedAccess = status
          return changed && accessCache ? accessCache.save(status) : Effect.void
        }),
        Effect.withSpan('eventkit.freshAccess'),
        Effect.forkIn(lifetime),
        Effect.tap((fiber) =>
          Effect.sync(() => {
            accessInFlight = fiber
          }),
        ),
        Effect.flatMap(Fiber.join),
      )
    })

  const access = (): Effect.Effect<MacAccess, HelperError> =>
    Effect.suspend(() => (cachedAccess === undefined ? freshAccess() : Effect.succeed(cachedAccess)))

  const calendars = Effect.fn('eventkit.calendars')(function* (): Effect.fn.Return<MacCalendars, HelperError> {
    const current = yield* freshAccess()
    if (current !== 'granted') return { access: current, calendars: [] }
    const list = yield* helper(HelperCalendarsSchema, 'calendars')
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
    Effect.gen(function* () {
      // One edit in Calendar arrives as a burst of changes: each change starts the wait again, and the wait
      // ends with the run.
      const settle = yield* FiberHandle.makeRuntime<never>()
      const changed = clearEventCache.pipe(
        Effect.andThen(Effect.sleep(WATCH_SETTLE_MS)),
        Effect.andThen(Effect.sync(onChange)),
      )
      const started = yield* Clock.currentTimeMillis
      yield* Effect.callback<void>((resume, signal) => {
        // The helper prints a line per change and stops when its input closes, which happens when MyCal quits.
        const child = spawn(helperPath, ['watch'], { stdio: ['pipe', 'pipe', 'ignore'], signal })
        child.stdout.on('data', () => {
          settle(changed)
        })
        const stopped = (): void => {
          resume(clearEventCache)
        }
        child.on('exit', stopped)
        child.on('error', stopped)
      })
      return (yield* Clock.currentTimeMillis) - started
    }).pipe(Effect.scoped, Effect.withSpan('eventkit.watchOnce'))
  let watching = false

  return {
    calendars,

    watch: (onChange) =>
      Effect.suspend(() => {
        if (!supported || watching) return Effect.void
        // Without access a watcher exits immediately; wait until calendars() or requestAccess() sees access granted.
        if (cachedAccess !== undefined && cachedAccess !== 'granted') return Effect.void
        watching = true
        // Without access the helper exits at once; then it is not started again, and the next call from
        // outside tries again. One that ran long enough is started again after a pause.
        return watchOnce(onChange).pipe(
          Effect.repeat({ while: (ranMs) => ranMs >= restart.minUptimeMs, schedule: Schedule.spaced(restart.delayMs) }),
          Effect.ensuring(
            Effect.sync(() => {
              watching = false
            }).pipe(Effect.andThen(clearEventCache)),
          ),
          Effect.forkIn(lifetime),
          Effect.asVoid,
        )
      }),

    requestAccess: Effect.fn('eventkit.requestAccess')(function* () {
      yield* clearEventCache
      if (supported) yield* ask('request-access', StatusSchema)
      return yield* calendars()
    }),

    setCalendarColor: (sourceId, color) =>
      write('set-color', Schema.Unknown, { calendarId: calendarIdOf(sourceId), color }).pipe(
        Effect.tap(() => clearEventCache),
        Effect.asVoid,
      ),

    createEvent: (sourceId, fields) =>
      write('create', HelperEventSchema, { calendarId: calendarIdOf(sourceId), fields: helperFields(fields) }).pipe(
        Effect.tap(() => clearEventCache),
        Effect.map(normalizeMacEvent),
      ),

    updateEvent: ({ id, previous, fields, scope }) =>
      (scope === 'all' ? wallClockShift(previous, fields) : Effect.succeed({ start: 0, end: 0 })).pipe(
        Effect.flatMap((shift) =>
          write('update', HelperEventSchema, {
            eventId: eventIdentifierOf(id),
            occurrenceStart: previous.start,
            scope,
            fields: helperFields(fields, previous),
            startShift: shift.start / 1000,
            endShift: shift.end / 1000,
          }),
        ),
        Effect.tap(() => clearEventCache),
        Effect.map((updated) => updated.id),
      ),

    moveEvent: (id, occurrenceStart, targetSourceId) =>
      write('move', HelperEventSchema, {
        eventId: eventIdentifierOf(id),
        occurrenceStart,
        calendarId: calendarIdOf(targetSourceId),
      }).pipe(
        Effect.tap(() => clearEventCache),
        Effect.map((moved) => moved.id),
      ),

    contactsAccess: (shouldAsk) => {
      if (!supported) return Effect.succeed('unsupported')
      const answer = shouldAsk ? ask('contacts-request', StatusSchema) : helper(StatusSchema, 'contacts-status')
      return answer.pipe(Effect.map(({ status }) => status))
    },

    place: Effect.fn('eventkit.place')(function* (shouldAsk) {
      if (!supported) return { access: 'unsupported' as const }
      return yield* locator.locate(shouldAsk).pipe(within('location', placeTimeoutMs))
    }),

    searchMapPlaces: (text) =>
      supported
        ? locator.places(text).pipe(
            within('places', placeTimeoutMs),
            Effect.map((found) => [
              ...new Map(found.map((place) => [`${place.title}\n${place.subtitle}`, place])).values(),
            ]),
            // No suggestions is all that a search that fails or takes too long costs.
            // oxlint-disable-next-line mycal/logged-ignore -- Offline, each letter typed would fail again.
            Effect.orElseSucceed((): MapPlace[] => []),
          )
        : Effect.succeed([]),

    // The text goes in through stdin, like event text, so it is not in the process list.
    searchContacts: (text, limit) =>
      supported ? write('contacts', ContactsSchema, { text, limit }) : Effect.succeed([]),

    repeatOf: (id, occurrenceStart) =>
      helper(RuleSchema, 'rule', eventIdentifierOf(id), occurrenceStart).pipe(
        Effect.map((found): CurrentRepeat => (found.other ? 'other' : (found.rule ?? null))),
      ),

    deleteEvent: (id, occurrenceStart, scope) =>
      write('delete', Schema.Unknown, { eventId: eventIdentifierOf(id), occurrenceStart, scope }).pipe(
        Effect.tap(() => clearEventCache),
        Effect.asVoid,
      ),

    events: (range) =>
      Effect.gen(function* () {
        if ((yield* access()) !== 'granted') return { events: [], errors: [] }
        const start = range.start.getTime()
        const end = range.end.getTime()
        const snapshot = yield* Ref.get(rangeCache)
        if (watching) {
          const hit = snapshot.ranges.find((entry) => entry.start <= start && entry.end >= end)
          if (hit !== undefined) {
            const filtered =
              hit.start === start && hit.end === end
                ? hit.events
                : hit.events.filter((event) => {
                    const span = eventRangeMs(event)
                    return span.start < end && span.end > start
                  })
            return { events: filtered, errors: [] }
          }
        }
        const raw = yield* helper(HelperEventsSchema, 'events', range.start.toISOString(), range.end.toISOString())
        const normalized = raw.map(normalizeMacEvent)
        if (watching) {
          yield* Ref.update(rangeCache, (state) =>
            state.version === snapshot.version
              ? {
                  version: state.version,
                  ranges: [
                    { start, end, events: normalized },
                    ...state.ranges.filter((entry) => !(entry.start >= start && entry.end <= end)),
                  ].slice(0, 8),
                }
              : state,
          )
        }
        return { events: normalized, errors: [] }
      }).pipe(
        Effect.catch((error: HelperError) =>
          Effect.succeed({ events: [], errors: [{ sourceId: 'mac', message: error.message }] }),
        ),
        Effect.withSpan('eventkit.events'),
      ),
  }
}
