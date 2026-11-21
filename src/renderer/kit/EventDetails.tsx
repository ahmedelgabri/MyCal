import { cn } from 'cn'
import { useState } from 'react'
import type { CSSProperties, JSX } from 'react'

import { meetingLink } from '../../shared/meeting'
import { isMacSource } from '../../shared/sources'
import type { CalendarEvent, ContextMenuItem, Guest, InviteReply, InviteResponse } from '../../shared/types'
import { drawable } from '../colors'
import { formatEventTime } from '../dates'
import { Avatars } from './Avatars'
import { Badge } from './Badge'
import { Button, buttonClass } from './Button'
import { Segmented } from './Choices'
import { Bin, Camera, Dots, Lines, Pencil, People, Pin } from './icons'
import { InfoLine } from './InfoLine'
import { MenuButton } from './Menu'
import { Popover } from './Popover'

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

/** The guests as a line: their faces, how many there are and how many said yes. A click lists them all. */
function Guests({ guests }: { guests: Guest[] }): JSX.Element {
  const [listed, setListed] = useState(false)
  const ordered = guests.toSorted((a, b) => Number(b.organizer === true) - Number(a.organizer === true))
  const yes = guests.filter((guest) => guest.response === 'accepted').length
  return (
    <InfoLine icon={<People />}>
      <button
        type="button"
        className="flex items-center gap-2 rounded-(--mc-r-s) text-left text-(--mc-text) outline-none focus-visible:ring-2 focus-visible:ring-(--mc-ring)"
        aria-expanded={listed}
        onClick={() => {
          setListed(!listed)
        }}
      >
        <Avatars people={ordered} />
        {guests.length === 1 ? '1 guest' : `${guests.length} guests`}, {yes} said yes
      </button>
      {listed && (
        <ul className="mt-1.5 grid gap-1" aria-label="Guests">
          {ordered.map((guest) => (
            <li key={guest.email || guest.name} className="flex items-baseline justify-between gap-2">
              <span className="grid min-w-0 text-(--mc-text)">
                <span className="truncate">
                  {guest.name ?? guest.email}
                  {guest.self === true && ' (you)'}
                  {guest.organizer === true && ' · organizer'}
                </span>
                {guest.name !== undefined && guest.email !== '' && (
                  <small className="truncate text-(--mc-text-2)">{guest.email}</small>
                )}
              </span>
              <span className={guest.response === 'declined' ? 'text-(--mc-bad)' : undefined}>
                {GUEST_ANSWERS[guest.response]}
              </span>
            </li>
          ))}
        </ul>
      )}
    </InfoLine>
  )
}

const REPLIES: { value: InviteReply; label: string }[] = [
  { value: 'accepted', label: 'Yes' },
  { value: 'maybe', label: 'Maybe' },
  { value: 'declined', label: 'No' },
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

/** What the details need from the app: names and colors of calendars, and what the buttons do. */
export interface DetailsOptions {
  describeSource: (sourceId: string) => SourceLabel
  use24Hour: () => boolean
  actions: (event: CalendarEvent) => PopoverAction[]
  /** Answers the invitation; with `askNote`, after asking for a note to the organizer. */
  onReply: (event: CalendarEvent, reply: InviteReply, askNote: boolean) => void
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

/** What stays under "More": the actions that have no button of their own. */
const WITH_A_NOTE = 'reply-with-note'
const OPEN_IN = 'open-in'
const OWN_BUTTON = new Set(['Edit', 'Delete'])

function Details({ event, options }: { event: CalendarEvent; options: DetailsOptions }): JSX.Element {
  const source = options.describeSource(event.sourceId)
  const badges = badgesOf(event)
  const blockedOn = [...new Set((event.blocks ?? []).map((b) => options.describeSource(b.sourceId).calendar))]
  const meeting = meetingLink(event)
  const actions = options.actions(event)
  const openIn = filled(event.url) ? appName(event.sourceId) : undefined
  // macOS does not let apps answer invitations, so only Google events can be answered.
  const canAnswer = event.response !== undefined && !isMacSource(event.sourceId)
  const more: ContextMenuItem[] = [
    ...actions
      .filter((action) => !OWN_BUTTON.has(action.label))
      .map((action) => ({ id: action.label, label: action.label })),
    ...(canAnswer ? [{ id: WITH_A_NOTE, label: 'No, with a note…' }] : []),
    ...(openIn === undefined ? [] : [{ id: OPEN_IN, label: `Open in ${openIn}` }]),
  ]
  const run = (label: string): void => {
    void actions.find((action) => action.label === label)?.run()
  }
  const choose = (id: string): void => {
    if (id === WITH_A_NOTE) options.onReply(event, 'declined', true)
    else if (id === OPEN_IN) window.open(event.url, '_blank', 'noreferrer')
    else run(id)
  }
  const tool = buttonClass({ look: 'quiet', size: 'icon' })

  return (
    <>
      <header className="flex items-start gap-2.5">
        <span className="mt-[5px] size-2.5 shrink-0 rounded-(--mc-check-r) bg-(--ev)" />
        <h2 className="min-w-0 flex-1 font-(family-name:--mc-display) text-[17px]/[1.25] font-(--mc-display-weight)">
          {event.title}
        </h2>
        <div className="-mt-1 -mr-2 flex shrink-0">
          {actions.some((action) => action.label === 'Edit') && (
            <Button look="quiet" size="icon" aria-label="Edit" title="Edit" onClick={() => run('Edit')}>
              <Pencil />
            </Button>
          )}
          {actions.some((action) => action.label === 'Delete') && (
            <Button look="quiet" size="icon" aria-label="Delete" title="Delete" onClick={() => run('Delete')}>
              <Bin />
            </Button>
          )}
          {more.length > 0 && (
            <MenuButton label="More" className={tool} items={more} onChoose={choose}>
              <Dots />
            </MenuButton>
          )}
        </div>
      </header>
      <div className="mt-1.5 ml-5">{formatEventTime(event, { use24Hour: options.use24Hour() })}</div>
      <div className="mt-0.5 ml-5 text-xs text-(--mc-text-2)">
        {source.calendar}
        {source.account && source.account !== source.calendar ? `, ${source.account}` : ''}
      </div>
      {badges.length > 0 && (
        <div className="mt-2 ml-5 flex flex-wrap gap-1">
          {badges.map((b) => (
            <Badge key={b}>{b}</Badge>
          ))}
        </div>
      )}
      {meeting && (
        <a
          className={cn(buttonClass({ look: 'primary' }), 'mt-3 ml-5 self-start')}
          href={meeting.url}
          target="_blank"
          rel="noreferrer"
        >
          <Camera />
          Join {meeting.app?.name ?? 'meeting'}
        </a>
      )}
      <Facts event={event} blockedOn={blockedOn} options={options} />
      {canAnswer && (
        <div className="mt-3 flex items-center gap-2 border-t border-(--mc-line) pt-2.5">
          <span className="flex-1 text-(--mc-text-2)">Going?</span>
          <Segmented
            label="Going?"
            value={event.response === 'pending' || event.response === undefined ? '' : event.response}
            options={[...REPLIES]}
            onChange={(reply) => {
              if (reply !== '') options.onReply(event, reply, false)
            }}
          />
        </div>
      )}
    </>
  )
}

/** The facts under the heading, each with its icon: where, who, what, and what MyCal did with the event. */
function Facts({
  event,
  blockedOn,
  options,
}: {
  event: CalendarEvent
  blockedOn: string[]
  options: DetailsOptions
}): JSX.Element | null {
  const facts = [
    filled(event.location) && (
      <InfoLine key="where" icon={<Pin />}>
        <span className="block truncate text-(--mc-text)" title={event.location}>
          {event.location}
        </span>
      </InfoLine>
    ),
    event.guests && event.guests.length > 0 && <Guests key="who" guests={event.guests} />,
    filled(event.description) && (
      <InfoLine key="what" icon={<Lines />}>
        <div className="max-h-40 overflow-y-auto whitespace-pre-wrap">{plainText(event.description)}</div>
      </InfoLine>
    ),
    event.blockOf && (
      <InfoLine key="block" icon={<Lines />}>
        Blocks time for an event on {options.describeSource(event.blockOf.sourceId).calendar}. It moves with that event.
      </InfoLine>
    ),
    !event.blockOf && blockedOn.length > 0 && (
      <InfoLine key="blocked" icon={<Lines />}>
        Blocked on {blockedOn.join(', ')}
      </InfoLine>
    ),
    event.guestsCanModify === true && (
      <InfoLine key="note" icon={<Lines />}>
        {GUEST_CHANGE_NOTE}
      </InfoLine>
    ),
  ].filter(Boolean)
  if (facts.length === 0) return null
  return <div className="mt-3 grid gap-2 border-t border-(--mc-line) pt-2.5">{facts}</div>
}

/** What an event is, beside the event: time, calendar, place, guests, and the buttons to act on it. */
export function EventDetails({
  event,
  anchor,
  options,
  onClose,
}: {
  event: CalendarEvent
  anchor: DOMRect
  options: DetailsOptions
  onClose: () => void
}): JSX.Element {
  return (
    <Popover
      anchor={anchor}
      side="right"
      label={event.title}
      className="w-80 gap-0 px-4 pt-3.5 pb-3 select-text"
      onClose={onClose}
    >
      <div style={{ '--ev': drawable(options.describeSource(event.sourceId).color) } as CSSProperties}>
        <Details event={event} options={options} />
      </div>
    </Popover>
  )
}
