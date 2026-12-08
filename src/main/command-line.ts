import fs from 'node:fs/promises'
import path from 'node:path'

import { Effect } from 'effect'

import type { CommandLineStatus } from '../shared/commands'
import { DesktopFailed } from '../shared/errors'
import type { Desktop } from './desktop'

interface Deps {
  /** The `mycal` script inside this MyCal; null in a build that has none, such as `pnpm dev`. */
  command: string | null
  /** Where Settings links it: /usr/local/bin. */
  dir: string
  /** Where Homebrew links it. */
  homebrewDir: string
  runAsAdmin: Desktop['runAsAdmin']
}

export interface CommandLine {
  status: Effect.Effect<CommandLineStatus>
  /** Links the command into `dir`, after the user's password. */
  install: Effect.Effect<CommandLineStatus, DesktopFailed>
  /** Takes away the link Settings made; anything else there stays. */
  remove: Effect.Effect<CommandLineStatus, DesktopFailed>
}

/** A text as one word for the shell. */
const shellWord = (text: string): string => `'${text.replaceAll("'", String.raw`'\''`)}'`

/** Where a path leads when its links are followed; null when there is nothing. */
const target = (file: string): Effect.Effect<string | null> =>
  // oxlint-disable-next-line mycal/logged-ignore -- Nothing there is an answer, not a failure.
  Effect.tryPromise(async () => fs.realpath(file)).pipe(Effect.orElseSucceed(() => null))

/** Whether there is a file or a link, also a link that leads nowhere. */
const exists = (file: string): Effect.Effect<boolean> =>
  Effect.tryPromise(async () => fs.lstat(file)).pipe(
    Effect.as(true),
    // oxlint-disable-next-line mycal/logged-ignore -- As above.
    Effect.orElseSucceed(() => false),
  )

/** Puts the `mycal` command on PATH from Settings, and tells how it is there. */
export function makeCommandLine({ command, dir, homebrewDir, runAsAdmin }: Deps): CommandLine {
  const link = path.join(dir, 'mycal')
  const status = Effect.gen(function* () {
    if (command === null) return { state: 'unavailable', dir } satisfies CommandLineStatus
    const own = yield* target(command)
    const isOwn = (file: string): Effect.Effect<boolean> =>
      target(file).pipe(Effect.map((found) => found !== null && found === own))
    if (yield* isOwn(path.join(homebrewDir, 'mycal'))) return { state: 'homebrew', dir } satisfies CommandLineStatus
    return { state: (yield* isOwn(link)) ? 'installed' : 'none', dir } satisfies CommandLineStatus
  }).pipe(Effect.withSpan('commandline.status'))

  return {
    status,
    install: Effect.gen(function* () {
      const now = yield* status
      if (command === null || now.state !== 'none') return now
      if (yield* exists(link))
        return yield* new DesktopFailed({ message: `Another mycal is in ${dir}; MyCal leaves it as it is.` })
      yield* runAsAdmin(`mkdir -p ${shellWord(dir)} && ln -s ${shellWord(command)} ${shellWord(link)}`)
      return yield* status
    }).pipe(Effect.withSpan('commandline.install')),
    remove: Effect.gen(function* () {
      const now = yield* status
      if (now.state !== 'installed') return now
      yield* runAsAdmin(`rm -f ${shellWord(link)}`)
      return yield* status
    }).pipe(Effect.withSpan('commandline.remove')),
  }
}
