import { readFile, stat } from 'node:fs/promises'
import path from 'node:path'

import { Effect } from 'effect'

import { ImportFailed } from '../shared/errors'
import type { ImportFile } from '../shared/types'
import { readImport } from './feeds/import'
import { errorMessage } from './settle'

/** Far more than a calendar of many years; a larger file is something else with this ending. */
const MAX_BYTES = 20 * 1024 * 1024

let waiting: string | undefined
let announce: (() => void) | undefined

/** A file opened from Finder. MyCal can still be starting then, so the file waits until the window takes it. */
export function fileOpened(file: string): void {
  waiting = file
  announce?.()
}

export function onFileOpened(listener: () => void): void {
  announce = listener
}

/** The events of an .ics file's text. */
export const importOf = (name: string, text: string): Effect.Effect<ImportFile, ImportFailed> =>
  Effect.try({
    try: (): ImportFile => ({ name, events: readImport(text) }),
    catch: (error) => new ImportFailed({ file: name, message: errorMessage(error) }),
  })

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
  const file = waiting
  waiting = undefined
  return file === undefined ? Effect.succeed(null) : readImportFile(file)
})
