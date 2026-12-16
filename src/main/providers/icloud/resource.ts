import { Effect } from 'effect'
import ICAL from 'ical.js'

import { type BadAnswer, NotSupported } from '../../../shared/errors'
import type { CalendarEvent, CurrentRepeat, Guest, InviteResponse } from '../../../shared/types'
import { fromICloud } from '../../engine/tag'
import { isCancelled, remindersOf, timeText } from '../../feeds/ics'
import { fromRRule } from '../edits'
import type { TimeRange } from '../types'
import { invalid, validName } from './dav'
import { addressKey, type Collection, type Principal } from './discovery'
import { strong } from './ids'

export const unsupported = (message: string): NotSupported => new NotSupported({ message })
export const recurrenceKey = (time: ICAL.Time): string => timeText(time)
const eventId = (name: string, key?: string): string => (key === undefined ? name : `${name}/${key}`)

export function splitEventId(id: string): { name: string; key?: string } {
  const [name, key, ...rest] = id.split('/')
  if (
    name === undefined ||
    !validName(name) ||
    rest.length > 0 ||
    (key !== undefined && !/^\d{4}-\d\d-\d\d(?:T\d\d:\d\d:\d\d\.000Z)?$/u.test(key))
  )
    throw invalid()
  return { name, key }
}

export interface Resource {
  root: ICAL.Component
  master: ICAL.Event
  exceptions: Map<string, ICAL.Event>
}

function checkZone(root: ICAL.Component, property: ICAL.Property): void {
  const tzid = property.getParameter('tzid')
  if (typeof tzid !== 'string') return
  const zone = root.getTimeZoneByID(tzid)
  if (zone === null || zone === undefined) throw invalid()
}

function checkTimes(root: ICAL.Component, event: ICAL.Event): void {
  for (const name of ['dtstart', 'dtend', 'recurrence-id', 'rdate', 'exdate']) {
    for (const property of event.component.getAllProperties(name)) checkZone(root, property)
  }
}

function calendarComponent(body: string): ICAL.Component {
  if (
    !/^BEGIN:VCALENDAR\r?\n/iu.test(body) ||
    !/\r?\nEND:VCALENDAR\s*$/iu.test(body) ||
    /\r?\nEND:VCALENDAR\s*\S/iu.test(body)
  )
    throw invalid()
  const root = new ICAL.Component(ICAL.parse(body) as unknown[])
  if (root.name !== 'vcalendar' || root.hasProperty('method')) throw invalid()
  return root
}

function exceptionKey(event: ICAL.Event): string {
  const recurrenceRange = event.component.getFirstProperty('recurrence-id')?.getParameter('range')
  if (recurrenceRange !== null && recurrenceRange !== undefined) throw invalid()
  if (!isCancelled(event) && !event.component.hasProperty('dtstart')) throw invalid()
  return recurrenceKey(event.recurrenceId)
}

function resourceOf(body: string, forDisplay: boolean): Resource {
  const root = calendarComponent(body)
  const events = root.getAllSubcomponents('vevent').map((component) => new ICAL.Event(component, { exceptions: [] }))
  const masters = events.filter((event) => !event.isRecurrenceException())
  const standalone = forDisplay && masters.length === 0 && events.length === 1
  const master = standalone ? events[0] : masters.length === 1 ? masters[0] : undefined
  if (master === undefined || !master.component.hasProperty('dtstart')) throw invalid()
  const uid = master.component.getFirstPropertyValue('uid')
  if (typeof uid !== 'string' || uid.trim() === '') throw invalid()
  const exceptions = new Map<string, ICAL.Event>()
  for (const event of events) {
    if (event.uid !== uid || event.component.getAllProperties('uid').length !== 1) throw invalid()
    checkTimes(root, event)
    if (!event.isRecurrenceException()) continue
    const key = exceptionKey(event)
    if (standalone) continue
    if (exceptions.has(key) || event.recurrenceId.isDate !== master.startDate.isDate) throw invalid()
    exceptions.set(key, event)
  }
  if (exceptions.size > 0 && !master.isRecurring()) throw invalid()
  return { root, master, exceptions }
}

/** The event in a resource, with its changed occurrences. What ical.js cannot read is an invalid answer too. */
export const readResource = (body: string, forDisplay = false): Effect.Effect<Resource, BadAnswer> =>
  Effect.try({ try: () => resourceOf(body, forDisplay), catch: invalid })

function occurrencesOf(body: string): { resource: Resource; key: string }[] {
  const root = calendarComponent(body)
  const events = root.getAllSubcomponents('vevent').map((component) => new ICAL.Event(component, { exceptions: [] }))
  const uid = events[0]?.uid
  const keys = new Set<string>()
  return events.map((event) => {
    const key = exceptionKey(event)
    if (
      uid === undefined ||
      uid === '' ||
      event.uid !== uid ||
      event.component.getAllProperties('uid').length !== 1 ||
      keys.has(key)
    ) {
      throw invalid()
    }
    keys.add(key)
    checkTimes(root, event)
    return { resource: { root, master: event, exceptions: new Map<string, ICAL.Event>() }, key }
  })
}

/**
 * What a resource shows. An invitation to some occurrences of someone else's series has no main event:
 * each occurrence is then an event of its own, under its original time as its key.
 */
export function readShown(body: string): Effect.Effect<{ resource: Resource; key?: string }[], BadAnswer> {
  const count = (pattern: RegExp): number => body.match(pattern)?.length ?? 0
  const occurrences = count(/^RECURRENCE-ID[;:]/gmu)
  if (occurrences < 2 || occurrences !== count(/^BEGIN:VEVENT\r?$/gmu))
    return readResource(body, true).pipe(Effect.map((resource) => [{ resource }]))
  return Effect.try({ try: () => occurrencesOf(body), catch: invalid })
}

const textOf = (item: ICAL.Event, name: string): string | undefined => {
  const value = item.component.getFirstPropertyValue(name)
  return typeof value === 'string' && value !== '' ? value : undefined
}

export const scheduled = ({ master, exceptions }: Resource): boolean =>
  [master, ...exceptions.values()].some(
    (event) => event.attendees.length > 0 || event.component.hasProperty('organizer'),
  )

export const owned = (property: ICAL.Property, principal: Principal): boolean => {
  const key = addressKey(String(property.getFirstValue()), principal.home)
  return key !== undefined && principal.addresses.has(key)
}

export const organizerOf = (item: ICAL.Event): ICAL.Property | undefined => {
  const organizers = item.component.getAllProperties('organizer')
  return organizers.length === 1 ? organizers[0] : undefined
}

export const serverAgent = (property: ICAL.Property): boolean => {
  const agent = property.getParameter('schedule-agent')
  return agent === undefined || agent === null || agent === 'SERVER'
}

const replies: Record<string, InviteResponse> = { ACCEPTED: 'accepted', TENTATIVE: 'maybe', DECLINED: 'declined' }
const response = (attendee: ICAL.Property): InviteResponse =>
  replies[String(attendee.getParameter('partstat')).toUpperCase()] ?? 'pending'

const conferenceUrl = (item: ICAL.Event): string | undefined => {
  const candidate = textOf(item, 'conference') ?? textOf(item, 'x-apple-conference-url')
  const url = candidate === undefined ? null : URL.parse(candidate)
  return url?.protocol === 'https:' && !url.username && !url.password ? url.href : undefined
}

const guestList = (item: ICAL.Event, principal: Principal): Guest[] =>
  item.attendees.map((attendee) => {
    const address = String(attendee.getFirstValue())
    const email = address.toLowerCase().startsWith('mailto:') ? address.slice(7) : attendee.getParameter('email')
    const name = attendee.getParameter('cn')
    return {
      email: typeof email === 'string' ? email : '',
      name: typeof name === 'string' ? name : undefined,
      response: response(attendee),
      self: owned(attendee, principal),
    }
  })

function canReply(item: ICAL.Event, principal: Principal): ICAL.Property | undefined {
  const organizer = organizerOf(item)
  if (!organizer || owned(organizer, principal) || !serverAgent(organizer) || isCancelled(item)) return undefined
  const matches = item.attendees.filter((attendee) => owned(attendee, principal))
  const [self] = matches
  return matches.length === 1 && self && serverAgent(self) ? self : undefined
}

export function replyAttendee(resource: Resource, item: ICAL.Event, principal: Principal): ICAL.Property | undefined {
  const address = (property: ICAL.Property | undefined): string | undefined =>
    addressKey(String(property?.getFirstValue()), principal.home)
  const organizer = address(organizerOf(resource.master))
  const master = canReply(resource.master, principal)
  const attendee = canReply(item, principal)
  if (!master || !attendee || organizer === undefined || organizer !== address(organizerOf(item))) return undefined
  return address(master) === address(attendee) ? attendee : undefined
}

interface Times {
  start: ICAL.Time
  end: ICAL.Time
}
export const eventTimes = (item: ICAL.Event): Times => ({ start: item.startDate, end: item.endDate })
const repairedTimes = ({ start, end }: Times): Times => {
  if (start.compare(end) > 0 || start.isDate !== end.isDate) throw invalid()
  if (start.compare(end) !== 0) return { start, end }
  const visibleEnd = end.clone()
  visibleEnd.addDuration(ICAL.Duration.fromSeconds(start.isDate ? 86_400 : 1))
  return { start, end: visibleEnd }
}

export interface MeetingAccess {
  organize: boolean
  reply: boolean
  move?: boolean
}

type Actions = Pick<CalendarEvent, 'editable' | 'deletable' | 'deleteScope' | 'replyable' | 'movable' | 'scheduling'>
const organizerMayEdit = (item: ICAL.Event, principal: Principal, recurring: boolean): boolean => {
  const organizer = organizerOf(item)
  return !recurring && organizer !== undefined && owned(organizer, principal) && serverAgent(organizer)
}

function actionsFor(
  resource: Resource,
  item: ICAL.Event,
  collection: Collection,
  principal: Principal,
  versioned: boolean,
  access: MeetingAccess,
  recurring: boolean,
): Actions {
  const meeting = scheduled(resource)
  const organizerAccess = access.organize && collection.own
  const changeable =
    versioned && (!meeting || (organizerAccess && organizerMayEdit(item, principal, recurring))) && !isCancelled(item)
  const editable = changeable && collection.edit
  const deletable = changeable && (collection.remove || (recurring && collection.edit))
  const deleteScope =
    recurring && deletable && collection.remove !== collection.edit ? (collection.remove ? 'all' : 'this') : undefined
  const replyable =
    versioned && collection.edit && access.reply && replyAttendee(resource, item, principal) !== undefined
  const movable = !meeting && !recurring && deletable && access.move === true
  return { editable, deletable, deleteScope, replyable, scheduling: meeting, movable }
}
function ownResponse(guests: Guest[], item: ICAL.Event, principal: Principal): InviteResponse | undefined {
  const self = guests.filter((guest) => guest.self === true)
  const organizer = organizerOf(item)
  return self.length === 1 && organizer !== undefined && !owned(organizer, principal) ? self[0]?.response : undefined
}

export function project(
  resource: Resource,
  item: ICAL.Event,
  actual: Times,
  name: string,
  sourceId: string,
  collection: Collection,
  principal: Principal,
  tag: string | null,
  access: MeetingAccess,
  key?: string,
): CalendarEvent {
  const { start, end } = repairedTimes(actual)
  const guests = guestList(item, principal)
  const reminders = remindersOf(item)
  const recurring = key !== undefined
  // An empty value counts: a single event's slot and series are empty.
  const stored = fromICloud((property) => {
    const value = item.component.getFirstPropertyValue(property)
    return typeof value === 'string' ? value : undefined
  })
  return {
    id: eventId(name, key),
    uid: item.uid,
    ...(stored === undefined ? {} : { tag: stored }),
    sourceId,
    revision: strong(tag) ? tag : undefined,
    title: textOf(item, 'summary') ?? '(no title)',
    start: timeText(start),
    end: timeText(end),
    allDay: start.isDate,
    busy: textOf(item, 'transp')?.toUpperCase() !== 'TRANSPARENT',
    recurring,
    ...actionsFor(resource, item, collection, principal, strong(tag), access, recurring),
    guests: guests.length > 0 ? guests : undefined,
    response: ownResponse(guests, item, principal),
    location: textOf(item, 'location'),
    description: textOf(item, 'description'),
    videoUrl: conferenceUrl(item),
    reminders: reminders.length > 0 ? reminders : undefined,
  }
}

function occurs(resource: Resource, visit: (time: ICAL.Time) => boolean): void {
  const iterator = resource.master.iterator()
  for (let i = 0; i < 30_000; i += 1) {
    const next = iterator.next() as ICAL.Time | null
    if (!next || !visit(next)) return
  }
  throw invalid()
}

export function inRange(
  resource: Resource,
  range: TimeRange,
  include: (item: ICAL.Event, times: Times, key?: string) => void,
): void {
  const { master, exceptions } = resource
  if (isCancelled(master)) return
  const emit = (item: ICAL.Event, times: Times, key?: string): void => {
    if (isCancelled(item)) return
    const { start, end } = repairedTimes(times)
    if (start.toJSDate() < range.end && end.toJSDate() > range.start) include(item, times, key)
  }
  if (!master.isRecurring()) {
    emit(master, eventTimes(master))
    return
  }
  // The original recurrence key can be outside the query window even when the exception is visible.
  for (const [key, item] of exceptions) if (!isCancelled(item)) emit(item, eventTimes(item), key)
  const masterTimes = repairedTimes(eventTimes(master))
  const durationMs = Math.max(0, masterTimes.end.toJSDate().getTime() - masterTimes.start.toJSDate().getTime())
  const rangeStart = range.start.getTime()
  const rangeEnd = range.end.getTime()
  occurs(resource, (time) => {
    const startMs = time.toJSDate().getTime()
    if (startMs >= rangeEnd) return false
    if (startMs + durationMs <= rangeStart) return true
    const key = recurrenceKey(time)
    if (!exceptions.has(key)) {
      const { startDate, endDate } = master.getOccurrenceDetails(time)
      emit(master, { start: startDate, end: endDate }, key)
    }
    return true
  })
}

export function originalTime(resource: Resource, key: string): ICAL.Time {
  const changed = resource.exceptions.get(key)
  if (changed) return changed.recurrenceId
  let time: ICAL.Time | undefined
  occurs(resource, (next) => {
    const candidate = recurrenceKey(next)
    if (candidate === key) time = next
    return candidate < key
  })
  if (!time) throw unsupported('That occurrence is no longer in the iCloud series.')
  return time
}

export const repeatOf = ({ master }: Resource): CurrentRepeat =>
  master.isRecurring()
    ? fromRRule(
        master.component
          .getAllProperties()
          .filter((p) => p.name === 'rrule' || p.name === 'rdate')
          .map((p) => p.toICALString()),
        master.startDate.toJSDate(),
      )
    : null
