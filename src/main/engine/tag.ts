// oxlint-disable-next-line eslint/no-restricted-imports -- This file is the one place for a fingerprint: `digest`.
import { createHash } from 'node:crypto'

import { Schema } from 'effect'

import { BlockModeSchema, type BlockMode, type EventKey } from '../../shared/types'

/**
 * A hash that keeps an address or a UID off a shared calendar. Someone who guesses the text can still
 * test the guess.
 */
export const hashOf = (kind: 'cal' | 'uid', text: string): string => digest(`mycal-v1\n${kind}\n${text}`)

/** A short fingerprint of a text, for telling whether two texts are the same. */
export const digest = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex').slice(0, 32)

// A calendar's hash is asked for with each tag that is read; the calendars are few.
const calHashes = new Map<string, string>()
export const calOf = (sourceId: string): string => {
  const known = calHashes.get(sourceId)
  if (known !== undefined) return known
  const hash = hashOf('cal', sourceId)
  calHashes.set(sourceId, hash)
  return hash
}

/** What a block was made from: the original occurrence, and how much of it the block shows. */
export interface Binding {
  /** The original's calendar, as a source ID. */
  sourceId: string
  id: string
  /** `hashOf('uid', …)` of the original's UID. */
  uidh: string
  /** The occurrence's original start, which stays when it moves. Empty for a single event. */
  slot: string
  /** The series' ID. Empty for a single event. */
  series: string
  mode: BlockMode
}

/** The tag on a block. `cal` is the hash of the original's source ID; `src` the original's version it was written from. */
export const TagSchema = Schema.Struct({
  cal: Schema.String,
  id: Schema.String,
  uidh: Schema.String,
  slot: Schema.String,
  series: Schema.String,
  mode: BlockModeSchema,
  src: Schema.String,
})
export type BlockTag = typeof TagSchema.Type

/** `src` for a tag whose original has not been read yet: the next check verifies before it writes. */
export const UNREAD = 'none'

/** The binding a block gets from a read of its original. */
export const bindingOf = (
  { sourceId, id }: EventKey,
  uid: string,
  { slot, series }: { slot: string; series: string },
  mode: BlockMode,
): Binding => ({ sourceId, id, uidh: hashOf('uid', uid), slot, series, mode })

export const tagOf = (binding: Binding, src: string): BlockTag => ({
  cal: calOf(binding.sourceId),
  id: binding.id,
  uidh: binding.uidh,
  slot: binding.slot,
  series: binding.series,
  mode: binding.mode,
  src,
})

/** What a tag binds its block to, as one text. The version it was written from is not part of it. */
export const bindingText = ({ cal, id, uidh, slot, series, mode }: BlockTag): string =>
  [cal, id, uidh, slot, series, mode].join('\n')

export const sameTagBinding = (a: BlockTag, b: BlockTag): boolean => bindingText(a) === bindingText(b)

/** Whether the tag names this event as its original. */
export const namesEvent = (tag: BlockTag, key: EventKey): boolean =>
  tag.cal === calOf(key.sourceId) && tag.id === key.id

const FIELDS = ['v', 'kind', 'cal', 'id', 'uidh', 'slot', 'series', 'mode', 'src'] as const
type Field = (typeof FIELDS)[number]

/** A tag as stored, by field: what `CalendarEvent.tag` holds. */
export type StoredTag = Record<string, string>

const MAX_TEXT = 1024
const HASH = /^[0-9a-f]{32}$/u
// Control characters would let a value break out of an iCalendar line.
// eslint-disable-next-line no-control-regex
const plain = (text: string): boolean => text.length <= MAX_TEXT && !/[\u0000-\u001F\u007F]/u.test(text)

export const storedTag = (tag: BlockTag): StoredTag => ({ v: '1', kind: 'block', ...tag })

/**
 * What the stored fields say. `none`: no MyCal tag. `other`: a MyCal tag this MyCal cannot use (another
 * version or kind, or a broken value); such an event is never written. `tag`: a valid tag.
 */
export type ReadTag = { kind: 'none' } | { kind: 'other' } | { kind: 'tag'; tag: BlockTag }

const isMode = Schema.is(BlockModeSchema)

export function readTag(stored?: StoredTag): ReadTag {
  const get = (field: Field): string | undefined => stored?.[field]
  if (FIELDS.every((field) => get(field) === undefined)) return { kind: 'none' }
  const [v, kind, cal = '', id = '', uidh = '', slot, series, mode, src = ''] = FIELDS.map(get)
  const text = (value: string | undefined): value is string => value !== undefined && plain(value)
  const valid =
    v === '1' &&
    kind === 'block' &&
    HASH.test(cal) &&
    id !== '' &&
    plain(id) &&
    HASH.test(uidh) &&
    text(slot) &&
    text(series) &&
    isMode(mode) &&
    src !== '' &&
    plain(src)
  return valid ? { kind: 'tag', tag: { cal, id, uidh, slot, series, mode, src } } : { kind: 'other' }
}

/** Google keeps the tag in the event's private extended properties, under these keys. */
const GOOGLE_PREFIX = 'mycal-'

export function fromGoogle(properties: Record<string, string> | undefined): StoredTag | undefined {
  const found = Object.entries(properties ?? {}).filter(([key]) => key.startsWith(GOOGLE_PREFIX))
  return found.length === 0
    ? undefined
    : Object.fromEntries(found.map(([key, value]) => [key.slice(GOOGLE_PREFIX.length), value]))
}

export const toGoogle = (tag: BlockTag): Record<string, string> =>
  Object.fromEntries(Object.entries(storedTag(tag)).map(([field, value]) => [GOOGLE_PREFIX + field, value]))

/** The private properties that take a tag off a Google event: each set to null. */
export const googleUntag = (): Record<string, null> =>
  Object.fromEntries(FIELDS.map((field) => [GOOGLE_PREFIX + field, null]))

/** iCloud keeps the tag as properties of the VEVENT, next to `X-MYCAL-BLOCK:1`. */
const ICLOUD_PREFIX = 'x-mycal-'
export const ICLOUD_TAG_PROPERTIES = FIELDS.map((field) => ICLOUD_PREFIX + field)

export function fromICloud(property: (name: string) => string | undefined): StoredTag | undefined {
  const found = FIELDS.flatMap((field) => {
    const value = property(ICLOUD_PREFIX + field)
    return value === undefined ? [] : [[field, value] as const]
  })
  return found.length === 0 ? undefined : Object.fromEntries(found)
}

export const toICloud = (tag: BlockTag): [string, string][] =>
  Object.entries(storedTag(tag)).map(([field, value]) => [ICLOUD_PREFIX + field, value])

const calIndices = new WeakMap<ReadonlySet<string>, { size: number; byHash: Map<string, string> }>()

function indexFor(sourceIds: ReadonlySet<string>): Map<string, string> {
  const cached = calIndices.get(sourceIds)
  if (cached !== undefined && cached.size === sourceIds.size) return cached.byHash
  const byHash = new Map<string, string>()
  for (const sourceId of sourceIds) byHash.set(calOf(sourceId), sourceId)
  calIndices.set(sourceIds, { size: sourceIds.size, byHash })
  return byHash
}

/** The source ID whose hash is the tag's `cal`, among those this Mac knows. */
export function resolveCal(tag: BlockTag, sourceIds: Iterable<string>): string | undefined {
  if (sourceIds instanceof Set) return indexFor(sourceIds).get(tag.cal)
  for (const sourceId of sourceIds) {
    if (calOf(sourceId) === tag.cal) return sourceId
  }
  return undefined
}
