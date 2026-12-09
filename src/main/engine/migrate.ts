import { Clock, Effect } from 'effect'

import type { StoreFailed } from '../../shared/errors'
import { isFeedSource, isMacSource } from '../../shared/sources'
import { sameKey, type BlockLink, type LinkStore } from '../blocks'
import type { BlockIO } from './io'
import { keyText } from './record'
import type { BlockStore } from './store'
import { bindingOf, namesEvent, readTag, sameTagBinding, TagSchema, tagOf, UNREAD, type BlockTag } from './tag'

/**
 * Where a link being tagged keeps the tag it is to get, saved before the write, so a restart knows that a
 * tag it finds is its own.
 */
const linkName = (link: BlockLink): string => `link:${keyText(link.target)}`

/** The calendars whose blocks the engine follows: those of Google and iCloud accounts. */
export const isFollowedSource = (sourceId: string): boolean => !isMacSource(sourceId) && !isFeedSource(sourceId)

/** Links the old code keeps: a calendar on this Mac at either end, or an original from an iCal link. */
export const isOldLink = (link: { source: { sourceId: string }; target: { sourceId: string } }): boolean =>
  !isFollowedSource(link.source.sourceId) || !isFollowedSource(link.target.sourceId)

interface MigrateDeps {
  io: BlockIO
  store: BlockStore
  links: LinkStore
  /** Links with an answer that leaves them as they are, so they are not read again until MyCal starts again. */
  settled: Set<string>
}

const matchesLink = (tag: BlockTag, expected: BlockTag | null, link: BlockLink): boolean =>
  expected === null ? namesEvent(tag, link.source) && tag.mode === link.mode : sameTagBinding(tag, expected)

/**
 * Tags the block of each link in `blocks.json` and retires the link, one link at a time, so a restart
 * goes on where it stopped. A link whose block or original gives no answer now waits for the next pass.
 * A link whose original cannot be identified, or whose block carries another tag, stays as it is: shown
 * as a block, removable, never followed.
 */
export const migrateLinks = ({ io, store, links, settled }: MigrateDeps): Effect.Effect<void, StoreFailed> => {
  /** Ends one link, and only that one: an event can have several. */
  const retire = Effect.fn('migrate.retire')(function* (
    link: BlockLink,
    tag?: BlockTag,
  ): Effect.fn.Return<void, StoreFailed> {
    const due = yield* Clock.currentTimeMillis
    if (tag !== undefined) yield* store.seen.put(link.target, { tag, status: 'managed', due, failures: 0 })
    yield* links.retire(link)
    yield* store.records.drop(linkName(link))
  })

  const leave = (link: BlockLink, why: string): Effect.Effect<void, StoreFailed> =>
    store.records.drop(linkName(link)).pipe(
      Effect.andThen(
        Effect.suspend(() => {
          settled.add(linkName(link))
          return Effect.logWarning(`Blocks: an old block stays as it was: ${why}`)
        }),
      ),
    )

  const migrateOne = Effect.fn('migrate.migrateOne')(function* (link: BlockLink): Effect.fn.Return<void, StoreFailed> {
    if (sameKey(link.source, link.target)) return yield* leave(link, 'it points at itself')
    const facts = yield* io.readBlock(link.target)
    if (facts.kind === 'missing') return yield* retire(link)
    // No answer to judge, such as an account not signed in yet: the next pass asks again.
    if (facts.kind === 'unknown') return
    if (!facts.ordinary) return yield* leave(link, facts.why ?? 'not a plain event')
    const found = readTag(facts.stored)
    const expected = yield* store.records.get(linkName(link), TagSchema)
    if (found.kind === 'tag' && matchesLink(found.tag, expected, link)) {
      // Either our own tag from a lost write answer, or already migrated on another Mac for this same link.
      return yield* retire(link, found.tag)
    }
    if (found.kind !== 'none') return yield* leave(link, 'it carries another tag')
    const original = yield* io.readOriginal(link.source)
    if (original.kind === 'unknown') return
    if (original.kind === 'missing' || original.uid === undefined) {
      return yield* leave(link, 'its event could not be identified')
    }
    if (original.kind === 'found' && original.tagged) return yield* leave(link, 'its original is itself a block')
    const binding = bindingOf(link.source, original.uid, original, link.mode)
    // A cancelled original gets a tag too: the next check deletes the block, through the guard.
    const tag = tagOf(binding, original.kind === 'found' ? original.version : UNREAD)
    yield* store.records.put(linkName(link), TagSchema, tag)
    yield* io.write(link.target, { kind: 'update', fields: facts.fields, tag }, facts.etag)
    const back = yield* io.readBlock(link.target)
    const landed = back.kind === 'found' ? readTag(back.stored) : null
    if (landed?.kind === 'tag' && sameTagBinding(landed.tag, tag)) yield* retire(link, landed.tag)
  })

  return links.list().pipe(
    Effect.flatMap((all) =>
      Effect.forEach(
        all.filter((link) => !isOldLink(link) && !settled.has(linkName(link))),
        migrateOne,
        { discard: true },
      ),
    ),
  )
}
