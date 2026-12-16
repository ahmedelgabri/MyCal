import { readFileSync, writeFileSync } from 'node:fs'

import { Effect } from 'effect'

import { StoreFailed } from '../shared/errors'
import { errorMessage } from './settle'

/** Mail addresses and user home directories can appear in error messages. A report carries none. */
const withoutAddresses = (text: string): string =>
  text
    .replaceAll(/[^\s"'<>/:]+(?:@|%40)[^\s"'<>/:]+/giu, '<address>')
    .replaceAll(/\/Users\/[^/\s"'<>]+/gu, '/Users/<user>')

/** A problem is cut to this length: a page or a server can fail with a long text. */
const PROBLEM_CHARS = 500

/** The file keeps one problem to a line. */
const oneLine = (text: string): string => text.replaceAll(/\s+/gu, ' ').slice(0, PROBLEM_CHARS)

export interface ProblemLog {
  add: (message: string) => void
  recent: () => string[]
}

/**
 * The last problems MyCal ran into, with their time, for a debug report. They are kept in `file`, so
 * a problem from before a restart or a crash is still in the report.
 */
// oxlint-disable-next-line mycal/clock-time -- `add` is not an effect: it writes at once, so no line is lost at a crash. A test passes its own `now`.
export function createProblemLog(file: string, limit = 50, now: () => Date = () => new Date()): ProblemLog {
  // Each is run at once with `runSync`, so the lines keep their order and none is lost at a crash.
  const onDisk = <A>(run: () => A): Effect.Effect<A, StoreFailed> =>
    Effect.try({ try: run, catch: (error) => new StoreFailed({ file, message: errorMessage(error) }) })
  // Loaded lazily on first add/recent so cold start skips a synchronous disk read when nothing failed.
  let lines: string[] | undefined
  const ensureLoaded = (): string[] => {
    if (lines !== undefined) return lines
    // oxlint-disable-next-line eslint/no-restricted-properties -- Plain file work, run at once so the lines keep their order.
    lines = Effect.runSync(
      onDisk(() => readFileSync(file, 'utf8').split('\n').filter(Boolean).slice(-limit)).pipe(
        // No problems kept yet.
        // oxlint-disable-next-line mycal/logged-ignore -- A log line here would come back to this file.
        Effect.orElseSucceed((): string[] => []),
      ),
    )
    return lines
  }
  let last = ''
  return {
    add(text) {
      const message = oneLine(withoutAddresses(text))
      // A sync that keeps failing would fill the log with one line.
      if (message === last) return
      last = message
      const updated = [...ensureLoaded(), `${now().toISOString()} ${message}`].slice(-limit)
      lines = updated
      // oxlint-disable-next-line eslint/no-restricted-properties -- As above: no line is lost at a crash.
      Effect.runSync(
        onDisk(() => {
          writeFileSync(file, `${updated.join('\n')}\n`, { mode: 0o600 })
        }).pipe(
          // The report still has them until MyCal quits.
          // oxlint-disable-next-line mycal/logged-ignore -- A log line here would come back to this file.
          Effect.ignore,
        ),
      )
    },
    recent: () => [...ensureLoaded()],
  }
}

/**
 * The text of "Copy Debug Info": facts about this MyCal and the problems it ran into. It holds no
 * event, no calendar name and no address, so a tester can paste it into an issue as it is.
 */
export function debugReport(facts: Record<string, string | number | boolean>, problems: string[]): string {
  return [
    ...Object.entries(facts).map(([name, value]) => `${name}: ${String(value)}`),
    '',
    problems.length === 0 ? 'Recent problems: none' : 'Recent problems:',
    ...problems.map((line) => `  ${line}`),
  ].join('\n')
}
