import { Effect } from 'effect'
import { beforeAll, describe, expect, it } from 'vitest'

import { NotSupported } from '../../shared/errors'
import type { EventFields, RepeatRule } from '../../shared/types'
import { fromRRule, shiftNaive, toRRule, wallClockShift } from './edits'

const timed = (start: string, end: string): EventFields => ({ title: 'x', start, end, allDay: false, busy: true })

describe('wallClockShift', () => {
  beforeAll(() => {
    process.env['TZ'] = 'Europe/Amsterdam'
  })

  it('measures a move and a resize separately', () => {
    const shift = Effect.runSync(
      wallClockShift(
        timed('2026-11-18T08:00:00.000Z', '2026-11-18T09:00:00.000Z'),
        timed('2026-11-18T09:00:00.000Z', '2026-11-18T10:30:00.000Z'),
      ),
    )
    expect(shift).toEqual({ start: 60 * 60_000, end: 90 * 60_000 })
  })

  it('counts a move across the daylight-saving switch as whole days', () => {
    // Saturday 9:00 CET to Monday 9:00 CEST (clocks go forward on Sunday 29 March 2026).
    const shift = Effect.runSync(
      wallClockShift(
        timed('2026-03-28T08:00:00.000Z', '2026-03-28T09:00:00.000Z'),
        timed('2026-03-30T07:00:00.000Z', '2026-03-30T08:00:00.000Z'),
      ),
    )
    expect(shift.start).toBe(2 * 24 * 60 * 60_000)
  })

  it('refuses to switch a series between all-day and timed', () => {
    const allDay: EventFields = { title: 'x', start: '2026-11-18', end: '2026-11-19', allDay: true, busy: true }
    const refused = Effect.runSync(
      Effect.flip(wallClockShift(allDay, timed('2026-11-18T08:00:00.000Z', '2026-11-18T09:00:00.000Z'))),
    )
    expect(refused).toBeInstanceOf(NotSupported)
    expect(refused.message).toContain('all-day')
  })
})

describe('shiftNaive', () => {
  it('shifts a local date-time and keeps its format', () => {
    expect(shiftNaive('2026-01-05T09:00:00.0000000', 90 * 60_000)).toBe('2026-01-05T10:30:00')
  })

  it('shifts a date by whole days', () => {
    expect(shiftNaive('2026-12-31', 24 * 60 * 60_000)).toBe('2027-01-01')
  })
})

describe('toRRule', () => {
  it('writes the interval, the weekdays and the end', () => {
    expect(toRRule({ unit: 'day', interval: 1 }, false)).toBe('FREQ=DAILY')
    expect(toRRule({ unit: 'week', interval: 2, weekdays: [1, 3], count: 5 }, false)).toBe(
      'FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE;COUNT=5',
    )
    // Weekdays only mean something for weeks.
    expect(toRRule({ unit: 'month', interval: 1, weekdays: [1] }, false)).toBe('FREQ=MONTHLY')
  })

  it('ends an all-day series on a date and a timed one at the end of that day', () => {
    expect(toRRule({ unit: 'year', interval: 1, until: '2027-03-31' }, true)).toBe('FREQ=YEARLY;UNTIL=20270331')
    const lastMoment = new Date(2027, 2, 31, 23, 59, 59).toISOString().replaceAll(/[-:]|\.\d{3}/gu, '')
    expect(toRRule({ unit: 'year', interval: 1, until: '2027-03-31' }, false)).toBe(`FREQ=YEARLY;UNTIL=${lastMoment}`)
    expect(lastMoment).toMatch(/^\d{8}T\d{6}Z$/u)
  })
})

describe('fromRRule', () => {
  const start = new Date(2026, 10, 18, 9)

  it('reads back what toRRule writes, monthly by weekday too', () => {
    const rules: RepeatRule[] = [
      { unit: 'day', interval: 1 },
      { unit: 'week', interval: 2, weekdays: [1, 3], count: 5 },
      { unit: 'month', interval: 1, monthly: { week: 3, weekday: 3 } },
      { unit: 'month', interval: 3, monthly: { week: -1, weekday: 5 }, until: '2027-03-31' },
    ]
    expect(rules.map((rule) => fromRRule([`RRULE:${toRRule(rule, false)}`], start))).toEqual(rules)
    expect(rules.map((rule) => toRRule(rule, false))[2]).toBe('FREQ=MONTHLY;BYDAY=3WE')
  })

  it('takes a rule that only repeats what the start says as the plain one', () => {
    expect(fromRRule(['RRULE:FREQ=MONTHLY;BYMONTHDAY=18'], start)).toEqual({ unit: 'month', interval: 1 })
    expect(fromRRule(['RRULE:FREQ=YEARLY;BYMONTH=11;BYMONTHDAY=18;WKST=MO'], start)).toEqual({
      unit: 'year',
      interval: 1,
    })
  })

  it('keeps days left out of the series, and gives up on what the form cannot show', () => {
    expect(fromRRule(['RRULE:FREQ=WEEKLY', 'EXDATE;VALUE=DATE:20261125'], start)).toEqual({ unit: 'week', interval: 1 })
    expect(fromRRule(['RRULE:FREQ=MONTHLY;BYMONTHDAY=1'], start)).toBe('other')
    expect(fromRRule(['RRULE:FREQ=MONTHLY;BYDAY=MO;BYSETPOS=2'], start)).toBe('other')
    expect(fromRRule(['RRULE:FREQ=WEEKLY', 'RRULE:FREQ=MONTHLY'], start)).toBe('other')
  })
})
