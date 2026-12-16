import { Fragment, type JSX } from 'react'
import { createPortal } from 'react-dom'

import { startMs, startsIn, timeMs } from '../../../shared/event-time'
import { meetingLink } from '../../../shared/meeting'
import type { CalendarEvent } from '../../../shared/types'
import { agendaFor } from '../../agenda'
import { drawable } from '../../colors'
import { formatTime } from '../../dates'
import { drawnId } from '../../event-copies'
import { SIDEBAR_MODES, type Settings } from '../../settings'
import { Segmented } from '../Choices'
import { cn } from '../cn'
import type { PopoverAction } from '../EventDetails'
import { MeetingActions } from '../MeetingActions'

export function SidebarMode({
  mode,
  onChange,
}: {
  mode: Settings['sidebarMode']
  onChange: (mode: Settings['sidebarMode']) => void
}): JSX.Element {
  return (
    <Segmented
      label="Sidebar"
      small
      value={mode}
      options={SIDEBAR_MODES}
      onChange={onChange}
      className="shrink-0 [&_[role=radio]]:flex-1"
    />
  )
}

interface Actions {
  onPreview?: (event: CalendarEvent) => void
  onOpen: (event: CalendarEvent, anchor: DOMRect) => void
  blockAction: (event: CalendarEvent) => PopoverAction | undefined
}

const hours = (event: CalendarEvent, use24Hour: boolean): string =>
  event.allDay
    ? 'All day'
    : `${formatTime(new Date(event.start), use24Hour)} – ${formatTime(new Date(event.end), use24Hour)}`

function UpNext({
  event,
  now,
  use24Hour,
  bar,
  onPreview,
  onOpen,
  blockAction,
}: Actions & {
  event: CalendarEvent
  now: Date
  use24Hour: boolean
  bar: HTMLElement | null
}): JSX.Element {
  const meeting = meetingLink(event)
  const block = blockAction(event)
  const content = (
    <section
      aria-label="Up next"
      className={
        bar
          ? 'flex h-full items-center gap-3 border-b border-(--mc-line) px-4'
          : 'grid shrink-0 grid-cols-1 gap-2 rounded-(--mc-r-l) border border-(--mc-line) bg-(--mc-surface) p-2.5'
      }
    >
      <button
        type="button"
        title={`${event.title} · ${hours(event, use24Hour)}`}
        className={cn('min-w-0 text-left', bar ? 'flex flex-1 items-baseline gap-2' : 'grid grid-cols-1 gap-0.5')}
        onClick={(e) => onOpen(event, e.currentTarget.getBoundingClientRect())}
      >
        <span className="flex shrink-0 justify-between gap-1 text-xs font-medium text-(--mc-text-2)">
          Up next <span className="text-(--mc-accent)">{startsIn(startMs(event) - now.getTime())}</span>
        </span>
        <strong className={cn('truncate font-semibold', !bar && 'text-sm')}>{event.title}</strong>
        <span className={cn('truncate text-xs text-(--mc-text-2)', bar && 'hidden shrink-0 @2xl:block')}>
          {hours(event, use24Hour)}
          {meeting?.app && ` · ${meeting.app.name}`}
        </span>
      </button>
      <MeetingActions
        meeting={meeting}
        block={block}
        upNext={event.title}
        onPreview={onPreview && (() => onPreview(event))}
      />
    </section>
  )
  return bar ? createPortal(content, bar) : content
}

export function Agenda({
  events,
  now,
  settings,
  bar,
  sources,
  onPreview,
  onOpen,
  blockAction,
}: Actions & {
  events: CalendarEvent[]
  now: Date
  settings: Settings
  bar: HTMLElement | null
  sources: Omit<Parameters<typeof agendaFor>[2], 'showDeclined'>
}): JSX.Element {
  const { sidebarMode, showDeclined, showUpNext, use24Hour } = settings
  const { items, next } = agendaFor(events, now, { ...sources, showDeclined })
  const upcoming = items.find((event) => !event.allDay && startMs(event) > now.getTime())
  return (
    <>
      {sidebarMode === 'agenda' && (
        <section className="sidebar-scroll" aria-label="Today’s agenda">
          <div className="grid grid-cols-1 gap-1">
            <h2 className="px-1.5 text-xs font-semibold text-(--mc-text-2)">
              {now.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' })}
            </h2>
            {items.length === 0 && <p className="p-1.5 text-(--mc-text-2)">No events today</p>}
            {items.map((event) => (
              <Fragment key={drawnId(event)}>
                {event === upcoming && (
                  <div className="flex items-center gap-2 px-1.5 text-xs font-medium text-(--mc-now) tabular-nums">
                    {formatTime(now, use24Hour)}
                    <span className="h-px flex-1 bg-current opacity-50" />
                  </div>
                )}
                <button
                  type="button"
                  onClick={(e) => onOpen(event, e.currentTarget.getBoundingClientRect())}
                  className="flex min-w-0 items-center gap-2 rounded-(--mc-r-m) px-1.5 py-1 text-left hover:bg-(--mc-hover)"
                >
                  <span
                    className="w-0.5 shrink-0 self-stretch rounded-full"
                    style={{ background: drawable(event.color ?? sources.colorOf(event.sourceId)) }}
                  />
                  <span className="grid min-w-0">
                    <span
                      className={cn(
                        'truncate font-medium',
                        event.response === 'declined' && 'line-through',
                        timeMs(event.end) <= now.getTime() && 'text-(--mc-text-2)',
                      )}
                    >
                      {event.title}
                    </span>
                    <span className="text-xs text-(--mc-text-2) tabular-nums">
                      {hours(event, use24Hour)}
                      {!event.busy && ' · Free'}
                    </span>
                  </span>
                </button>
              </Fragment>
            ))}
          </div>
        </section>
      )}
      {showUpNext && next && (
        <UpNext
          bar={bar}
          onPreview={onPreview}
          event={next}
          now={now}
          use24Hour={use24Hour}
          onOpen={onOpen}
          blockAction={blockAction}
        />
      )}
    </>
  )
}
