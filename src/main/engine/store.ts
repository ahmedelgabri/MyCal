import { Effect, Option, Schema } from 'effect'
import type * as SqlClient from 'effect/sql/SqlClient'
import type { SqlError } from 'effect/sql/SqlError'

import type { StoreFailed } from '../../shared/errors'
import { BlockModeSchema, type EventKey } from '../../shared/types'

/** A block's tag, as `tag.ts` reads it. */
export const TagSchema = Schema.Struct({
  cal: Schema.String,
  id: Schema.String,
  uidh: Schema.String,
  slot: Schema.String,
  series: Schema.String,
  mode: BlockModeSchema,
  src: Schema.String,
})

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
 * the request goes, so a restart reads the block back before it counts anything. `exempt`: the user
 * deleted or declined the original in MyCal, so the delete does not count toward the limits.
 */
const DeleteSchema = Schema.Struct({
  state: Schema.Literals(['held', 'maybe-sent', 'confirmed']),
  tag: TagSchema,
  reason: Schema.Literals(['cancelled', 'declined']),
  at: Schema.Number,
  exempt: Schema.optional(Schema.Boolean),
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
  withPrefix: <A>(
    prefix: string,
    schema: Schema.Codec<A, unknown>,
  ) => Effect.Effect<{ name: string; value: A }[], StoreFailed>
  put: <A>(name: string, schema: Schema.Codec<A, unknown>, value: A) => Effect.Effect<void, StoreFailed>
  drop: (name: string) => Effect.Effect<void, StoreFailed>
}

export interface BlockStore {
  seen: KeyedRows<Seen>
  deletes: KeyedRows<DeleteState>
  records: NamedRows
  /** The blocks the stored events show: each event with a MyCal tag, as stored. */
  tagged: () => Effect.Effect<{ key: EventKey; tag: Record<string, string>; revision?: string }[], StoreFailed>
}

export const blockTables = (sql: SqlClient.SqlClient): Effect.Effect<void, unknown> =>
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

const named = (
  effect: Effect.Effect<ReadonlyArray<unknown>, SqlError>,
): Effect.Effect<ReadonlyArray<typeof NamedRow.Type>, SqlError> =>
  effect.pipe(Effect.flatMap(Schema.decodeUnknownEffect(Schema.Array(NamedRow))), Effect.orDie)

const likeText = (text: string): string => text.replaceAll(/[\\%_]/gu, String.raw`\$&`)

/** A row MyCal cannot read is left out and noted; the engine then treats that block as unknown. */
const decoded = <A>(what: string, schema: Schema.Codec<A, unknown>, data: string): Effect.Effect<A | null> => {
  const value = Schema.decodeUnknownOption(Schema.fromJsonString(schema))(data)
  return Option.isSome(value)
    ? Effect.succeed(value.value)
    : Effect.as(Effect.logWarning(`Store: kept ${what} that MyCal cannot read`), null)
}

export function blockStoreOn(
  sql: SqlClient.SqlClient,
  stored: <A>(effect: Effect.Effect<A, SqlError>) => Effect.Effect<A, StoreFailed>,
): BlockStore {
  const keyed = <A>(table: string, what: string, schema: Schema.Codec<A, unknown>): KeyedRows<A> => {
    const encode = Schema.encodeSync(Schema.fromJsonString(schema))
    const rows = (
      effect: Effect.Effect<ReadonlyArray<unknown>, SqlError>,
    ): Effect.Effect<{ key: EventKey; value: A }[], SqlError> =>
      effect.pipe(
        Effect.flatMap(Schema.decodeUnknownEffect(Schema.Array(DataRow))),
        Effect.orDie,
        Effect.flatMap(
          Effect.forEach(({ sourceId, id, data }) =>
            Effect.map(decoded(what, schema, data), (value) =>
              value === null ? [] : [{ key: { sourceId, id }, value }],
            ),
          ),
        ),
        Effect.map((found) => found.flat()),
      )
    return {
      get: ({ sourceId, id }) =>
        stored(
          rows(
            sql`SELECT source_id AS sourceId, id, data FROM ${sql(table)} WHERE source_id = ${sourceId} AND id = ${id}`,
          ).pipe(Effect.map((found) => found[0]?.value ?? null)),
        ),
      all: () => stored(rows(sql`SELECT source_id AS sourceId, id, data FROM ${sql(table)} ORDER BY rowid`)),
      put: ({ sourceId, id }, value) =>
        stored(sql`INSERT OR REPLACE INTO ${sql(table)} VALUES (${sourceId}, ${id}, ${encode(value)})`),
      drop: ({ sourceId, id }) => stored(sql`DELETE FROM ${sql(table)} WHERE source_id = ${sourceId} AND id = ${id}`),
    }
  }

  return {
    seen: keyed('block_seen', 'what MyCal saw of a block', SeenSchema),
    deletes: keyed('block_deletes', 'a delete of a block', DeleteSchema),
    records: {
      get: (name, schema) =>
        stored(
          named(sql`SELECT name, data FROM block_records WHERE name = ${name}`).pipe(
            Effect.flatMap(([row]) => (row === undefined ? Effect.succeed(null) : decoded(name, schema, row.data))),
          ),
        ),
      withPrefix: (prefix, schema) =>
        stored(
          named(
            sql`SELECT name, data FROM block_records WHERE name LIKE ${`${likeText(prefix)}%`} ESCAPE '\\' ORDER BY rowid`,
          ).pipe(
            Effect.flatMap(
              Effect.forEach(({ name, data }) =>
                Effect.map(decoded(name, schema, data), (value) => (value === null ? [] : [{ name, value }])),
              ),
            ),
            Effect.map((found) => found.flat()),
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
          Effect.flatMap(Schema.decodeUnknownEffect(Schema.Array(TaggedRow))),
          Effect.orDie,
          Effect.map((rows) =>
            rows.map(({ sourceId, id, tag, revision }) => ({
              key: { sourceId, id },
              tag,
              ...(revision === null ? {} : { revision }),
            })),
          ),
        ),
      ),
  }
}
