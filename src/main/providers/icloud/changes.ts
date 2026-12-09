import ICAL from 'ical.js'

import type { EventChange, EventFields, ImportedEvent, InviteReply } from '../../../shared/types'
import { ICLOUD_TAG_PROPERTIES, readTag, storedTag, toICloud, type BlockTag } from '../../engine/tag'
import { isCancelled } from '../../feeds/ics'
import { localTimeZone, shiftNaive, toRRule } from '../edits'
import { invalid } from './dav'
import type { Principal } from './discovery'
import { replyAttendee, eventTimes, originalTime, owned, scheduled, unsupported, type Resource } from './resource'
import { calendarZone, inZone } from './zones'

/** Marks an iCloud event MyCal made as a block, from before blocks had a tag. */
export const BLOCK_MARKER = 'x-mycal-block'
const textFields = { title: 'summary', description: 'description', location: 'location' } as const
const recurrenceProperties = ['rrule', 'rdate', 'exdate', 'exrule']
const address = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9.-]+$/iu

const inputDay = (value: string): ICAL.Time | undefined =>
  /^\d{4}-\d\d-\d\d$/u.test(value) && new Date(`${value}T00:00:00Z`).toISOString().startsWith(value)
    ? ICAL.Time.fromDateString(value)
    : undefined

function inputInstant(value: string): ICAL.Time | undefined {
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?(?:Z|[+-]\d\d:\d\d)$/u.test(value)) return undefined
  const date = new Date(value)
  return Number.isFinite(date.getTime()) ? ICAL.Time.fromJSDate(date, true) : undefined
}

function inputTime(value: string, allDay: boolean): ICAL.Time {
  const time = allDay ? inputDay(value) : inputInstant(value)
  if (time === undefined) throw unsupported('The iCloud event has an invalid date or time.')
  return time
}

function writeTimes(item: ICAL.Event, start: ICAL.Time, end: ICAL.Time): void {
  if (start.compare(end) >= 0) throw unsupported('The event must end after it starts.')
  item.startDate = start
  if (item.component.hasProperty('duration')) item.duration = end.subtractDateTz(start)
  else item.endDate = end
}

function setText(item: ICAL.Event, key: string, value: string | undefined): void {
  if (value === undefined || value === '') item.component.removeAllProperties(key)
  else item.component.updatePropertyWithValue(key, value)
}

function writeRepeat(item: ICAL.Event, repeat: EventFields['repeat']): void {
  for (const property of recurrenceProperties) item.component.removeAllProperties(property)
  if (repeat)
    item.component.addPropertyWithValue('rrule', ICAL.Recur.fromString(toRRule(repeat, item.startDate.isDate)))
}

function writeGuests(item: ICAL.Event, guests: string[], principal: Principal): void {
  const emails = [...new Set(guests.map((email) => email.toLowerCase()))].toSorted()
  if (emails.some((email) => !address.test(email) || principal.addresses.has(`mailto:${email}`))) {
    throw unsupported('An iCloud guest address is invalid or belongs to the organizer.')
  }
  for (const attendee of item.attendees) {
    const value = String(attendee.getFirstValue())
    if (owned(attendee, principal)) continue
    if (!value.toLowerCase().startsWith('mailto:')) {
      throw unsupported('This iCloud guest list uses addresses MyCal cannot safely edit.')
    }
    const index = emails.indexOf(value.slice(7).toLowerCase())
    if (index === -1) item.component.removeProperty(attendee)
    else emails.splice(index, 1)
  }
  for (const email of emails) {
    const attendee = item.component.addPropertyWithValue('attendee', `mailto:${email}`)
    attendee.setParameter('partstat', 'NEEDS-ACTION')
    attendee.setParameter('rsvp', 'TRUE')
  }
}

export function addOrganizer(item: ICAL.Event, principal: Principal): void {
  const organizer = [...principal.addresses].find((key) => key.startsWith('mailto:'))
  if (organizer === undefined)
    throw unsupported('iCloud did not advertise an organizer email address for this account.')
  item.component.addPropertyWithValue('organizer', organizer)
}

export function newResource(
  fields: EventFields,
  uid: string,
  principal: Principal,
  stamp: Date,
  imported?: ImportedEvent,
): Resource {
  if (fields.special) throw unsupported('iCloud does not support this event type.')
  const root = new ICAL.Component('vcalendar')
  root.addPropertyWithValue('version', '2.0')
  root.addPropertyWithValue('prodid', '-//MyCal//MyCal Calendar//EN')
  const master = new ICAL.Event(new ICAL.Component('vevent'))
  root.addSubcomponent(master.component)
  master.uid = uid
  master.component.addPropertyWithValue('dtstamp', ICAL.Time.fromJSDate(stamp, true))
  const zone =
    (fields.repeat || imported?.series) && !fields.allDay
      ? calendarZone(root, imported?.timeZone ?? localTimeZone())
      : ICAL.Timezone.utcTimezone
  writeTimes(
    master,
    inZone(inputTime(fields.start, fields.allDay), zone),
    inZone(inputTime(fields.end, fields.allDay), zone),
  )
  for (const field of Object.keys(textFields) as (keyof typeof textFields)[])
    setText(master, textFields[field], fields[field])
  setText(master, 'transp', fields.busy ? 'OPAQUE' : 'TRANSPARENT')
  writeRepeat(master, fields.repeat)
  if (imported?.series) writeImportedSeries(root, master, imported.series, fields.allDay, zone)
  if ((fields.guests?.length ?? 0) > 0 && fields.guests !== undefined) {
    addOrganizer(master, principal)
    writeGuests(master, fields.guests, principal)
  }
  return { root, master, exceptions: new Map() }
}

function writeImportedSeries(
  root: ICAL.Component,
  master: ICAL.Event,
  series: NonNullable<ImportedEvent['series']>,
  allDay: boolean,
  zone: ICAL.Timezone,
): void {
  for (const line of series.lines) {
    if (!/^(?:RRULE|RDATE)[;:][^\r\n]+$/u.test(line)) throw invalid()
    const property = ICAL.Property.fromString(line)
    const tzid = property.getParameter('tzid')
    if (typeof tzid === 'string') calendarZone(root, tzid)
    master.component.addProperty(property)
  }
  for (const skipped of series.skipped) {
    addExdate(master, inZone(inputTime(skipped, allDay), zone))
  }
}

function instance(resource: Resource, key: string): ICAL.Event {
  const existing = resource.exceptions.get(key)
  if (existing) return existing
  const time = originalTime(resource, key)
  const { startDate, endDate } = resource.master.getOccurrenceDetails(time)
  const component = new ICAL.Component(structuredClone(resource.master.component.toJSON() as unknown[]))
  resource.root.addSubcomponent(component)
  const item = new ICAL.Event(component, { exceptions: [] })
  for (const property of recurrenceProperties) component.removeAllProperties(property)
  item.recurrenceId = time
  writeTimes(item, startDate, endDate)
  return item
}

function timeInZone(value: string, original: ICAL.Time, allDay: boolean): ICAL.Time {
  const time = inputTime(value, allDay)
  return original.isDate ? time : inZone(time, original.zone)
}

const clockMs = (time: ICAL.Time): number =>
  Date.parse(`${time.toString().replace(/Z$/u, '')}${time.isDate ? 'T00:00:00' : ''}Z`)

function shiftSeries(base: ICAL.Time, shown: ICAL.Time, wanted: ICAL.Time): ICAL.Time {
  const shifted = shiftNaive(base.toString(), clockMs(wanted) - clockMs(shown))
  const result = base.isDate ? ICAL.Time.fromDateString(shifted) : ICAL.Time.fromDateTimeString(shifted)
  result.zone = base.zone
  return result
}

const hasExceptions = ({ master, exceptions }: Resource): boolean =>
  exceptions.size > 0 || master.component.hasProperty('rdate') || master.component.hasProperty('exdate')

const DAY_PARTS = ['BYDAY', 'BYMONTHDAY', 'BYWEEKNO', 'BYMONTH', 'BYYEARDAY'] as const
const dayConstraint = (item: ICAL.Event): boolean =>
  item.component.getAllProperties('rrule').some((property) => {
    const value = property.getFirstValue()
    return value instanceof ICAL.Recur && DAY_PARTS.some((part) => (value.parts[part]?.length ?? 0) > 0)
  })

const hasUntil = (item: ICAL.Event): boolean =>
  item.component.getAllProperties('rrule').some((property) => {
    const value = property.getFirstValue()
    return value instanceof ICAL.Recur && Boolean(value.until)
  })

const DAY_MS = 24 * 60 * 60 * 1000
const dayMs = (time: ICAL.Time): number => Date.parse(`${time.toString().slice(0, 10)}T00:00:00Z`)

function shiftUntil(item: ICAL.Event, before: ICAL.Time, after: ICAL.Time): void {
  const shift = clockMs(after) - clockMs(before)
  if (shift === 0) return
  for (const property of item.component.getAllProperties('rrule')) {
    const value = property.getFirstValue()
    if (!(value instanceof ICAL.Recur) || !value.until) continue
    const until = value.until
    const utc = until.zone === ICAL.Timezone.utcTimezone
    const inSeriesZone = utc ? inZone(until, before.zone) : until
    const moved = inSeriesZone.clone()
    // ical.js ignores extra seconds when `isDate` is true, so all-day UNTIL values must shift by days.
    if (until.isDate) moved.adjust(Math.round((dayMs(after) - dayMs(before)) / DAY_MS), 0, 0, 0)
    else moved.adjust(0, 0, 0, shift / 1000)
    value.until = utc ? ICAL.Time.fromJSDate(moved.toJSDate(), true) : moved
    property.setValue(value)
  }
}

function boundedCount(item: ICAL.Event): number {
  const occurrences = item.iterator()
  for (let count = 0; count < 30_000; count += 1) {
    const next = occurrences.next() as ICAL.Time | null | undefined
    if (next === null || next === undefined) return count
  }
  throw unsupported('This series is too long to check. Move just this event.')
}

function patchTimes(resource: Resource, item: ICAL.Event, fields: EventFields, seriesKey?: string): void {
  const current = eventTimes(item)
  let start = timeInZone(fields.start, current.start, fields.allDay)
  let end = timeInZone(fields.end, current.end, fields.allDay)
  let originalCount: number | undefined
  if (seriesKey !== undefined) {
    if (hasExceptions(resource) || current.start.isDate !== fields.allDay) {
      throw unsupported('Change one occurrence at a time for this iCloud series.')
    }
    const observed = resource.master.getOccurrenceDetails(originalTime(resource, seriesKey))
    if (
      fields.repeat === undefined &&
      dayConstraint(item) &&
      start.toString().slice(0, 10) !== observed.startDate.toString().slice(0, 10)
    ) {
      throw unsupported(
        'This iCloud repeat rule fixes which days the events fall on. Change the rule or move just this event.',
      )
    }
    start = shiftSeries(current.start, observed.startDate, start)
    end = shiftSeries(current.end, observed.endDate, end)
    if (fields.repeat === undefined && clockMs(start) !== clockMs(current.start) && hasUntil(item)) {
      originalCount = boundedCount(item)
      shiftUntil(item, current.start, start)
    }
  }
  writeTimes(item, start, end)
  if (originalCount !== undefined && boundedCount(item) !== originalCount)
    throw unsupported('That move changes the number of occurrences. Change the repeat rule or move just this event.')
  if (scheduled(resource)) item.sequence += 1
}

function patchRepeat(resource: Resource, item: ICAL.Event, repeat: Required<EventFields>['repeat']): void {
  if (hasExceptions(resource)) {
    throw unsupported('The repeat rule cannot change while this iCloud series has extra or skipped occurrences.')
  }
  if (
    repeat !== null &&
    !item.startDate.isDate &&
    !resource.master.isRecurring() &&
    item.startDate.zone === ICAL.Timezone.utcTimezone
  ) {
    const zone = calendarZone(resource.root, localTimeZone())
    writeTimes(item, inZone(item.startDate, zone), inZone(item.endDate, zone))
  }
  writeRepeat(item, repeat)
}

const timingChanged = (previous: EventFields, fields: EventFields): boolean =>
  previous.start !== fields.start || previous.end !== fields.end || previous.allDay !== fields.allDay
const changedGuests = (previous: EventFields, fields: EventFields): boolean =>
  fields.guests !== undefined &&
  JSON.stringify(fields.guests.toSorted()) !== JSON.stringify((previous.guests ?? []).toSorted())

export function patch(resource: Resource, change: EventChange, principal: Principal, key?: string): boolean {
  const { previous, fields, scope } = change
  if (fields.special) throw unsupported('iCloud does not support this event type.')
  const timing = timingChanged(previous, fields)
  const guests = changedGuests(previous, fields)
  const edits = (Object.keys(textFields) as (keyof typeof textFields)[]).filter(
    (field) => previous[field] !== fields[field],
  )
  if (!timing && !guests && edits.length === 0 && previous.busy === fields.busy && fields.repeat === undefined)
    return false
  const single = scope === 'this' && key !== undefined
  if (single && fields.repeat !== undefined) throw unsupported('Change the repeat rule for the whole series.')
  const item = single ? instance(resource, key) : resource.master
  if (isCancelled(item)) throw unsupported('This occurrence was cancelled.')
  if (timing) patchTimes(resource, item, fields, scope === 'all' ? key : undefined)
  for (const field of edits) patchText(item, field, fields[field])
  if (previous.busy !== fields.busy) setText(item, 'transp', fields.busy ? 'OPAQUE' : 'TRANSPARENT')
  if (fields.repeat !== undefined) patchRepeat(resource, item, fields.repeat)
  if (guests && fields.guests !== undefined) writeGuests(item, fields.guests, principal)
  return true
}

function patchText(item: ICAL.Event, field: keyof typeof textFields, value: string | undefined): void {
  setText(item, textFields[field], value)
  if (field !== 'location') return
  const stale = item.component
    .getAllProperties()
    .filter(({ name }) => name === 'x-apple-structured-location' || name.startsWith('x-apple-travel-'))
  for (const property of stale) item.component.removeProperty(property)
}

/** Puts MyCal's tag on a block, with the old marker that keeps other code from treating it as a plain event; null takes both off. */
export function writeTag(item: ICAL.Event, tag: BlockTag | null): void {
  for (const property of [...ICLOUD_TAG_PROPERTIES, BLOCK_MARKER]) item.component.removeAllProperties(property)
  if (tag === null) return
  if (readTag(storedTag(tag)).kind !== 'tag') throw invalid()
  item.component.addPropertyWithValue(BLOCK_MARKER, '1')
  for (const [name, value] of toICloud(tag)) item.component.addPropertyWithValue(name, value)
}

export function exclude(resource: Resource, key: string): void {
  const original = originalTime(resource, key).convertToZone(resource.master.startDate.zone)
  const existing = resource.exceptions.get(key)
  if (existing !== undefined) resource.root.removeSubcomponent(existing.component)
  addExdate(resource.master, original)
}

function addExdate(item: ICAL.Event, original: ICAL.Time): void {
  const property = new ICAL.Property('exdate')
  if (
    !original.isDate &&
    original.zone !== ICAL.Timezone.utcTimezone &&
    original.zone !== ICAL.Timezone.localTimezone
  ) {
    property.setParameter('tzid', original.zone.tzid)
  }
  property.setValue(original)
  item.component.addProperty(property)
}

const partstats: Record<InviteReply, string> = { accepted: 'ACCEPTED', maybe: 'TENTATIVE', declined: 'DECLINED' }

/** Gives the answer to the changed occurrences that have none of their own yet; returns their keys. */
function answerOpen(resource: Resource, principal: Principal, status: string): string[] {
  const answered: string[] = []
  for (const [original, item] of resource.exceptions) {
    const attendee = replyAttendee(resource, item, principal)
    const saved = attendee?.getParameter('partstat')
    if (attendee && (saved === null || saved === undefined || saved === 'NEEDS-ACTION')) {
      attendee.setParameter('partstat', status)
      answered.push(original)
    }
  }
  return answered
}

function replyAs(resource: Resource, principal: Principal, item: ICAL.Event): ICAL.Property {
  const attendee = replyAttendee(resource, item, principal)
  if (!attendee) throw unsupported('The iCloud account cannot answer this invitation.')
  return attendee
}

export function patchReply(
  resource: Resource,
  principal: Principal,
  reply: InviteReply,
  key?: string,
): (string | undefined)[] {
  const current = (key === undefined ? undefined : resource.exceptions.get(key)) ?? resource.master
  const self = replyAs(resource, principal, current)
  const status = partstats[reply]
  const changed: (string | undefined)[] = []
  if (self.getParameter('partstat') !== status) {
    const target =
      key !== undefined && current === resource.master ? replyAs(resource, principal, instance(resource, key)) : self
    target.setParameter('partstat', status)
    changed.push(key)
  }
  if (key === undefined) changed.push(...answerOpen(resource, principal, status))
  return changed
}

export function confirmsReply(resource: Resource, principal: Principal, reply: InviteReply, key?: string): boolean {
  const item = key === undefined ? resource.master : resource.exceptions.get(key)
  return !!item && replyAs(resource, principal, item).getParameter('partstat') === partstats[reply]
}
