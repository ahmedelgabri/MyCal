import { describe, expect, it } from 'vitest'

import type { BlockMode } from '../shared/types'
import { blockAction, blockChanges } from './block-changes'

const blocked = new Map<string, BlockMode>([
  ['family', 'busy'],
  ['home', 'details'],
])

const actionFor = (picked: [string, BlockMode][]): string => blockAction(blockChanges(blocked, new Map(picked)))

describe('the block dialog', () => {
  it('lists only the calendars whose block changes', () => {
    expect(
      blockChanges(
        blocked,
        new Map([
          ['family', 'details'],
          ['work', 'busy'],
        ]),
      ),
    ).toEqual([
      { sourceId: 'family', from: 'busy', to: 'details' },
      { sourceId: 'home', from: 'details', to: null },
      { sourceId: 'work', from: null, to: 'busy' },
    ])
  })

  it.each<[string, [string, BlockMode][]]>([
    ['Block time', [...blocked]],
    ['Block on 1 calendar', [...blocked, ['work', 'busy']]],
    ['Block on 2 calendars', [...blocked, ['work', 'busy'], ['team', 'details']]],
    ['Remove 1 block', [['family', 'busy']]],
    ['Remove 2 blocks', []],
    [
      'Save changes',
      [
        ['family', 'busy'],
        ['work', 'busy'],
      ],
    ],
    [
      'Save changes',
      [
        ['family', 'details'],
        ['home', 'details'],
      ],
    ],
  ])('says "%s" on its button', (label, picked) => {
    expect(actionFor(picked)).toBe(label)
  })
})
