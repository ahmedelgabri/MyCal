import type { ChangeEvent, JSX, ReactNode } from 'react'
import { useLayoutEffect, useRef, useState } from 'react'

import type { AutoDecline, BlockMode, CalendarChoice, EditScope, EventFields, WorkingLocation } from '../shared/types'
import { fieldsFromForm, formValues, type EventKind, type FormValues } from './editing'
import { openPopup } from './popup'

type Close<T> = (value: T | null) => void

/** A modal <dialog>: Escape, focus trapping and the backdrop come from the browser; both cancel. */
function Dialog<T>({
  close,
  className = '',
  children,
}: {
  close: Close<T>
  className?: string
  children: ReactNode
}): JSX.Element {
  const dialog = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    dialog.current?.showModal()
  }, [])
  return (
    <dialog
      ref={dialog}
      className={`dialog ${className}`.trim()}
      onCancel={(e) => {
        e.preventDefault()
        close(null)
      }}
      onMouseDown={(e) => {
        // A click on the backdrop lands on the dialog element itself.
        if (e.target === e.currentTarget) close(null)
      }}
    >
      {children}
    </dialog>
  )
}

function Button({
  kind = 'plain',
  onClick,
  children,
}: {
  kind?: 'primary' | 'danger' | 'plain'
  onClick: () => void
  children: ReactNode
}): JSX.Element {
  return (
    <button type="button" className={`dialog-button is-${kind}`} onClick={onClick}>
      {children}
    </button>
  )
}

/** For recurring events: change only this occurrence or the whole series. */
export async function askScope(kind: 'change' | 'delete'): Promise<EditScope | null> {
  return openPopup<EditScope>((close) => (
    <Dialog close={close}>
      <h2 className="dialog-title">{kind === 'change' ? 'Change recurring event' : 'Delete recurring event'}</h2>
      <div className="dialog-actions">
        <Button onClick={() => close(null)}>Cancel</Button>
        <Button kind={kind === 'delete' ? 'danger' : 'plain'} onClick={() => close('all')}>
          All events
        </Button>
        <Button kind="primary" onClick={() => close('this')}>
          This event
        </Button>
      </div>
    </Dialog>
  ))
}

/** Asks before a destructive action; resolves true only when confirmed. */
export async function confirmAction(question: string, action: string): Promise<boolean> {
  const result = await openPopup<true>((close) => (
    <Dialog close={close}>
      <h2 className="dialog-title">{question}</h2>
      <div className="dialog-actions">
        <Button onClick={() => close(null)}>Cancel</Button>
        <Button kind="danger" onClick={() => close(true)}>
          {action}
        </Button>
      </div>
    </Dialog>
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
  useLayoutEffect(() => {
    field.current?.select()
  }, [])
  return (
    <Dialog close={close}>
      <h2 className="dialog-title">{title}</h2>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          close(text.trim())
        }}
      >
        <input
          ref={field}
          type="text"
          className="dialog-input"
          aria-label={label}
          value={text}
          onChange={(e) => {
            setText(e.currentTarget.value)
          }}
        />
      </form>
      <div className="dialog-actions">
        <Button onClick={() => close(null)}>Cancel</Button>
        <Button kind="primary" onClick={() => close(text.trim())}>
          Save
        </Button>
      </div>
    </Dialog>
  )
}

/** A one-line text prompt. Resolves with the trimmed text, or null when cancelled. */
export async function promptText(title: string, label: string, value: string): Promise<string | null> {
  return openPopup<string>((close) => <Prompt title={title} label={label} initial={value} close={close} />)
}

const BLOCK_MODES: { mode: BlockMode; label: string; hint: string }[] = [
  { mode: 'busy', label: 'Busy', hint: 'Shows only "Busy" and the time' },
  { mode: 'details', label: 'Copy details', hint: 'Shows the title, location and description' },
]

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
    <Dialog close={close}>
      <div className="editor">
        <h2 className="dialog-title">Block “{title}”</h2>
        <label className="editor-row">
          <span>Calendar</span>
          <select
            value={sourceId}
            onChange={(e) => {
              setSourceId(e.currentTarget.value)
            }}
          >
            {calendars.map((c) => (
              <option key={c.sourceId} value={c.sourceId}>
                {c.label}
              </option>
            ))}
          </select>
        </label>
        <div className="block-modes">
          {BLOCK_MODES.map((choice) => (
            <label className="block-mode" key={choice.mode}>
              <input
                type="radio"
                name="mode"
                value={choice.mode}
                checked={mode === choice.mode}
                onChange={() => {
                  setMode(choice.mode)
                }}
              />
              <span>
                {choice.label}
                <small>{choice.hint}</small>
              </span>
            </label>
          ))}
        </div>
      </div>
      <div className="dialog-actions">
        <Button onClick={() => close(null)}>Cancel</Button>
        <Button kind="primary" onClick={() => close({ sourceId, mode })}>
          Block time
        </Button>
      </div>
    </Dialog>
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

const EVENT_KINDS: { kind: EventKind; label: string }[] = [
  { kind: 'event', label: 'Event' },
  { kind: 'outOfOffice', label: 'Out of office' },
  { kind: 'focusTime', label: 'Focus time' },
  { kind: 'workingLocation', label: 'Working location' },
]

/** A labelled form row: the label on the left, its controls on the right. */
function Row({ label, children }: { label: string; children: ReactNode }): JSX.Element {
  return (
    <label className="editor-row">
      <span>{label}</span>
      {children}
    </label>
  )
}

function Editor({ options, close }: { options: EditorOptions; close: Close<EditorResult> }): JSX.Element {
  const [values, setValues] = useState<FormValues>(() => ({
    ...formValues(options.fields),
    title: options.fields.title === '(no title)' ? '' : options.fields.title,
  }))
  const [sourceId, setSourceId] = useState(options.sourceId)
  const [error, setError] = useState<string | null>(null)
  const title = useRef<HTMLInputElement>(null)
  useLayoutEffect(() => {
    title.current?.focus()
  }, [])

  const set =
    <K extends keyof FormValues>(name: K) =>
    (value: FormValues[K]): void => {
      setValues((current) => ({ ...current, [name]: value }))
    }
  // The props every text-like field shares: its name, value and input handler.
  const text = (
    name: TextField,
  ): { name: TextField; value: string; onChange: (e: ChangeEvent<HTMLInputElement>) => void } => ({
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
      close({ sourceId, fields: fieldsFromForm({ ...values, kind, allDay }) })
    } catch (err) {
      setError((err as Error).message)
    }
  }

  return (
    <Dialog close={close} className="is-editor">
      <form
        className="editor"
        onSubmit={(e) => {
          e.preventDefault()
          save()
        }}
      >
        <h2 className="dialog-title">{options.title}</h2>
        {/* A working location is named after its place. */}
        <input
          ref={title}
          type="text"
          className="editor-title"
          placeholder="Add title"
          hidden={kind === 'workingLocation'}
          {...text('title')}
        />
        {options.calendars && (
          <Row label="Calendar">
            <select
              name="calendar"
              value={sourceId}
              onChange={(e) => {
                setSourceId(e.currentTarget.value)
              }}
            >
              {options.calendars.map((c) => (
                <option key={c.sourceId} value={c.sourceId}>
                  {c.label}
                </option>
              ))}
            </select>
          </Row>
        )}
        {canPickType && (
          <Row label="Type">
            <select
              name="kind"
              value={kind}
              onChange={(e) => {
                set('kind')(e.currentTarget.value as EventKind)
              }}
            >
              {EVENT_KINDS.map((k) => (
                <option key={k.kind} value={k.kind}>
                  {k.label}
                </option>
              ))}
            </select>
          </Row>
        )}
        {!declines && (
          <Row label="All day">
            <input
              type="checkbox"
              name="allDay"
              checked={values.allDay}
              onChange={(e) => {
                set('allDay')(e.currentTarget.checked)
              }}
            />
          </Row>
        )}
        <Row label="Starts">
          <input type="date" {...text('startDate')} />
          <input type="time" hidden={allDay} {...text('startTime')} />
        </Row>
        <Row label="Ends">
          <input type="date" {...text('endDate')} />
          <input type="time" hidden={allDay} {...text('endTime')} />
        </Row>
        {kind === 'event' && (
          <>
            <Row label="Show as">
              <select
                name="busy"
                value={String(values.busy)}
                onChange={(e) => {
                  set('busy')(e.currentTarget.value === 'true')
                }}
              >
                <option value="true">Busy</option>
                <option value="false">Free</option>
              </select>
            </Row>
            <Row label="Location">
              <input type="text" placeholder="Add location" {...text('location')} />
            </Row>
          </>
        )}
        {declines && (
          <>
            <Row label="Decline">
              <select
                name="autoDecline"
                value={values.autoDecline}
                onChange={(e) => {
                  set('autoDecline')(e.currentTarget.value as AutoDecline)
                }}
              >
                <option value="new">New meeting invitations</option>
                <option value="all">New and existing meetings</option>
                <option value="none">Nothing</option>
              </select>
            </Row>
            <Row label="Message">
              <input type="text" placeholder="Sent with declined invitations" {...text('declineMessage')} />
            </Row>
          </>
        )}
        {kind === 'focusTime' && (
          <Row label="Chat">
            <input
              type="checkbox"
              name="doNotDisturb"
              aria-label="Do not disturb in chat"
              checked={values.doNotDisturb}
              onChange={(e) => {
                set('doNotDisturb')(e.currentTarget.checked)
              }}
            />
            <span>Do not disturb</span>
          </Row>
        )}
        {kind === 'workingLocation' && (
          <Row label="Place">
            <select
              name="placeKind"
              value={values.placeKind}
              onChange={(e) => {
                set('placeKind')(e.currentTarget.value as WorkingLocation)
              }}
            >
              <option value="home">Home</option>
              <option value="office">Office</option>
              <option value="other">Other location</option>
            </select>
            <input type="text" placeholder="Name" hidden={values.placeKind === 'home'} {...text('placeName')} />
          </Row>
        )}
        {kind !== 'workingLocation' && (
          <Row label="Description">
            <textarea
              name="description"
              rows={4}
              placeholder="Add description"
              value={values.description}
              onChange={(e) => {
                set('description')(e.currentTarget.value)
              }}
            />
          </Row>
        )}
        {error !== null && <p className="editor-error">{error}</p>}
        <div className="dialog-actions">
          <Button onClick={() => close(null)}>Cancel</Button>
          <Button kind="primary" onClick={save}>
            Save
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

export async function openEditor(options: EditorOptions): Promise<EditorResult | null> {
  return openPopup<EditorResult>((close) => <Editor options={options} close={close} />)
}
