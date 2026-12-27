import { beforeAll, describe, expect, it } from 'vitest'

import { LOCAL_ZONE } from '../settings'
import { dayOf } from './days'
import { hourLabel, zoneName } from './zone-hours'

beforeAll(() => {
  process.env['TZ'] = 'Europe/Amsterdam'
})

const NEW_YORK = { zone: 'America/New_York', label: '' }

describe('the hours of another zone', () => {
  it('use the time difference of the days in view, not of today', () => {
    expect(hourLabel(NEW_YORK, dayOf(new Date(2027, 0, 11)), 9, true)).toBe('03:00')
    // New York changes its clock two weeks before Amsterdam.
    expect(hourLabel(NEW_YORK, dayOf(new Date(2027, 2, 15)), 9, true)).toBe('04:00')
  })

  it('have the name of the zone on those days', () => {
    const [winter, summer] = [new Date(2027, 0, 11), new Date(2027, 2, 15)].map((date) =>
      zoneName(NEW_YORK, dayOf(date)),
    )
    expect(winter).not.toBe(summer)
  })
})

it('shows each hour of this Mac once, also when the clock changes on the first day in view', () => {
  const clockChange = dayOf(new Date(2027, 2, 28))
  const hours = Array.from({ length: 24 }, (_hour, hour) =>
    hourLabel({ zone: LOCAL_ZONE, label: '' }, clockChange, hour, true),
  )
  expect(new Set(hours).size).toBe(24)
})
