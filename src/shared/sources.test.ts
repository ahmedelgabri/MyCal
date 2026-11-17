import { describe, expect, it } from 'vitest'

import { canMoveBetween } from './sources'

describe('canMoveBetween', () => {
  it('allows calendars of the same Google account', () => {
    expect(canMoveBetween('google:me@x.com/me@x.com', 'google:me@x.com/team@group.calendar.google.com')).toBe(true)
  })

  it('allows calendars on this Mac', () => {
    expect(canMoveBetween('mac:A', 'mac:B')).toBe(true)
  })

  it('refuses other accounts, Google to Mac, and the same calendar', () => {
    expect(canMoveBetween('google:me@x.com/a', 'google:work@y.com/b')).toBe(false)
    expect(canMoveBetween('google:me@x.com/a', 'mac:B')).toBe(false)
    expect(canMoveBetween('mac:A', 'mac:A')).toBe(false)
  })
})
