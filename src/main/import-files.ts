import { readFile, stat } from 'node:fs/promises'
import path from 'node:path'

import { Effect } from 'effect'

import { ImportFailed } from '../shared/errors'
import type { ImportFile } from '../shared/types'
import { handOver } from './hand-over'
import { errorMessage } from './settle'

/** Far more than a calendar of many years; a larger file is something else with this ending. */
const MAX_BYTES = 20 * 1024 * 1024

/** A file opened from Finder. */
export const openedFile = handOver<string>()

/** The events of an .ics file's text, loading ical.js lazily only when an import runs. */
export const importOf = (name: string, text: string): Effect.Effect<ImportFile, ImportFailed> =>
  Effect.tryPromise(async () => import('./feeds/import')).pipe(
    Effect.orDie,
    Effect.flatMap(({ readImport }) =>
      Effect.try({
        try: (): ImportFile => ({ name, events: readImport(text) }),
        catch: (error) => new ImportFailed({ file: name, message: errorMessage(error) }),
      }),
    ),
  )

export const readImportFile = (file: string): Effect.Effect<ImportFile, ImportFailed> => {
  const name = path.basename(file)
  const read = <A>(run: () => Promise<A>): Effect.Effect<A, ImportFailed> =>
    Effect.tryPromise({ try: run, catch: (error) => new ImportFailed({ file: name, message: errorMessage(error) }) })
  return read(async () => stat(file)).pipe(
    Effect.filterOrFail(
      ({ size }) => size <= MAX_BYTES,
      () => new ImportFailed({ file: name, message: `${name} is too large to be a calendar.` }),
    ),
    Effect.andThen(read(async () => readFile(file, 'utf8'))),
    Effect.flatMap((text) => importOf(name, text)),
  )
}

/** The file opened from Finder, once; null when there is none. */
export const takeOpenedFile = Effect.suspend(() => {
  const file = openedFile.take()
  return file === undefined ? Effect.succeed(null) : readImportFile(file)
})
