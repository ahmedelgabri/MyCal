import type { CSSProperties, JSX } from 'react'

import type { CalendarEvent } from '../../shared/types'
import { safeColor } from '../colors'
import { formatTime } from '../dates'
import { EVENT_KIND_LABELS } from '../editing'
import { onlyGuestDeclined } from '../event-placement'
import { Icon, ICONS, WORKING_LOCATION_ICONS } from '../icons'
import { cn } from '../kit/cn'
import { Away, Focus } from '../kit/icons'
import type { Placed } from './day-layout'
import type { Draft, DrawnEvent, When } from './drawn'

/** The width, in pixels, of the stripe each further copy gets on an event drawn in a day cell. */
const COPY_STRIPE_PX = 3
/** Below this height an event gets one line with its title and start time. */
const SHORT_PX = 34
/** Below these heights a card clamps its title to 1 or 2 lines and hides calendar swatches. */
const COMPACT_PX = 44
const TIGHT_PX = 60

const DRAFT_CLASS: Record<Draft['kind'], string> = { lifted: 'is-lifted', resizing: 'is-resizing', new: 'is-new' }

/** An event's title, after what the event is marked with: the other guest said no, or the kind of time. */
function Title({ event, className }: { event: CalendarEvent | undefined; className?: string }): JSX.Element {
  return (
    <div className={cn('ev-title', className)}>
      {event && onlyGuestDeclined(event) && (
        <span role="img" aria-label="The other guest declined" title="The other guest declined">
          <Icon path={ICONS.cross} className="ev-cross" />
        </span>
      )}
      {event?.kind && (
        <span role="img" aria-label={EVENT_KIND_LABELS[event.kind]} title={EVENT_KIND_LABELS[event.kind]}>
          {event.kind === 'outOfOffice' ? <Away className="ev-kind" /> : <Focus className="ev-kind" />}
        </span>
      )}
      {event ? event.title : 'New event'}
    </div>
  )
}

interface CardProps {
  className: string
  role: 'button'
  tabIndex: number
  'aria-roledescription': string
  'data-occurrence': string | undefined
  style: CSSProperties
}

/** What every event has, however it is drawn. The grids find the event behind an element by its occurrence. */
function cardProps(
  item: DrawnEvent | null,
  { draft, className, style }: { draft: Draft['kind'] | undefined; className: string; style?: CSSProperties },
): CardProps {
  return {
    className: `nt-event ${className} ${item?.classNames ?? ''} ${draft ? DRAFT_CLASS[draft] : ''}`,
    role: 'button',
    tabIndex: 0,
    'aria-roledescription': item?.event.workingLocation ? 'working location' : 'event',
    'data-occurrence': item?.key,
    style: { ...style, ...(item && { '--mc-ev-color': item.color }) },
  }
}

const canResize = (item: DrawnEvent | null): boolean => item !== null && item.event.editable && !item.spansDays

function timedClassName(flags: {
  draft: Draft['kind'] | undefined
  height: number
  narrow: boolean
  over: boolean
  origin: boolean
}): string {
  const isShort = flags.height < SHORT_PX
  const isCompact = !flags.draft && flags.height < COMPACT_PX
  const isTight = !flags.draft && !isCompact && flags.height < TIGHT_PX
  const isNarrow = !flags.draft && flags.narrow
  const density = isCompact ? ' is-compact' : isTight ? ' is-tight' : ''
  return `nt-column-event${isShort ? ' is-short' : ''}${density}${isNarrow ? ' is-narrow' : ''}${flags.over ? ' is-past' : ''}${flags.origin ? ' is-origin' : ''}`
}

/** An event in a day's hours. */
export function TimedEvent({
  placed: { piece, height, narrow, style },
  over,
  origin,
  use24Hour,
}: {
  placed: Placed
  over: boolean
  /** The pointer moves this event: what stays where it was. */
  origin: boolean
  use24Hour: boolean
}): JSX.Element {
  const { item, when, draft } = piece
  const isShort = height < SHORT_PX
  const showEnd = !isShort && (draft !== undefined || !narrow)
  const showSwatches = item?.stack?.place === 0 && !isShort && (draft !== undefined || height >= COMPACT_PX)
  const from = formatTime(when.start, use24Hour)
  const to = formatTime(when.end, use24Hour)
  const className = timedClassName({ draft, height, narrow, over, origin })
  return (
    <div {...cardProps(item, { draft, className, style })}>
      {/* While the pointer moves, resizes or draws an event, a label says the time it will have. */}
      {draft && (
        <span className={`ev-pill${draft === 'resizing' ? ' is-end' : ''}`}>
          {draft === 'resizing' ? `Ends ${to}` : `${from} – ${to}`}
        </span>
      )}
      <Title event={item?.event} className={isShort ? '' : 'nt-column-title'} />
      <div className={`ev-time${isShort ? '' : ' nt-column-time'}`}>
        {from}
        {showEnd && <span className="ev-end"> – {to}</span>}
      </div>
      {/* The top card of a stack of copies names the calendars the event is on, each by its color. */}
      {showSwatches && item.stack && (
        <div className="ev-also" role="img" aria-label={`On ${item.stack.colors.length} calendars`}>
          {item.stack.colors.map((color, at) => (
            // The colors have no other name, and their order does not change.
            <i key={at} style={{ background: color }} />
          ))}
        </div>
      )}
      {!draft && piece.isEnd && canResize(item) && <div className="nt-grip" data-grip />}
    </div>
  )
}

/** A stripe at the start of a day's event for each further calendar it is on: a cell has no room for a stack. */
function stripes(item: DrawnEvent | null): { style?: CSSProperties } & { 'data-copies'?: number } {
  const others = (item?.stack?.colors ?? []).slice(1)
  if (others.length === 0) return {}
  return {
    style: {
      boxShadow: others
        .map((color, i) => `inset ${(i + 1) * COPY_STRIPE_PX}px 0 0 ${safeColor(color)}`)
        .toReversed()
        .join(', '),
      paddingInlineStart: `${others.length * COPY_STRIPE_PX}px`,
    },
    'data-copies': others.length + 1,
  }
}

interface DayEventProps {
  item: DrawnEvent | null
  when: When
  draft?: Draft['kind'] | undefined
  over: boolean
  origin: boolean
  use24Hour: boolean
  className?: string
  style?: CSSProperties
}

/** The text of a bar: like Google Calendar, "On-call, 11:00" on the first day of a timed event. */
function BarText({ item, when, isStart, use24Hour }: DayEventProps & { isStart: boolean }): JSX.Element {
  const event = item?.event
  if (event?.workingLocation) {
    return (
      <>
        <Icon path={WORKING_LOCATION_ICONS[event.workingLocation]} className="ev-icon" />
        <div className="ev-title">{event.title}</div>
      </>
    )
  }
  if (event && item.spansDays && isStart) {
    return (
      <div className="ev-title">
        {event.title}, {formatTime(new Date(event.start), use24Hour)}
      </div>
    )
  }
  return (
    <>
      {!when.allDay && <span className="ev-lead-time">{formatTime(when.start, use24Hour)}</span>}
      <Title event={event} />
    </>
  )
}

/** An event over whole days: in the all-day row, and in the month view. */
export function DayBar({
  isStart,
  isEnd,
  marksCuts = false,
  ...props
}: DayEventProps & {
  isStart: boolean
  isEnd: boolean
  /** Shows an arrow where the event goes on in another week, or behind another day’s “N more”. */
  marksCuts?: boolean
}): JSX.Element {
  const { item, draft, over, origin, className, style } = props
  const copies = stripes(item)
  return (
    <div
      {...cardProps(item, {
        draft,
        className: `nt-day-event nt-bar${over ? ' is-past' : ''}${origin ? ' is-origin' : ''}${isEnd ? ' is-end' : ''} ${className ?? ''}`,
        style: { ...style, ...copies.style },
      })}
      data-copies={copies['data-copies']}
    >
      {marksCuts && !isStart && <span className="nt-cut" />}
      <BarText {...props} isStart={isStart} />
      {marksCuts && !isEnd && <span className="nt-cut is-end" />}
      {!draft && isEnd && item?.allDay === true && canResize(item) && <div className="nt-grip" data-grip />}
    </div>
  )
}

/** A timed event in a day of the month view: a dot in its color, the time and the title. */
export function DayLine(props: DayEventProps): JSX.Element {
  const { item, when, draft, over, origin, use24Hour, className, style } = props
  const copies = stripes(item)
  return (
    <div
      {...cardProps(item, {
        draft,
        className: `nt-day-event nt-line-event${over ? ' is-past' : ''}${origin ? ' is-origin' : ''} ${className ?? ''}`,
        style: { ...style, ...copies.style },
      })}
      data-copies={copies['data-copies']}
    >
      <span className="nt-line-dot" />
      <span className="ev-lead-time">{formatTime(when.start, use24Hour)}</span>
      <Title event={item?.event} />
    </div>
  )
}

/** Whether the month view and its “N more” draw something as a line in one day, not as a bar. */
export const isLine = ({ allDay, firstDay, endDay }: When): boolean => !allDay && endDay - firstDay === 1

/** A day's event in a list, such as behind “N more”. */
export function DayEvent(props: DayEventProps & { day: number }): JSX.Element {
  const { when, day } = props
  if (isLine(when)) return <DayLine {...props} />
  return <DayBar {...props} isStart={when.firstDay === day} isEnd={when.endDay === day + 1} marksCuts />
}
