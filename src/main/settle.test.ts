import { describe, expect, it } from 'vitest'

import { errorMessage, settle } from './settle'

async function tenfoldExceptTwo(n: number): Promise<number> {
  if (n === 2) throw new Error('two failed')
  return n * 10
}

describe('settle', () => {
  it('pairs every item with its result or error', async () => {
    const outcomes = await settle([1, 2, 3], tenfoldExceptTwo)
    expect(outcomes).toStrictEqual([
      { item: 1, ok: true, value: 10 },
      { item: 2, ok: false, error: new Error('two failed') },
      { item: 3, ok: true, value: 30 },
    ])
  })
})

describe('errorMessage', () => {
  it('reads Error messages and stringifies anything else', () => {
    expect(errorMessage(new Error('boom'))).toBe('boom')
    expect(errorMessage('plain')).toBe('plain')
  })
})
