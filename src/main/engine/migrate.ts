import { Clock, Effect } from 'effect'

import type { StoreFailed } from '../../shared/errors'
import { isFeedSource, isMacSource } from '../../shared/sources'
import type { BlockLink, LinkStore } from '../blocks'
import type { ProblemLog } from '../debug-info'
import type { BlockIO } from './io'
import { TagSchema, type BlockStore } from './store'
import { hashOf, readTag, sameTagBinding, tagOf, UNREAD, type BlockTag } from './tag'

/**
 * Where a link being tagged keeps the tag it is to get, saved before the write, so a restart knows that a
 * tag it finds is its own.
 */
const linkName = (link: BlockLink): string => `link:${link.target.sourceId}\n${link.target.id}`

/** Links the old code keeps: a calendar on this Mac at either end, or an original from an iCal link. */
export const isOldLink = (link: BlockLink): boolean =>
  isMacSource(link.source.sourceId) || isMacSource(link.target.sourceId) || isFeedSource(link.source.sourceId)

interface MigrateDeps {
  io: BlockIO
  store: BlockStore
  links: LinkStore
  problems: Pick<ProblemLog, 'add'>
  /** Links with an answer that leaves them as they are, so they are not read again until MyCal starts again. */
  settled: Set<string>
}

/**
 * Tags the block of each link in `blocks.json` and retires the link, one link at a time, so a restart
 * goes on where it stopped. A link whose block or original gives no answer now waits for the next pass.
 * A link whose original cannot be identified, or whose block carries another tag, stays as it is: shown
 * as a block, removable, never followed.
 */
export const migrateLinks = ({
  io,
  store,
  links,
  problems,
  settled,
}: MigrateDeps): Effect.Effect<void, StoreFailed> => {
  /** Ends one link, and only that one: an event can have several. */
  const retire = (link: BlockLink, tag?: BlockTag): Effect.Effect<void, StoreFailed> =>
    Effect.gen(function* () {
      const due = yield* Clock.currentTimeMillis
      if (tag !== undefined) yield* store.seen.put(link.target, { tag, status: 'managed', due, failures: 0 })
      yield* links.retire(link)
      yield* store.records.drop(linkName(link))
    })

  const leave = (link: BlockLink, why: string): Effect.Effect<void> =>
    Effect.sync(() => {
      settled.add(linkName(link))
      problems.add(`Blocks: an old block stays as it was: ${why}`)
    })

  const migrateOne = (link: BlockLink): Effect.Effect<void, StoreFailed> =>
    Effect.gen(function* () {
      const facts = yield* io.readBlock(link.target)
      if (facts.kind === 'missing') return yield* retire(link)
      // No answer to judge, such as an account not signed in yet: the next pass asks again.
      if (facts.kind === 'unknown') return
      if (!facts.ordinary) return yield* leave(link, facts.why ?? 'not a plain event')
      const found = readTag(facts.stored)
      const expected = yield* store.records.get(linkName(link), TagSchema)
      if (found.kind === 'tag' && expected !== null && sameTagBinding(found.tag, expected)) {
        // Its own tag, from a write whose answer was lost.
        return yield* retire(link, found.tag)
      }
      if (found.kind !== 'none') return yield* leave(link, 'it carries another tag')
      const original = yield* io.readOriginal(link.source)
      if (original.kind === 'unknown') return
      if (original.kind === 'missing' || original.uid === undefined) {
        return yield* leave(link, 'its event could not be identified')
      }
      const binding = {
        ...link.source,
        uidh: hashOf('uid', original.uid),
        slot: original.slot,
        series: original.series,
        mode: link.mode,
      }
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
