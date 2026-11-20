import { useRef, useState, type ChangeEvent, type JSX, type ReactNode, type RefObject } from 'react'

import { isMacSource } from '../shared/sources'
import type {
  AutoDecline,
  BlockMode,
  CalendarChoice,
  CurrentRepeat,
  EditScope,
  EventFields,
  WorkingLocation,
} from '../shared/types'
import { Button } from './components/ui/button'
import { Checkbox } from './components/ui/checkbox'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from './components/ui/dialog'
import { Input } from './components/ui/input'
import { RadioGroup, RadioGroupItem } from './components/ui/radio-group'
import { Textarea } from './components/ui/textarea'
import { ContactLine, useContactSuggestions } from './contact-suggestions'
import { fieldsFromForm, formValues, monthPlace, withGuest, type EventKind, type FormValues } from './editing'
import { ListSelect } from './ListSelect'
import { openPopup } from './popup'
import { SearchList } from './SearchList'

export type Close<T> = (value: T | null) => void

/**
 * A modal dialog with a title. Escape cancels. A click outside cancels too, unless it is a `form`: what
 * was typed there must not be lost to a stray click. A form that is `dirty` asks before Escape discards it.
 */
export function Modal<T>({
  close,
  title,
  className,
  initialFocus,
  form = false,
  dirty = false,
  children,
}: {
  close: Close<T>
  title: string
  className?: string
  form?: boolean
  /** The user changed something in the form. */
  dirty?: boolean
  /** The field to start in; the first control by default. */
  initialFocus?: RefObject<HTMLElement | null>
  children: ReactNode
}): JSX.Element {
  const cancel = async (): Promise<void> => {
    if (!dirty || (await confirmDiscard())) close(null)
  }
  return (
    <Dialog
      open
      disablePointerDismissal={form}
      onOpenChange={(open) => {
        if (!open) void cancel()
      }}
    >
      <DialogContent className={className} showCloseButton={false} initialFocus={initialFocus}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  )
}

/** For recurring events: change only this occurrence or the whole series. */
const SCOPE_TITLES = {
  change: 'Change recurring event',
  delete: 'Delete recurring event',
  reply: 'Reply to recurring event',
}

export async function askScope(kind: keyof typeof SCOPE_TITLES): Promise<EditScope | null> {
  return openPopup<EditScope>((close) => (
    <Modal close={close} title={SCOPE_TITLES[kind]}>
      <DialogFooter>
        <Button variant="outline" onClick={() => close(null)}>
          Cancel
        </Button>
        <Button variant={kind === 'delete' ? 'destructive' : 'outline'} onClick={() => close('all')}>
          All events
        </Button>
        <Button onClick={() => close('this')}>This event</Button>
      </DialogFooter>
    </Modal>
  ))
}

const EMAIL_GUESTS = {
  change: 'Email the guests about this change?',
  invite: 'Email an invitation to the guests?',
  delete: 'Email the guests that the event is cancelled?',
}

/** For an event with guests: true to have Google email them, false to change it quietly, null to cancel. */
export async function askEmailGuests(kind: keyof typeof EMAIL_GUESTS): Promise<boolean | null> {
  return openPopup<boolean>((close) => (
    <Modal close={close} title={EMAIL_GUESTS[kind]}>
      <DialogFooter>
        <Button variant="outline" onClick={() => close(null)}>
          Cancel
        </Button>
        <Button variant="outline" onClick={() => close(false)}>
          Don’t send
        </Button>
        <Button onClick={() => close(true)}>Send</Button>
      </DialogFooter>
    </Modal>
  ))
}

/** Asks before Escape throws away what the user put in a form. */
export const confirmDiscard = async (): Promise<boolean> => confirmAction('Discard your changes?', 'Discard')

/** Asks before a destructive action; resolves true only when confirmed. */
export async function confirmAction(question: string, action: string): Promise<boolean> {
  const result = await openPopup<true>((close) => (
    <Modal close={close} title={question}>
      <DialogFooter>
        <Button variant="outline" onClick={() => close(null)}>
          Cancel
        </Button>
        <Button variant="destructive" onClick={() => close(true)}>
          {action}
        </Button>
      </DialogFooter>
    </Modal>
  ))
  return result === true
}

function Prompt({
  title,
  label,
  initial,
  close,
}: {
  title: string
  label: string
  initial: string
  close: Close<string>
}): JSX.Element {
  const [text, setText] = useState(initial)
  const field = useRef<HTMLInputElement>(null)
  return (
    <Modal close={close} title={title} initialFocus={field} form dirty={text !== initial}>
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault()
          close(text.trim())
        }}
      >
        <Input
          ref={field}
          type="text"
          aria-label={label}
          value={text}
          onFocus={(e) => {
            e.currentTarget.select()
          }}
          onChange={(e) => {
            setText(e.currentTarget.value)
          }}
        />
        <DialogFooter>
          <Button variant="outline" onClick={() => close(null)}>
            Cancel
          </Button>
          <Button type="submit">Save</Button>
        </DialogFooter>
      </form>
    </Modal>
  )
}

function FeedDialog({ close }: { close: Close<{ link: string; title: string }> }): JSX.Element {
  const [link, setLink] = useState('')
  const [title, setTitle] = useState('')
  const field = useRef<HTMLInputElement>(null)
  return (
    <Modal
      close={close}
      title="Add a calendar from a link"
      className="sm:max-w-md"
      initialFocus={field}
      form
      dirty={link !== '' || title !== ''}
    >
      <form
        className="grid gap-3"
        onSubmit={(e) => {
          e.preventDefault()
          if (link.trim() !== '') close({ link: link.trim(), title: title.trim() })
        }}
      >
        <p className="text-sm text-muted-foreground">
          For a calendar that does not let apps sign in. Paste its private link, often called the iCal or ICS address.
          MyCal can show the calendar but not change it. Anyone who has the link can read the calendar, so MyCal keeps
          it encrypted.
        </p>
        <Row label="Link">
          <Input
            ref={field}
            type="url"
            aria-label="Link"
            placeholder="https://… or webcal://…"
            value={link}
            onChange={(e) => {
              setLink(e.currentTarget.value)
            }}
          />
        </Row>
        <Row label="Name">
          <Input
            type="text"
            aria-label="Name"
            placeholder="The calendar's own name"
            value={title}
            onChange={(e) => {
              setTitle(e.currentTarget.value)
            }}
          />
        </Row>
        <DialogFooter>
          <Button variant="outline" onClick={() => close(null)}>
            Cancel
          </Button>
          <Button type="submit">Add</Button>
        </DialogFooter>
      </form>
    </Modal>
  )
}

export async function openFeedDialog(): Promise<{ link: string; title: string } | null> {
  return openPopup((close) => <FeedDialog close={close} />)
}

/** A one-line text prompt. Resolves with the trimmed text, or null when cancelled. */
export async function promptText(title: string, label: string, value: string): Promise<string | null> {
  return openPopup<string>((close) => <Prompt title={title} label={label} initial={value} close={close} />)
}

const BLOCK_MODES: { mode: BlockMode; label: string; hint: string }[] = [
  { mode: 'busy', label: 'Busy', hint: 'Shows only "Busy" and the time' },
  { mode: 'details', label: 'Copy details', hint: 'Shows the title, location and description' },
]

export function Row({ label, children }: { label: string; children: ReactNode }): JSX.Element {
  return (
    <div className="grid grid-cols-[6rem_1fr] items-center gap-3">
      <span className="text-muted-foreground">{label}</span>
      <div className="flex min-w-0 items-center gap-2">{children}</div>
    </div>
  )
}

export const calendarOptions = (calendars: CalendarChoice[]): { label: string; value: string }[] =>
  calendars.map((c) => ({ label: c.label, value: c.sourceId }))

function BlockDialog({
  title,
  calendars,
  close,
}: {
  title: string
  calendars: CalendarChoice[]
  close: Close<{ sourceId: string; mode: BlockMode }>
}): JSX.Element {
  const [sourceId, setSourceId] = useState(calendars[0]?.sourceId ?? '')
  const [mode, setMode] = useState<BlockMode>('busy')
  return (
    <Modal close={close} title={`Block “${title}”`} form>
      <Row label="Calendar">
        <ListSelect
          label="Calendar"
          className="w-full"
          value={sourceId}
          options={calendarOptions(calendars)}
          onChange={setSourceId}
        />
      </Row>
      <RadioGroup
        value={mode}
        onValueChange={(next) => {
          setMode(next as BlockMode)
        }}
      >
        {BLOCK_MODES.map((choice) => (
          <label className="flex items-start gap-2" key={choice.mode}>
            <RadioGroupItem value={choice.mode} aria-label={`${choice.label}: ${choice.hint}`} className="mt-0.5" />
            <span className="grid">
              {choice.label}
              <small className="text-muted-foreground">{choice.hint}</small>
            </span>
          </label>
        ))}
      </RadioGroup>
      <DialogFooter>
        <Button variant="outline" onClick={() => close(null)}>
          Cancel
        </Button>
        <Button onClick={() => close({ sourceId, mode })}>Block time</Button>
      </DialogFooter>
    </Modal>
  )
}

/** Where to block an event, and whether the block shows its details. */
export async function openBlockDialog(
  title: string,
  calendars: CalendarChoice[],
): Promise<{ sourceId: string; mode: BlockMode } | null> {
  return openPopup((close) => <BlockDialog title={title} calendars={calendars} close={close} />)
}

interface EditorOptions {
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

type EditorResult = { sourceId: string; fields: EventFields }

type TextField =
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
type TextProps = (name: TextField) => {
  name: TextField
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
function RepeatFields({ values, set, text }: { values: FormValues; set: Setter; text: TextProps }): JSX.Element {
  const toggleDay = (day: number): void => {
    const days = values.repeatWeekdays
    set('repeatWeekdays')(days.includes(day) ? days.filter((d) => d !== day) : [...days, day].toSorted((a, b) => a - b))
  }
  const monthly = monthlyChoices(values.startDate)
  return (
    <>
      <Row label="Repeat">
        <ListSelect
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
            <Input type="number" min={1} aria-label="Repeat every" className="w-20 shrink-0" {...text('repeatEvery')} />
            <ListSelect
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
              <ListSelect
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
                    size="sm"
                    variant={values.repeatWeekdays.includes(day) ? 'default' : 'outline'}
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
            <ListSelect
              label="Repeat ends"
              name="repeatEnds"
              className={values.repeatEnds === 'date' ? 'shrink-0' : 'w-full'}
              value={values.repeatEnds}
              options={REPEAT_ENDS}
              onChange={set('repeatEnds')}
            />
            {values.repeatEnds === 'date' && <Input type="date" aria-label="Repeat until" {...text('repeatUntil')} />}
            {values.repeatEnds === 'count' && (
              <Input
                type="number"
                min={1}
                aria-label="Number of times"
                className="w-20 shrink-0"
                {...text('repeatCount')}
              />
            )}
          </Row>
        </>
      )}
    </>
  )
}

/** Who is invited: type an address and press Enter. */
function GuestFields({
  values,
  set,
  onError,
}: {
  values: FormValues
  set: Setter
  onError: (message: string | null) => void
}): JSX.Element {
  // Someone already invited is not suggested again.
  const suggestions = useContactSuggestions(values.guestDraft).filter(
    (contact) => !values.guests.includes(contact.email),
  )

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
      <Row label="Guests">
        <div className="grid w-full gap-1.5">
          <SearchList
            type="email"
            autoFocus={false}
            placeholder="Add a guest by mail address"
            inputLabel="Add a guest"
            listLabel="Suggested guests"
            query={values.guestDraft}
            onQuery={set('guestDraft')}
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
                    variant="ghost"
                    size="sm"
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
            <ListSelect<AutoDecline>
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
          <Row label="Message">
            <Input
              type="text"
              aria-label="Message"
              placeholder="Sent with declined invitations"
              {...text('declineMessage')}
            />
          </Row>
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
          <ListSelect<WorkingLocation>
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
            <Input type="text" aria-label="Place name" placeholder="Name" {...text('placeName')} />
          )}
        </Row>
      )}
    </>
  )
}

function Editor({ options, close }: { options: EditorOptions; close: Close<EditorResult> }): JSX.Element {
  const [values, setValues] = useState<FormValues>(() => ({
    ...formValues(options.fields, options.repeat),
    title: options.fields.title === '(no title)' ? '' : options.fields.title,
  }))
  const [sourceId, setSourceId] = useState(options.sourceId)
  const [error, setError] = useState<string | null>(null)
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
      setError((err as Error).message)
    }
  }

  return (
    <Modal close={close} title={options.title} className="sm:max-w-md" initialFocus={title} form dirty={dirty}>
      <form
        className="grid gap-3"
        onSubmit={(e) => {
          e.preventDefault()
          save()
        }}
      >
        {/* A working location is named after its place. */}
        {kind !== 'workingLocation' && (
          <Input
            ref={title}
            type="text"
            className="h-9 text-base font-medium"
            placeholder="Add title"
            {...text('title')}
          />
        )}
        {options.calendars && (
          <Row label="Calendar">
            <ListSelect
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
          <Row label="Type">
            <ListSelect
              label="Type"
              name="kind"
              className="w-full"
              value={kind}
              options={EVENT_KINDS.map((k) => ({ label: k.label, value: k.kind }))}
              onChange={set('kind')}
            />
          </Row>
        )}
        {!declines && (
          <Row label="All day">
            <Checkbox name="allDay" aria-label="All day" checked={values.allDay} onCheckedChange={set('allDay')} />
          </Row>
        )}
        <Row label="Starts">
          <Input type="date" aria-label="Start date" {...text('startDate')} />
          {!allDay && <Input type="time" aria-label="Start time" className="w-28 shrink-0" {...text('startTime')} />}
        </Row>
        <Row label="Ends">
          <Input type="date" aria-label="End date" {...text('endDate')} />
          {!allDay && <Input type="time" aria-label="End time" className="w-28 shrink-0" {...text('endTime')} />}
        </Row>
        {kind === 'event' && <RepeatFields values={values} set={set} text={text} />}
        {kind === 'event' && (
          <>
            <Row label="Show as">
              <ListSelect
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
              <Input type="text" aria-label="Location" placeholder="Add location" {...text('location')} />
            </Row>
            {/* macOS does not let apps invite people; that is done in Calendar. */}
            {!isMacSource(sourceId) && <GuestFields values={values} set={set} onError={setError} />}
          </>
        )}
        <SpecialFields kind={kind} values={values} set={set} text={text} />
        {kind !== 'workingLocation' && (
          <Row label="Description">
            <Textarea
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
        {error !== null && <p className="text-destructive">{error}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={() => close(null)}>
            Cancel
          </Button>
          <Button type="submit">Save</Button>
        </DialogFooter>
      </form>
    </Modal>
  )
}

export async function openEditor(options: EditorOptions): Promise<EditorResult | null> {
  return openPopup<EditorResult>((close) => <Editor options={options} close={close} />)
}
