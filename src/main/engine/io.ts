import { Effect } from 'effect'

import type { CalendarEvent, EventFields, EventKey } from '../../shared/types'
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

/** A block write's answer, with the block as the account has it after the write, for the stored events. */
export interface Written {
  answer: WriteAnswer
  fresh?: CalendarEvent
}

/** What the engine asks the calendars, whichever provider or feed holds them. None of these fail. */
export interface BlockIO {
  readBlock: (key: EventKey) => Effect.Effect<BlockFacts>
  /** The original occurrence: the ID says which one. */
  readOriginal: (key: EventKey) => Effect.Effect<OriginalFacts>
  write: (key: EventKey, write: BlockWrite, etag: string) => Effect.Effect<WriteAnswer>
  /** Makes a block under an ID chosen from `uid`; never overwrites an event that has that ID. */
  create: (sourceId: string, uid: string, fields: EventFields, tag: BlockTag) => Effect.Effect<WriteAnswer>
  /** The ID a block made from `uid` gets on that calendar. */
  blockId: (sourceId: string, uid: string) => string
  /** The calendars this Mac knows, to find which one a tag's `cal` hash names. */
  sourceIds: () => Effect.Effect<string[]>
}
