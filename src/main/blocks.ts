import { Effect, Schema } from 'effect'

import type { StoreFailed } from '../shared/errors'
import { BlockModeSchema, EventKeySchema, type BlockRef, type CalendarEvent, type EventKey } from '../shared/types'
import { keyText } from './engine/record'
import { makeJsonFile } from './json-file'
import { makeValueCache } from './value-cache'

const BlockLinkSchema = Schema.Struct({ source: EventKeySchema, target: EventKeySchema, mode: BlockModeSchema })
export type BlockLink = typeof BlockLinkSchema.Type

export const sameKey = (a: EventKey, b: EventKey): boolean => a.sourceId === b.sourceId && a.id === b.id

/** Marks blocks as read-only (they move with their original) and lists each original's blocks. */
export function annotateBlocks(events: CalendarEvent[], links: BlockLink[]): CalendarEvent[] {
  if (links.length === 0) return events
  // The first link to a block counts, as the links of `blocks.json` come before the tags.
  const byTarget = new Map(links.toReversed().map((link) => [keyText(link.target), link]))
  const bySource = Map.groupBy([...byTarget.values()], (link) => keyText(link.source))
  return events.map((event) => {
    const key = keyText(event)
    const asTarget = byTarget.get(key)
    const sources = bySource.get(key)
    if (!asTarget && !sources) return event
    const asSource = (sources ?? []).map((l): BlockRef => ({ ...l.target, mode: l.mode }))
    return {
      ...event,
      ...(asTarget ? { blockOf: asTarget.source, editable: false } : {}),
      ...(asSource.length > 0 ? { blocks: asSource } : {}),
    }
  })
}

/**
 * Block links live in one JSON file next to the accounts. Automatic sync will also tag the
 * events themselves; until then this file is how MyCal knows which events are blocks.
 */
export interface LinkStore {
  list: () => Effect.Effect<BlockLink[], StoreFailed>
  add: (link: BlockLink) => Effect.Effect<void, StoreFailed>
  forSource: (source: EventKey) => Effect.Effect<BlockLink[], StoreFailed>
  /** Drops every link that has this event as original or as block, except the links to the blocks in `keep`. */
  removeEvent: (key: EventKey, keep?: EventKey[]) => Effect.Effect<void, StoreFailed>
  /** Drops this one link, once its block carries a tag. */
  retire: (link: BlockLink) => Effect.Effect<void, StoreFailed>
  /** Drops the links to and from the calendars of an account that was removed. */
  removeAccount: (accountId: string) => Effect.Effect<void, StoreFailed>
  /** After the original moved to another calendar, its blocks stay linked to it. */
  renameSource: (from: EventKey, to: EventKey) => Effect.Effect<void, StoreFailed>
  /** Mac event IDs include the start time, so a moved block gets a new ID. Applied in one write. */
  renameTargets: (renames: { from: EventKey; to: EventKey }[]) => Effect.Effect<void, StoreFailed>
}

export function createLinkStore(file: string): LinkStore {
  const onDisk = makeJsonFile(file, Schema.mutable(Schema.Array(BlockLinkSchema)), [])
  // Kept in memory after the first read so `asShown` never re-reads `blocks.json` on every view load.
  const cache = makeValueCache(onDisk.read)

  const update = (change: (current: BlockLink[]) => BlockLink[]): Effect.Effect<void, StoreFailed> =>
    Effect.suspend(() => {
      let next: BlockLink[] | undefined
      return onDisk
        .update((current) => {
          next = change(current)
          return next
        })
        .pipe(Effect.tap(() => (next === undefined ? cache.invalidate : cache.set(next))))
    })

  return {
    list: () => cache.get,
    add: (link) => update((links) => [...links, link]),
    forSource: (source) => cache.get.pipe(Effect.map((links) => links.filter((l) => sameKey(l.source, source)))),
    removeEvent: (key, keep = []) => {
      const kept = (l: BlockLink): boolean => keep.some((target) => sameKey(l.target, target))
      return update((links) => links.filter((l) => kept(l) || (!sameKey(l.source, key) && !sameKey(l.target, key))))
    },
    retire: (link) =>
      update((links) => links.filter((l) => !(sameKey(l.source, link.source) && sameKey(l.target, link.target)))),
    removeAccount: (accountId) => {
      const of = (key: EventKey): boolean => key.sourceId.startsWith(`${accountId}/`)
      return update((links) => links.filter((l) => !of(l.source) && !of(l.target)))
    },
    renameSource: (from, to) =>
      update((links) => links.map((l) => (sameKey(l.source, from) ? { ...l, source: to } : l))),
    renameTargets: (renames) =>
      renames.length === 0
        ? Effect.void
        : update((links) =>
            links.map((l) => {
              const rename = renames.find(({ from }) => sameKey(l.target, from))
              return rename ? { ...l, target: rename.to } : l
            }),
          ),
  }
}
