import { createHash } from 'node:crypto'

import type { BlockMode } from '../../shared/types'

/**
 * A hash that keeps an address or a UID off a shared calendar. Someone who guesses the text can still
 * test the guess.
 */
export const hashOf = (kind: 'cal' | 'uid', text: string): string =>
  createHash('sha256').update(`mycal-v1\n${kind}\n${text}`, 'utf8').digest('hex').slice(0, 32)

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
export interface BlockTag {
  cal: string
  id: string
  uidh: string
  slot: string
  series: string
  mode: BlockMode
  src: string
}

/** `src` for a tag whose original has not been read yet: the next check verifies before it writes. */
export const UNREAD = 'none'

export const tagOf = (binding: Binding, src: string): BlockTag => ({
  cal: hashOf('cal', binding.sourceId),
  id: binding.id,
  uidh: binding.uidh,
  slot: binding.slot,
  series: binding.series,
  mode: binding.mode,
  src,
})

/** Whether the tag names exactly this binding. The version it was written from does not count. */
export const bindsTo = (tag: BlockTag, binding: Binding): boolean =>
  tag.cal === hashOf('cal', binding.sourceId) &&
  tag.id === binding.id &&
  tag.uidh === binding.uidh &&
  tag.slot === binding.slot &&
  tag.series === binding.series &&
  tag.mode === binding.mode

export const sameTagBinding = (a: BlockTag, b: BlockTag): boolean =>
  a.cal === b.cal &&
  a.id === b.id &&
  a.uidh === b.uidh &&
  a.slot === b.slot &&
  a.series === b.series &&
  a.mode === b.mode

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
    (mode === 'busy' || mode === 'details') &&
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

/** The source ID whose hash is the tag's `cal`, among those this Mac knows. */
export const resolveCal = (tag: BlockTag, sourceIds: Iterable<string>): string | undefined =>
  [...sourceIds].find((sourceId) => hashOf('cal', sourceId) === tag.cal)
