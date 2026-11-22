import fs from 'node:fs/promises'
import path from 'node:path'

import { Effect, Semaphore } from 'effect'

import { StoreFailed } from '../shared/errors'
import { errorMessage } from './settle'

export interface JsonFile<T> {
  read: Effect.Effect<T, StoreFailed>
  /** Reads the file, changes it and writes it back. Changes run one after another, so none is lost. */
  update: (change: (current: T) => T) => Effect.Effect<void, StoreFailed>
}

/** A JSON file that `empty` stands in for until the first write. `mode` sets who may read it. */
export function makeJsonFile<T>(file: string, empty: T, mode?: number): JsonFile<T> {
  const failed = (error: unknown): StoreFailed => new StoreFailed({ file, message: errorMessage(error) })
  // One change at a time: a change reads what the one before it wrote.
  const lock = Semaphore.makeUnsafe(1)

  const read = Effect.tryPromise({
    try: async (): Promise<T> => {
      try {
        return JSON.parse(await fs.readFile(file, 'utf8')) as T
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return empty
        throw error
      }
    },
    catch: failed,
  })

  const write = (value: T): Effect.Effect<void, StoreFailed> =>
    Effect.tryPromise({
      try: async () => {
        await fs.mkdir(path.dirname(file), { recursive: true })
        // Write then rename so a crash never leaves a half-written file.
        const tmp = `${file}.tmp`
        await fs.writeFile(tmp, JSON.stringify(value, null, 2), mode === undefined ? undefined : { mode })
        await fs.rename(tmp, file)
      },
      catch: failed,
    })

  return {
    read,
    update: (change) => lock.withPermit(read.pipe(Effect.flatMap((current) => write(change(current))))),
  }
}
