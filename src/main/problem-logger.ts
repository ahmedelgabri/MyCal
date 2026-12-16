import { Context, Logger, LogLevel, type Layer } from 'effect'

import type { ProblemLog } from './debug-info'

/** Kept in its own module so `index.ts` can log startup problems without pulling in `services.ts` or `Schema`. */
export class Problems extends Context.Service<Problems, ProblemLog>()('mycal/Problems') {}

/**
 * Writes each warning and error an effect logs to problems.log, and nothing else: `Effect.logWarning` is
 * how the main process notes a problem for the debug report.
 */
export const logProblems: Layer.Layer<never, never, Problems> = Logger.layer([
  Problems.useSync((problems) =>
    Logger.make(({ logLevel, message }) => {
      if (!LogLevel.isGreaterThanOrEqualTo(logLevel, 'Warn')) return
      problems.add((Array.isArray(message) ? message : [message]).map(String).join(' '))
    }),
  ),
])
