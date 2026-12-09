import { Option } from 'effect'
import ICAL from 'ical.js'

import type { CalendarEvent, Guest, InviteResponse } from '../../shared/types'
import type { TimeRange } from '../providers/types'

/** A series that never ends is walked from its first event; this stops one that is far too long. */
const MAX_OCCURRENCES = 20_000

const NOT_A_CALENDAR = 'The link does not give a calendar. A page that asks to sign in is a common reason.'

const RESPONSES: Record<string, InviteResponse> = {
  ACCEPTED: 'accepted',
  DECLINED: 'declined',
  TENTATIVE: 'maybe',
}

/** A calendar feed, read once; `eventsIn` can then be asked for any dates. */
export interface ParsedFeed {
  /** The feed's own name (X-WR-CALNAME), when it has one. */
  name: string | undefined
  eventsIn: (sourceId: string, range: TimeRange) => CalendarEvent[]
}

const pad = (value: number): string => String(value).padStart(2, '0')

/** MyCal's time for an iCalendar time: a day for a DATE, otherwise the instant. */
export const timeText = (time: ICAL.Time): string =>
  time.isDate ? `${time.year}-${pad(time.month)}-${pad(time.day)}` : time.toJSDate().toISOString()

function guestsOf(event: ICAL.Event): Guest[] {
  return event.attendees.flatMap((attendee) => {
    const address = String(attendee.getFirstValue() ?? '')
    if (!address.toLowerCase().startsWith('mailto:')) return []
    const name = attendee.getParameter('cn')
    return [
      {
        email: address.slice('mailto:'.length).toLowerCase(),
        ...(typeof name === 'string' && name !== '' ? { name } : {}),
        response: RESPONSES[String(attendee.getParameter('partstat') ?? '').toUpperCase()] ?? 'pending',
      },
    ]
  })
}

/** Alert times in minutes before the start. Alerts at a fixed time or counted from the end are left out. */
export function remindersOf(event: ICAL.Event): number[] {
  return event.component.getAllSubcomponents('valarm').flatMap((alarm) => {
    const trigger = alarm.getFirstProperty('trigger')
    const value = trigger?.getFirstValue()
    if (!(value instanceof ICAL.Duration) || trigger?.getParameter('related') === 'END') return []
    const minutes = Math.round(-value.toSeconds() / 60)
    return minutes >= 0 ? [minutes] : []
  })
}

const safeHttpUrl = (raw: string | undefined): string | undefined => {
  if (raw === undefined) return undefined
  const parsed = URL.parse(raw.trim())
  if (!parsed || (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') || parsed.username || parsed.password)
    return undefined
  return parsed.href
}

/** One event or one occurrence of a series, as MyCal shows it. `item` holds its texts; a changed occurrence has its own. */
function toEvent(
  item: ICAL.Event,
  times: { start: ICAL.Time; end: ICAL.Time },
  sourceId: string,
  recurring: boolean,
): CalendarEvent {
  const guests = guestsOf(item)
  const reminders = remindersOf(item)
  const text = (name: string): string | undefined => {
    const value = item.component.getFirstPropertyValue(name)
    return typeof value === 'string' && value !== '' ? value : undefined
  }
  const start = timeText(times.start)
  return {
    // A series has one UID; the start tells its occurrences apart.
    id: recurring ? `${item.uid}_${start}` : item.uid,
    uid: item.uid,
    sourceId,
    title: text('summary') ?? '(no title)',
    start,
    end: timeText(times.end),
    allDay: times.start.isDate,
    busy: text('transp')?.toUpperCase() !== 'TRANSPARENT',
    recurring,
    // A feed is a copy the calendar's owner publishes; nothing can be written back to it.
    editable: false,
    location: text('location'),
    description: text('description'),
    url: safeHttpUrl(text('url')),
    ...(guests.length === 0 ? {} : { guests }),
    ...(reminders.length === 0 ? {} : { reminders }),
  }
}

const overlaps = (times: { start: ICAL.Time; end: ICAL.Time }, range: TimeRange): boolean =>
  times.start.toJSDate() < range.end && times.end.toJSDate() > range.start

export const isCancelled = (event: ICAL.Event): boolean =>
  String(event.component.getFirstPropertyValue('status') ?? '').toUpperCase() === 'CANCELLED'

/** The events of an iCalendar text (RFC 5545), each series with its changed occurrences tied to it. */
export interface ReadCalendar {
  /** The calendar's own name (X-WR-CALNAME), when it has one. */
  name: string | undefined
  /** Events that do not repeat, and changed occurrences whose series is not in the text. */
  singles: ICAL.Event[]
  series: ICAL.Event[]
}

const parseIcs = Option.liftThrowable((text: string) => new ICAL.Component(ICAL.parse(text) as unknown[]))

/**
 * Reads iCalendar text. Throws when the text is no calendar. Times with a time zone use the zone's rules
 * from the text itself.
 */
export function readCalendar(text: string): ReadCalendar {
  // The parser's own words, such as "invalid line (no token)", say nothing to a user.
  const parsed = parseIcs(text).pipe(Option.filter((component) => component.name === 'vcalendar'))
  if (Option.isNone(parsed)) throw new Error(NOT_A_CALENDAR)
  const root = parsed.value

  // With no list of its own, ical.js gives a series every changed occurrence in the text at one of its
  // times, of whatever series. So each series gets only those with its own UID.
  const all = root
    .getAllSubcomponents('vevent')
    .filter((component) => component.hasProperty('dtstart') && Boolean(component.getFirstPropertyValue('uid')))
    .map((component) => new ICAL.Event(component, { exceptions: [] }))
  const masters = all.filter((event) => !event.isRecurrenceException())
  const uids = new Set(masters.map((event) => event.uid))
  const changedOf = Map.groupBy(
    all.filter((event) => event.isRecurrenceException()),
    (event) => event.uid,
  )
  for (const master of masters) {
    for (const changed of changedOf.get(master.uid) ?? []) master.relateException(changed)
  }
  // A changed occurrence whose series is not in the feed stands by itself.
  const singles = [
    ...masters.filter((event) => !event.isRecurring()),
    ...all.filter((e) => e.isRecurrenceException() && !uids.has(e.uid)),
  ]
  const series = masters.filter((event) => event.isRecurring())
  const name = root.getFirstPropertyValue('x-wr-calname')
  return { name: typeof name === 'string' && name !== '' ? name : undefined, singles, series }
}

function addOccurrences(events: CalendarEvent[], master: ICAL.Event, sourceId: string, range: TimeRange): void {
  if (isCancelled(master)) return
  const visited = new Set<ICAL.Event>()
  const occurrences = master.iterator()
  for (let count = 0; count < MAX_OCCURRENCES; count += 1) {
    const next = occurrences.next() as ICAL.Time | null
    if (!next || next.toJSDate() >= range.end) break
    const { item, startDate, endDate } = master.getOccurrenceDetails(next)
    if (item !== master) visited.add(item)
    const times = { start: startDate, end: endDate }
    if (!isCancelled(item) && overlaps(times, range)) events.push(toEvent(item, times, sourceId, true))
  }
  // An exception whose original RECURRENCE-ID falls after `range.end` can still be moved earlier into `range`.
  for (const changed of Object.values(master.exceptions)) {
    if (visited.has(changed) || isCancelled(changed)) continue
    const times = { start: changed.startDate, end: changed.endDate }
    if (overlaps(times, range)) events.push(toEvent(changed, times, sourceId, true))
  }
}

/** A calendar feed, read once; see `ParsedFeed`. */
export function parseFeed(text: string): ParsedFeed {
  const { name, singles, series } = readCalendar(text)
  return {
    name,
    eventsIn(sourceId, range) {
      const events = singles
        .filter((event) => !isCancelled(event) && overlaps({ start: event.startDate, end: event.endDate }, range))
        .map((event) => toEvent(event, { start: event.startDate, end: event.endDate }, sourceId, false))
      for (const master of series) addOccurrences(events, master, sourceId, range)
      return events
    },
  }
}
