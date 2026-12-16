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

/** Event fields extracted once from a VEVENT, independent of `sourceId` and occurrence start/end. */
interface EventTemplate {
  uid: string
  title: string
  busy: boolean
  location: string | undefined
  description: string | undefined
  url: string | undefined
  guests: Guest[]
  reminders: number[]
}

function templateOf(item: ICAL.Event): EventTemplate {
  const text = (name: string): string | undefined => {
    const value = item.component.getFirstPropertyValue(name)
    return typeof value === 'string' && value !== '' ? value : undefined
  }
  return {
    uid: item.uid,
    title: text('summary') ?? '(no title)',
    busy: text('transp')?.toUpperCase() !== 'TRANSPARENT',
    location: text('location'),
    description: text('description'),
    url: safeHttpUrl(text('url')),
    guests: guestsOf(item),
    reminders: remindersOf(item),
  }
}

function materialize(
  tpl: EventTemplate,
  times: { start: ICAL.Time; end: ICAL.Time },
  sourceId: string,
  recurring: boolean,
): CalendarEvent {
  const start = timeText(times.start)
  return {
    // A series has one UID; the start tells its occurrences apart.
    id: recurring ? `${tpl.uid}_${start}` : tpl.uid,
    uid: tpl.uid,
    sourceId,
    title: tpl.title,
    start,
    end: timeText(times.end),
    allDay: times.start.isDate,
    busy: tpl.busy,
    recurring,
    // A feed is a copy the calendar's owner publishes; nothing can be written back to it.
    editable: false,
    location: tpl.location,
    description: tpl.description,
    url: tpl.url,
    ...(tpl.guests.length === 0 ? {} : { guests: tpl.guests }),
    ...(tpl.reminders.length === 0 ? {} : { reminders: tpl.reminders }),
  }
}

/** One event or one occurrence of a series, as MyCal shows it. `item` holds its texts; a changed occurrence has its own. */
function toEvent(
  item: ICAL.Event,
  times: { start: ICAL.Time; end: ICAL.Time },
  sourceId: string,
  recurring: boolean,
): CalendarEvent {
  return materialize(templateOf(item), times, sourceId, recurring)
}

interface IndexedSingle {
  startMs: number
  endMs: number
  event: Omit<CalendarEvent, 'sourceId'>
}

interface IndexedSeries {
  master: ICAL.Event
  template: EventTemplate
  durationMs: number
  exceptions: { event: ICAL.Event; startMs: number; endMs: number }[]
}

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

/** Pad around a queried range when caching expanded recurring occurrences so nearby queries hit memory. */
const CACHE_PAD_MS = 45 * 24 * 60 * 60 * 1000

const timeMs = (time: ICAL.Time): number =>
  time.zone === ICAL.Timezone.utcTimezone ? time.toUnixTime() * 1000 : time.toJSDate().getTime()

function addOccurrences(events: IndexedSingle[], indexed: IndexedSeries, range: TimeRange): void {
  const { master, template, durationMs, exceptions } = indexed
  const rangeStart = range.start.getTime()
  const rangeEnd = range.end.getTime()
  const visited = new Set<ICAL.Event>()
  const occurrences = master.iterator()
  for (let count = 0; count < MAX_OCCURRENCES; count += 1) {
    const next = occurrences.next() as ICAL.Time | null
    if (!next) break
    const nextStart = timeMs(next)
    if (nextStart >= rangeEnd) break
    // Fast-forward past historical occurrences without allocating occurrence details; any exception moved into
    // `range` from before `rangeStart` stays unvisited and is picked up by the exception loop below.
    if (nextStart + durationMs <= rangeStart) continue
    const { item, startDate, endDate } = master.getOccurrenceDetails(next)
    if (item !== master) visited.add(item)
    const startMs = timeMs(startDate)
    const endMs = timeMs(endDate)
    if (startMs >= rangeEnd || endMs <= rangeStart) continue
    const times = { start: startDate, end: endDate }
    if (item === master) {
      const { sourceId: _, ...rest } = materialize(template, times, '', true)
      events.push({ startMs, endMs, event: rest })
      continue
    }
    if (!isCancelled(item)) {
      const { sourceId: _, ...rest } = toEvent(item, times, '', true)
      events.push({ startMs, endMs, event: rest })
    }
  }
  // An exception whose original RECURRENCE-ID falls outside the walked range can still be moved into `range`.
  for (const changed of exceptions) {
    if (visited.has(changed.event)) continue
    if (changed.startMs < rangeEnd && changed.endMs > rangeStart) {
      const { sourceId: _, ...rest } = toEvent(
        changed.event,
        { start: changed.event.startDate, end: changed.event.endDate },
        '',
        true,
      )
      events.push({ startMs: changed.startMs, endMs: changed.endMs, event: rest })
    }
  }
}

/** A calendar feed, read once; see `ParsedFeed`. */
export function parseFeed(text: string): ParsedFeed {
  const { name, singles, series } = readCalendar(text)
  // Pre-index non-recurring events into compact plain records so `eventsIn` avoids touching `ical.js` DOM.
  const indexedSingles: IndexedSingle[] = singles
    .filter((event) => !isCancelled(event))
    .map((event) => {
      const { sourceId: _, ...rest } = toEvent(event, { start: event.startDate, end: event.endDate }, '', false)
      return {
        startMs: timeMs(event.startDate),
        endMs: timeMs(event.endDate),
        event: rest,
      }
    })
  const indexedSeries: IndexedSeries[] = series
    .filter((master) => !isCancelled(master))
    .map((master) => ({
      master,
      template: templateOf(master),
      durationMs: Math.max(0, timeMs(master.endDate) - timeMs(master.startDate)),
      exceptions: Object.values(master.exceptions)
        .filter((changed) => !isCancelled(changed))
        .map((changed) => ({
          event: changed,
          startMs: timeMs(changed.startDate),
          endMs: timeMs(changed.endDate),
        })),
    }))
  let seriesCache: { startMs: number; endMs: number; items: IndexedSingle[] } | undefined

  const seriesEventsFor = (rangeStart: number, rangeEnd: number): IndexedSingle[] => {
    if (indexedSeries.length === 0) return []
    if (seriesCache !== undefined && seriesCache.startMs <= rangeStart && seriesCache.endMs >= rangeEnd) {
      return seriesCache.items
    }
    const windowStart = rangeStart - CACHE_PAD_MS
    const windowEnd = rangeEnd + CACHE_PAD_MS
    const windowRange: TimeRange = { start: new Date(windowStart), end: new Date(windowEnd) }
    const items: IndexedSingle[] = []
    for (const indexed of indexedSeries) addOccurrences(items, indexed, windowRange)
    seriesCache = { startMs: windowStart, endMs: windowEnd, items }
    return items
  }

  return {
    name,
    eventsIn(sourceId, range) {
      const rangeStart = range.start.getTime()
      const rangeEnd = range.end.getTime()
      const events: CalendarEvent[] = []
      for (const item of indexedSingles) {
        if (item.startMs < rangeEnd && item.endMs > rangeStart) events.push({ ...item.event, sourceId })
      }
      for (const item of seriesEventsFor(rangeStart, rangeEnd)) {
        if (item.startMs < rangeEnd && item.endMs > rangeStart) events.push({ ...item.event, sourceId })
      }
      return events
    },
  }
}
