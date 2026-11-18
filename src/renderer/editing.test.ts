import { beforeAll, describe, expect, it } from 'vitest'

import type { EventFields } from '../shared/types'
import { fieldsFromForm, formValues, movedFields, shiftedByDays, slotStart, type FormValues } from './editing'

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

  it('shows the last day of an all-day event and stores the exclusive end', () => {
    const allDay: EventFields = { ...timed, allDay: true, start: '2026-11-20', end: '2026-11-23' }
    const values = formValues(allDay)
    expect(values.endDate).toBe('2026-11-22')
    expect(fieldsFromForm(values)).toMatchObject({ start: '2026-11-20', end: '2026-11-23' })
  })

  it('rejects an event that ends before it starts', () => {
    expect(() => fieldsFromForm({ ...formValues(timed), endTime: '13:00' })).toThrow('end after it starts')
  })

  it('names untitled events', () => {
    expect(fieldsFromForm({ ...formValues(timed), title: '  ' }).title).toBe('(no title)')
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

  it('turns a drop on the all-day row into a one-day all-day event', () => {
    expect(movedFields(timed, new Date(2026, 10, 20), null, true)).toMatchObject({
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

describe('slotStart', () => {
  it('reads a timed slot and an all-day cell', () => {
    expect(slotStart('2026-11-18', '14:30:00')).toEqual(new Date(2026, 10, 18, 14, 30))
    expect(slotStart('2026-11-18')).toEqual(new Date(2026, 10, 18))
  })
})

describe('event types in the form', () => {
  const values = { ...formValues(timed), title: 'Deep work' }

  it('builds focus time with its options', () => {
    const fields = fieldsFromForm({ ...values, kind: 'focusTime', autoDecline: 'all', declineMessage: ' Later ' })
    expect(fields.special).toEqual({
      kind: 'focusTime',
      autoDecline: 'all',
      declineMessage: 'Later',
      doNotDisturb: true,
    })
  })

  it('leaves a plain event without a special part', () => {
    expect(fieldsFromForm(values)).not.toHaveProperty('special')
  })

  it('refuses all-day out of office, which Google does not accept', () => {
    expect(() => fieldsFromForm({ ...values, kind: 'outOfOffice', allDay: true })).toThrow(/start and end time/u)
  })
})

describe('repeat in the form', () => {
  it('turns a plain choice and a custom one into a rule', () => {
    expect(fieldsFromForm({ ...formValues(timed), repeat: 'week' }).repeat).toEqual({ unit: 'week', interval: 1 })
    expect(fieldsFromForm(formValues(timed)).repeat).toBeUndefined()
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

  it('refuses an interval that is no whole number, and an end before the start', () => {
    const custom: FormValues = { ...formValues(timed), repeat: 'custom' }
    expect(() => fieldsFromForm({ ...custom, repeatEvery: '0' })).toThrow('Repeat every')
    expect(() => fieldsFromForm({ ...custom, repeatEnds: 'date', repeatUntil: '2020-01-01' })).toThrow('on or after')
  })
})
