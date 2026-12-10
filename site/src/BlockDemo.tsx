import { cn } from 'cn'
import { useState } from 'react'
import type { CSSProperties, JSX, KeyboardEvent, PointerEvent } from 'react'

import { drawable } from '../../src/renderer/colors'
import { formatTime } from '../../src/renderer/dates'
import { Segmented } from '../../src/renderer/kit/Choices'
import { BLOCK_MODES } from '../../src/renderer/kit/forms/SmallForms'
import type { BlockMode } from '../../src/shared/types'

/** The lanes run from 09:00 to 15:00, in quarter hours. */
const FIRST_HOUR = 9
const HOURS = 6
const QUARTERS = HOURS * 4
const LENGTH = 4
const HOUR_PX = 44
const QUARTER_PX = HOUR_PX / 4

const HOME = '#1e8e5a'
const WORK = '#3b78e7'

/** As the app writes a time, on a 24-hour clock that is the same in every visitor's time zone. */
const clock = (quarter: number): string =>
  formatTime(new Date(Date.UTC(2026, 10, 19, FIRST_HOUR, quarter * 15)), true, 'en-GB', 'UTC')

const span = (at: number): string => `${clock(at)} – ${clock(at + LENGTH)}`

const within = (quarter: number): number => Math.max(0, Math.min(QUARTERS - LENGTH, quarter))

function Event({
  color,
  at,
  title,
  time,
  className,
  ...props
}: {
  color: string
  at: number
  title: string
  time: string
  className?: string
} & Omit<JSX.IntrinsicElements['div'], 'style' | 'children' | 'title'>): JSX.Element {
  return (
    <div
      {...props}
      // The app's own event look, so each theme draws it as the calendar does.
      className={cn('nt-event absolute inset-x-1.5 py-px pr-px text-[12.5px]/[1.3]', className)}
      style={
        {
          '--fc-event-color': drawable(color),
          top: at * QUARTER_PX,
          height: LENGTH * QUARTER_PX - 2,
          // FullCalendar's fill for an event at rest, which the app takes as it is.
          backgroundColor: 'color-mix(in oklab, var(--fc-event-color) 20%, var(--fc-forma-background))',
        } as CSSProperties
      }
    >
      {/* FullCalendar's inner element, with its padding. */}
      <div className="p-1">
        <div className="ev-title">{title}</div>
        <div className="ev-time">{time}</div>
      </div>
    </div>
  )
}

function Lane({
  name,
  source,
  color,
  children,
}: {
  name: string
  source: string
  color: string
  children: JSX.Element[]
}): JSX.Element {
  return (
    <div className="min-w-0 border-l border-(--mc-line)">
      <div className="flex h-9 items-center gap-1.5 border-b border-(--mc-line) px-2.5 text-[13px] font-semibold">
        <span className="size-2.5 rounded-[3px]" style={{ background: drawable(color) }} />
        {name}
        <span className="font-normal text-(--mc-text-3)">{source}</span>
      </div>
      <div
        className="relative"
        style={{
          height: HOURS * HOUR_PX,
          background: `repeating-linear-gradient(var(--mc-line) 0 1px, transparent 1px ${HOUR_PX}px)`,
        }}
      >
        {children}
      </div>
    </div>
  )
}

/**
 * Two calendars of one day: an event on Home, and its block on Work. Drag the event, or move it with the
 * arrow keys, and the block follows a moment later, as it does in MyCal after a sync.
 */
export function BlockDemo(): JSX.Element {
  const [at, setAt] = useState(6)
  const [drag, setDrag] = useState<{ y: number; from: number } | null>(null)
  const [shows, setShows] = useState<BlockMode>('busy')
  const [moved, setMoved] = useState(false)
  // The block stays where the event was until the drop, as it does until the next sync.
  const blockAt = drag?.from ?? at

  const down = (event: PointerEvent<HTMLDivElement>): void => {
    event.currentTarget.setPointerCapture(event.pointerId)
    setDrag({ y: event.clientY, from: at })
  }
  const move = (event: PointerEvent<HTMLDivElement>): void => {
    if (!drag) return
    setAt(within(drag.from + Math.round((event.clientY - drag.y) / QUARTER_PX)))
  }
  const up = (): void => {
    if (!drag) return
    setDrag(null)
    setMoved(true)
  }
  const key = (event: KeyboardEvent<HTMLDivElement>): void => {
    const step = ({ ArrowUp: -1, ArrowDown: 1 } as Record<string, number>)[event.key]
    if (step === undefined) return
    event.preventDefault()
    setAt(within(at + step))
    setMoved(true)
  }

  const status = moved
    ? `MyCal moved the block on Work to ${span(blockAt)}.`
    : shows === 'details'
      ? 'The block on Work shows the title, place and notes.'
      : 'The block on Work shows only the time.'

  return (
    <figure className="m-0 text-[13px]/[1.45]">
      <div className="overflow-hidden rounded-(--mc-r-l) bg-(--mc-surface) shadow-(--mc-shadow)">
        <div className="flex h-10 items-center gap-2 border-b border-(--mc-line) bg-(--mc-side) px-3.5 text-[13px] text-(--mc-text-2)">
          <span className="mr-2 flex gap-[7px] *:size-[11px] *:rounded-full *:bg-(--mc-line-strong)">
            <i />
            <i />
            <i />
          </span>
          MyCal
          <span className="ml-auto font-semibold text-(--mc-text)">Thursday 19 November</span>
        </div>
        <div className="grid grid-cols-[44px_minmax(0,1fr)_minmax(0,1fr)] bg-(--mc-grid)">
          <div>
            <div className="h-9 border-b border-(--mc-line)" />
            <div className="relative" style={{ height: HOURS * HOUR_PX }}>
              {Array.from({ length: HOURS }, (_, hour) => (
                <span
                  key={hour}
                  className="absolute right-2 -translate-y-1/2 text-[11px] text-(--mc-text-3) tabular-nums"
                  style={{ top: hour * HOUR_PX }}
                >
                  {clock(hour * 4)}
                </span>
              ))}
            </div>
          </div>
          <Lane name="Home" source="iCloud" color={HOME}>
            <Event color={HOME} at={0} title="Gym" time={span(0)} />
            <Event
              color={HOME}
              at={at}
              title="Dentist"
              time={span(at)}
              tabIndex={0}
              role="button"
              aria-describedby="block-demo-help"
              className={cn(
                'cursor-grab touch-none select-none focus-visible:outline-2 focus-visible:outline-(--mc-ring)',
                drag && 'z-10 cursor-grabbing shadow-[0_8px_20px_-6px_#0000004d]',
              )}
              onPointerDown={down}
              onPointerMove={move}
              onPointerUp={up}
              onPointerCancel={up}
              onKeyDown={key}
            />
          </Lane>
          <Lane name="Work" source="Google" color={WORK}>
            <Event color={WORK} at={1} title="Standup" time={span(1)} />
            <Event
              color={WORK}
              at={blockAt}
              title={shows === 'details' ? 'Dentist' : 'Busy'}
              time="Block of Dentist"
              // The block catches up a moment after the drop, as after a sync; at once without motion.
              className="is-block transition-[top] delay-300 duration-300 ease-(--mc-e-move) motion-reduce:transition-none"
            />
            <Event color={WORK} at={14} title="Design review" time={span(14)} />
          </Lane>
        </div>
        <div className="flex items-center gap-3 border-t border-(--mc-line) px-3 py-2.5 text-[13px]">
          <span className="min-w-0 flex-1 text-(--mc-text-2)" role="status">
            {status}
          </span>
          <Segmented
            small
            className="shrink-0"
            label="What the block on Work shows"
            value={shows}
            options={BLOCK_MODES}
            onChange={(next) => {
              setShows(next)
              setMoved(false)
            }}
          />
        </div>
      </div>
      <figcaption id="block-demo-help" className="mt-3 text-sm text-(--mc-text-2)">
        Drag Dentist to another time, or use the arrow keys. The block on Work follows.
      </figcaption>
    </figure>
  )
}
