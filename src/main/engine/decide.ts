import { Match } from 'effect'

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

/** For a block that carries the tag the pass planned for: what its original asks of it. */
const follow = (block: BlockRead & { kind: 'managed' }, original: OriginalRead | undefined): Action => {
  const { tag, etag } = block
  if (original === undefined) return { kind: 'defer', reason: 'the original was not read' }
  return Match.value(original).pipe(
    Match.withReturnType<Action>(),
    Match.discriminatorsExhaustive('kind')({
      unknown: ({ reason }) => ({ kind: 'defer', reason }),
      tagged: () => ({ kind: 'observe', status: 'unmanaged-now' }),
      cancelled: () => ({ kind: 'delete', reason: 'cancelled', tag, etag }),
      declined: () => ({ kind: 'delete', reason: 'declined', tag, etag }),
      live: ({ fields, version }) => {
        const want = blockFields(fields, tag.mode)
        return shows(block.fields, want) && tag.src === version
          ? { kind: 'none' }
          : { kind: 'update', fields: want, tag: { ...tag, src: version }, etag }
      },
    }),
  )
}

/**
 * Ordinary following: from a fresh read of the block and of its original, what to do. Creating,
 * migrating, relinking, holds and removing an account are not decided here.
 */
export const decide = (plan: Plan, block: BlockRead, original?: OriginalRead): Action =>
  Match.value(block).pipe(
    Match.withReturnType<Action>(),
    Match.discriminatorsExhaustive('kind')({
      gone: () => ({ kind: 'observe', status: 'removed' }),
      unmanaged: () => ({ kind: 'observe', status: 'unmanaged-now' }),
      unknown: ({ reason }) => ({ kind: 'defer', reason }),
      managed: (managed) =>
        sameTagBinding(managed.tag, plan.tag) ? follow(managed, original) : { kind: 'replan', tag: managed.tag },
    }),
  )
