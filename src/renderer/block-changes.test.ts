import { describe, expect, it } from 'vitest'

import type { BlockMode } from '../shared/types'
import { blockChanges } from './block-changes'

const blocked = new Map<string, BlockMode>([
  ['family', 'busy'],
  ['home', 'details'],
])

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
})
