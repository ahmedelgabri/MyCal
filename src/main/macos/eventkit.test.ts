import { Effect, Schema } from 'effect'
import { beforeAll, describe, expect, it } from 'vitest'

import { helperFields, helperJson, normalizeMacEvent, runHelper, type HelperEvent } from './eventkit'

describe('Mac event normalization', () => {
  beforeAll(() => {
    // All-day dates depend on the local time zone, like EventKit itself.
    process.env['TZ'] = 'Europe/Amsterdam'
  })

  const timed: HelperEvent = {
    id: 'e1@1795010400',
    calendarId: 'CAL-1',
    title: 'Haircut',
    start: '2026-11-18T13:00:00Z',
    end: '2026-11-18T13:45:00Z',
    allDay: false,
    busy: true,
    recurring: false,
    editable: true,
    location: '',
  }

  it('turns an all-day event ending at 23:59:59 into an exclusive end date', () => {
    // 2026-11-20 00:00 to 23:59:59 in Amsterdam, written in UTC.
    const event = normalizeMacEvent({
      ...timed,
      allDay: true,
      start: '2026-11-19T23:00:00Z',
      end: '2026-11-20T22:59:59Z',
    })
    expect(event).toMatchObject({ start: '2026-11-20', end: '2026-11-21', allDay: true })
  })

  it('turns an all-day event ending at the next midnight into the same exclusive end date', () => {
    const event = normalizeMacEvent({
      ...timed,
      allDay: true,
      start: '2026-11-19T23:00:00Z',
      end: '2026-11-20T23:00:00Z',
    })
    expect(event).toMatchObject({ start: '2026-11-20', end: '2026-11-21' })
  })
})

describe('helper fields', () => {
  const fields = {
    title: 'Haircut',
    start: '2026-11-18T13:00:00Z',
    end: '2026-11-18T13:45:00Z',
    allDay: false,
    busy: true,
    description: 'Short',
  }

  it('leaves notes out when they did not change, so rich notes in Calendar survive', () => {
    expect(helperFields(fields, fields)).not.toHaveProperty('notes', expect.anything())
    expect(helperFields({ ...fields, description: 'Longer' }, fields).notes).toBe('Longer')
  })
})

describe('runHelper', () => {
  it('does not crash when the helper exits before reading its input', async () => {
    // `true` ignores stdin and exits at once, so writing a large input hits a closed pipe (EPIPE).
    await expect(Effect.runPromise(runHelper('/usr/bin/true', [], 'x'.repeat(4 * 1024 * 1024)))).resolves.toBe('')
  })
})

describe('helperJson', () => {
  // `echo` prints its argument, as the helper prints its answer.
  const Status = Schema.Struct({ status: Schema.Literals(['granted', 'denied']) })

  it('reads an answer with its schema', async () => {
    await expect(Effect.runPromise(helperJson('/bin/echo', ['{"status":"granted"}'], Status))).resolves.toEqual({
      status: 'granted',
    })
  })

  it('fails with HelperFailed on an answer MyCal cannot read', async () => {
    const failure = await Effect.runPromise(Effect.flip(helperJson('/bin/echo', ['{"status":"later"}'], Status)))
    expect(failure._tag).toBe('HelperFailed')
    expect(failure.message).toContain('MyCal cannot read')
  })
})
