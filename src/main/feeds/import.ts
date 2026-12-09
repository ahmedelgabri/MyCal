import { Option } from 'effect'
import type ICAL from 'ical.js'

import type { ImportedEvent, ImportedSeries } from '../../shared/types'
import { fromRRule } from '../providers/edits'
import { isCancelled, readCalendar, timeText } from './ics'

/** A series is walked to count its times; this stops one that is far too long. */
const MAX_COUNTED = 5000

/** A zone every calendar knows by this name. Outlook writes names of its own, such as "W. Europe Standard Time". */
function knownZone(time: ICAL.Time): string | undefined {
  const name = time.zone?.tzid
  if (name === undefined || name === 'floating') return undefined
  return Option.getOrUndefined(resolvedZone(name))
}

/** The zone's own name, or none for a name `Intl` does not know: it throws on those. */
const resolvedZone = Option.liftThrowable(
  (name: string): string => new Intl.DateTimeFormat('en', { timeZone: name }).resolvedOptions().timeZone,
)

function organizerOf(event: ICAL.Event): string | undefined {
  const property = event.component.getFirstProperty('organizer')
  if (!property) return undefined
  const name = property.getParameter('cn')
  if (typeof name === 'string' && name !== '') return name
  const address = String(property.getFirstValue() ?? '')
  return address.toLowerCase().startsWith('mailto:') ? address.slice('mailto:'.length) : undefined
}

function single(event: ICAL.Event, uid: string): ImportedEvent {
  const text = (name: string): string | undefined => {
    const value = event.component.getFirstPropertyValue(name)
    return typeof value === 'string' && value !== '' ? value : undefined
  }
  const [location, description, organizer, timeZone] = [
    text('location'),
    text('description'),
    organizerOf(event),
    knownZone(event.startDate),
  ]
  return {
    uid,
    title: text('summary') ?? '(no title)',
    start: timeText(event.startDate),
    end: timeText(event.endDate),
    allDay: event.startDate.isDate,
    busy: text('transp') !== 'TRANSPARENT',
    ...(location === undefined ? {} : { location }),
    ...(description === undefined ? {} : { description }),
    ...(timeZone === undefined ? {} : { timeZone }),
    guests: event.attendees.length,
    ...(organizer === undefined ? {} : { organizer }),
  }
}

/** How often a series happens and when for the last time; neither when it has no end. */
function extent(master: ICAL.Event): Pick<ImportedSeries, 'count' | 'last'> {
  const rules = master.component.getAllProperties('rrule').map((rule) => rule.getFirstValue() as ICAL.Recur)
  if (rules.some((rule) => !rule.isFinite())) return {}
  const times = master.iterator()
  let count = 0
  let last: ICAL.Time | undefined
  let next = times.next() as ICAL.Time | null
  for (; next && count < MAX_COUNTED; next = times.next() as ICAL.Time | null) {
    count += 1
    last = next
  }
  if (next) return {}
  return last ? { count, last: timeText(last) } : {}
}

function seriesOf(master: ICAL.Event, changed: ICAL.Event[]): ImportedSeries {
  const rules = master.component.getAllProperties('rrule').map((rule) => `RRULE:${String(rule.getFirstValue())}`)
  const extraDays = master.component
    .getAllProperties('rdate')
    .map((days) => days.toICALString().replaceAll(/\r?\n[ \t]/gu, ''))
  const leftOut = master.component
    .getAllProperties('exdate')
    .flatMap((days) => days.getValues() as ICAL.Time[])
    .map(timeText)
  const rule = fromRRule([...rules, ...extraDays], master.startDate.toJSDate())
  return {
    lines: [...rules, ...extraDays],
    rule: rule === 'other' ? null : rule,
    ...extent(master),
    skipped: [...new Set([...leftOut, ...changed.map((event) => timeText(event.recurrenceId))])],
    moved: changed.filter((event) => !isCancelled(event)).length,
  }
}

/**
 * The events of an .ics file, for an import. A series is one event with its rule. A time of a series that
 * the file moved is an event of its own, and the series leaves that time out: every calendar can take
 * that, where a changed occurrence needs the series' ID at each provider.
 */
export function readImport(text: string): ImportedEvent[] {
  const { singles, series } = readCalendar(text)
  return [
    ...singles.filter((event) => !isCancelled(event)).map((event) => single(event, event.uid)),
    ...series
      .filter((master) => !isCancelled(master))
      .flatMap((master) => {
        const changed = Object.values(master.exceptions)
        return [
          { ...single(master, master.uid), series: seriesOf(master, changed) },
          ...changed
            .filter((event) => !isCancelled(event))
            .map((event) => single(event, `${event.uid}-${timeText(event.recurrenceId)}`)),
        ]
      }),
  ].toSorted((a, b) => new Date(a.start).getTime() - new Date(b.start).getTime())
}
