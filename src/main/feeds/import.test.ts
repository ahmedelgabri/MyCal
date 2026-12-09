import { describe, expect, it } from 'vitest'

import { readImport } from './import'

const calendar = (...events: string[]): string =>
  ['BEGIN:VCALENDAR', 'VERSION:2.0', ...events, 'END:VCALENDAR'].join('\r\n')

const event = (...lines: string[]): string => ['BEGIN:VEVENT', ...lines, 'END:VEVENT'].join('\r\n')

const daily = (uid: string, title: string): string =>
  event(
    `UID:${uid}`,
    `SUMMARY:${title}`,
    'DTSTART:20270301T090000Z',
    'DTEND:20270301T093000Z',
    'RRULE:FREQ=DAILY;COUNT=3',
  )

describe('readImport', () => {
  it('reads an event with its place, its organizer and how many guests it has', () => {
    const [read] = readImport(
      calendar(
        event(
          'UID:kickoff',
          'SUMMARY:Kickoff',
          'DTSTART:20270303T090000Z',
          'DTEND:20270303T100000Z',
          'LOCATION:Room 4',
          'ORGANIZER;CN=Sam Lee:mailto:sam@example.com',
          'ATTENDEE:mailto:a@example.com',
          'ATTENDEE:mailto:b@example.com',
        ),
      ),
    )
    expect(read).toEqual({
      uid: 'kickoff',
      title: 'Kickoff',
      start: '2027-03-03T09:00:00.000Z',
      end: '2027-03-03T10:00:00.000Z',
      allDay: false,
      busy: true,
      location: 'Room 4',
      timeZone: 'UTC',
      guests: 2,
      organizer: 'Sam Lee',
    })
  })

  it('reads a series as one event with its rule, how often it happens and its last time', () => {
    const [read] = readImport(
      calendar(
        event(
          'UID:sync',
          'SUMMARY:Sync',
          'DTSTART:20270301T100000Z',
          'DTEND:20270301T103000Z',
          'RRULE:FREQ=WEEKLY;COUNT=4',
        ),
      ),
    )
    expect(read?.series).toEqual({
      lines: ['RRULE:FREQ=WEEKLY;COUNT=4'],
      rule: { unit: 'week', interval: 1, count: 4 },
      count: 4,
      last: '2027-03-22T10:00:00.000Z',
      skipped: [],
      moved: 0,
    })
  })

  it('gives a series with no end neither a count nor a last time', () => {
    const [read] = readImport(
      calendar(event('UID:sync', 'DTSTART;VALUE=DATE:20270301', 'DTEND;VALUE=DATE:20270302', 'RRULE:FREQ=DAILY')),
    )
    expect(read).toMatchObject({ allDay: true, start: '2027-03-01', series: { rule: { unit: 'day', interval: 1 } } })
    expect(read?.series).not.toHaveProperty('count')
  })

  it('takes a moved time out of its series and gives it as an event of its own', () => {
    const read = readImport(
      calendar(
        event(
          'UID:sync',
          'SUMMARY:Sync',
          'DTSTART:20270301T100000Z',
          'DTEND:20270301T103000Z',
          'RRULE:FREQ=WEEKLY;COUNT=4',
          'EXDATE:20270308T100000Z',
        ),
        event(
          'UID:sync',
          'SUMMARY:Sync, a day later',
          'RECURRENCE-ID:20270315T100000Z',
          'DTSTART:20270316T100000Z',
          'DTEND:20270316T103000Z',
        ),
      ),
    )
    expect(read.map((item) => [item.uid, item.title])).toEqual([
      ['sync', 'Sync'],
      ['sync-2027-03-15T10:00:00.000Z', 'Sync, a day later'],
    ])
    expect(read[0]?.series).toMatchObject({
      skipped: ['2027-03-08T10:00:00.000Z', '2027-03-15T10:00:00.000Z'],
      moved: 1,
    })
  })

  it('has no rule for a series that the forms cannot show, and keeps its lines', () => {
    const [read] = readImport(
      calendar(
        event('UID:odd', 'DTSTART:20270301T100000Z', 'DTEND:20270301T110000Z', 'RRULE:FREQ=YEARLY;BYYEARDAY=60'),
      ),
    )
    expect(read?.series).toMatchObject({ rule: null, lines: ['RRULE:FREQ=YEARLY;BYYEARDAY=60'] })
  })

  it('leaves out a cancelled event, and refuses text that is no calendar', () => {
    expect(readImport(calendar(event('UID:gone', 'DTSTART:20270301T100000Z', 'STATUS:CANCELLED')))).toEqual([])
    expect(() => readImport('<html>Sign in</html>')).toThrow('does not give a calendar')
  })

  it('gives a moved time only to its own series, when another series is at the same time', () => {
    const read = readImport(
      calendar(
        daily('standup', 'Standup'),
        daily('focus', 'Focus'),
        event(
          'UID:standup',
          'SUMMARY:Standup, later',
          'RECURRENCE-ID:20270302T090000Z',
          'DTSTART:20270302T150000Z',
          'DTEND:20270302T153000Z',
        ),
      ),
    )
    expect(read.map((item) => item.title)).toEqual(['Standup', 'Focus', 'Standup, later'])
    expect(read.find((item) => item.uid === 'focus')?.series).toMatchObject({ skipped: [], moved: 0 })
  })

  it('unfolds long RDATE lines so they stay single-line recurrence rules', () => {
    const [read] = readImport(
      calendar(
        event(
          'UID:many-dates',
          'SUMMARY:Review',
          'DTSTART:20270301T090000Z',
          'DTEND:20270301T100000Z',
          'RDATE:20270302T090000Z,20270303T090000Z,20270304T090000Z,20270305T090000Z,20270306T090000Z',
        ),
      ),
    )
    expect(read?.series?.lines.every((line) => !/[\r\n]/u.test(line))).toBe(true)
  })
})
