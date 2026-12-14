import { describe, expect, it } from 'vitest'

import { parseDate } from './go-to-date'

const friday = new Date(2026, 10, 20, 11, 18)

describe('go to date', () => {
  it('resolves relative dates and ISO weeks from the same Friday', () => {
    expect(parseDate('tomorrow', friday, true)).toEqual(new Date(2026, 10, 21))
    expect(parseDate('next Friday', friday, true)).toEqual(new Date(2026, 10, 27))
    expect(parseDate('week 48', friday, true)).toEqual(new Date(2026, 10, 23))
  })

  it('does not interpret inherited property names as dates', () => {
    expect(parseDate('constructor', friday, true)).toBeNull()
    expect(parseDate('__proto__', friday, true)).toBeNull()
  })
})
