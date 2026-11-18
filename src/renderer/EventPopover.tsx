import { createStore, useSelector } from '@tanstack/react-store'
import type { CSSProperties, JSX } from 'react'
import { createRoot } from 'react-dom/client'

import { meetingLink } from '../shared/meeting'
import { isMacSource } from '../shared/sources'
import type { CalendarEvent, Guest, InviteReply, InviteResponse } from '../shared/types'
import { AnchoredPopover } from './AnchoredPopover'
import { Button } from './components/ui/button'
import { formatEventTime } from './dates'
import { Icon, ICONS } from './icons'

const RESPONSE_LABELS: Record<InviteResponse, string> = {
  pending: 'Not answered',
  accepted: 'Going',
  maybe: 'Maybe',
  declined: 'Declined',
}

/** A guest's answer as the guest list words it. */
const GUEST_ANSWERS: Record<InviteResponse, string> = {
  pending: 'No answer',
  accepted: 'Yes',
  maybe: 'Maybe',
  declined: 'No',
}

/** The people invited, each with their address and answer; the organizer first. */
function Guests({ guests }: { guests: Guest[] }): JSX.Element {
  const ordered = guests.toSorted((a, b) => Number(b.organizer === true) - Number(a.organizer === true))
  return (
    <ul className="popover-guests" aria-label="Guests">
      {ordered.map((guest) => (
        <li key={guest.email || guest.name} data-answer={guest.response}>
          <span className="popover-guest">
            <span>
              {guest.name ?? guest.email}
              {guest.self === true && ' (you)'}
              {guest.organizer === true && ' · organizer'}
            </span>
            {guest.name !== undefined && guest.email !== '' && <small>{guest.email}</small>}
          </span>
          <span className="popover-guest-answer">{GUEST_ANSWERS[guest.response]}</span>
        </li>
      ))}
    </ul>
  )
}

const REPLIES: { reply: InviteReply; label: string }[] = [
  { reply: 'accepted', label: 'Yes' },
  { reply: 'declined', label: 'No' },
  { reply: 'maybe', label: 'Maybe' },
]

const GUEST_CHANGE_NOTE = 'Guests can change this event, but only in Google Calendar.'
const KIND_LABELS = { outOfOffice: 'Out of office', focusTime: 'Focus time' }

export interface SourceLabel {
  calendar: string
  account: string
  color: string
}

/** A button in the popover's footer, such as Edit. */
export interface PopoverAction {
  label: string
  run: () => Promise<void>
}

interface Options {
  describeSource: (sourceId: string) => SourceLabel
  use24Hour: () => boolean
  actions: (event: CalendarEvent) => PopoverAction[]
  /** Answers the invitation; with `askNote`, after asking for a note to the organizer. */
  onReply: (event: CalendarEvent, reply: InviteReply, askNote: boolean) => void
}

export interface EventPopover {
  open: (event: CalendarEvent, anchor: DOMRect) => void
  close: () => void
  /** The event whose popover is open, if any. */
  readonly current: CalendarEvent | undefined
}

/** Optional text fields count only when they have content. */
const filled = (text: string | undefined): text is string => text !== undefined && text !== ''

const appName = (sourceId: string): string | undefined =>
  sourceId.startsWith('google:') ? 'Google Calendar' : undefined

/**
 * Google descriptions are HTML from other people. Parsing with DOMParser never
 * runs scripts or loads resources; only the text is kept.
 */
function plainText(html: string): string {
  const withBreaks = html.replaceAll(/<br\s*\/?>/giu, '\n').replaceAll(/<\/(?:p|div|li)>/giu, '\n')
  const text = new DOMParser().parseFromString(withBreaks, 'text/html').body.textContent
  return text.replaceAll(/\n{3,}/gu, '\n\n').trim()
}

/** Short labels under the calendar name: the event's type, the user's answer, free, read-only. */
function badgesOf(event: CalendarEvent): string[] {
  return [
    event.kind && KIND_LABELS[event.kind],
    event.response && RESPONSE_LABELS[event.response],
    event.pending === true && 'Not saved yet',
    !event.busy && 'Free',
    !event.editable && 'Read-only',
  ].filter((b): b is string => Boolean(b))
}

/** Says where an event that guests may change can be changed. */
function GuestChangeNote({ event }: { event: CalendarEvent }): JSX.Element | null {
  return event.guestsCanModify === true ? <p className="popover-note">{GUEST_CHANGE_NOTE}</p> : null
}

function Details({ event, options }: { event: CalendarEvent; options: Options }): JSX.Element {
  const source = options.describeSource(event.sourceId)
  const badges = badgesOf(event)
  const blockedOn = [...new Set((event.blocks ?? []).map((b) => options.describeSource(b.sourceId).calendar))]
  const meeting = meetingLink(event)
  const actions = options.actions(event)
  const openIn = filled(event.url) ? appName(event.sourceId) : undefined

  return (
    <>
      <div className="popover-head">
        <span className="popover-swatch" />
        <h2 className="popover-title">{event.title}</h2>
      </div>
      <div className="popover-row popover-time">{formatEventTime(event, { use24Hour: options.use24Hour() })}</div>
      <div className="popover-row popover-muted">
        {source.calendar}
        {source.account && source.account !== source.calendar ? ` · ${source.account}` : ''}
      </div>
      {badges.length > 0 && (
        <div className="popover-row popover-badges">
          {badges.map((b) => (
            <span className="badge" key={b}>
              {b}
            </span>
          ))}
        </div>
      )}
      {event.blockOf ? (
        <div className="popover-row popover-block">
          Blocks time for an event on {options.describeSource(event.blockOf.sourceId).calendar}. It moves with that
          event.
        </div>
      ) : (
        blockedOn.length > 0 && <div className="popover-row popover-block">Blocked on {blockedOn.join(', ')}</div>
      )}
      {meeting && (
        // "Join Zoom" with a camera in Zoom's color, or "Join meeting" for an app MyCal doesn't know.
        <a
          className="popover-join"
          href={meeting.url}
          target="_blank"
          rel="noreferrer"
          style={meeting.app ? ({ '--meeting': meeting.app.color } as CSSProperties) : undefined}
        >
          <Icon path={ICONS.video} />
          Join {meeting.app?.name ?? 'meeting'}
        </a>
      )}
      {filled(event.location) && <div className="popover-row popover-location">{event.location}</div>}
      {event.guests && <Guests guests={event.guests} />}
      {filled(event.description) && <div className="popover-description">{plainText(event.description)}</div>}
      {/* macOS does not let apps answer invitations, so only Google events get the buttons. */}
      {event.response !== undefined && !isMacSource(event.sourceId) && (
        <div className="popover-footer" role="group" aria-label="Going?">
          <span className="text-muted-foreground">Going?</span>
          {REPLIES.map(({ reply, label }) => (
            <Button
              variant={event.response === reply ? 'default' : 'outline'}
              size="sm"
              key={reply}
              aria-pressed={event.response === reply}
              onClick={() => {
                options.onReply(event, reply, false)
              }}
            >
              {label}
            </Button>
          ))}
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              options.onReply(event, 'declined', true)
            }}
          >
            No, with a note…
          </Button>
        </div>
      )}
      {(actions.length > 0 || openIn !== undefined) && (
        <div className="popover-footer">
          {actions.map((action) => (
            <Button
              variant="outline"
              size="sm"
              key={action.label}
              onClick={() => {
                void action.run()
              }}
            >
              {action.label}
            </Button>
          ))}
          {openIn !== undefined && (
            <a className="popover-link" href={event.url} target="_blank" rel="noreferrer">
              Open in {openIn}
            </a>
          )}
        </div>
      )}
      <GuestChangeNote event={event} />
    </>
  )
}

export function createEventPopover(options: Options): EventPopover {
  const shown = createStore<{ event: CalendarEvent; anchor: DOMRect } | null>(null)
  const close = (): void => {
    shown.setState(() => null)
  }

  function Popover(): JSX.Element | null {
    const state = useSelector(shown)
    if (!state) return null
    return (
      <AnchoredPopover
        // A new popover for each event, so it is placed again.
        key={`${state.event.sourceId}|${state.event.id}`}
        anchor={state.anchor}
        side="right"
        label={state.event.title}
        className="w-80 gap-0 p-3.5 select-text"
        onClose={close}
      >
        <div style={{ '--ev': options.describeSource(state.event.sourceId).color } as CSSProperties}>
          <Details event={state.event} options={options} />
        </div>
      </AnchoredPopover>
    )
  }

  const host = document.createElement('div')
  document.body.append(host)
  createRoot(host).render(<Popover />)

  return {
    open(event, anchor) {
      shown.setState(() => ({ event, anchor }))
    },
    close,
    get current(): CalendarEvent | undefined {
      return shown.get()?.event
    },
  }
}
