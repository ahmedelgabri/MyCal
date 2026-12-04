import { hasText } from '../../shared/text'
import type { CalendarEvent, EventFields, EventKey, InviteResponse } from '../../shared/types'
import { hashOf, namesEvent, readTag, type BlockTag, type StoredTag } from './tag'

/** The first reason that applies, for what makes a block not a plain event. */
export const firstReason = (checks: [boolean, string][]): string | undefined => checks.find(([applies]) => applies)?.[1]

/** What an event shows, as the engine compares a block with what it should show. */
export const shownFields = (event: CalendarEvent): EventFields => ({
  title: event.title,
  start: event.start,
  end: event.end,
  allDay: event.allDay,
  busy: event.busy,
  ...(hasText(event.location) ? { location: event.location } : {}),
  ...(hasText(event.description) ? { description: event.description } : {}),
})

/**
 * What a provider answered about a block, before MyCal judges it. The adapter says `missing` only for an
 * answer that means "deleted" on a calendar the account can still read; anything it is unsure of is
 * `unknown`. `ordinary`: a single event without guests, organized by the account, of the default type,
 * on a calendar MyCal may write; `why` says what it is not.
 */
export type BlockFacts =
  | { kind: 'found'; etag: string; stored?: StoredTag; ordinary: boolean; why?: string; fields: EventFields }
  | { kind: 'missing' }
  | Unknown

/**
 * No answer to judge. `transient`: the account could not be asked now (offline, throttled); the block is
 * asked again soon, and the failure does not count toward the sync line.
 */
export interface Unknown {
  kind: 'unknown'
  reason: string
  transient?: boolean
}

export type BlockRead =
  | { kind: 'managed'; tag: BlockTag; fields: EventFields; etag: string }
  | { kind: 'unmanaged'; reason: string; etag: string }
  | { kind: 'gone' }
  | Unknown

/** The tag an event carries, when MyCal can use it: or why it cannot. */
export function tagOn(key: EventKey, stored: StoredTag | undefined): { tag: BlockTag } | { reason: string } {
  const read = readTag(stored)
  if (read.kind === 'none') return { reason: 'no MyCal tag' }
  if (read.kind === 'other') return { reason: 'a MyCal tag this version cannot use' }
  return namesEvent(read.tag, key) ? { reason: 'the tag names the block itself' } : { tag: read.tag }
}

export function classifyBlock(key: EventKey, facts: BlockFacts): BlockRead {
  if (facts.kind !== 'found') return facts.kind === 'missing' ? { kind: 'gone' } : facts
  const { etag } = facts
  if (!facts.ordinary) return { kind: 'unmanaged', reason: facts.why ?? 'not a plain event', etag }
  const found = tagOn(key, facts.stored)
  return 'tag' in found
    ? { kind: 'managed', tag: found.tag, fields: facts.fields, etag }
    : { kind: 'unmanaged', reason: found.reason, etag }
}

/**
 * What a provider or a feed answered about an original occurrence. `cancelled`: the occurrence is there
 * as cancelled; the answer may lack the UID. `missing`: the exact event or resource the binding names is
 * deleted, on a calendar the account can still read; `slot` is the occurrence the answer names, `whole`
 * that the whole series or single event is gone. `selfAnswer` is the user's own answer for this
 * occurrence; a feed never has one. `tagged`: the event carries a MyCal tag of any version, or the old
 * iCloud block marker.
 */
export type OriginalFacts =
  | {
      kind: 'found'
      uid?: string
      slot: string
      series: string
      selfAnswer?: InviteResponse
      tagged: boolean
      fields: EventFields
      version: string
    }
  | { kind: 'cancelled'; uid?: string; slot: string; series: string }
  | { kind: 'missing'; slot?: string; whole?: boolean }
  | Unknown

export type OriginalRead = { observedAt: number } & (
  | { kind: 'live'; fields: EventFields; version: string }
  | { kind: 'declined' }
  | { kind: 'tagged' }
  | { kind: 'cancelled' }
  | Unknown
)

type Identity = Pick<BlockTag, 'uidh' | 'slot' | 'series'>

/** Judges an original against the identity the block was made from. Anything that does not match is unknown. */
export function classifyOriginal(identity: Identity, facts: OriginalFacts, observedAt: number): OriginalRead {
  const unknown = (reason: string): OriginalRead => ({ kind: 'unknown', reason, observedAt })
  if (facts.kind === 'unknown') return { ...facts, observedAt }
  if (facts.kind === 'missing') {
    return facts.whole === true || identity.slot === '' || facts.slot === identity.slot
      ? { kind: 'cancelled', observedAt }
      : unknown('the deleted occurrence is not the one the block was made from')
  }
  if (facts.slot !== identity.slot || facts.series !== identity.series) return unknown('another occurrence or series')
  // A cancelled occurrence may come back without its UID; its key and its slot still name it.
  const sameEvent = facts.uid === undefined ? facts.kind === 'cancelled' : hashOf('uid', facts.uid) === identity.uidh
  if (!sameEvent) return unknown('another event with that ID')
  if (facts.kind === 'cancelled') return { kind: 'cancelled', observedAt }
  if (facts.tagged) return { kind: 'tagged', observedAt }
  if (facts.selfAnswer === 'declined') return { kind: 'declined', observedAt }
  return { kind: 'live', fields: facts.fields, version: facts.version, observedAt }
}
