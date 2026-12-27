import { beforeAll, describe, expect, it } from '@effect/vitest'
import { Effect } from 'effect'

import type { EventFields, RepeatRule } from '../shared/types'
import {
  fieldsFromForm,
  formSpan,
  formValues,
  movedFields,
  repeatChange,
  shiftedByDays,
  withGuests,
  type FormValues,
} from './editing'

beforeAll(() => {
  process.env['TZ'] = 'Europe/Amsterdam'
})

const timed: EventFields = {
  title: 'Dentist',
  start: '2026-11-18T13:00:00.000Z',
  end: '2026-11-18T14:00:00.000Z',
  allDay: false,
  busy: true,
}

describe('edit form', () => {
  it('shows local times and saves them back unchanged', () => {
    const values = formValues(timed)
    expect(values).toMatchObject({ startDate: '2026-11-18', startTime: '14:00', endTime: '15:00' })
    expect(fieldsFromForm(values)).toMatchObject({ start: timed.start, end: timed.end })
  })

  it('has no instant to move between zones while a date or time is incomplete', () => {
    const values = formValues(timed)
    expect(formSpan({ ...values, startTime: '' })).toBeNull()
    expect(formSpan({ ...values, endDate: '' })).toBeNull()
  })

  it('keeps existing guests and adds each address from a list once', () => {
    const values = formValues({ ...timed, guests: ['ada@example.com'] })
    values.guestDraft = 'Ada@example.com, grace@example.com  lin@example.org,'
    expect(fieldsFromForm(values).guests).toEqual(['ada@example.com', 'grace@example.com', 'lin@example.org'])
  })

  it.effect('reports a bad paste as a guest field failure without adding anyone', () =>
    Effect.gen(function* () {
      const guests = ['ada@example.com']
      const error = yield* Effect.flip(withGuests(guests, 'grace@example.com, not-an-email'))
      expect(error).toMatchObject({ field: 'guests', message: '"not-an-email" is not a mail address.' })
      expect(guests).toEqual(['ada@example.com'])
    }),
  )

  it('shows the last day of an all-day event and stores the exclusive end', () => {
    const allDay: EventFields = { ...timed, allDay: true, start: '2026-11-20', end: '2026-11-23' }
    const values = formValues(allDay)
    expect(values.endDate).toBe('2026-11-22')
    expect(fieldsFromForm(values)).toMatchObject({ start: '2026-11-20', end: '2026-11-23' })
  })
})

describe('movedFields', () => {
  it('keeps the details and takes the new times', () => {
    const moved = movedFields(
      { ...timed, location: 'Clinic' },
      new Date('2026-11-19T09:00:00Z'),
      new Date('2026-11-19T10:00:00Z'),
      false,
    )
    expect(moved).toMatchObject({ location: 'Clinic', start: '2026-11-19T09:00:00.000Z', allDay: false })
  })

  it('turns a drop on the all-day row into an all-day event', () => {
    expect(movedFields(timed, new Date(2026, 10, 20), new Date(2026, 10, 21), true)).toMatchObject({
      allDay: true,
      start: '2026-11-20',
      end: '2026-11-21',
    })
  })
})

describe('shiftedByDays', () => {
  it('keeps the local times when the move crosses the end of DST', () => {
    // 11:00 in Amsterdam is 09:00 UTC in summer and 10:00 UTC in winter; the DST change is on Oct 25 2026.
    const oncall = { ...timed, start: '2026-10-23T09:00:00.000Z', end: '2026-10-30T10:00:00.000Z' }
    expect(shiftedByDays(oncall, 7)).toMatchObject({
      start: '2026-10-30T10:00:00.000Z',
      end: '2026-11-06T10:00:00.000Z',
    })
  })
})

describe('repeat in the form', () => {
  it('turns a plain choice and a custom one into a rule', () => {
    expect(fieldsFromForm({ ...formValues(timed), repeat: 'week' }).repeat).toEqual({ unit: 'week', interval: 1 })
    expect(fieldsFromForm(formValues(timed)).repeat).toBeNull()
    const custom: FormValues = {
      ...formValues(timed),
      repeat: 'custom',
      repeatEvery: '2',
      repeatUnit: 'week',
      repeatWeekdays: [1, 3],
      repeatEnds: 'count',
      repeatCount: '5',
    }
    expect(fieldsFromForm(custom).repeat).toEqual({ unit: 'week', interval: 2, weekdays: [1, 3], count: 5 })
  })
})

describe('repeat of an existing event', () => {
  const rule: RepeatRule = { unit: 'week', interval: 2, weekdays: [1, 3], count: 5 }

  it('shows the rule it has, and a save that leaves it alone changes nothing', () => {
    const unchanged = fieldsFromForm(formValues(timed, rule))
    expect(unchanged.repeat).toEqual(rule)
    expect(repeatChange(unchanged, rule)).toEqual({ fields: { ...unchanged, repeat: undefined }, series: false })
    expect(repeatChange(unchanged, rule).fields).not.toHaveProperty('repeat')
  })

  it('makes a changed rule a change to the whole series, and stopping too', () => {
    const changed = fieldsFromForm({ ...formValues(timed, rule), repeatEvery: '3' })
    expect(repeatChange(changed, rule)).toMatchObject({ series: true, fields: { repeat: { ...rule, interval: 3 } } })
    const stopped = fieldsFromForm({ ...formValues(timed, rule), repeat: 'none' })
    expect(repeatChange(stopped, rule)).toMatchObject({ series: true, fields: { repeat: null } })
  })

  it('leaves a rule the form cannot show as it is', () => {
    const kept = fieldsFromForm(formValues(timed, 'other'))
    expect(kept).not.toHaveProperty('repeat')
    expect(repeatChange(kept, 'other').series).toBe(false)
  })

  it('offers the weekday of the month, and takes a fifth one as the last', () => {
    // November 18, 2026 is the third Wednesday; November 30 is the fifth and last Monday.
    const monthly: FormValues = {
      ...formValues(timed),
      repeat: 'custom',
      repeatUnit: 'month',
      repeatMonthly: 'weekday',
    }
    expect(fieldsFromForm({ ...monthly, startDate: '2026-11-18', endDate: '2026-11-18' }).repeat).toMatchObject({
      monthly: { week: 3, weekday: 3 },
    })
    expect(fieldsFromForm({ ...monthly, startDate: '2026-11-30', endDate: '2026-11-30' }).repeat).toMatchObject({
      monthly: { week: -1, weekday: 1 },
    })
  })
})
