import { describe, expect, it } from 'vitest'

import { placeOverlaps } from './event-overlap'

const HOUR = 60 * 60 * 1000
const span = (start: number, end: number): { start: number; end: number } => ({ start: start * HOUR, end: end * HOUR })

describe('placeOverlaps', () => {
  it('gives events that do not overlap the full width', () => {
    expect(placeOverlaps([span(9, 10), span(10, 11)])).toEqual([
      { depth: 0, column: 0, columns: 1 },
      { depth: 0, column: 0, columns: 1 },
    ])
  })

  it('draws later events over a long one, each at full width', () => {
    const [long, first, second] = placeOverlaps([span(8, 17), span(9.5, 10.5), span(12, 13)])
    expect(long).toEqual({ depth: 0, column: 0, columns: 1 })
    expect(first).toEqual({ depth: 1, column: 0, columns: 1 })
    expect(second).toEqual({ depth: 1, column: 0, columns: 1 })
  })

  it('goes one step further in for each event underneath', () => {
    const placements = placeOverlaps([span(8, 17), span(9, 14), span(10, 11)])
    expect(placements.map((p) => p.depth)).toEqual([0, 1, 2])
  })

  it('puts events that start together side by side, whatever order they come in', () => {
    const [short, long] = placeOverlaps([span(9, 9.5), span(9, 11)])
    expect(long).toEqual({ depth: 0, column: 0, columns: 2 })
    expect(short).toEqual({ depth: 0, column: 1, columns: 2 })
  })

  it('shares the width among events that start together over a long one', () => {
    const [, a, b] = placeOverlaps([span(8, 17), span(10, 11), span(10.25, 11)])
    expect(a).toEqual({ depth: 1, column: 0, columns: 2 })
    expect(b).toEqual({ depth: 1, column: 1, columns: 2 })
  })
})
