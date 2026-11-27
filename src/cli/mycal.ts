import { spawn } from 'node:child_process'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { parseArgs } from 'node:util'

import { Data, Duration, Effect, Schedule } from 'effect'

import {
  COMMAND_VERSION,
  type CommandAnswer,
  type CommandCalendar,
  type CommandEvent,
  type CommandRequest,
} from '../shared/commands'
import { startsIn } from '../shared/event-time'

const USAGE = `Usage: mycal <command> [options]

  agenda [today|tomorrow|YYYY-MM-DD] [--days N]   Events of a day, or of N days from it
  events [--from DATE] [--to DATE] [--json]       Events from one date to another (today by default)
  next [--json]                                   The next event of today, as the menu bar shows it
  calendars [--json]                              The calendars, with their source IDs and colors
  open <mycal://event link>                       Opens MyCal on that event

  --calendar ID  Only the events of this calendar; give it again for more. \`calendars\` lists the IDs
  --json         Prints JSON, and only JSON
  --refresh      Asks the accounts for changes first
  --timeout S    How long to wait for MyCal, in seconds (10)
`

/** Wrong arguments, or a request MyCal refused. */
class UsageError extends Data.TaggedError('UsageError')<{ message: string }> {}
/** MyCal could not be reached, nor started. */
class Unreachable extends Data.TaggedError('Unreachable')<{ message: string }> {}

// The socket of the installed MyCal; a test or a second profile names its own.
const SOCKET = process.env['MYCAL_SOCKET'] ?? path.join(os.homedir(), 'Library/Application Support/MyCal/mycal.sock')
// Set by the command inside MyCal.app, which can start the app; without it MyCal must already run.
const APP = process.env['MYCAL_APP']

/** Sends one request and reads the one line that answers it. */
const send = (request: CommandRequest): Effect.Effect<CommandAnswer, Unreachable> =>
  Effect.callback<CommandAnswer, Unreachable>((resume) => {
    let text = ''
    // Written, not ended: MyCal answers, then ends the connection.
    const socket = net.createConnection(SOCKET, () => {
      socket.write(`${JSON.stringify(request)}\n`)
    })
    socket.setEncoding('utf8')
    socket.on('data', (chunk: string) => {
      text += chunk
    })
    socket.once('end', () => {
      resume(
        Effect.try({
          try: () => JSON.parse(text) as CommandAnswer,
          catch: () => new Unreachable({ message: 'MyCal answered with something that is no answer.' }),
        }),
      )
    })
    socket.once('error', (error) => {
      resume(Effect.fail(new Unreachable({ message: error.message })))
    })
    return Effect.sync(() => socket.destroy())
  })

/** Starts MyCal in the menu bar, with no window, as at login. */
const startMyCal = (app: string): Effect.Effect<void, Unreachable> =>
  Effect.callback<void, Unreachable>((resume) => {
    const open = spawn('open', ['-g', '-j', '-a', app, '--args', '--background'], { stdio: 'ignore' })
    open.once('error', (error) => {
      resume(Effect.fail(new Unreachable({ message: error.message })))
    })
    open.once('exit', (code) => {
      resume(code === 0 ? Effect.void : Effect.fail(new Unreachable({ message: 'macOS did not start MyCal.' })))
    })
  })

/** Asks MyCal, and starts it first when it does not run and this command can. */
const ask = (request: CommandRequest, timeout: Duration.Duration): Effect.Effect<CommandAnswer, Unreachable> =>
  send(request).pipe(
    Effect.catch((first) =>
      APP === undefined
        ? Effect.fail(new Unreachable({ message: `MyCal is not running (${first.message}).` }))
        : startMyCal(APP).pipe(
            Effect.andThen(send(request).pipe(Effect.retry(Schedule.spaced('200 millis')))),
            Effect.timeoutOrElse({
              duration: timeout,
              orElse: () =>
                Effect.fail(
                  new Unreachable({
                    message: 'MyCal did not answer. It needs you to be logged in to this Mac, with its Keychain.',
                  }),
                ),
            }),
          ),
    ),
  )

const DAY_MS = 24 * 60 * 60 * 1000
const pad = (n: number): string => String(n).padStart(2, '0')
const dateText = (day: Date): string => `${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}`

/** The start of a day in this Mac's time zone: today, tomorrow or YYYY-MM-DD. */
function dayStart(text: string, now: Date): Date | null {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  if (text === 'today') return today
  if (text === 'tomorrow') return new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1)
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(text)
  return parts ? new Date(Number(parts[1]), Number(parts[2]) - 1, Number(parts[3])) : null
}

const plusDays = (day: Date, days: number): Date => new Date(day.getFullYear(), day.getMonth(), day.getDate() + days)

/** A date counts as its whole day; another time is taken as it is written. */
function instant(text: string, now: Date, endOfDay: boolean): Date | null {
  const day = dayStart(text, now)
  if (day) return endOfDay ? plusDays(day, 1) : day
  const at = new Date(text)
  return Number.isNaN(at.getTime()) ? null : at
}

const useColor = process.stdout.isTTY && process.env['NO_COLOR'] === undefined

/** A dot in the calendar's color, in a terminal that shows colors; nothing when printed for a script. */
function dot(color: string): string {
  const rgb = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/iu.exec(color)
  if (!useColor || !rgb) return ''
  const [r, g, b] = rgb.slice(1).map((hex) => Number.parseInt(hex, 16))
  return `\u001B[38;2;${r};${g};${b}m●\u001B[0m `
}

const clock = (iso: string): string => iso.slice(11, 16)
const line = (event: CommandEvent): string => {
  const when = event.allDay ? 'All day    ' : `${clock(event.start)}–${clock(event.end)}`
  return `${dot(event.color)}${when}  ${event.title}${event.calendar === '' ? '' : `  (${event.calendar})`}`
}

/** Events under a heading for each day, as `agenda` prints them. */
function agenda(events: CommandEvent[], from: Date, days: number): string {
  const blocks = Array.from({ length: days }, (_, at) => {
    const day = plusDays(from, at)
    const key = dateText(day)
    const own = events.filter((event) =>
      event.allDay ? event.start <= key && event.end > key : event.start.slice(0, 10) === key,
    )
    const heading = day.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })
    const body = own.length === 0 ? 'No events' : own.map(line).join('\n')
    return days === 1 ? body : `${heading}\n${body}`
  })
  return `${blocks.join('\n\n')}\n`
}

const json = (value: object): string => `${JSON.stringify({ version: COMMAND_VERSION, ...value }, null, 2)}\n`

const usage = (message: string): UsageError => new UsageError({ message: `${message}\n\n${USAGE}` })

interface Options {
  json: boolean
  refresh: boolean
  days: string
  from?: string | undefined
  to?: string | undefined
  calendar?: string[] | undefined
}
type Answer = (request: CommandRequest) => Effect.Effect<CommandAnswer, UsageError | Unreachable>
/** One command: from its argument and options, what it prints. */
type Command = (
  argument: string | undefined,
  options: Options,
  answer: Answer,
  now: Date,
) => Effect.Effect<string, UsageError | Unreachable>

const eventsIn = (
  answer: Answer,
  from: Date,
  to: Date,
  options: Options,
): Effect.Effect<CommandEvent[], UsageError | Unreachable> =>
  answer({
    _tag: 'events',
    from: from.toISOString(),
    to: to.toISOString(),
    refresh: options.refresh,
    calendars: options.calendar,
  }).pipe(Effect.map((reply) => ('events' in reply ? reply.events : [])))

const agendaCommand: Command = (argument, options, answer, now) =>
  Effect.gen(function* () {
    const days = Number(options.days)
    if (!Number.isInteger(days) || days < 1) return yield* usage('--days takes a whole number from 1.')
    const day = dayStart(argument ?? 'today', now)
    if (!day) return yield* usage(`Not a day: ${argument}`)
    const events = yield* eventsIn(answer, day, plusDays(day, days), options)
    return options.json ? json({ events }) : agenda(events, day, days)
  })

const eventsCommand: Command = (_argument, options, answer, now) =>
  Effect.gen(function* () {
    const from = instant(options.from ?? 'today', now, false)
    const to = instant(options.to ?? options.from ?? 'today', now, true)
    if (!from || !to) return yield* usage('--from and --to take a date, YYYY-MM-DD, or a time.')
    const events = yield* eventsIn(answer, from, to, options)
    const days = Math.max(1, Math.round((to.getTime() - from.getTime()) / DAY_MS))
    return options.json ? json({ events }) : agenda(events, from, days)
  })

const nextCommand: Command = (_argument, options, answer, now) =>
  answer({ _tag: 'next', refresh: options.refresh, calendars: options.calendar }).pipe(
    Effect.map((reply) => {
      const next = 'next' in reply ? reply.next : null
      if (options.json) return json({ next })
      // The whole title: the menu bar cuts a long one, a terminal has room for it.
      return next ? `${dot(next.color)}${next.title} ${startsIn(Date.parse(next.start) - now.getTime())}\n` : ''
    }),
  )

const calendarsCommand: Command = (_argument, options, answer) =>
  answer({ _tag: 'calendars' }).pipe(
    Effect.map((reply) => {
      const calendars: readonly CommandCalendar[] = 'calendars' in reply ? reply.calendars : []
      if (options.json) return json({ calendars })
      return calendars
        .map((c) => `${dot(c.color)}${c.title}${c.account === undefined ? '' : `  (${c.account})`}  ${c.sourceId}\n`)
        .join('')
    }),
  )

const openCommand: Command = (argument, _options, answer) =>
  argument === undefined
    ? Effect.fail(usage('open takes a mycal://event link.'))
    : answer({ _tag: 'open', link: argument }).pipe(Effect.as(''))

const COMMANDS: Record<string, Command> = {
  agenda: agendaCommand,
  events: eventsCommand,
  next: nextCommand,
  calendars: calendarsCommand,
  open: openCommand,
}

/** What a command prints, from its arguments and MyCal's answer. */
const program = (argv: string[], now: Date): Effect.Effect<string, UsageError | Unreachable> =>
  Effect.gen(function* () {
    const { values, positionals } = yield* Effect.try({
      try: () =>
        parseArgs({
          args: argv,
          allowPositionals: true,
          options: {
            json: { type: 'boolean', default: false },
            refresh: { type: 'boolean', default: false },
            days: { type: 'string', default: '1' },
            from: { type: 'string' },
            to: { type: 'string' },
            calendar: { type: 'string', multiple: true },
            timeout: { type: 'string', default: '10' },
            help: { type: 'boolean', short: 'h', default: false },
          },
        }),
      catch: (error) => usage(error instanceof Error ? error.message : String(error)),
    })
    const [name, argument] = positionals
    if (values.help || name === undefined) return USAGE
    const command = COMMANDS[name]
    if (!command) return yield* usage(`Unknown command: ${name}`)
    const seconds = Number(values.timeout)
    if (!(seconds > 0)) return yield* usage('--timeout takes a number of seconds.')
    const answer: Answer = (request) =>
      ask(request, Duration.seconds(seconds)).pipe(
        Effect.flatMap((reply) =>
          reply.ok ? Effect.succeed(reply) : Effect.fail(new UsageError({ message: reply.error })),
        ),
      )
    return yield* command(argument, values, answer, now)
  })

// The one place the command meets the shell: what it prints, and its exit code.
const main = program(process.argv.slice(2), new Date()).pipe(
  Effect.flatMap((text) => Effect.sync(() => process.stdout.write(text))),
  Effect.catchTags({
    UsageError: (error) =>
      Effect.sync(() => {
        process.stderr.write(`${error.message}\n`)
        process.exitCode = 1
      }),
    Unreachable: (error) =>
      Effect.sync(() => {
        process.stderr.write(`${error.message}\n`)
        process.exitCode = 2
      }),
  }),
)

Effect.runFork(main)
