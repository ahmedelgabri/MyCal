import type { Effect } from 'effect'
import { Fragment, type CSSProperties, type JSX } from 'react'

import { meetingLink, type MeetingLink } from '../../shared/meeting'
import { canReplyTo, isICloudSource, isMacSource } from '../../shared/sources'
import type { CalendarEvent, ContextMenuItem, InviteReply, InviteResponse, Room } from '../../shared/types'
import { drawable } from '../colors'
import { formatEventTime } from '../dates'
import { EVENT_KIND_LABELS } from '../editing'
import { occurrenceKey } from '../event-copies'
import { linkParts, type TextPart } from '../linked-text'
import { mapUrl, namesRooms } from '../maps'
import { Badge } from './Badge'
import { Button, buttonClass } from './Button'
import { Segmented } from './Choices'
import { CopyCode } from './CopyButton'
import { GuestList } from './GuestList'
import { Bin, Dots, Lines, Office, Pencil, Pin } from './icons'
import { InfoLine } from './InfoLine'
import { LinkedText } from './LinkedText'
import { MeetingActions } from './MeetingActions'
import { MenuButton } from './Menu'
import { Popover } from './Popover'

const RESPONSE_LABELS: Record<InviteResponse, string> = {
  pending: 'Not answered',
  accepted: 'Going',
  maybe: 'Maybe',
  declined: 'Declined',
}

const REPLIES: { value: InviteReply; label: string }[] = [
  { value: 'accepted', label: 'Yes' },
  { value: 'maybe', label: 'Maybe' },
  { value: 'declined', label: 'No' },
]

/** What a block's details say about following its event. */
const BLOCK_NOTE = {
  followed: 'It moves with that event.',
  changed: 'MyCal does not update it now: it has guests or was changed in another app.',
  failing: 'MyCal could not update it, and tries again.',
} as const

const GUEST_CHANGE_NOTE = 'Guests can change this event, but only in Google Calendar.'

interface SourceLabel {
  calendar: string
  account: string
  color: string
}

/** A button in the popover's footer, such as Edit. */
export interface PopoverAction {
  id: 'edit' | 'delete' | 'block' | 'remove-block'
  label: string
  run: () => void
}

/** What the details need from the app: names and colors of calendars, and what the buttons do. */
export interface DetailsOptions {
  /** A local preview must not open meeting services, maps or links in the notes. */
  onPreview?: () => void
  describeSource: (sourceId: string) => SourceLabel
  use24Hour: () => boolean
  actions: (event: CalendarEvent) => PopoverAction[]
  /** Answers the invitation; with `askNote`, after asking for a note to the organizer. */
  onReply: (event: CalendarEvent, reply: InviteReply, askNote: boolean) => void
  /** Puts the text on the clipboard. */
  copy: (text: string) => Effect.Effect<void, unknown>
}

/** Optional text fields count only when they have content. */
const filled = (text: string | undefined): text is string => text !== undefined && text !== ''

const appName = (sourceId: string): string | undefined =>
  sourceId.startsWith('google:') ? 'Google Calendar' : undefined

const SAFE_LINK = /^(?:https?|mailto):/iu
const SKIPPED_ELEMENTS = /^(?:STYLE|SCRIPT|NOSCRIPT|TEMPLATE)$/u

/**
 * Google descriptions are HTML from other people. Parsing with DOMParser never runs scripts or loads
 * resources. Only the text is kept, with the links: their own, if they are web or mail links, and the
 * addresses written in the text.
 */
function htmlParts(html: string): TextPart[] {
  const withBreaks = html.replaceAll(/<br\s*\/?>/giu, '\n').replaceAll(/<\/(?:p|div|li)>/giu, '\n')
  const parts: TextPart[] = []
  const take = (child: Node): void => {
    if (child instanceof HTMLElement && SKIPPED_ELEMENTS.test(child.tagName)) return
    const href = child instanceof HTMLAnchorElement ? child.getAttribute('href') : null
    if (href !== null && SAFE_LINK.test(href)) {
      const text = child.textContent?.trim() ?? ''
      parts.push({ text: text === '' ? href : text, url: href })
      return
    }
    if (child.nodeType === Node.TEXT_NODE) parts.push(...linkParts(child.textContent ?? ''))
    else walk(child)
  }
  const walk = (node: Node): void => {
    for (const child of node.childNodes) take(child)
  }
  walk(new DOMParser().parseFromString(withBreaks, 'text/html').body)
  return tidied(parts)
}

/** Without blank lines beyond one, and without space at the start and the end. */
function tidied(parts: TextPart[]): TextPart[] {
  const squeezed = parts.map((part) => (typeof part === 'string' ? part.replaceAll(/\n{3,}/gu, '\n\n') : part))
  const [first] = squeezed
  const last = squeezed.at(-1)
  if (typeof first === 'string') squeezed[0] = first.trimStart()
  if (typeof last === 'string') squeezed[squeezed.length - 1] = last.trimEnd()
  return squeezed.filter((part) => part !== '')
}

/**
 * Where the event is. A place with no link in it opens in Google Maps; a meeting link and the event's rooms
 * are no place on a map.
 */
function PlaceLine({ place, rooms }: { place: string; rooms?: readonly Room[] }): JSX.Element {
  const parts = linkParts(place)
  const plain = parts.every((part) => typeof part === 'string') && !namesRooms(place, rooms)
  return (
    <span className="block min-w-0 text-(--mc-text)" title={place}>
      <LinkedText parts={plain ? [{ text: place, url: mapUrl(place) }] : parts} oneLine />
    </span>
  )
}

const ROOM_STATES = { accepted: 'Booked', declined: 'Declined', maybe: 'Not sure yet', pending: 'Waiting' }

/** The rooms booked for the event, each with whether the room said yes. */
function RoomLine({ rooms }: { rooms: Room[] }): JSX.Element {
  return (
    <InfoLine icon={<Office />}>
      <ul aria-label="Rooms" className="grid gap-0.5">
        {rooms.map((room) => (
          <li key={room.email} className="flex min-w-0 items-baseline gap-2">
            <span className="truncate text-(--mc-text)">{room.name}</span>
            <span className={room.response === 'declined' ? 'text-(--mc-bad)' : 'text-(--mc-text-3)'}>
              {ROOM_STATES[room.response]}
            </span>
          </li>
        ))}
      </ul>
    </InfoLine>
  )
}

/** Short labels under the calendar name: the event's type, the user's answer, free, read-only. */
function badgesOf(event: CalendarEvent): string[] {
  return [
    event.kind && EVENT_KIND_LABELS[event.kind],
    event.response && RESPONSE_LABELS[event.response],
    event.pending === true && 'Not saved yet',
    !event.busy && 'Free',
    !event.editable && 'Read-only',
  ].filter((b): b is string => Boolean(b))
}

/** What stays under "More": the actions that have no button of their own. */
const WITH_A_NOTE = 'reply-with-note'
const OPEN_IN = 'open-in'

function Details({ event, options }: { event: CalendarEvent; options: DetailsOptions }): JSX.Element {
  const source = options.describeSource(event.sourceId)
  const badges = badgesOf(event)
  const blockedOn = [...new Set((event.blocks ?? []).map((b) => b.sourceId))].map(
    (sourceId) => options.describeSource(sourceId).calendar,
  )
  const stoppedOn = [...new Set((event.blocks ?? []).filter((b) => b.stopped).map((b) => b.sourceId))].map(
    (sourceId) => options.describeSource(sourceId).calendar,
  )
  const meeting = meetingLink(event)
  const actions = options.actions(event)
  const openIn = filled(event.url) && /^https?:/iu.test(event.url.trim()) ? appName(event.sourceId) : undefined
  const block = actions.find(({ id }) => id === 'block' || id === 'remove-block')
  const more: ContextMenuItem[] = options.onPreview
    ? []
    : [
        ...(canReplyTo(event) && !isICloudSource(event.sourceId)
          ? [{ id: WITH_A_NOTE, label: 'No, with a note…' }]
          : []),
        ...(openIn === undefined ? [] : [{ id: OPEN_IN, label: `Open in ${openIn}` }]),
      ]
  const run = (id: string): void => {
    actions.find((action) => action.id === id)?.run()
  }
  const choose = (id: string): void => {
    if (id === WITH_A_NOTE) {
      options.onReply(event, 'declined', true)
      return
    }
    if (id === OPEN_IN) window.open(event.url, '_blank', 'noreferrer')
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
          {actions.some((action) => action.id === 'edit') && (
            <Button look="quiet" size="icon" aria-label="Edit" title="Edit" onClick={() => run('edit')}>
              <Pencil />
            </Button>
          )}
          {actions.some((action) => action.id === 'delete') && (
            <Button look="quiet" size="icon" aria-label="Delete" title="Delete" onClick={() => run('delete')}>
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
      <MeetingActions meeting={meeting} block={block} onPreview={options.onPreview} />
      {meeting && !options.onPreview && <MeetingAccess meeting={meeting} copy={options.copy} />}
      <Facts event={event} blockedOn={blockedOn} stoppedOn={stoppedOn} options={options} />
      <Invitation event={event} account={source.account} options={options} />
    </>
  )
}

/**
 * The meeting's ID and passcode under the Join button, for typing into a meeting room. A room's keypad takes
 * the digits of an ID without its spaces.
 */
function MeetingAccess({ meeting, copy }: { meeting: MeetingLink; copy: DetailsOptions['copy'] }): JSX.Element | null {
  const rows = [
    ...(meeting.id ? [{ ...meeting.id, copied: meeting.id.value.replaceAll(' ', '') }] : []),
    ...(meeting.passcode === undefined
      ? []
      : [{ label: 'Passcode', value: meeting.passcode, copied: meeting.passcode }]),
  ]
  if (rows.length === 0) return null
  return (
    <dl className="mt-2 ml-5 grid grid-cols-[auto_auto] items-center justify-start gap-x-2 gap-y-1 text-xs text-(--mc-text-2)">
      {rows.map((row) => (
        <Fragment key={row.label}>
          <dt>{row.label}</dt>
          <dd className="justify-self-start">
            <CopyCode value={row.value} label={row.label} copy={copy(row.copied)} />
          </dd>
        </Fragment>
      ))}
    </dl>
  )
}

function Invitation({
  event,
  account,
  options,
}: {
  event: CalendarEvent
  account: string
  options: DetailsOptions
}): JSX.Element | null {
  if (event.response === undefined) return null
  const icloud = isICloudSource(event.sourceId)
  if (!canReplyTo(event)) {
    return icloud || isMacSource(event.sourceId) ? (
      <p className="mt-2 ml-5 text-xs text-(--mc-text-2)">Answer this invitation in Apple Calendar.</p>
    ) : null
  }
  const address = event.guests?.find((guest) => guest.self === true && filled(guest.email))?.email ?? account
  return (
    <div className="mt-3 flex items-center gap-2 border-t border-(--mc-line) pt-2.5">
      <span className="min-w-0 flex-1 wrap-anywhere text-(--mc-text-2)">
        {icloud ? `Reply as ${address}` : 'Going?'}
      </span>
      <Segmented
        label="Going?"
        value={event.response === 'pending' ? '' : event.response}
        options={[...REPLIES]}
        onChange={(reply) => {
          if (reply !== '') options.onReply(event, reply, false)
        }}
      />
    </div>
  )
}

/** The facts under the heading, each with its icon: where, who, what, and what MyCal did with the event. */
function Facts({
  event,
  blockedOn,
  stoppedOn,
  options,
}: {
  event: CalendarEvent
  blockedOn: string[]
  stoppedOn: string[]
  options: DetailsOptions
}): JSX.Element | null {
  const facts = [
    filled(event.location) && (
      <InfoLine key="where" icon={<Pin />}>
        {options.onPreview ? event.location : <PlaceLine place={event.location} rooms={event.rooms} />}
      </InfoLine>
    ),
    event.rooms && event.rooms.length > 0 && <RoomLine key="rooms" rooms={event.rooms} />,
    event.guests && event.guests.length > 0 && <GuestList key="who" guests={event.guests} />,
    filled(event.description) && (
      <InfoLine key="what" icon={<Lines />}>
        <div className="max-h-40 overflow-y-auto whitespace-pre-wrap">
          {options.onPreview ? (
            event.description
          ) : (
            <LinkedText
              parts={isICloudSource(event.sourceId) ? linkParts(event.description) : htmlParts(event.description)}
            />
          )}
        </div>
      </InfoLine>
    ),
    event.blockOf && (
      <InfoLine key="block" icon={<Lines />}>
        Blocks time for an event on {options.describeSource(event.blockOf.sourceId).calendar}.{' '}
        {BLOCK_NOTE[event.blockStopped ?? 'followed']}
      </InfoLine>
    ),
    !event.blockOf && blockedOn.length > 0 && (
      <InfoLine key="blocked" icon={<Lines />}>
        Blocked on {blockedOn.join(', ')}
        {stoppedOn.length > 0 && `. MyCal does not update the block on ${stoppedOn.join(', ')} now.`}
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
      key={occurrenceKey(event)}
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
