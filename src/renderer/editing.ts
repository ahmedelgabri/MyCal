import { Effect, Match, Result } from 'effect'
import { constUndefined } from 'effect/Function'

import type {
  AutoDecline,
  CalendarEvent,
  CurrentRepeat,
  EventFields,
  RepeatRule,
  RepeatUnit,
  RoomRef,
  SpecialEvent,
  WorkingLocation,
} from '../shared/types'

const pad = (n: number): string => String(n).padStart(2, '0')

/** `YYYY-MM-DD` in local time. */
export const localDate = (d: Date): string => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

/** `HH:MM` in local time. */
const localTime = (d: Date): string => `${pad(d.getHours())}:${pad(d.getMinutes())}`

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
  // The user is on the list too, but is no guest of their own event.
  const guests = event.guests?.filter((guest) => guest.self !== true).map((guest) => guest.email)
  const rooms = event.rooms?.map(({ email, name }) => ({ email, name }))
  return {
    title,
    start,
    end,
    allDay,
    busy,
    location,
    description,
    ...(guests ? { guests } : {}),
    ...(rooms ? { rooms } : {}),
  }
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
  /**
   * One of the plain repeats, `custom` for the fields below, or `other` for a series whose rule the form
   * cannot show; that rule is then left as it is.
   */
  repeat: 'none' | RepeatUnit | 'custom' | 'other'
  /** For months: on the start's day of the month, on its weekday of that week, or on its last such weekday. */
  repeatMonthly: 'day' | 'weekday' | 'last'
  repeatEvery: string
  repeatUnit: RepeatUnit
  repeatWeekdays: number[]
  repeatEnds: 'never' | 'date' | 'count'
  repeatUntil: string
  repeatCount: string
  guests: string[]
  /** An address typed but not added yet; saving adds it. */
  guestDraft: string
  rooms: RoomRef[]
}

export const isGuestAddress = (address: string): boolean => /^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/u.test(address)

/** The part of the event form a wrong value is in, so the form can say it there. */
export type FormField = 'ends' | 'repeat' | 'guests'

/** What is wrong with a value in the event form, in words for the user. */
class FormError extends Error {
  public readonly field: FormField

  public constructor(field: FormField, message: string) {
    super(message)
    this.field = field
  }
}

export type WrongFields = Partial<Record<FormField, string>>

/** Every wrong value in the event form at once, each under the part of the form it is in. */
export class FormErrors extends Error {
  public readonly wrong: WrongFields

  public constructor(wrong: WrongFields) {
    super(Object.values(wrong).join(' '))
    this.wrong = wrong
  }
}

/** One part of reading the form: what the user can fix fails as a `FormError`; anything else is a fault in MyCal. */
export const part = <A>(read: () => A): Effect.Effect<A, FormError> =>
  Effect.sync(read).pipe(
    Effect.catchDefect((defect) => (defect instanceof FormError ? Effect.fail(defect) : Effect.die(defect))),
  )

/** Validate the whole list before adding anyone, so a failed paste can be corrected in place. */
export function withGuests(guests: string[], typed: string): Effect.Effect<string[], FormError> {
  const addresses = new Set(guests)
  for (const address of typed.split(/[,\s]+/u)) {
    if (address === '') continue
    if (!isGuestAddress(address)) return Effect.fail(new FormError('guests', `"${address}" is not a mail address.`))
    addresses.add(address.toLowerCase())
  }
  return Effect.succeed([...addresses])
}

export type EventKind = 'event' | SpecialEvent['kind']

export const EVENT_KIND_LABELS: Record<EventKind, string> = {
  event: 'Event',
  outOfOffice: 'Out of office',
  focusTime: 'Focus time',
  workingLocation: 'Working location',
}

const SPECIAL_DEFAULTS = {
  kind: 'event',
  autoDecline: 'new',
  declineMessage: '',
  doNotDisturb: true,
  placeKind: 'home',
  placeName: '',
} as const

const REPEAT_DEFAULTS = {
  repeat: 'none',
  repeatEvery: '1',
  repeatUnit: 'week',
  repeatMonthly: 'day',
  repeatWeekdays: [] as number[],
  repeatEnds: 'never',
  repeatUntil: '',
  repeatCount: '10',
} as const

const wholeNumber = (text: string, name: string): number => {
  const value = Number(text)
  if (!Number.isInteger(value) || value < 1) throw new FormError('repeat', `${name}: enter a whole number, 1 or more.`)
  return value
}

/** Which week of its month a date is in, and whether it is the last of its weekday in that month. */
export function monthPlace(date: string): { day: number; weekday: number; week: number; last: boolean } {
  const start = parseLocalDate(date)
  const daysInMonth = new Date(start.getFullYear(), start.getMonth() + 1, 0).getDate()
  return {
    day: start.getDate(),
    weekday: start.getDay(),
    week: Math.ceil(start.getDate() / 7),
    last: start.getDate() + 7 > daysInMonth,
  }
}

/** The weekday of a week of the month the form's start date falls on. */
function monthlyOn(values: FormValues): Pick<RepeatRule, 'monthly'> {
  const { weekday, week } = monthPlace(values.startDate)
  // A fifth Tuesday does not come every month, so it can only mean the last one.
  return { monthly: { week: values.repeatMonthly === 'last' || week > 4 ? -1 : week, weekday } }
}

/**
 * What the form's Repeat fields say: a rule, null for an event that happens once, or undefined when the
 * form shows a rule it cannot edit, which stays as it is.
 */
export function repeatFromForm(values: FormValues): RepeatRule | null | undefined {
  if (values.repeat === 'other') return undefined
  if (values.repeat === 'none') return null
  if (values.repeat !== 'custom') return { unit: values.repeat, interval: 1 }
  const interval = wholeNumber(values.repeatEvery, 'Repeat every')
  const count = values.repeatEnds === 'count' ? { count: wholeNumber(values.repeatCount, 'Number of times') } : {}
  if (values.repeatEnds === 'date' && values.repeatUntil < values.startDate)
    throw new FormError('repeat', 'The repeat must end on or after the start date.')
  return {
    unit: values.repeatUnit,
    interval,
    ...(values.repeatUnit === 'week' && values.repeatWeekdays.length > 0 ? { weekdays: values.repeatWeekdays } : {}),
    ...(values.repeatUnit === 'month' && values.repeatMonthly !== 'day' ? monthlyOn(values) : {}),
    ...count,
    ...(values.repeatEnds === 'date' ? { until: values.repeatUntil } : {}),
  }
}

function repeatToForm(current: CurrentRepeat): Partial<FormValues> {
  if (current === null) return {}
  if (current === 'other') return { repeat: 'other' }
  const { unit, interval, weekdays, monthly, until, count } = current
  if (interval === 1 && !weekdays && !monthly && until === undefined && count === undefined) return { repeat: unit }
  return {
    repeat: 'custom',
    repeatEvery: String(interval),
    repeatUnit: unit,
    repeatWeekdays: weekdays ?? [],
    repeatMonthly: monthly ? (monthly.week === -1 ? 'last' : 'weekday') : 'day',
    ...(count === undefined ? {} : { repeatEnds: 'count' as const, repeatCount: String(count) }),
    ...(until === undefined ? {} : { repeatEnds: 'date' as const, repeatUntil: until }),
  }
}

const sorted = (rule: RepeatRule | null): string =>
  rule === null
    ? 'none'
    : JSON.stringify([rule.unit, rule.interval, rule.weekdays ?? [], rule.monthly ?? null, rule.until, rule.count])

/**
 * What a save from the form does to how an existing event repeats. `repeat` is what goes to the
 * calendar: left out when nothing changes. `series` is true when the rule of a series changed, which
 * is a change to all of its events.
 */
export function repeatChange(fields: EventFields, current: CurrentRepeat): { fields: EventFields; series: boolean } {
  const { repeat: next, ...rest } = fields
  if (next === undefined || current === 'other' || sorted(next) === sorted(current))
    return { fields: rest, series: false }
  return { fields: { ...rest, repeat: next }, series: current !== null }
}

function specialFromForm(values: FormValues): SpecialEvent | undefined {
  const declineMessage = values.declineMessage.trim() || undefined
  return Match.value(values.kind).pipe(
    Match.withReturnType<SpecialEvent | undefined>(),
    Match.when('event', constUndefined),
    Match.when('outOfOffice', () => ({ kind: 'outOfOffice', autoDecline: values.autoDecline, declineMessage })),
    Match.when('focusTime', () => ({
      kind: 'focusTime',
      autoDecline: values.autoDecline,
      declineMessage,
      doNotDisturb: values.doNotDisturb,
    })),
    Match.when('workingLocation', () => ({
      kind: 'workingLocation',
      location: { kind: values.placeKind, label: values.placeName.trim() },
    })),
    Match.exhaustive,
  )
}

export function formValues(fields: EventFields, current: CurrentRepeat = null): FormValues {
  const base = {
    ...SPECIAL_DEFAULTS,
    ...REPEAT_DEFAULTS,
    title: fields.title,
    allDay: fields.allDay,
    busy: fields.busy,
    location: fields.location ?? '',
    description: fields.description ?? '',
    guests: fields.guests ?? [],
    guestDraft: '',
    rooms: fields.rooms ?? [],
    ...repeatToForm(current),
  }
  if (fields.allDay) {
    return { ...base, startDate: fields.start, startTime: '09:00', endDate: addDays(fields.end, -1), endTime: '10:00' }
  }
  return { ...base, ...localTimes(fields) }
}

type Span = Pick<EventFields, 'start' | 'end'>

export function localTimes(span: Span): Pick<FormValues, 'startDate' | 'startTime' | 'endDate' | 'endTime'> {
  const start = new Date(span.start)
  const end = new Date(span.end)
  return {
    startDate: localDate(start),
    startTime: localTime(start),
    endDate: localDate(end),
    endTime: localTime(end),
  }
}

/** When the event is, as the provider takes it. Throws a message for the user when the range is empty or backwards. */
function rangeFromForm(values: FormValues): Span {
  // Google only accepts out of office and focus time with a start and end time.
  if (values.allDay && (values.kind === 'outOfOffice' || values.kind === 'focusTime')) {
    throw new FormError('ends', 'Out of office and focus time need a start and end time.')
  }
  if (values.allDay) {
    if (values.endDate < values.startDate) throw new FormError('ends', 'The end date is before the start date.')
    return { start: values.startDate, end: addDays(values.endDate, 1) }
  }
  if ([values.startDate, values.startTime, values.endDate, values.endTime].includes('')) {
    throw new FormError('ends', 'Enter both dates and times.')
  }
  const start = slotStart(values.startDate, values.startTime)
  const end = slotStart(values.endDate, values.endTime)
  if (end <= start) throw new FormError('ends', 'The event must end after it starts.')
  return { start: start.toISOString(), end: end.toISOString() }
}

/** When the form's event is, as the provider takes it; null while the times make no event. */
export const formSpan = (values: FormValues): Span | null =>
  Effect.runSync(part(() => rangeFromForm(values)).pipe(Effect.orElseSucceed(() => null)))

/** What the form says, or every wrong value in it at once, each under the part of the form it is in. */
export const readForm = (values: FormValues, timedSpan?: Span | null): Effect.Effect<EventFields, FormErrors> =>
  Effect.gen(function* () {
    const event = values.kind === 'event'
    // Every part is read, also after one is wrong, so the form can say what is wrong with each.
    const read = yield* Effect.all(
      {
        repeat: event ? part(() => repeatFromForm(values)) : Effect.void,
        guests: event ? withGuests(values.guests, values.guestDraft) : Effect.void,
        range: part(() => timedSpan ?? rangeFromForm(values)),
      },
      { mode: 'result' },
    )
    const failures: Result.Result<unknown, FormError>[] = Object.values(read)
    const wrong: WrongFields = Object.fromEntries(
      failures.flatMap((result) => (Result.isFailure(result) ? [[result.failure.field, result.failure.message]] : [])),
    )
    if (Result.isFailure(read.range) || Object.keys(wrong).length > 0) return yield* Effect.fail(new FormErrors(wrong))
    const special = specialFromForm(values)
    const repeat = Result.getOrUndefined(read.repeat)
    const guests = Result.getOrUndefined(read.guests)
    return {
      ...(special ? { special } : {}),
      ...(repeat === undefined ? {} : { repeat }),
      ...(guests === undefined ? {} : { guests }),
      ...(event ? { rooms: values.rooms } : {}),
      title: values.title.trim() || '(no title)',
      allDay: values.allDay,
      busy: values.busy,
      location: values.location.trim() || undefined,
      description: values.description,
      ...read.range.success,
    }
  })

/** `readForm` for a caller outside Effect: throws `FormErrors` with every wrong value in it. */
export function fieldsFromForm(values: FormValues): EventFields {
  const read = Effect.runSync(Effect.result(readForm(values)))
  if (Result.isFailure(read)) throw read.failure
  return read.success
}

// A weekday and a last day are calendar days with no time. They are made and read in UTC, so the name
// does not depend on the Mac's time zone, or on a zone that changed since these were made.
const LONG_DAY = new Intl.DateTimeFormat(undefined, { weekday: 'long', timeZone: 'UTC' })
const UNTIL = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
const LIST = new Intl.ListFormat(undefined, { type: 'conjunction' })
const NTH = ['first', 'second', 'third', 'fourth']

// November 1, 2026 is a Sunday, so day i of that week has getDay() === i.
const dayName = (weekday: number): string => LONG_DAY.format(Date.UTC(2026, 10, 1 + weekday))

/** "Every week", "Every 2 weeks": how often a rule repeats. */
export const everyText = (rule: Pick<RepeatRule, 'unit' | 'interval'>): string =>
  rule.interval === 1 ? `Every ${rule.unit}` : `Every ${rule.interval} ${rule.unit}s`

/** A rule read back as a sentence, such as "Every 2 weeks on Monday and Wednesday, until 26 February 2027." */
export function repeatSentence(rule: RepeatRule): string {
  const days = rule.unit === 'week' && rule.weekdays ? ` on ${LIST.format(rule.weekdays.map(dayName))}` : ''
  const place = rule.monthly
    ? ` on the ${rule.monthly.week === -1 ? 'last' : NTH[rule.monthly.week - 1]} ${dayName(rule.monthly.weekday)}`
    : ''
  const until = rule.until === undefined ? '' : `, until ${UNTIL.format(new Date(`${rule.until}T00:00:00Z`))}`
  const times = rule.count === undefined ? '' : `, ${rule.count} times`
  return `${everyText(rule)}${days}${place}${until}${times}.`
}

/** A block someone changed so that MyCal leaves it alone, such as by a guest: the user deletes it as an event. */
export const isChangedBlock = (event: Pick<CalendarEvent, 'blockStopped'>): boolean => event.blockStopped === 'changed'

/** Whether the user can take the event off its calendar: one they may change, or an invitation to them. */
export const canDelete = (event: Pick<CalendarEvent, 'editable' | 'deletable'>): boolean =>
  event.deletable ?? event.editable
