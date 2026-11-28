import { Effect } from 'effect'

import { ApiError } from '../../shared/errors'
import type { EventFields, EventKey } from '../../shared/types'
import { errorMessage } from '../settle'
import type { BlockFacts, OriginalFacts } from './reads'
import type { BlockTag } from './tag'

/** A change the engine makes to a block. `untag` takes MyCal's tag off and leaves a plain event. */
export type BlockWrite = { kind: 'update'; fields: EventFields; tag: BlockTag } | { kind: 'delete' } | { kind: 'untag' }

/**
 * A write's answer, judged as a read is. `done`: applied, with the block's new version when it has one.
 * `missing`: the block is not there (read it again before believing it). `conflict`: it changed since
 * it was read, or a create found the name taken; plan again from new reads. `unclear`: no answer, or a
 * server error; read back before doing anything else. `later`: nothing was applied, try again later.
 */
export type WriteAnswer =
  | { kind: 'done'; etag?: string }
  | { kind: 'missing' }
  | { kind: 'conflict' }
  | { kind: 'unclear'; reason: string }
  | { kind: 'later'; reason: string }
  | { kind: 'refused'; reason: string }

/** What the engine asks the calendars, whichever provider or feed holds them. None of these fail. */
export interface BlockIO {
  readBlock: (key: EventKey) => Effect.Effect<BlockFacts>
  /**
   * The original occurrence. `slot` is the occurrence the block was made from; without it (when a block
   * is made), the ID alone says which occurrence.
   */
  readOriginal: (key: EventKey, slot?: string) => Effect.Effect<OriginalFacts>
  write: (key: EventKey, write: BlockWrite, etag: string) => Effect.Effect<WriteAnswer>
  /** Makes a block under an ID chosen from `uid`; never overwrites an event that has that ID. */
  create: (sourceId: string, uid: string, fields: EventFields, tag: BlockTag) => Effect.Effect<WriteAnswer>
  /** The ID a block made from `uid` gets on that calendar. */
  blockId: (sourceId: string, uid: string) => string
  /** The calendars this Mac knows, to find which one a tag's `cal` hash names. */
  sourceIds: () => Effect.Effect<string[]>
}

/** How a refused or failed request reads to the engine. */
export function answerOf(error: unknown): WriteAnswer {
  if (!(error instanceof ApiError)) {
    const tag = (error as { _tag?: unknown } | null)?._tag
    const reason = errorMessage(error)
    // The request may have gone out before the connection dropped, or its answer could not be read.
    if (tag === 'Offline' || tag === 'BadAnswer') return { kind: 'unclear', reason }
    // Nothing was sent: no account, no sign-in, no store.
    if (tag === 'NotSupported' || tag === 'InvalidInput') return { kind: 'refused', reason }
    return { kind: 'later', reason }
  }
  if (error.status === 404 || error.status === 410) return { kind: 'missing' }
  if (error.status === 409 || error.status === 412) return { kind: 'conflict' }
  if (error.status === 429) return { kind: 'later', reason: error.message }
  if (error.status === 0 || error.status === 408 || error.status >= 500)
    return { kind: 'unclear', reason: error.message }
  return { kind: 'refused', reason: error.message }
}
