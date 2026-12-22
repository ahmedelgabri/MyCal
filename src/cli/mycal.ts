import { spawn } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { parseArgs } from 'node:util'

import { Clock, Data, Duration, Effect, Schedule, Schema } from 'effect'

import { AGENT_SKILL } from '../shared/agent-prompt'
import {
  COMMAND_VERSION,
  CommandAnswerSchema,
  type CommandAnswer,
  type CommandEvent,
  type CommandRequest,
  type ListedCalendar,
} from '../shared/commands'
import { readEventLink } from '../shared/event-links'
import { startsIn } from '../shared/event-time'
import { calendarTable, eventTable, nextRow, plusDays, updateHint } from './format'
import { serviceLock } from './service-lock'

const USAGE = `Usage: mycal <command> [options]

  events [--from DATE] [--to DATE] [--json]   Events from one day to another; today by default
  next [--json]                               The next event of today, as the menu bar shows it
  calendars [--json]                          The calendars, with their IDs and colors
  open <mycal://event link>                   Opens MyCal on that event
  skill show                                  A guide to MyCal for an AI agent, as Markdown

  DATE is today, tomorrow, YYYY-MM-DD or a time such as 2026-11-28T14:00.

  --calendar ID       Only the events of this calendar; give it again for more. \`calendars\` lists the IDs
  --skip-calendar ID  Not the events of this calendar; give it again for more
  --json              Prints JSON, and only JSON
  --refresh           Asks the accounts for changes first
  --timeout S         How long to wait for MyCal, in seconds (10)
  --version           Prints the version of MyCal
  --help              Prints this text
`

/** Wrong arguments, or a request MyCal refused. */
class UsageError extends Data.TaggedError('UsageError')<{ message: string }> {}
/** MyCal could not be reached, nor started. */
class Unreachable extends Data.TaggedError('Unreachable')<{ message: string }> {}

// The socket of the installed MyCal; a test or a second profile names its own.
const SOCKET = process.env['MYCAL_SOCKET'] ?? path.join(os.homedir(), 'Library/Application Support/MyCal/mycal.sock')
// Set by the command inside MyCal.app, which can start the app; without it MyCal must already run.
const APP = process.env['MYCAL_APP']

const PLIST_VERSION = /<key>CFBundleShortVersionString<\/key>\s*<string>([^<]+)<\/string>/u

/**
 * The version of the MyCal.app this command is in, from its Info.plist: the release's own, which is
 * set after the command is built. A command outside MyCal.app, as in development, has none.
 */
const versionText: Effect.Effect<string> = (
  APP === undefined
    ? Effect.succeed(null)
    : Effect.tryPromise(async () => readFile(path.join(APP, 'Contents', 'Info.plist'), 'utf8')).pipe(
        Effect.map((plist) => PLIST_VERSION.exec(plist)?.[1] ?? null),
        Effect.orElseSucceed(() => null),
      )
).pipe(Effect.map((version) => `mycal ${version ?? '(development build)'}\n`))

const readAnswer = Schema.decodeUnknownEffect(Schema.fromJsonString(CommandAnswerSchema))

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
        readAnswer(text).pipe(
          Effect.mapError(() => new Unreachable({ message: 'MyCal answered with something that is no answer.' })),
        ),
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
  Effect.suspend(() => {
    const refusal = APP === undefined ? '' : serviceLock(path.join(APP, 'Contents', 'Resources', 'bin'), true)
    if (refusal) return Effect.fail(new Unreachable({ message: refusal }))
    return send(request).pipe(
      Effect.catch((first) =>
        APP === undefined
          ? Effect.fail(new Unreachable({ message: `MyCal is not running (${first.message}).` }))
          : startMyCal(APP).pipe(Effect.andThen(send(request).pipe(Effect.retry(Schedule.spaced('200 millis'))))),
      ),
      Effect.timeoutOrElse({
        duration: timeout,
        orElse: () =>
          Effect.fail(
            new Unreachable({
              message: 'MyCal did not answer. It needs you to be logged in to this Mac, with its Keychain.',
            }),
          ),
      }),
    )
  })

const localDay = (at: Date): Date => new Date(at.getFullYear(), at.getMonth(), at.getDate())

/** How many local calendar days the range `[from, to)` touches, counting across midnight and DST. */
function calendarDays(from: Date, to: Date): number {
  const first = localDay(from)
  const last = localDay(new Date(Math.max(to.getTime() - 1, from.getTime())))
  let count = 1
  for (let day = first; day < last; day = plusDays(day, 1)) count += 1
  return count
}

/** The start of a day in this Mac's time zone: today, tomorrow or YYYY-MM-DD. */
function dayStart(text: string, now: Date): Date | null {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  if (text === 'today') return today
  if (text === 'tomorrow') return plusDays(today, 1)
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(text)
  return parts ? new Date(Number(parts[1]), Number(parts[2]) - 1, Number(parts[3])) : null
}

/** A date counts as its whole day; another time is taken as it is written. */
function instant(text: string, now: Date, endOfDay: boolean): Date | null {
  const day = dayStart(text, now)
  if (day) return endOfDay ? plusDays(day, 1) : day
  const at = new Date(text)
  return Number.isNaN(at.getTime()) ? null : at
}

const colored = process.stdout.isTTY && process.env['NO_COLOR'] === undefined

const json = (value: object): string => `${JSON.stringify({ version: COMMAND_VERSION, ...value }, null, 2)}\n`

const usage = (message: string): UsageError => new UsageError({ message: `${message}\n\n${USAGE}` })

interface Options {
  json: boolean
  refresh: boolean
  from?: string | undefined
  to?: string | undefined
  calendar?: string[] | undefined
  'skip-calendar'?: string[] | undefined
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
): Effect.Effect<readonly CommandEvent[], UsageError | Unreachable> =>
  answer({
    _tag: 'events',
    from: from.toISOString(),
    to: to.toISOString(),
    refresh: options.refresh,
    calendars: options.calendar,
    skip: options['skip-calendar'],
  }).pipe(Effect.map((reply) => ('events' in reply ? reply.events : [])))

const eventsCommand: Command = (_argument, options, answer, now) =>
  Effect.gen(function* () {
    const from = instant(options.from ?? 'today', now, false)
    const to =
      options.to === undefined ? (from === null ? null : plusDays(localDay(from), 1)) : instant(options.to, now, true)
    if (!from || !to) return yield* usage('--from and --to take a date, YYYY-MM-DD, or a time.')
    const events = yield* eventsIn(answer, from, to, options)
    return options.json ? json({ events }) : eventTable(events, from, calendarDays(from, to), colored)
  })

const nextCommand: Command = (_argument, options, answer) =>
  Effect.gen(function* () {
    const reply = yield* answer({
      _tag: 'next',
      refresh: options.refresh,
      calendars: options.calendar,
      skip: options['skip-calendar'],
    })
    const next = 'next' in reply ? reply.next : null
    if (options.json) return json({ next })
    if (!next) return ''
    const now = yield* Clock.currentTimeMillis
    // The whole title: the menu bar cuts a long one, a terminal has room for it.
    return nextRow(next, startsIn(Date.parse(next.start) - now), colored)
  })

const calendarsCommand: Command = (_argument, options, answer) =>
  answer({ _tag: 'calendars' }).pipe(
    Effect.map((reply) => {
      const calendars: readonly ListedCalendar[] = 'calendars' in reply ? reply.calendars : []
      return options.json ? json({ calendars }) : calendarTable(calendars, colored)
    }),
  )

const openCommand: Command = (argument, _options, answer) =>
  argument === undefined || !readEventLink(argument)
    ? Effect.fail(usage('open takes a mycal://event link.'))
    : answer({ _tag: 'open', link: argument }).pipe(Effect.as(''))

/** The guide is part of the command, so it needs no running MyCal and fits the version that prints it. */
const skillCommand: Command = (argument) =>
  argument === 'show' ? Effect.succeed(AGENT_SKILL) : Effect.fail(usage('skill takes one word: show.'))

const COMMANDS: Record<string, Command> = {
  events: eventsCommand,
  next: nextCommand,
  calendars: calendarsCommand,
  open: openCommand,
  skill: skillCommand,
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
            from: { type: 'string' },
            to: { type: 'string' },
            calendar: { type: 'string', multiple: true },
            'skip-calendar': { type: 'string', multiple: true },
            timeout: { type: 'string', default: '10' },
            help: { type: 'boolean', short: 'h', default: false },
            version: { type: 'boolean', short: 'v', default: false },
          },
        }),
      catch: (error) => usage(error instanceof Error ? error.message : String(error)),
    })
    const [name, argument] = positionals
    if (values.version) return yield* versionText
    if (values.help || name === undefined) return USAGE
    const command = COMMANDS[name]
    if (!command) return yield* usage(`Unknown command: ${name}`)
    const seconds = Number(values.timeout)
    if (!(seconds > 0)) return yield* usage('--timeout takes a number of seconds.')
    const answer: Answer = (request) =>
      ask(request, Duration.seconds(seconds)).pipe(
        Effect.flatMap((reply) => {
          if (!reply.ok) return Effect.fail(new UsageError({ message: reply.error }))
          const hint = updateHint(reply.updateVersion, values.json, [process.stdin, process.stdout, process.stderr])
          return Effect.sync(() => {
            if (hint !== null) process.stderr.write(hint)
            return reply
          })
        }),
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
