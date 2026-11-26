import { useRef, useState } from 'react'
import type { ChangeEvent, JSX } from 'react'

import { isICloudSource, isMacSource } from '../../../shared/sources'
import type {
  AutoDecline,
  CalendarChoice,
  Contact,
  CurrentRepeat,
  EventFields,
  WorkingLocation,
} from '../../../shared/types'
import { calendarOptions } from '../../calendar-options'
import {
  fieldsFromForm,
  FormError,
  formValues,
  monthPlace,
  repeatFromForm,
  repeatSentence,
  withGuest,
} from '../../editing'
import type { EventKind, FormField, FormValues } from '../../editing'
import { Button } from '../Button'
import { Segmented } from '../Choices'
import { TextArea, TextField } from '../Field'
import { Away, CalendarIcon, Clock, Focus, Lines, Office, People, PersonIcon, Pin, Plus, Repeat } from '../icons'
import { List } from '../List'
import { SearchList } from '../SearchList'
import { Switch } from '../Switch'
import { ContactLine } from './ContactLine'
import { FormDialog, Row, SaveActions } from './FormDialog'
import type { Close } from './FormDialog'

export interface EditorOptions {
  title: string
  fields: EventFields
  /** Calendars to pick from: any writable one when creating, or those an existing event can move to. */
  calendars?: CalendarChoice[]
  canInvite?: boolean
  sourceId: string
  /** A new event: its type can be picked where the calendar allows it. */
  creating?: boolean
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

const EVENT_KINDS: { kind: EventKind; label: string }[] = [
  { kind: 'event', label: 'Event' },
  { kind: 'outOfOffice', label: 'Out of office' },
  { kind: 'focusTime', label: 'Focus time' },
  { kind: 'workingLocation', label: 'Working location' },
]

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

/** How the event repeats. The plain choices need no more; "Custom…" shows the interval, the days and the end. */
/** The custom rule as a sentence, or nothing while its fields do not make a rule. */
function sentenceOf(values: FormValues): string | null {
  try {
    const rule = repeatFromForm(values)
    return rule ? repeatSentence(rule) : null
  } catch {
    return null
  }
}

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
              className="w-20 shrink-0"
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
                    aria-label={long}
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
                className="w-20 shrink-0"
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

/** Who is invited: type an address and press Enter. */
function GuestFields({
  values,
  set,
  found,
  onQuery,
  error,
  onError,
}: {
  values: FormValues
  set: Setter
  found: Contact[]
  onQuery?: (text: string) => void
  error: string | undefined
  onError: (message: string | null) => void
}): JSX.Element {
  // Someone already invited is not suggested again.
  const suggestions = found.filter((contact) => !values.guests.includes(contact.email))
  const typed = values.guestDraft.trim()
  // Under the people found, the text itself: Enter picks the first person, and this is who was meant otherwise.
  const options: (Contact | AsTyped)[] =
    suggestions.length > 0 && typed !== '' ? [...suggestions, { typed }] : suggestions

  const add = (address: string): void => {
    try {
      set('guests')(withGuest(values.guests, address))
      set('guestDraft')('')
      onError(null)
    } catch (err) {
      onError((err as Error).message)
    }
  }
  return (
    <>
      <Row label="Guests" icon={<People />} error={error}>
        <div className="grid w-full gap-1.5">
          <SearchList
            type="email"
            autoFocus={false}
            placeholder="Add a guest by mail address"
            inputLabel="Add a guest"
            listLabel="Suggested guests"
            query={values.guestDraft}
            onQuery={(text) => {
              set('guestDraft')(text)
              onQuery?.(text)
            }}
            results={options}
            keyOf={(option) => ('typed' in option ? '' : option.email)}
            apart={(option) => 'typed' in option}
            onPick={(option) => {
              add('typed' in option ? option.typed : option.email)
            }}
            onSubmit={add}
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
          {values.guests.length > 0 && (
            <ul className="grid grid-cols-1 gap-1" aria-label="Guests">
              {values.guests.map((guest) => (
                <li key={guest} className="flex items-center justify-between gap-2 text-sm">
                  <span className="min-w-0 truncate">{guest}</span>
                  <Button
                    type="button"
                    look="quiet"
                    size="s"
                    aria-label={`Remove ${guest}`}
                    onClick={() => {
                      set('guests')(values.guests.filter((other) => other !== guest))
                    }}
                  >
                    Remove
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </Row>
    </>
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
          <List<WorkingLocation>
            label="Place"
            name="placeKind"
            value={values.placeKind}
            options={[
              { label: 'Home', value: 'home' },
              { label: 'Office', value: 'office' },
              { label: 'Other location', value: 'other' },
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
    <>
      <Row label="Starts" icon={<Clock />}>
        <TextField type="date" aria-label="Start date" {...text('startDate')} />
        {!allDay && <TextField type="time" aria-label="Start time" className="w-28 shrink-0" {...text('startTime')} />}
      </Row>
      <Row label="Ends" icon={<span />} error={error}>
        <TextField type="date" aria-label="End date" {...text('endDate')} />
        {!allDay && <TextField type="time" aria-label="End time" className="w-28 shrink-0" {...text('endTime')} />}
        {canBeAllDay && (
          <label className="flex shrink-0 items-center gap-1.5 text-(--mc-text-2)">
            <Switch name="allDay" aria-label="All day" checked={values.allDay} onCheckedChange={set('allDay')} />
            All day
          </label>
        )}
      </Row>
    </>
  )
}

/** What is asked for less often: whether the time is free, and a description. */
function MoreRows({ kind, values, set }: { kind: EventKind; values: FormValues; set: Setter }): JSX.Element {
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

export function EventForm({
  options,
  guestSuggestions,
  onGuestQuery,
  close,
}: {
  options: EditorOptions
  /** People that match what is typed in the guest field. */
  guestSuggestions: Contact[]
  /** Called with the text of the guest field as it changes, to look for people. */
  onGuestQuery?: (text: string) => void
  close: Close<EditorResult>
}): JSX.Element {
  const [values, setValues] = useState<FormValues>(() => ({
    ...formValues(options.fields, options.repeat),
    title: options.fields.title === '(no title)' ? '' : options.fields.title,
  }))
  const [sourceId, setSourceId] = useState(options.sourceId)
  const [error, setError] = useState<FormError | null>(null)
  const wrong = (field: FormField): string | undefined => (error?.field === field ? error.message : undefined)
  const title = useRef<HTMLInputElement>(null)
  // What the form opened with, to tell whether the user changed anything.
  const [opened] = useState(values)
  // The type, free or busy and the description are asked for less often: they wait behind "More options",
  // unless the event already says something there.
  const [more, setMore] = useState(opened.description !== '' || !opened.busy)
  const dirty = sourceId !== options.sourceId || JSON.stringify(values) !== JSON.stringify(opened)

  const set: Setter = (name) => (value) => {
    setValues((current) => ({ ...current, [name]: value }))
  }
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

  const canInvite = invitesAllowed(sourceId, options)
  const save = (): void => {
    try {
      const invites = canInvite ? {} : { guests: [], guestDraft: '' }
      const fields = fieldsFromForm({ ...values, ...invites, kind, allDay })
      if (isICloudSource(sourceId) && values.repeat !== 'none' && (fields.guests?.length ?? 0) > 0) {
        throw new FormError('repeat', 'iCloud meetings with guests cannot repeat in MyCal.')
      }
      close({ sourceId, fields })
    } catch (err) {
      setError(err instanceof FormError ? err : new FormError('ends', (err as Error).message))
    }
  }

  return (
    <FormDialog
      title={options.title}
      hideTitle
      width="form"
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
        {/* A working location is named after its place. */}
        {kind !== 'workingLocation' && (
          <TextField
            ref={title}
            type="text"
            className="h-10 rounded-none border-b border-(--mc-line) bg-transparent px-0 font-(family-name:--mc-display) text-xl font-(--mc-display-weight) shadow-none focus-visible:shadow-none"
            placeholder="Add title"
            {...text('title')}
          />
        )}
        {options.calendars && (
          <Row label="Calendar" icon={<CalendarIcon />}>
            <List
              label="Calendar"
              name="calendar"
              className="w-full"
              value={sourceId}
              options={calendarOptions(options.calendars)}
              onChange={setSourceId}
            />
          </Row>
        )}
        {canPickType && more && (
          <Segmented
            label="Type"
            className="justify-self-start"
            value={kind}
            options={EVENT_KINDS.map((k) => ({ label: k.label, value: k.kind }))}
            onChange={set('kind')}
          />
        )}
        <TimeRows values={values} set={set} text={text} allDay={allDay} canBeAllDay={!declines} error={wrong('ends')} />
        {kind === 'event' && <RepeatFields values={values} set={set} text={text} error={wrong('repeat')} />}
        {kind === 'event' && (
          <>
            <Row label="Location" icon={<Pin />}>
              <TextField type="text" aria-label="Location" placeholder="Add location" {...text('location')} />
            </Row>
            {canInvite && (
              <GuestFields
                values={values}
                set={set}
                found={guestSuggestions}
                onQuery={onGuestQuery}
                error={wrong('guests')}
                onError={(message) => {
                  setError(message === null ? null : new FormError('guests', message))
                }}
              />
            )}
          </>
        )}
        <SpecialFields kind={kind} values={values} set={set} text={text} />
        {more && <MoreRows kind={kind} values={values} set={set} />}
        <SaveActions onCancel={() => close(null)}>
          {!more && (
            <Button
              look="quiet"
              className="mr-auto"
              onClick={() => {
                setMore(true)
              }}
            >
              More options
            </Button>
          )}
        </SaveActions>
      </form>
    </FormDialog>
  )
}
