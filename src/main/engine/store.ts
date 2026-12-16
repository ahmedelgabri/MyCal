import { Effect, Option, Schema } from 'effect'
import type * as SqlClient from 'effect/sql/SqlClient'
import type { SqlError } from 'effect/sql/SqlError'

import type { StoreFailed } from '../../shared/errors'
import type { EventKey } from '../../shared/types'
import { makeValueCache } from '../value-cache'
import { TagSchema } from './tag'

const known = {
  /** The stored tag last taken as a lead: the same one again does not replace what a fresh read found. */
  adopted: Schema.optional(Schema.String),
  /** The bindings the user chose to keep this block for ("Keep them"): never deleted for any of them again. */
  kept: Schema.optional(Schema.Array(Schema.String)),
}

/**
 * A block the engine checks: what this Mac last saw of it, and when to check it next.
 * `unmanaged-now`: its tag is gone or broken, or it has guests or became read-only; it may come back.
 */
const FollowedSchema = Schema.Struct({
  ...known,
  status: Schema.Literals(['managed', 'unmanaged-now']),
  tag: TagSchema,
  etag: Schema.optional(Schema.String),
  checkedAt: Schema.optional(Schema.Number),
  /** The stored copies of the block and its original at the last check: when they change, it is checked again. */
  prints: Schema.optional(Schema.String),
  due: Schema.Number,
  failures: Schema.Number,
})
export type Followed = typeof FollowedSchema.Type

/** A block the engine leaves alone. `removed`: confirmed gone. `detached`: untagged by "Keep them". */
const GoneSchema = Schema.Struct({
  ...known,
  status: Schema.Literals(['removed', 'detached']),
  /** The version its stored copy had then. A new one means it is back. */
  revision: Schema.optional(Schema.String),
})
export type Gone = typeof GoneSchema.Type

/**
 * The blocks MyCal knows, kept apart from the stored events, so a block or original out of the kept
 * range is checked too. A block is in one of two states, and each holds only what that state needs.
 */
const SeenSchema = Schema.Union([FollowedSchema, GoneSchema])
export type Seen = typeof SeenSchema.Type

/**
 * A delete the guard counts or holds. `held`: waits for the user's answer. `maybe-sent` is saved before
 * the request goes, so a restart reads the block back before it counts anything.
 */
const DeleteSchema = Schema.Struct({
  state: Schema.Literals(['held', 'maybe-sent', 'confirmed']),
  tag: TagSchema,
  reason: Schema.Literals(['cancelled', 'declined']),
  at: Schema.Number,
})
export type DeleteState = typeof DeleteSchema.Type

interface KeyedRows<A> {
  get: (key: EventKey) => Effect.Effect<A | null, StoreFailed>
  all: () => Effect.Effect<{ key: EventKey; value: A }[], StoreFailed>
  put: (key: EventKey, value: A) => Effect.Effect<void, StoreFailed>
  drop: (key: EventKey) => Effect.Effect<void, StoreFailed>
}

/** The engine's own records, by name: the links of `blocks.json` being tagged. */
interface NamedRows {
  get: <A>(name: string, schema: Schema.Codec<A, unknown>) => Effect.Effect<A | null, StoreFailed>
  put: <A>(name: string, schema: Schema.Codec<A, unknown>, value: A) => Effect.Effect<void, StoreFailed>
  drop: (name: string) => Effect.Effect<void, StoreFailed>
}

export interface BlockStore {
  seen: KeyedRows<Seen>
  deletes: KeyedRows<DeleteState>
  records: NamedRows
  /** The blocks the stored events show: each event with a MyCal tag, as stored. */
  tagged: () => Effect.Effect<{ key: EventKey; tag: Record<string, string>; revision?: string }[], StoreFailed>
  /** Clears cached rows for an account whose tables were pruned in SQLite. */
  invalidateCache: Effect.Effect<void>
}

export const blockTables = (sql: SqlClient.SqlClient): Effect.Effect<void, SqlError> =>
  Effect.all(
    ['block_seen', 'block_deletes'].map(
      (table) => sql`CREATE TABLE ${sql(table)} (
        source_id TEXT NOT NULL,
        id TEXT NOT NULL,
        data TEXT NOT NULL,
        PRIMARY KEY (source_id, id)
      ) STRICT`,
    ),
    { discard: true },
  ).pipe(Effect.andThen(sql`CREATE TABLE block_records (name TEXT PRIMARY KEY, data TEXT NOT NULL) STRICT`))

const DataRow = Schema.Struct({ sourceId: Schema.String, id: Schema.String, data: Schema.String })
const NamedRow = Schema.Struct({ name: Schema.String, data: Schema.String })
const TaggedRow = Schema.Struct({
  sourceId: Schema.String,
  id: Schema.String,
  tag: Schema.fromJsonString(Schema.Record(Schema.String, Schema.String)),
  revision: Schema.NullOr(Schema.String),
})

const decodeDataRows = Schema.decodeUnknownEffect(Schema.Array(DataRow))
const decodeNamedRows = Schema.decodeUnknownEffect(Schema.Array(NamedRow))
const decodeTaggedRow = Schema.decodeUnknownOption(TaggedRow)

const named = (
  effect: Effect.Effect<ReadonlyArray<unknown>, SqlError>,
): Effect.Effect<ReadonlyArray<typeof NamedRow.Type>, SqlError> =>
  effect.pipe(Effect.flatMap(decodeNamedRows), Effect.orDie)

/** A row MyCal cannot read is left out and noted; the engine then treats that block as unknown. */
const decodedWith = <A>(
  what: string,
  decode: (input: unknown) => Option.Option<A>,
  data: string,
): Effect.Effect<A | null> => {
  const value = decode(data)
  return Option.isSome(value)
    ? Effect.succeed(value.value)
    : Effect.as(Effect.logWarning(`Store: kept ${what} that MyCal cannot read`), null)
}

const cacheKey = ({ sourceId, id }: EventKey): string => `${sourceId}\0${id}`

export function blockStoreOn(
  sql: SqlClient.SqlClient,
  stored: <A>(effect: Effect.Effect<A, SqlError>) => Effect.Effect<A, StoreFailed>,
): BlockStore {
  const invalidators: Effect.Effect<void>[] = []
  const keyed = <A>(table: string, what: string, schema: Schema.Codec<A, unknown>): KeyedRows<A> => {
    const jsonSchema = Schema.fromJsonString(schema)
    const encode = Schema.encodeSync(jsonSchema)
    const decode = Schema.decodeUnknownOption(jsonSchema)
    const cache = makeValueCache(
      stored(
        sql`SELECT source_id AS sourceId, id, data FROM ${sql(table)} ORDER BY rowid`.pipe(
          Effect.flatMap(decodeDataRows),
          Effect.orDie,
          Effect.flatMap((rawRows) =>
            Effect.forEach(rawRows, ({ sourceId, id, data }) =>
              Effect.map(decodedWith(what, decode, data), (value) =>
                value === null ? null : { key: { sourceId, id }, value },
              ),
            ),
          ),
          Effect.map((entries) => {
            const map = new Map<string, { key: EventKey; value: A }>()
            for (const entry of entries) {
              if (entry !== null) map.set(cacheKey(entry.key), entry)
            }
            return map
          }),
        ),
      ),
    )
    invalidators.push(cache.invalidate)

    return {
      get: (key) => cache.get.pipe(Effect.map((map) => map.get(cacheKey(key))?.value ?? null)),
      all: () => cache.get.pipe(Effect.map((map) => [...map.values()])),
      put: (key, value) =>
        stored(sql`INSERT OR REPLACE INTO ${sql(table)} VALUES (${key.sourceId}, ${key.id}, ${encode(value)})`).pipe(
          Effect.tap(() => cache.update((map) => new Map([...map, [cacheKey(key), { key, value }]]))),
        ),
      drop: (key) =>
        stored(sql`DELETE FROM ${sql(table)} WHERE source_id = ${key.sourceId} AND id = ${key.id}`).pipe(
          Effect.tap(() =>
            cache.update((map) => {
              const next = new Map(map)
              next.delete(cacheKey(key))
              return next
            }),
          ),
        ),
    }
  }

  return {
    seen: keyed('block_seen', 'what MyCal saw of a block', SeenSchema),
    deletes: keyed('block_deletes', 'a delete of a block', DeleteSchema),
    records: {
      get: (name, schema) =>
        stored(
          named(sql`SELECT name, data FROM block_records WHERE name = ${name}`).pipe(
            Effect.flatMap(([row]) =>
              row === undefined
                ? Effect.succeed(null)
                : decodedWith(name, Schema.decodeUnknownOption(Schema.fromJsonString(schema)), row.data),
            ),
          ),
        ),
      put: (name, schema, value) =>
        stored(
          sql`INSERT OR REPLACE INTO block_records VALUES (${name}, ${Schema.encodeSync(Schema.fromJsonString(schema))(value)})`,
        ),
      drop: (name) => stored(sql`DELETE FROM block_records WHERE name = ${name}`),
    },
    tagged: () =>
      stored(
        sql`SELECT source_id AS sourceId, id, json_extract(data, '$.tag') AS tag,
              json_extract(data, '$.revision') AS revision FROM events
            WHERE json_extract(data, '$.tag') IS NOT NULL`.pipe(
          Effect.flatMap(
            Effect.forEach((raw) => {
              const row = decodeTaggedRow(raw)
              if (Option.isNone(row)) {
                return Effect.as(Effect.logWarning('Store: skipped a tagged event whose tag MyCal cannot read'), [])
              }
              const { sourceId, id, tag, revision } = row.value
              return Effect.succeed([
                {
                  key: { sourceId, id },
                  tag,
                  ...(revision === null ? {} : { revision }),
                },
              ])
            }),
          ),
          Effect.map((found) => found.flat()),
        ),
      ),
    invalidateCache: Effect.all(invalidators, { discard: true }),
  }
}
