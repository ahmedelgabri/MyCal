import { useRef, useState } from 'react'
import type { ChangeEvent, JSX } from 'react'

import { isMacSource } from '../../../shared/sources'
import type {
  AutoDecline,
  CalendarChoice,
  Contact,
  CurrentRepeat,
  EventFields,
  WorkingLocation,
} from '../../../shared/types'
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
import { Checkbox } from '../Checkbox'
import { Segmented } from '../Choices'
import { DialogActions } from '../Dialog'
import { TextArea, TextField } from '../Field'
import { List } from '../List'
import { SearchList } from '../SearchList'
import { ContactLine } from './ContactLine'
import { calendarOptions, FormDialog, Row } from './FormDialog'
import type { Close } from './FormDialog'

export interface EditorOptions {
  title: string
  fields: EventFields
  /** Calendars to pick from: any writable one when creating, or those an existing event can move to. */
  calendars?: CalendarChoice[]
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
      <Row label="Repeat" error={error}>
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
          <Row label="Every">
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
            <Row label="On">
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
            <Row label="On">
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
          <Row label="Ends">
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
          {sentence !== null && <Row label="">{sentence}</Row>}
        </>
      )}
    </>
  )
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
      <Row label="Guests" error={error}>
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
            results={suggestions}
            keyOf={(contact) => contact.email}
            onPick={(contact) => {
              add(contact.email)
            }}
            onSubmit={add}
          >
            {(contact) => <ContactLine contact={contact} />}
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
          <Row label="Decline">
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
            <Row label="Message">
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
        <Row label="Chat">
          <label className="flex items-center gap-2">
            <Checkbox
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
        <Row label="Place">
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

/**
 * The form of an event: new or existing, and for a new one on a calendar that allows it, also out of
 * office, focus time and a working location. `close` gets the calendar and the fields to save.
 */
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

  const save = (): void => {
    try {
      const invites = isMacSource(sourceId) ? { guests: [], guestDraft: '' } : {}
      close({ sourceId, fields: fieldsFromForm({ ...values, ...invites, kind, allDay }) })
    } catch (err) {
      setError(err instanceof FormError ? err : new FormError('ends', (err as Error).message))
    }
  }

  return (
    <FormDialog
      title={options.title}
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
            className="h-9 text-base font-medium"
            placeholder="Add title"
            {...text('title')}
          />
        )}
        {options.calendars && (
          <Row label="Calendar">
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
        {canPickType && (
          <Segmented
            label="Type"
            className="justify-self-start"
            value={kind}
            options={EVENT_KINDS.map((k) => ({ label: k.label, value: k.kind }))}
            onChange={set('kind')}
          />
        )}
        {!declines && (
          <Row label="All day">
            <Checkbox name="allDay" aria-label="All day" checked={values.allDay} onCheckedChange={set('allDay')} />
          </Row>
        )}
        <Row label="Starts">
          <TextField type="date" aria-label="Start date" {...text('startDate')} />
          {!allDay && (
            <TextField type="time" aria-label="Start time" className="w-28 shrink-0" {...text('startTime')} />
          )}
        </Row>
        <Row label="Ends" error={wrong('ends')}>
          <TextField type="date" aria-label="End date" {...text('endDate')} />
          {!allDay && <TextField type="time" aria-label="End time" className="w-28 shrink-0" {...text('endTime')} />}
        </Row>
        {kind === 'event' && <RepeatFields values={values} set={set} text={text} error={wrong('repeat')} />}
        {kind === 'event' && (
          <>
            <Row label="Show as">
              <List
                label="Show as"
                name="busy"
                className="w-full"
                value={values.busy ? 'busy' : 'free'}
                options={[
                  { label: 'Busy', value: 'busy' },
                  { label: 'Free', value: 'free' },
                ]}
                onChange={(shown) => {
                  set('busy')(shown === 'busy')
                }}
              />
            </Row>
            <Row label="Location">
              <TextField type="text" aria-label="Location" placeholder="Add location" {...text('location')} />
            </Row>
            {/* macOS does not let apps invite people; that is done in Calendar. */}
            {!isMacSource(sourceId) && (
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
        {kind !== 'workingLocation' && (
          <Row label="Description">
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
        <DialogActions>
          <Button onClick={() => close(null)}>Cancel</Button>
          <Button look="primary" type="submit">
            Save
          </Button>
        </DialogActions>
      </form>
    </FormDialog>
  )
}
