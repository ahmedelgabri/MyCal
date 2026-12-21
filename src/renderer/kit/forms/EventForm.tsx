import { useAtomValue } from '@effect/atom-react'
import { Effect } from 'effect'
import { useRef, useState } from 'react'
import type { ChangeEvent, JSX } from 'react'

import { isGoogleSource, isICloudSource, isMacSource } from '../../../shared/sources'
import type {
  AutoDecline,
  CalendarChoice,
  Contact,
  CurrentRepeat,
  EventFields,
  PlaceSuggestion,
  RoomRef,
  RoomSuggestion,
  WorkingLocation,
} from '../../../shared/types'
import { calendarOptions } from '../../calendar-options'
import {
  FormErrors,
  formSpan,
  isGuestAddress,
  formValues,
  localTimes,
  readForm,
  monthPlace,
  part,
  repeatFromForm,
  repeatSentence,
  withGuests,
} from '../../editing'
import { EVENT_KIND_LABELS } from '../../editing'
import type { EventKind, FormField, FormValues, WrongFields } from '../../editing'
import { localZone } from '../../settings'
import { Avatar } from '../Avatars'
import { Button } from '../Button'
import { Chip } from '../Chip'
import { Segmented } from '../Choices'
import { TextArea, TextField } from '../Field'
import { Away, Camera, Clock, Focus, Lines, Office, People, PersonIcon, Pin, Plus, Repeat } from '../icons'
import { List } from '../List'
import { SearchList } from '../SearchList'
import { Switch } from '../Switch'
import { ContactLine } from './ContactLine'
import { FormDialog, Row, SaveActions } from './FormDialog'
import type { Close } from './FormDialog'

export interface EditorOptions {
  /** One local event, without recurrence, room booking or invitations. */
  localOnly?: boolean
  title: string
  fields: EventFields
  /** Calendars to pick from: any writable one when creating, or those an existing event can move to. */
  calendars?: CalendarChoice[]
  canInvite?: boolean
  sourceId: string
  /** A new event: its type can be picked where the calendar allows it. */
  creating?: boolean
  autoGoogleMeet?: boolean
  /** How the event repeats now, for an existing event: the form starts from it. */
  repeat?: CurrentRepeat
}

export type EditorResult = { sourceId: string; fields: EventFields }

type TextName =
  | 'title'
  | 'startDate'
  | 'startTime'
  | 'endDate'
  | 'endTime'
  | 'location'
  | 'declineMessage'
  | 'placeName'
  | 'repeatEvery'
  | 'repeatUntil'
  | 'repeatCount'
  | 'guestDraft'

const SHOWN_AS: { value: 'busy' | 'free'; label: string }[] = [
  { value: 'busy', label: 'Busy' },
  { value: 'free', label: 'Free' },
]

const EVENT_KINDS = Object.entries(EVENT_KIND_LABELS) as [EventKind, string][]

type Setter = <K extends keyof FormValues>(name: K) => (value: FormValues[K]) => void
type TextProps = (name: TextName) => {
  name: TextName
  value: string
  onChange: (e: ChangeEvent<HTMLInputElement>) => void
}

/** Shown only for a series whose rule the form has no fields for; left chosen, the rule stays as it is. */
const OTHER_REPEAT = { label: 'Custom, set elsewhere', value: 'other' } as const
const ORDINALS = ['first', 'second', 'third', 'fourth']

/** The ways a monthly repeat can fall, for the day the event starts on. */
function monthlyChoices(startDate: string): { label: string; value: FormValues['repeatMonthly'] }[] {
  const { day, weekday, week, last } = monthPlace(startDate)
  const name = REPEAT_DAYS.find((d) => d.day === weekday)?.long ?? ''
  const ordinal = ORDINALS[week - 1]
  return [
    { label: `On day ${day}`, value: 'day' as const },
    ...(ordinal === undefined ? [] : [{ label: `On the ${ordinal} ${name}`, value: 'weekday' as const }]),
    ...(last ? [{ label: `On the last ${name}`, value: 'last' as const }] : []),
  ]
}

const REPEATS: { label: string; value: FormValues['repeat'] }[] = [
  { label: 'Does not repeat', value: 'none' },
  { label: 'Every day', value: 'day' },
  { label: 'Every week', value: 'week' },
  { label: 'Every month', value: 'month' },
  { label: 'Every year', value: 'year' },
  { label: 'Custom…', value: 'custom' },
]
const REPEAT_UNITS: { label: string; value: FormValues['repeatUnit'] }[] = [
  { label: 'days', value: 'day' },
  { label: 'weeks', value: 'week' },
  { label: 'months', value: 'month' },
  { label: 'years', value: 'year' },
]
const REPEAT_ENDS: { label: string; value: FormValues['repeatEnds'] }[] = [
  { label: 'Never', value: 'never' },
  { label: 'On a date', value: 'date' },
  { label: 'After a number of times', value: 'count' },
]
// Monday first; November 1, 2026 is a Sunday, so day i of that week has getDay() === i.
const REPEAT_DAYS = [1, 2, 3, 4, 5, 6, 0].map((day) => ({
  day,
  short: new Date(2026, 10, 1 + day).toLocaleDateString(undefined, { weekday: 'short' }),
  long: new Date(2026, 10, 1 + day).toLocaleDateString(undefined, { weekday: 'long' }),
}))

/** The custom rule as a sentence, or nothing while its fields do not make a rule. */
const sentenceOf = (values: FormValues): string | null =>
  Effect.runSync(
    part(() => repeatFromForm(values)).pipe(
      Effect.map((rule) => (rule ? repeatSentence(rule) : null)),
      Effect.orElseSucceed(() => null),
    ),
  )

/** How the event repeats. The plain choices need no more; "Custom…" shows the interval, the days and the end. */
function RepeatFields({
  values,
  set,
  text,
  error,
}: {
  values: FormValues
  set: Setter
  text: TextProps
  error: string | undefined
}): JSX.Element {
  const sentence = sentenceOf(values)
  const toggleDay = (day: number): void => {
    const days = values.repeatWeekdays
    set('repeatWeekdays')(days.includes(day) ? days.filter((d) => d !== day) : [...days, day].toSorted((a, b) => a - b))
  }
  const monthly = monthlyChoices(values.startDate)
  return (
    <>
      <Row label="Repeat" icon={<Repeat />} error={error}>
        <List
          label="Repeat"
          name="repeat"
          className="w-full"
          value={values.repeat}
          options={values.repeat === 'other' ? [...REPEATS, OTHER_REPEAT] : REPEATS}
          onChange={set('repeat')}
        />
      </Row>
      {values.repeat === 'custom' && (
        <>
          <Row label="Every" beside>
            <TextField
              type="number"
              min={1}
              aria-label="Repeat every"
              className="shrink-0 basis-20"
              {...text('repeatEvery')}
            />
            <List
              label="Repeat unit"
              name="repeatUnit"
              className="w-full"
              value={values.repeatUnit}
              options={REPEAT_UNITS}
              onChange={set('repeatUnit')}
            />
          </Row>
          {values.repeatUnit === 'month' && (
            <Row label="On" beside>
              <List
                label="Repeat on"
                name="repeatMonthly"
                className="w-full"
                value={monthly.some((choice) => choice.value === values.repeatMonthly) ? values.repeatMonthly : 'day'}
                options={monthly}
                onChange={set('repeatMonthly')}
              />
            </Row>
          )}
          {values.repeatUnit === 'week' && (
            <Row label="On" beside>
              <div className="flex flex-wrap gap-1" role="group" aria-label="Repeat on">
                {REPEAT_DAYS.map(({ day, short, long }) => (
                  <Button
                    key={day}
                    type="button"
                    size="s"
                    look={values.repeatWeekdays.includes(day) ? 'primary' : 'plain'}
                    aria-pressed={values.repeatWeekdays.includes(day)}
                    title={long}
                    onClick={() => {
                      toggleDay(day)
                    }}
                  >
                    {short}
                  </Button>
                ))}
              </div>
            </Row>
          )}
          <Row label="Ends" beside>
            <List
              label="Repeat ends"
              name="repeatEnds"
              className={values.repeatEnds === 'date' ? 'shrink-0' : 'w-full'}
              value={values.repeatEnds}
              options={REPEAT_ENDS}
              onChange={set('repeatEnds')}
            />
            {values.repeatEnds === 'date' && (
              <TextField type="date" aria-label="Repeat until" {...text('repeatUntil')} />
            )}
            {values.repeatEnds === 'count' && (
              <TextField
                type="number"
                min={1}
                aria-label="Number of times"
                className="shrink-0 basis-20"
                {...text('repeatCount')}
              />
            )}
          </Row>
          {sentence !== null && <p className="text-(--mc-text)">{sentence}</p>}
        </>
      )}
    </>
  )
}

/** The address as the user typed it, offered under the people that match it. */
interface AsTyped {
  typed: string
}

/** Pick a contact by name or enter an address directly. */
function GuestFields({
  guests,
  draft,
  onGuests,
  found,
  onQuery,
  error,
  onError,
}: {
  guests: string[]
  draft: string
  onGuests: (guests: string[]) => void
  found: Contact[]
  onQuery: (text: string) => void
  error: string | undefined
  onError: (message: string | null) => void
}): JSX.Element {
  // Someone already invited is not suggested again.
  const suggestions = found.filter((contact) => !guests.includes(contact.email))
  const typed = draft.trim()
  // Under the people found, the text itself: Enter picks the first person, and this is who was meant otherwise.
  const options: (Contact | AsTyped)[] =
    suggestions.length > 0 && typed.includes('@') ? [...suggestions, { typed }] : suggestions

  const add = (address: string): void => {
    Effect.runSync(
      withGuests(guests, address).pipe(
        Effect.match({
          onSuccess: (next) => {
            onGuests(next)
            onQuery('')
            onError(null)
          },
          onFailure: (wrong) => {
            onQuery(address.trim())
            onError(wrong.message)
          },
        }),
      ),
    )
  }
  return (
    <>
      <Row label="Guests" icon={<People />} error={error}>
        <div className="grid w-full min-w-0 [&_.flex-wrap]:gap-0">
          <SearchList
            type="text"
            autoFocus={false}
            placeholder="Add a guest"
            inputLabel="Add a guest"
            listLabel="Suggested guests"
            inputClassName="px-1"
            query={draft}
            onQuery={(text) => {
              // Spaces in contact names are still part of the search.
              if (text.includes(',') || (text.includes('@') && /\s/u.test(text))) add(text)
              else {
                onQuery(text)
                if (error !== undefined) onError(null)
              }
            }}
            submitOnTab
            onBack={guests.length > 0 ? () => onGuests(guests.slice(0, -1)) : undefined}
            results={options}
            keyOf={(option) => ('typed' in option ? '' : option.email)}
            apart={(option) => 'typed' in option}
            onPick={(option) => {
              add('typed' in option ? option.typed : option.email)
            }}
            onSubmit={add}
            invalid={error !== undefined}
            floating
            chips={
              guests.length > 0 && (
                // Its own items stand in the field's line, between the field's other parts.
                <ul aria-label="Guests" className="contents">
                  {guests.map((guest) => (
                    <li key={guest} className="m-0.5 min-w-0">
                      <Chip
                        name={guest}
                        lead={<Avatar person={{ email: guest }} small />}
                        onRemove={() => {
                          onGuests(guests.filter((other) => other !== guest))
                        }}
                      >
                        {guest}
                      </Chip>
                    </li>
                  ))}
                </ul>
              )
            }
          >
            {(option) =>
              'typed' in option ? (
                <span className="flex items-center gap-2 text-(--mc-text-2) [&_svg]:size-4">
                  <Plus />
                  Invite “{option.typed}” as typed
                </span>
              ) : (
                <ContactLine contact={option} typed={typed} />
              )
            }
          </SearchList>
        </div>
      </Row>
    </>
  )
}

/** A place, as the location field writes it: its name, and its address after it when it has one. */
const placeText = ({ name, address }: PlaceSuggestion): string => (address === undefined ? name : `${name}, ${address}`)

export interface LocationQuery {
  text: string
  booking?: { sourceId: string; start: string; end: string }
}

type Destination = PlaceSuggestion | RoomSuggestion | AsTyped

function DestinationLine({ item }: { item: Destination }): JSX.Element {
  if ('typed' in item) return <span className="truncate">Use “{item.typed}” as location</span>
  if ('email' in item)
    return (
      <span className="flex min-w-0 flex-1 items-baseline justify-between gap-3">
        <span className="truncate">Book {item.name}</span>
        {item.free !== undefined && (
          <span className={item.free ? 'text-xs text-(--mc-text-2)' : 'text-xs text-(--mc-bad)'}>
            {item.free ? 'Free' : 'Busy'}
          </span>
        )}
      </span>
    )
  return (
    <span className="grid min-w-0">
      <span className="truncate">{item.name}</span>
      {item.address !== undefined && <span className="truncate text-xs text-(--mc-text-2)">{item.address}</span>}
    </span>
  )
}

function RoomChips({ rooms, onChange }: { rooms: RoomRef[]; onChange: (rooms: RoomRef[]) => void }): JSX.Element {
  return (
    <ul aria-label="Rooms" className="contents">
      {rooms.map((room) => (
        <li key={room.email} className="min-w-0">
          <Chip
            name={room.name}
            onRemove={() => {
              onChange(rooms.filter((other) => other.email !== room.email))
            }}
          >
            {room.name}
          </Chip>
        </li>
      ))}
    </ul>
  )
}

/** A place sets the location text; only an explicit room selection asks for a booking. */
function LocationField({
  values,
  set,
  canBook,
  found,
  onQuery,
}: {
  values: FormValues
  set: Setter
  canBook: boolean
  found: (PlaceSuggestion | RoomSuggestion)[]
  onQuery: (text: string) => void
}): JSX.Element {
  const { location, rooms } = values
  // Typing to find a room must not replace a location that was already set.
  const saved = useRef(location)
  const results: Destination[] = found.filter((item) =>
    'email' in item ? canBook && !rooms.some((room) => room.email === item.email) : placeText(item) !== location.trim(),
  )
  // Enter on a plain location must never implicitly book the first matching room.
  if (results[0] && 'email' in results[0]) results.unshift({ typed: location })

  const pick = (item: Destination): void => {
    if ('email' in item) set('rooms')([...rooms, { email: item.email, name: item.name }])
    else saved.current = 'typed' in item ? item.typed : placeText(item)
    set('location')(saved.current)
    onQuery('')
  }
  return (
    <Row label="Location" icon={<Pin />}>
      <div
        className="w-full min-w-0"
        onBlur={() => {
          saved.current = location
          onQuery('')
        }}
      >
        <SearchList
          type="text"
          autoFocus={false}
          floating
          placeholder={canBook ? 'Add location or room' : 'Add location'}
          inputLabel="Location"
          listLabel="Suggested locations"
          query={location}
          onQuery={(text) => {
            set('location')(text)
            onQuery(text)
          }}
          results={results}
          groupOf={canBook ? (item) => ('email' in item ? 'Rooms' : 'Places') : undefined}
          keyOf={(item) => ('email' in item ? item.email : 'typed' in item ? '' : placeText(item))}
          onPick={pick}
          chips={canBook && rooms.length > 0 ? <RoomChips rooms={rooms} onChange={set('rooms')} /> : undefined}
        >
          {(item) => <DestinationLine item={item} />}
        </SearchList>
      </div>
    </Row>
  )
}

/** The fields only Google's special event types have. */
function SpecialFields({
  kind,
  values,
  set,
  text,
}: {
  kind: EventKind
  values: FormValues
  set: Setter
  text: TextProps
}): JSX.Element {
  return (
    <>
      {(kind === 'outOfOffice' || kind === 'focusTime') && (
        <>
          <Row label="Decline" icon={<Away />}>
            <List<AutoDecline>
              label="Decline"
              name="autoDecline"
              className="w-full"
              value={values.autoDecline}
              options={[
                { label: 'New meeting invitations', value: 'new' },
                { label: 'New and existing meetings', value: 'all' },
                { label: 'Nothing', value: 'none' },
              ]}
              onChange={set('autoDecline')}
            />
          </Row>
          {values.autoDecline !== 'none' && (
            <Row label="Message" icon={<span />}>
              <TextField
                type="text"
                aria-label="Message"
                placeholder="Sent with declined invitations"
                {...text('declineMessage')}
              />
            </Row>
          )}
        </>
      )}
      {kind === 'focusTime' && (
        <Row label="Chat" icon={<Focus />}>
          <label className="flex items-center gap-2">
            <Switch
              name="doNotDisturb"
              aria-label="Do not disturb in chat"
              checked={values.doNotDisturb}
              onCheckedChange={set('doNotDisturb')}
            />
            Do not disturb
          </label>
        </Row>
      )}
      {kind === 'workingLocation' && (
        <Row label="Place" icon={<Office />}>
          <Segmented<WorkingLocation>
            label="Place"
            className="shrink-0"
            value={values.placeKind}
            options={[
              { label: 'Home', value: 'home' },
              { label: 'Office', value: 'office' },
              { label: 'Other', value: 'other' },
            ]}
            onChange={set('placeKind')}
          />
          {values.placeKind !== 'home' && (
            <TextField type="text" aria-label="Place name" placeholder="Name" {...text('placeName')} />
          )}
        </Row>
      )}
    </>
  )
}

/** A single date moves the whole event. ISO dates are UTC midnights, so DST cannot change the span. */
function AllDayDate({ values, set }: { values: FormValues; set: Setter }): JSX.Element {
  const [span] = useState(() => Math.max(0, Date.parse(values.endDate) - Date.parse(values.startDate)) || 0)
  return (
    <div className="grid min-w-0 flex-1 gap-1">
      <TextField
        type="date"
        aria-label="Date"
        name="startDate"
        required
        value={values.startDate}
        onChange={(e) => {
          const date = e.currentTarget.value
          set('startDate')(date)
          set('endDate')(date === '' ? '' : new Date(Date.parse(date) + span).toISOString().slice(0, 10))
        }}
      />
      {span > 0 && values.endDate !== '' && (
        <span className="text-xs text-(--mc-text-2)">
          Through {new Date(values.endDate).toLocaleDateString(undefined, { dateStyle: 'medium', timeZone: 'UTC' })}
        </span>
      )}
    </div>
  )
}

/** When the event is: its start, its end, and whether it takes whole days. */
function TimeRows({
  values,
  set,
  text,
  allDay,
  canBeAllDay,
  error,
}: {
  values: FormValues
  set: Setter
  text: TextProps
  allDay: boolean
  /** Out of office and focus time always have a start and an end time. */
  canBeAllDay: boolean
  error: string | undefined
}): JSX.Element {
  return (
    <Row label="Time" icon={<Clock />} error={error}>
      <div className="flex w-full min-w-0 flex-wrap items-start gap-2">
        {allDay ? (
          <AllDayDate values={values} set={set} />
        ) : (
          <div className="grid min-w-0 flex-[1_1_225px] grid-cols-[1.3fr_1fr] gap-2">
            <TextField type="date" aria-label="Start date" {...text('startDate')} />
            <TextField type="time" aria-label="Start time" {...text('startTime')} />
            <TextField
              type="date"
              aria-label="End date"
              aria-invalid={error !== undefined || undefined}
              {...text('endDate')}
            />
            <TextField
              type="time"
              aria-label="End time"
              aria-invalid={error !== undefined || undefined}
              {...text('endTime')}
            />
          </div>
        )}
        {canBeAllDay && (
          <label className="ml-auto flex h-(--mc-control-h) items-center gap-1.5 self-end text-(--mc-text-2)">
            <Switch
              name="allDay"
              aria-label="All day"
              checked={values.allDay}
              onCheckedChange={(checked) => {
                // The end date cannot be corrected separately once All day hides it.
                if (checked && values.endDate < values.startDate) set('endDate')(values.startDate)
                set('allDay')(checked)
              }}
            />
            All day
          </label>
        )}
      </div>
    </Row>
  )
}

/** Only a manual choice should outlast adding or removing the last guest. */
function meetFor(
  options: EditorOptions,
  sourceId: string,
  kind: EventKind,
  values: FormValues,
  choice: boolean | undefined,
): boolean | undefined {
  if (options.creating !== true || options.localOnly === true || kind !== 'event' || !isGoogleSource(sourceId))
    return undefined
  if (options.calendars?.find((calendar) => calendar.sourceId === sourceId)?.canAddMeet === false) return undefined
  const invited = values.guests.length > 0 || isGuestAddress(values.guestDraft.trim())
  return choice ?? (options.autoGoogleMeet !== false && invited)
}

function MeetRow({
  checked,
  onChange,
}: {
  checked: boolean | undefined
  onChange: (choice: boolean) => void
}): JSX.Element | null {
  if (checked === undefined) return null
  return (
    <Row label="Video call" icon={<Camera />}>
      <label className="flex h-(--mc-control-h) w-full items-center gap-2">
        Google Meet
        {checked && <span className="text-(--mc-text-2)">Link created on save</span>}
        <Switch aria-label="Google Meet" className="ml-auto" checked={checked} onCheckedChange={onChange} />
      </label>
    </Row>
  )
}

/** Whether the time is free, and a description. */
function ShowAsRows({ kind, values, set }: { kind: EventKind; values: FormValues; set: Setter }): JSX.Element {
  return (
    <>
      {kind === 'event' && (
        <Row label="Show as" icon={<PersonIcon />}>
          <Segmented
            label="Show as"
            value={values.busy ? 'busy' : 'free'}
            options={SHOWN_AS}
            onChange={(shown) => {
              set('busy')(shown === 'busy')
            }}
          />
        </Row>
      )}
      {kind !== 'workingLocation' && (
        <Row label="Description" icon={<Lines />}>
          <TextArea
            name="description"
            aria-label="Description"
            rows={4}
            placeholder="Add description"
            value={values.description}
            onChange={(e) => {
              set('description')(e.currentTarget.value)
            }}
          />
        </Row>
      )}
    </>
  )
}

/**
 * The form of an event: new or existing, and for a new one on a calendar that allows it, also out of
 * office, focus time and a working location. `close` gets the calendar and the fields to save.
 */
const invitesAllowed = (sourceId: string, options: EditorOptions): boolean =>
  !isMacSource(sourceId) &&
  (!isICloudSource(sourceId) ||
    (options.calendars?.find((choice) => choice.sourceId === sourceId)?.canInvite ?? options.canInvite) === true)

function useDraft(options: EditorOptions): {
  values: FormValues
  opened: FormValues
  span: ReturnType<typeof formSpan>
  set: Setter
} {
  const zone = useAtomValue(localZone)
  const { fields } = options
  const opened = {
    ...formValues(fields, options.repeat),
    title: fields.title === '(no title)' ? '' : fields.title,
  }
  // Keep the instants while the user types. A new zone can give the same wall time to two different instants.
  const [draft, setDraft] = useState(() => ({
    zone,
    values: opened,
    span: fields.allDay ? null : { start: fields.start, end: fields.end },
  }))
  const values = draft.zone !== zone && draft.span ? { ...draft.values, ...localTimes(draft.span) } : draft.values
  const set: Setter = (name) => (value) => {
    setDraft((current) => {
      const shown = current.zone === zone ? current.values : values
      const next = { ...shown, [name]: value }
      const changedTime = ['allDay', 'startDate', 'startTime', 'endDate', 'endTime'].includes(name)
      const span = changedTime ? (next.allDay ? null : formSpan(next)) : current.span
      return { zone, values: next, span }
    })
  }
  return { values, opened, span: draft.span, set }
}

export function EventForm({
  options,
  guestSuggestions,
  onGuestQuery,
  locationSuggestions = [],
  onLocationQuery,
  close,
}: {
  options: EditorOptions
  /** People that match what is typed in the guest field. */
  guestSuggestions: Contact[]
  /** Called with the text of the guest field as it changes, to look for people. */
  onGuestQuery?: (text: string) => void
  locationSuggestions?: (PlaceSuggestion | RoomSuggestion)[]
  onLocationQuery?: (query: LocationQuery | null) => void
  close: Close<EditorResult>
}): JSX.Element {
  const { values, opened, span, set } = useDraft(options)
  const [sourceId, setSourceId] = useState(options.sourceId)
  const [meetChoice, setMeetChoice] = useState<boolean>()
  const [errors, setErrors] = useState<WrongFields>({})
  const wrong = (field: FormField): string | undefined => errors[field]
  const title = useRef<HTMLInputElement>(null)
  const dirty =
    meetChoice !== undefined || sourceId !== options.sourceId || JSON.stringify(values) !== JSON.stringify(opened)

  const text: TextProps = (name) => ({
    name,
    value: values[name],
    onChange: (e) => {
      set(name)(e.currentTarget.value)
    },
  })

  // Google's special types exist only for new events on an account's main calendar.
  const canPickType =
    options.creating === true && options.calendars?.find((c) => c.sourceId === sourceId)?.specialTypes === true
  const kind = canPickType ? values.kind : 'event'
  const declines = kind === 'outOfOffice' || kind === 'focusTime'
  // Out of office and focus time always have a start and end time.
  const allDay = values.allDay && !declines

  const meet = meetFor(options, sourceId, kind, values, meetChoice)
  const canBook = options.localOnly !== true && isGoogleSource(sourceId)
  const canInvite = options.localOnly !== true && invitesAllowed(sourceId, options)
  const save = (): void => {
    const invites = canInvite ? {} : { guests: [], guestDraft: '' }
    const asked = { ...values, ...invites, kind, allDay, rooms: canBook ? values.rooms : [] }
    const meeting = asked.guests.length > 0 || asked.guestDraft.trim() !== ''
    const icloud: WrongFields =
      isICloudSource(sourceId) && kind === 'event' && values.repeat !== 'none' && meeting
        ? { repeat: 'iCloud meetings with guests cannot repeat in MyCal.' }
        : {}
    Effect.runSync(
      readForm(asked, span).pipe(
        Effect.filterOrFail(
          () => icloud.repeat === undefined,
          () => new FormErrors(icloud),
        ),
        Effect.match({
          onFailure: (failed) => {
            setErrors({ ...icloud, ...failed.wrong })
          },
          onSuccess: (fields) => {
            close({ sourceId, fields: meet === true ? { ...fields, createGoogleMeet: true } : fields })
          },
        }),
      ),
    )
  }

  return (
    <FormDialog
      title={options.title}
      hideTitle
      width="event"
      padded={false}
      className="px-[22px] pt-[21px] pb-[18px] max-[440px]:p-3.5"
      initialFocus={title}
      dirty={dirty}
      onClose={() => {
        close(null)
      }}
    >
      <form
        className="grid gap-3"
        onSubmit={(e) => {
          e.preventDefault()
          save()
        }}
      >
        {options.calendars && (
          <div className="mb-1 flex min-w-0 items-center justify-between gap-2">
            <List
              compact
              label="Calendar"
              name="calendar"
              value={sourceId}
              options={calendarOptions(options.calendars)}
              onChange={setSourceId}
            />
            {canPickType && (
              <List
                compact
                label="Type"
                className="shrink-0 text-(--mc-text-2)"
                value={kind}
                options={EVENT_KINDS.map(([value, label]) => ({ label, value }))}
                onChange={set('kind')}
              />
            )}
          </div>
        )}
        {/* A working location is named after its place. */}
        {kind !== 'workingLocation' && (
          <TextField
            ref={title}
            type="text"
            bare
            className="h-[39px] w-full pb-[5px] font-(family-name:--mc-display) text-[23px] leading-8 tracking-[-0.03em] font-(--mc-display-weight)"
            aria-label="Title"
            placeholder="Add title"
            {...text('title')}
          />
        )}
        <TimeRows values={values} set={set} text={text} allDay={allDay} canBeAllDay={!declines} error={wrong('ends')} />
        {kind === 'event' && options.localOnly === true && (
          <Row label="Location" icon={<Pin />}>
            <TextField aria-label="Location" placeholder="Add location" {...text('location')} />
          </Row>
        )}
        {kind === 'event' && options.localOnly !== true && (
          <>
            <RepeatFields values={values} set={set} text={text} error={wrong('repeat')} />
            <LocationField
              values={values}
              set={set}
              canBook={canBook}
              found={locationSuggestions}
              onQuery={(query) => {
                if (query.trim() === '') {
                  onLocationQuery?.(null)
                  return
                }
                const booking = canBook ? (span ?? formSpan({ ...values, kind, allDay })) : null
                onLocationQuery?.({ text: query, booking: booking ? { sourceId, ...booking } : undefined })
              }}
            />
            <MeetRow checked={meet} onChange={setMeetChoice} />
            {canInvite && (
              <GuestFields
                guests={values.guests}
                draft={values.guestDraft}
                onGuests={set('guests')}
                found={guestSuggestions}
                onQuery={(query) => {
                  set('guestDraft')(query)
                  onGuestQuery?.(query)
                }}
                error={wrong('guests')}
                onError={(message) => {
                  setErrors(({ guests: _guests, ...others }) =>
                    message === null ? others : { ...others, guests: message },
                  )
                }}
              />
            )}
          </>
        )}
        <SpecialFields kind={kind} values={values} set={set} text={text} />
        <ShowAsRows kind={kind} values={values} set={set} />
        <div className="border-t border-(--mc-line) pt-2.5 [&_button]:min-w-[68px]">
          <SaveActions onCancel={() => close(null)} />
        </div>
      </form>
    </FormDialog>
  )
}
