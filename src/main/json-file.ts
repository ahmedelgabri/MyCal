import fs from 'node:fs/promises'
import path from 'node:path'

import { Data, Effect, Option, Schema, Semaphore } from 'effect'

import { StoreFailed } from '../shared/errors'
import { errorMessage } from './settle'

const missing = (error: unknown): boolean => (error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT'

/** There is no file yet: the caller starts from nothing. */
class NoFile extends Data.TaggedError('NoFile') {}

const readJsonWith = <A>(
  file: string,
  decode: (input: unknown) => Effect.Effect<A, Schema.SchemaError>,
): Effect.Effect<Option.Option<A>, StoreFailed> =>
  Effect.tryPromise({
    try: async () => fs.readFile(file, 'utf8'),
    catch: (error) => (missing(error) ? new NoFile() : new StoreFailed({ file, message: errorMessage(error) })),
  }).pipe(
    Effect.flatMap((text) =>
      decode(text).pipe(Effect.mapError((error) => new StoreFailed({ file, message: errorMessage(error) }))),
    ),
    Effect.map(Option.some),
    Effect.catchTag('NoFile', () => Effect.succeedNone),
  )

/**
 * A JSON file as `schema` reads it, or none when there is no file. One MyCal cannot read, or of another
 * shape, is StoreFailed.
 */
export const readJson = <A>(file: string, schema: Schema.Decoder<A>): Effect.Effect<Option.Option<A>, StoreFailed> =>
  readJsonWith(file, Schema.decodeUnknownEffect(Schema.fromJsonString(schema)))

/** Writes `value` as JSON atomically, creating parent folders when needed. `mode` sets who may read it. */
export const writeJson = (file: string, value: unknown, mode?: number): Effect.Effect<void, StoreFailed> =>
  Effect.tryPromise({
    try: async () => {
      await fs.mkdir(path.dirname(file), { recursive: true })
      // Write then rename so a crash never leaves a half-written file.
      const tmp = `${file}.tmp`
      await fs.writeFile(tmp, JSON.stringify(value, null, 2), mode === undefined ? undefined : { mode })
      await fs.rename(tmp, file)
    },
    catch: (error) => new StoreFailed({ file, message: errorMessage(error) }),
  })

export interface JsonFile<T> {
  read: Effect.Effect<T, StoreFailed>
  /** Reads the file, changes it and writes it back. Changes run one after another, so none is lost. */
  update: (change: (current: T) => T) => Effect.Effect<void, StoreFailed>
}

/** A JSON file of `schema`'s shape, which `empty` stands in for until the first write. `mode` sets who may read it. */
export function makeJsonFile<T>(file: string, schema: Schema.Decoder<T>, empty: T, mode?: number): JsonFile<T> {
  // One change at a time: a change reads what the one before it wrote.
  const lock = Semaphore.makeUnsafe(1)
  const decode = Schema.decodeUnknownEffect(Schema.fromJsonString(schema))

  const read = readJsonWith(file, decode).pipe(Effect.map(Option.getOrElse(() => empty)))

  return {
    read,
    update: (change) => lock.withPermit(read.pipe(Effect.flatMap((current) => writeJson(file, change(current), mode)))),
  }
}
