import type { AutoDecline, CalendarEvent, EventFields, SpecialEvent, WorkingLocation } from '../shared/types'

const pad = (n: number): string => String(n).padStart(2, '0')

/** `YYYY-MM-DD` in local time. */
export const localDate = (d: Date): string => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

/** `HH:MM` in local time. */
export const localTime = (d: Date): string => `${pad(d.getHours())}:${pad(d.getMinutes())}`

const parseLocalDate = (value: string): Date => {
  const [y, m, d] = value.split('-').map(Number) as [number, number, number]
  return new Date(y, m - 1, d)
}

const addDays = (value: string, days: number): string => {
  const date = parseLocalDate(value)
  date.setDate(date.getDate() + days)
  return localDate(date)
}

/** The local start of a grid slot from FullCalendar's `data-date` and `data-time`, or midnight without a time. */
export function slotStart(date: string, time?: string): Date {
  const start = parseLocalDate(date)
  const [hours = 0, minutes = 0] = (time ?? '').split(':').map(Number)
  start.setHours(hours, minutes)
  return start
}

export function fieldsOf(event: CalendarEvent): EventFields {
  const { title, start, end, allDay, busy, location, description } = event
  return { title, start, end, allDay, busy, location, description }
}

/** Fields after a drag or resize; FullCalendar gives local Dates, all-day ones at midnight. */
export function movedFields(previous: EventFields, start: Date, end: Date | null, allDay: boolean): EventFields {
  const fallbackEnd = allDay
    ? new Date(start.getFullYear(), start.getMonth(), start.getDate() + 1)
    : new Date(start.getTime() + 60 * 60 * 1000)
  const finish = end ?? fallbackEnd
  return {
    ...previous,
    allDay,
    start: allDay ? localDate(start) : start.toISOString(),
    end: allDay ? localDate(finish) : finish.toISOString(),
  }
}

/** Moves a timed event by whole days, keeping its local start and end times across DST changes. */
export function shiftedByDays(previous: EventFields, days: number): EventFields {
  const shift = (value: string): string => {
    const date = new Date(value)
    date.setDate(date.getDate() + days)
    return date.toISOString()
  }
  return { ...previous, start: shift(previous.start), end: shift(previous.end) }
}

/** What the edit form shows. All-day events show their last day, as people read them. */
export interface FormValues {
  title: string
  allDay: boolean
  startDate: string
  startTime: string
  endDate: string
  endTime: string
  busy: boolean
  location: string
  description: string
  /** The type of a new event; existing events keep theirs. */
  kind: EventKind
  autoDecline: AutoDecline
  declineMessage: string
  doNotDisturb: boolean
  placeKind: WorkingLocation
  placeName: string
}

export type EventKind = 'event' | SpecialEvent['kind']

/** What the type-specific fields start as. */
const SPECIAL_DEFAULTS = {
  kind: 'event',
  autoDecline: 'new',
  declineMessage: '',
  doNotDisturb: true,
  placeKind: 'home',
  placeName: '',
} as const

/** The special part of a new event, from the form's type fields. */
function specialFromForm(values: FormValues): SpecialEvent | undefined {
  const declineMessage = values.declineMessage.trim() || undefined
  switch (values.kind) {
    case 'event':
      return undefined
    case 'outOfOffice':
      return { kind: 'outOfOffice', autoDecline: values.autoDecline, declineMessage }
    case 'focusTime':
      return { kind: 'focusTime', autoDecline: values.autoDecline, declineMessage, doNotDisturb: values.doNotDisturb }
    case 'workingLocation':
      return { kind: 'workingLocation', location: { kind: values.placeKind, label: values.placeName.trim() } }
    default: {
      const unhandled: never = values.kind
      throw new TypeError(`Unknown event type: ${String(unhandled)}`)
    }
  }
}

export function formValues(fields: EventFields): FormValues {
  const base = {
    ...SPECIAL_DEFAULTS,
    title: fields.title,
    allDay: fields.allDay,
    busy: fields.busy,
    location: fields.location ?? '',
    description: fields.description ?? '',
  }
  if (fields.allDay) {
    return { ...base, startDate: fields.start, startTime: '09:00', endDate: addDays(fields.end, -1), endTime: '10:00' }
  }
  const start = new Date(fields.start)
  const end = new Date(fields.end)
  return {
    ...base,
    startDate: localDate(start),
    startTime: localTime(start),
    endDate: localDate(end),
    endTime: localTime(end),
  }
}

/** Throws a message for the user when the range is empty or backwards. */
export function fieldsFromForm(values: FormValues): EventFields {
  const special = specialFromForm(values)
  // Google only accepts out of office and focus time with a start and end time.
  if (values.allDay && (values.kind === 'outOfOffice' || values.kind === 'focusTime')) {
    throw new Error('Out of office and focus time need a start and end time.')
  }
  const common = {
    ...(special ? { special } : {}),
    title: values.title.trim() || '(no title)',
    allDay: values.allDay,
    busy: values.busy,
    location: values.location.trim() || undefined,
    description: values.description,
  }
  if (values.allDay) {
    if (values.endDate < values.startDate) throw new Error('The end date is before the start date.')
    return { ...common, start: values.startDate, end: addDays(values.endDate, 1) }
  }
  const start = parseLocalDate(values.startDate)
  const [sh, sm] = values.startTime.split(':').map(Number) as [number, number]
  start.setHours(sh, sm)
  const end = parseLocalDate(values.endDate)
  const [eh, em] = values.endTime.split(':').map(Number) as [number, number]
  end.setHours(eh, em)
  if (end <= start) throw new Error('The event must end after it starts.')
  return { ...common, start: start.toISOString(), end: end.toISOString() }
}
