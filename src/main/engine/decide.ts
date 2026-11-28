import type { EventFields } from '../../shared/types'
import { blockFields } from '../blocks'
import type { BlockRead, OriginalRead } from './reads'
import { sameTagBinding, type BlockTag } from './tag'

/**
 * What following needs. `defer`: no write until a later read says more. `observe`: only what MyCal
 * knows of the block changes (`revoke` ends this Mac's authority over it). `replan`: the block is bound
 * to something else now; the next pass plans for that. `update` and `delete` carry the block's version
 * from the read they are based on.
 */
export type Action =
  | { kind: 'none' }
  | { kind: 'defer'; reason: string }
  | { kind: 'observe'; status: 'removed' | 'unmanaged-now' }
  | { kind: 'replan'; tag: BlockTag }
  | { kind: 'update'; fields: EventFields; tag: BlockTag; etag: string }
  | { kind: 'delete'; reason: 'cancelled' | 'declined'; tag: BlockTag; etag: string }

export interface Plan {
  /** The binding the pass planned for, from what MyCal saw before. */
  tag: BlockTag
}

const text = (value: string | undefined): string => value ?? ''

/** Whether the block shows what it should. Location and notes count as empty when absent. */
const shows = (block: EventFields, want: EventFields): boolean =>
  block.title === want.title &&
  block.start === want.start &&
  block.end === want.end &&
  block.allDay === want.allDay &&
  block.busy === want.busy &&
  text(block.location) === text(want.location) &&
  text(block.description) === text(want.description)

/**
 * Ordinary following: from a fresh read of the block and of its original, what to do. Creating,
 * migrating, relinking, holds and removing an account are not decided here.
 */
export function decide(plan: Plan, block: BlockRead, original?: OriginalRead): Action {
  if (block.kind === 'gone') return { kind: 'observe', status: 'removed' }
  if (block.kind === 'unmanaged') return { kind: 'observe', status: 'unmanaged-now' }
  if (block.kind === 'unknown') return { kind: 'defer', reason: block.reason }
  const { tag, etag } = block
  if (!sameTagBinding(tag, plan.tag)) return { kind: 'replan', tag }
  if (original === undefined) return { kind: 'defer', reason: 'the original was not read' }
  if (original.kind === 'unknown') return { kind: 'defer', reason: original.reason }
  if (original.kind === 'tagged') return { kind: 'observe', status: 'unmanaged-now' }
  if (original.kind !== 'live') return { kind: 'delete', reason: original.kind, tag, etag }
  const want = blockFields(original.fields, tag.mode)
  if (shows(block.fields, want) && tag.src === original.version) return { kind: 'none' }
  return { kind: 'update', fields: want, tag: { ...tag, src: original.version }, etag }
}
