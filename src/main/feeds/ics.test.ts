import { describe, expect, it } from 'vitest'

import { parseFeed } from './ics'

const NEW_YORK = `BEGIN:VTIMEZONE
TZID:America/New_York
BEGIN:STANDARD
DTSTART:20071104T020000
RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU
TZOFFSETFROM:-0400
TZOFFSETTO:-0500
END:STANDARD
BEGIN:DAYLIGHT
DTSTART:20070311T020000
RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU
TZOFFSETFROM:-0500
TZOFFSETTO:-0400
END:DAYLIGHT
END:VTIMEZONE`

const calendar = (...parts: string[]): string =>
  ['BEGIN:VCALENDAR', 'VERSION:2.0', 'X-WR-CALNAME:Work', ...parts, 'END:VCALENDAR'].join('\r\n')

/** A series every day at 09:00 UTC, three times. */
const daily = (uid: string, title: string): string =>
  `BEGIN:VEVENT\nUID:${uid}\nSUMMARY:${title}\nDTSTART:20261102T090000Z\nDTEND:20261102T093000Z\nRRULE:FREQ=DAILY;COUNT=3\nEND:VEVENT`

const november = { start: new Date('2026-11-01T00:00:00Z'), end: new Date('2026-12-01T00:00:00Z') }

/** A lunch at 12:00 in a zone called Office, with `zone` as the calendar's definitions of zones. */
const lunch = (zone: string): string =>
  calendar(
    zone,
    `BEGIN:VEVENT\nUID:lunch\nSUMMARY:Lunch\nDTSTART;TZID=Office:20261102T120000\nDTEND;TZID=Office:20261102T130000\nEND:VEVENT`,
  )

const startOf = (text: string): string | undefined => parseFeed(text).eventsIn('ics:1', november)[0]?.start

describe('parseFeed', () => {
  it('gives each occurrence of a series in the dates asked for, with the days left out and the one that moved', () => {
    const feed = parseFeed(
      calendar(
        NEW_YORK,
        `BEGIN:VEVENT
UID:weekly
SUMMARY:Weekly sync
DTSTART;TZID=America/New_York:20261102T100000
DTEND;TZID=America/New_York:20261102T103000
RRULE:FREQ=WEEKLY
EXDATE;TZID=America/New_York:20261116T100000
END:VEVENT`,
        `BEGIN:VEVENT
UID:weekly
RECURRENCE-ID;TZID=America/New_York:20261109T100000
SUMMARY:Weekly sync (moved)
DTSTART;TZID=America/New_York:20261109T140000
DTEND;TZID=America/New_York:20261109T143000
END:VEVENT`,
      ),
    )
    expect(feed.name).toBe('Work')
    expect(feed.eventsIn('ics:1', november).map((e) => [e.title, e.start])).toEqual([
      ['Weekly sync', '2026-11-02T15:00:00.000Z'],
      ['Weekly sync (moved)', '2026-11-09T19:00:00.000Z'],
      ['Weekly sync', '2026-11-23T15:00:00.000Z'],
      ['Weekly sync', '2026-11-30T15:00:00.000Z'],
    ])
    const [first, second] = feed.eventsIn('ics:1', november)
    expect(first).toMatchObject({ sourceId: 'ics:1', recurring: true, editable: false, allDay: false })
    expect(first?.id).not.toBe(second?.id)
  })

  it('gives a moved or cancelled occurrence only to its own series, when another series is at the same time', () => {
    const feed = parseFeed(
      calendar(
        daily('standup', 'Standup'),
        daily('focus', 'Focus'),
        `BEGIN:VEVENT\nUID:standup\nRECURRENCE-ID:20261103T090000Z\nSUMMARY:Standup, later\nDTSTART:20261103T150000Z\nDTEND:20261103T153000Z\nEND:VEVENT`,
        `BEGIN:VEVENT\nUID:standup\nRECURRENCE-ID:20261104T090000Z\nSTATUS:CANCELLED\nDTSTART:20261104T090000Z\nDTEND:20261104T093000Z\nEND:VEVENT`,
      ),
    )
    const titles = (title: string): string[] =>
      feed
        .eventsIn('ics:1', november)
        .filter((e) => e.title.startsWith(title))
        .map((e) => `${e.title} ${e.start}`)
    expect(titles('Focus')).toEqual([
      'Focus 2026-11-02T09:00:00.000Z',
      'Focus 2026-11-03T09:00:00.000Z',
      'Focus 2026-11-04T09:00:00.000Z',
    ])
    expect(titles('Standup')).toEqual(['Standup 2026-11-02T09:00:00.000Z', 'Standup, later 2026-11-03T15:00:00.000Z'])
  })

  it('reads a time by the zones of its own calendar only, not by one that another calendar defined', () => {
    const alone = startOf(lunch(''))
    // Another calendar that calls a zone "Office" is read first.
    startOf(
      lunch(
        'BEGIN:VTIMEZONE\nTZID:Office\nBEGIN:STANDARD\nDTSTART:19700101T000000\nTZOFFSETFROM:+0500\nTZOFFSETTO:+0500\nEND:STANDARD\nEND:VTIMEZONE',
      ),
    )
    expect(startOf(lunch(''))).toBe(alone)
  })

  it('reads an all-day event, its guests, its alert and whether it blocks time', () => {
    const feed = parseFeed(
      calendar(`BEGIN:VEVENT
UID:offsite
SUMMARY:Offsite
DTSTART;VALUE=DATE:20261126
DTEND;VALUE=DATE:20261128
TRANSP:TRANSPARENT
LOCATION:Lisbon
ATTENDEE;CN=Ada Lovelace;PARTSTAT=ACCEPTED:mailto:Ada@example.com
ATTENDEE;PARTSTAT=NEEDS-ACTION:mailto:grace@example.com
BEGIN:VALARM
ACTION:DISPLAY
TRIGGER:-PT15M
END:VALARM
BEGIN:VALARM
ACTION:DISPLAY
TRIGGER;RELATED=END:-PT5M
END:VALARM
END:VEVENT`),
    )
    expect(feed.eventsIn('ics:1', november)).toEqual([
      {
        id: 'offsite',
        uid: 'offsite',
        sourceId: 'ics:1',
        title: 'Offsite',
        start: '2026-11-26',
        end: '2026-11-28',
        allDay: true,
        busy: false,
        recurring: false,
        editable: false,
        location: 'Lisbon',
        description: undefined,
        url: undefined,
        guests: [
          { email: 'ada@example.com', name: 'Ada Lovelace', response: 'accepted' },
          { email: 'grace@example.com', response: 'pending' },
        ],
        reminders: [15],
      },
    ])
  })

  it('leaves out cancelled events and those outside the dates', () => {
    const feed = parseFeed(
      calendar(
        'BEGIN:VEVENT\r\nUID:a\r\nSUMMARY:Cancelled\r\nSTATUS:CANCELLED\r\nDTSTART:20261110T100000Z\r\nDTEND:20261110T110000Z\r\nEND:VEVENT',
        'BEGIN:VEVENT\r\nUID:b\r\nSUMMARY:In October\r\nDTSTART:20261010T100000Z\r\nDTEND:20261010T110000Z\r\nEND:VEVENT',
        'BEGIN:VEVENT\r\nUID:c\r\nSUMMARY:Kept\r\nDTSTART:20261110T100000Z\r\nDTEND:20261110T110000Z\r\nEND:VEVENT',
      ),
    )
    expect(feed.eventsIn('ics:1', november).map((e) => e.title)).toEqual(['Kept'])
  })

  it('refuses text that is no calendar', () => {
    expect(() => parseFeed('<html>Sign in</html>')).toThrow('does not give a calendar')
    expect(() => parseFeed('BEGIN:VCARD\r\nVERSION:3.0\r\nEND:VCARD')).toThrow('does not give a calendar')
  })

  it('includes an exception moved earlier into the range and drops unsafe URLs', () => {
    const feed = parseFeed(
      calendar(
        'BEGIN:VEVENT\r\nUID:monthly\r\nSUMMARY:Monthly\r\nDTSTART:20261105T100000Z\r\nDTEND:20261105T110000Z\r\nRRULE:FREQ=MONTHLY;COUNT=2\r\nURL:javascript:alert(1)\r\nEND:VEVENT',
        'BEGIN:VEVENT\r\nUID:monthly\r\nRECURRENCE-ID:20261205T100000Z\r\nSUMMARY:December moved to November\r\nDTSTART:20261128T100000Z\r\nDTEND:20261128T110000Z\r\nEND:VEVENT',
      ),
    )
    const events = feed.eventsIn('ics:1', november)
    expect(events.map((e) => e.title)).toEqual(['Monthly', 'December moved to November'])
    expect(events[0]?.url).toBeUndefined()
  })
})
