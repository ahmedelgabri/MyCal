import fs from 'node:fs/promises'
import net from 'node:net'

import { Effect, FiberSet, Match, Schema, type Scope } from 'effect'

import {
  CommandCalendarSchema,
  CommandRequestSchema,
  type CommandAnswer,
  type CommandCalendar,
  type CommandEvent,
  type CommandRequest,
  type ListedCalendar,
} from '../shared/commands'
import type { StoreFailed } from '../shared/errors'
import { eventLink, readEventLink } from '../shared/event-links'
import { startMs, timeMs } from '../shared/event-time'
import { meetingLink } from '../shared/meeting'
import { FALLBACK_COLOR } from '../shared/sources'
import type { CalendarEvent } from '../shared/types'
import type { MenuBarView } from './desktop'
import { digest } from './engine/tag'
import { makeJsonFile } from './json-file'
import { passes, listed, type CalendarFilter } from './menu-bar-events'
import type { TimeRange } from './providers/types'
import { errorMessage, orElseLogged } from './settle'

/** A request is one short line; anything longer is no request from `mycal`. */
const MAX_REQUEST_BYTES = 64 * 1024
/** A client that connects and never sends a line is dropped after this long. */
const REQUEST_TIMEOUT = '10 seconds'

interface Deps {
  /** Only a staged release: a command never starts or waits for a check. */
  updateVersion: () => string | undefined
  /** Where the socket is, in the profile folder. */
  socket: string
  /** Where the window's list of calendars is kept, for a start with no window. */
  calendarsFile: string
  /** The events MyCal holds for a range, as the window shows them, without asking the accounts. */
  heldEvents: (range: TimeRange) => Effect.Effect<CalendarEvent[], StoreFailed>
  /** What the menu bar shows now, or would show for these calendars. */
  menuBar: (filter?: CalendarFilter) => Effect.Effect<MenuBarView, StoreFailed>
  /** Asks the accounts and the links for changes, as a refresh by hand does. */
  refresh: Effect.Effect<void>
  /** Opens MyCal on the event of a mycal:// link, as when another app opens one. */
  open: (link: string) => void
}

export interface CommandServer {
  /** The calendars as the window lists them, with their names and colors. */
  setCalendars: (calendars: readonly CommandCalendar[]) => Effect.Effect<void>
}

const pad = (n: number): string => String(n).padStart(2, '0')

/** An instant with this Mac's offset, such as 2026-11-28T09:00:00+01:00, as a person reads it. */
function localIso(ms: number): string {
  const at = new Date(ms)
  const offset = -at.getTimezoneOffset()
  const sign = offset < 0 ? '-' : '+'
  const day = `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`
  const time = `${pad(at.getHours())}:${pad(at.getMinutes())}:${pad(at.getSeconds())}`
  return `${day}T${time}${sign}${pad(Math.floor(Math.abs(offset) / 60))}:${pad(Math.abs(offset) % 60)}`
}

const shortIds = new Map<string, string>()

/** A calendar's ID in `mycal`: short to type, and the same at each start, as it comes from the source ID. */
const shortId = (sourceId: string): string => {
  const known = shortIds.get(sourceId)
  if (known !== undefined) return known
  const computed = digest(sourceId).slice(0, 10)
  shortIds.set(sourceId, computed)
  return computed
}

/**
 * The source IDs of the calendars `ids` names, by short ID or by source ID; none when it names none, or
 * what is wrong with them.
 */
export function sourceIdsOf(
  ids: readonly string[] | undefined,
  sourceIds: readonly string[],
): ReadonlySet<string> | string | undefined {
  if (ids === undefined || ids.length === 0) return undefined
  const byId = new Map(
    sourceIds.flatMap((sourceId) => [[sourceId, sourceId] as const, [shortId(sourceId), sourceId] as const]),
  )
  const unknown = ids.find((id) => !byId.has(id))
  if (unknown !== undefined) return `No calendar has the ID ${unknown}. \`mycal calendars\` lists them.`
  return new Set(ids.flatMap((id) => byId.get(id) ?? []))
}

const listedCalendar = ({ sourceId, ...calendar }: CommandCalendar): ListedCalendar => ({
  calendarId: shortId(sourceId),
  ...calendar,
})

/** An event as `mycal` prints it, named and colored as the window shows its calendar. */
export function commandEvent(event: CalendarEvent, calendars: ReadonlyMap<string, CommandCalendar>): CommandEvent {
  const calendar = calendars.get(event.sourceId)
  const meeting = meetingLink(event)?.url
  return {
    title: event.title,
    start: event.allDay ? event.start : localIso(startMs(event)),
    end: event.allDay ? event.end : localIso(timeMs(event.end)),
    allDay: event.allDay,
    calendar: calendar?.title ?? '',
    color: event.color ?? calendar?.color ?? FALLBACK_COLOR,
    calendarColor: calendar?.color ?? FALLBACK_COLOR,
    ...(event.location === undefined || event.location === '' ? {} : { location: event.location }),
    ...(meeting === undefined ? {} : { meeting }),
    link: eventLink(event),
    calendarId: shortId(event.sourceId),
    id: event.id,
  }
}

const failed = (error: string): CommandAnswer => ({ ok: false, error })

/** The first line a connection sends, or what it sent when it ends without one. */
const firstLine = (socket: net.Socket): Effect.Effect<string, string> =>
  Effect.callback<string, string>((resume) => {
    let text = ''
    const detach = (): void => {
      socket.off('data', onData)
      socket.off('end', onEnd)
    }
    const onData = (chunk: string): void => {
      text += chunk
      const end = text.indexOf('\n')
      if (end !== -1) {
        detach()
        resume(Effect.succeed(text.slice(0, end)))
        return
      }
      if (text.length > MAX_REQUEST_BYTES) {
        socket.pause()
        detach()
        resume(Effect.fail('The request is too long.'))
      }
    }
    const onEnd = (): void => {
      detach()
      resume(Effect.succeed(text))
    }
    socket.setEncoding('utf8')
    socket.on('data', onData)
    socket.once('end', onEnd)
    socket.on('error', (error) => {
      detach()
      resume(Effect.fail(error.message))
    })
    return Effect.sync(() => {
      socket.destroy()
    })
  })

const decodeRequest = Schema.decodeUnknownEffect(Schema.fromJsonString(CommandRequestSchema))

/**
 * Answers the `mycal` command on a socket only this user can open, one request per connection. The
 * socket closes with `Scope`; a file left by a MyCal that did not close it is replaced.
 */
export const serveCommands = Effect.fn('commandserver.serveCommands')(function* (
  deps: Deps,
): Effect.fn.Return<CommandServer, never, Scope.Scope> {
  const saved = makeJsonFile(deps.calendarsFile, Schema.Array(CommandCalendarSchema), [])
  let calendars = new Map(
    (yield* saved.read.pipe(orElseLogged('Not read: the calendars for mycal', () => [])))
      .filter((c) => !c.sourceId.startsWith('mac:'))
      .map((c) => [c.sourceId, c]),
  )

  const eventsIn = (range: TimeRange, filter: CalendarFilter): Effect.Effect<CommandEvent[], StoreFailed> =>
    deps
      .heldEvents(range)
      .pipe(
        Effect.map((events) => listed(events.filter(passes(filter))).map((event) => commandEvent(event, calendars))),
      )
  /** The calendars a request picks, or what is wrong with them. */
  const filterOf = (request: CommandRequest): CalendarFilter | string => {
    const known = [...calendars.keys()]
    const only = 'calendars' in request ? sourceIdsOf(request.calendars, known) : undefined
    const skip = 'skip' in request ? sourceIdsOf(request.skip, known) : undefined
    if (typeof only === 'string') return only
    if (typeof skip === 'string') return skip
    return { only, skip }
  }

  const fresh = (refresh: boolean): Effect.Effect<void> => (refresh ? deps.refresh : Effect.void)
  const answer = (request: CommandRequest): Effect.Effect<CommandAnswer, StoreFailed> => {
    const filter = filterOf(request)
    if (typeof filter === 'string') return Effect.succeed(failed(filter))
    return Match.value(request).pipe(
      Match.withReturnType<Effect.Effect<CommandAnswer, StoreFailed>>(),
      Match.tagsExhaustive({
        events: ({ from, to, refresh }) => {
          const range = { start: new Date(from), end: new Date(to) }
          if (Number.isNaN(range.start.getTime()) || Number.isNaN(range.end.getTime()) || range.end <= range.start)
            return Effect.succeed(failed('The range is not two times, the first before the second.'))
          return fresh(refresh).pipe(
            Effect.andThen(eventsIn(range, filter)),
            Effect.map((events): CommandAnswer => ({ ok: true, events })),
          )
        },
        next: ({ refresh }) =>
          fresh(refresh).pipe(
            Effect.andThen(deps.menuBar(filter)),
            Effect.map((view): CommandAnswer => ({
              ok: true,
              next: view.next ? commandEvent(view.next, calendars) : null,
            })),
          ),
        calendars: () => Effect.succeed({ ok: true, calendars: [...calendars.values()].map(listedCalendar) }),
        open: ({ link }) => {
          if (!readEventLink(link)) return Effect.succeed(failed('This is no link to an event in MyCal.'))
          return Effect.sync((): CommandAnswer => {
            deps.open(link)
            return { ok: true, opened: true }
          })
        },
      }),
    )
  }

  const serve = (socket: net.Socket): Effect.Effect<void> =>
    firstLine(socket).pipe(
      Effect.timeoutOrElse({
        duration: REQUEST_TIMEOUT,
        orElse: () => Effect.fail('The request timed out.'),
      }),
      Effect.flatMap((line) => decodeRequest(line).pipe(Effect.mapError(() => 'MyCal does not know this request.'))),
      Effect.flatMap(answer),
      Effect.catch((error) => Effect.succeed(failed(typeof error === 'string' ? error : errorMessage(error)))),
      Effect.flatMap((reply) =>
        Effect.sync(() => {
          if (socket.destroyed || socket.writableEnded) return
          const response = reply.ok ? { ...reply, updateVersion: deps.updateVersion() } : reply
          socket.end(`${JSON.stringify(response)}\n`)
        }),
      ),
      Effect.onInterrupt(() =>
        Effect.sync(() => {
          socket.destroy()
        }),
      ),
    )

  const run = yield* FiberSet.makeRuntime()
  const open = Effect.gen(function* () {
    yield* Effect.tryPromise(async () => fs.rm(deps.socket, { force: true }))
    const server = net.createServer((socket) => {
      run(serve(socket))
    })
    yield* Effect.callback<void, Error>((resume) => {
      const onError = (error: Error): void => {
        resume(Effect.fail(error))
      }
      server.once('error', onError)
      server.listen(deps.socket, () => {
        server.off('error', onError)
        // Keep listening for errors after bind so an unexpected socket error never crashes Electron.
        server.on('error', (error) => {
          run(Effect.logWarning(`The socket for mycal failed: ${error.message}`))
        })
        resume(Effect.void)
      })
    })
    // Only this user may ask; macOS already keeps the profile folder to the user.
    yield* Effect.tryPromise(async () => fs.chmod(deps.socket, 0o600)).pipe(
      Effect.onError(() => Effect.sync(() => server.close())),
    )
    return server
  }).pipe(Effect.withSpan('commandserver.open'))
  // Without the socket the command cannot reach MyCal, and MyCal itself works as before.
  yield* Effect.acquireRelease(open, (server) => Effect.sync(() => server.close())).pipe(
    orElseLogged('Not opened: the socket for mycal', () => null),
  )

  let savedCalendarsJson = ''

  return {
    setCalendars: Effect.fn('commandserver.setCalendars')(function* (next) {
      calendars = new Map(next.map((c) => [c.sourceId, c]))
      const serialized = JSON.stringify(next)
      if (serialized === savedCalendarsJson) return
      savedCalendarsJson = serialized
      // The command still reads them until MyCal quits; the window sends them again at its next start.
      yield* saved
        .update(() => [...next])
        .pipe(Effect.ignore({ log: 'Warn', message: 'Not saved: the calendars for mycal' }))
    }),
  }
})
