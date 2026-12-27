import { describe, expect, it } from 'vitest'

import { fitRow, type Bar } from './row-fit'

const bar = (item: string, from: number, to: number): Bar<string> => ({ item, from, to, height: 20 })

describe('a row of days', () => {
  it('puts each bar at the highest place that is free on all its days', () => {
    const { bars } = fitRow([bar('trip', 0, 3), bar('birthday', 1, 2), bar('course', 1, 4), bar('dentist', 3, 4)], {
      height: 100,
      more: 20,
    })
    expect(bars.map(({ item, top }) => [item, top])).toEqual([
      ['trip', 0],
      ['birthday', 20],
      ['course', 40],
      ['dentist', 0],
    ])
  })

  it('hides what does not fit, and keeps room to say so', () => {
    const { bars, hidden, filled } = fitRow([bar('a', 0, 1), bar('b', 0, 1), bar('c', 0, 1)], { height: 50, more: 20 })
    expect(bars.map(({ item }) => item)).toEqual(['a'])
    expect(hidden.get(0)).toEqual(['b', 'c'])
    expect(filled.get(0)).toBe(20)
  })

  it('draws a long event on the days that have room for it, after the events that fit whole', () => {
    const { bars, hidden } = fitRow([bar('a', 1, 2), bar('b', 1, 2), bar('trip', 0, 3), bar('dentist', 2, 3)], {
      height: 40,
      more: 20,
    })
    expect(bars.filter(({ item }) => item === 'trip')).toEqual([
      { item: 'trip', from: 0, to: 1, top: 0 },
      { item: 'trip', from: 2, to: 3, top: 20 },
    ])
    expect(hidden.get(1)).toEqual(['b', 'trip'])
  })
})
