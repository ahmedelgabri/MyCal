import fs from 'node:fs/promises'
import net from 'node:net'

import { Effect, FiberSet, Schema, type Scope } from 'effect'

import {
  CommandCalendarSchema,
  CommandRequestSchema,
  type CommandAnswer,
  type CommandCalendar,
  type CommandEvent,
  type CommandRequest,
} from '../shared/commands'
import { eventLink, readEventLink } from '../shared/event-links'
import { startMs, timeMs } from '../shared/event-time'
import { meetingLink } from '../shared/meeting'
import { FALLBACK_COLOR } from '../shared/sources'
import type { CalendarEvent } from '../shared/types'
import type { MenuBarView } from './desktop'
import { makeJsonFile } from './json-file'
import { listed } from './menu-bar-events'
import type { TimeRange } from './providers/types'
import { errorMessage } from './settle'

/** A request is one short line; anything longer is no request from `mycal`. */
const MAX_REQUEST_BYTES = 64 * 1024

interface Deps {
  /** Where the socket is, in the profile folder. */
  socket: string
  /** Where the window's list of calendars is kept, for a start with no window. */
  calendarsFile: string
  /** The events MyCal holds for a range, as the window shows them, without asking the accounts. */
  heldEvents: (range: TimeRange) => Effect.Effect<CalendarEvent[], unknown>
  /** What the menu bar shows now, or would show for only these calendars. */
  menuBar: (only?: ReadonlySet<string>) => Effect.Effect<MenuBarView, unknown>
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
    sourceId: event.sourceId,
    id: event.id,
  }
}

const failed = (error: string): CommandAnswer => ({ ok: false, error })

/** The first line a connection sends, or what it sent when it ends without one. */
const firstLine = (socket: net.Socket): Effect.Effect<string, string> =>
  Effect.callback<string, string>((resume) => {
    let text = ''
    const done = (line: string): void => {
      socket.removeAllListeners('data')
      resume(Effect.succeed(line))
    }
    socket.setEncoding('utf8')
    socket.on('data', (chunk: string) => {
      text += chunk
      const end = text.indexOf('\n')
      if (end !== -1) {
        done(text.slice(0, end))
        return
      }
      if (text.length > MAX_REQUEST_BYTES) resume(Effect.fail('The request is too long.'))
    })
    socket.once('end', () => {
      done(text)
    })
    socket.once('error', (error) => {
      resume(Effect.fail(error.message))
    })
  })

const decodeRequest = Schema.decodeUnknownEffect(Schema.fromJsonString(CommandRequestSchema))

/**
 * Answers the `mycal` command on a socket only this user can open, one request per connection. The
 * socket closes with `Scope`; a file left by a MyCal that did not close it is replaced.
 */
export const serveCommands = (deps: Deps): Effect.Effect<CommandServer, never, Scope.Scope> =>
  Effect.gen(function* () {
    const saved = makeJsonFile(deps.calendarsFile, Schema.Array(CommandCalendarSchema), [])
    let calendars = new Map((yield* saved.read.pipe(Effect.orElseSucceed(() => []))).map((c) => [c.sourceId, c]))

    const eventsIn = (range: TimeRange, only?: ReadonlySet<string>): Effect.Effect<CommandEvent[], unknown> =>
      deps
        .heldEvents(range)
        .pipe(
          Effect.map((events) =>
            listed(only === undefined ? events : events.filter((event) => only.has(event.sourceId))).map((event) =>
              commandEvent(event, calendars),
            ),
          ),
        )
    /** The calendars a request names, or what is wrong with them. */
    const onlyOf = (ids: readonly string[] | undefined): ReadonlySet<string> | string | undefined => {
      if (ids === undefined || ids.length === 0) return undefined
      const unknown = ids.find((id) => !calendars.has(id))
      return unknown === undefined ? new Set(ids) : `No calendar has the ID ${unknown}. \`mycal calendars\` lists them.`
    }

    const fresh = (refresh: boolean): Effect.Effect<void> => (refresh ? deps.refresh : Effect.void)
    const answer = (request: CommandRequest): Effect.Effect<CommandAnswer, unknown> => {
      const only = 'calendars' in request ? onlyOf(request.calendars) : undefined
      if (typeof only === 'string') return Effect.succeed(failed(only))
      switch (request._tag) {
        case 'events': {
          const range = { start: new Date(request.from), end: new Date(request.to) }
          if (Number.isNaN(range.start.getTime()) || Number.isNaN(range.end.getTime()) || range.end <= range.start)
            return Effect.succeed(failed('The range is not two times, the first before the second.'))
          return fresh(request.refresh).pipe(
            Effect.andThen(eventsIn(range, only)),
            Effect.map((events): CommandAnswer => ({ ok: true, events })),
          )
        }
        case 'next':
          return fresh(request.refresh).pipe(
            Effect.andThen(deps.menuBar(only)),
            Effect.map((view): CommandAnswer => ({
              ok: true,
              next: view.next ? commandEvent(view.next, calendars) : null,
            })),
          )
        case 'calendars':
          return Effect.succeed({ ok: true, calendars: [...calendars.values()] })
        case 'open':
          if (!readEventLink(request.link)) return Effect.succeed(failed('This is no link to an event in MyCal.'))
          return Effect.sync((): CommandAnswer => {
            deps.open(request.link)
            return { ok: true, opened: true }
          })
        default:
          return Effect.succeed(failed('MyCal does not know this request.'))
      }
    }

    const serve = (socket: net.Socket): Effect.Effect<void> =>
      firstLine(socket).pipe(
        Effect.flatMap((line) => decodeRequest(line).pipe(Effect.mapError(() => 'MyCal does not know this request.'))),
        Effect.flatMap(answer),
        Effect.catch((error) => Effect.succeed(failed(typeof error === 'string' ? error : errorMessage(error)))),
        Effect.flatMap((reply) => Effect.sync(() => socket.end(`${JSON.stringify(reply)}\n`))),
      )

    const run = yield* FiberSet.makeRuntime()
    const open = Effect.gen(function* () {
      yield* Effect.tryPromise(async () => fs.rm(deps.socket, { force: true }))
      const server = net.createServer((socket) => {
        run(serve(socket))
      })
      yield* Effect.callback<void, Error>((resume) => {
        server.once('error', (error) => {
          resume(Effect.fail(error))
        })
        server.listen(deps.socket, () => {
          resume(Effect.void)
        })
      })
      // Only this user may ask; macOS already keeps the profile folder to the user.
      yield* Effect.tryPromise(async () => fs.chmod(deps.socket, 0o600))
      return server
    })
    // Without the socket the command cannot reach MyCal, and MyCal itself works as before.
    yield* Effect.acquireRelease(open, (server) => Effect.sync(() => server.close())).pipe(
      Effect.orElseSucceed(() => null),
    )

    return {
      setCalendars: (next) =>
        Effect.gen(function* () {
          calendars = new Map(next.map((c) => [c.sourceId, c]))
          yield* Effect.ignore(saved.update(() => [...next]))
        }),
    }
  })
