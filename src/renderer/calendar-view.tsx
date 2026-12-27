import { useAtomValue } from '@effect/atom-react'
import { Effect } from 'effect'
import type { Atom } from 'effect/reactivity'
import {
  memo,
  useImperativeHandle,
  useMemo,
  useReducer,
  useRef,
  useState,
  type JSX,
  type MouseEvent,
  type PointerEvent,
  type Ref,
} from 'react'
import { flushSync } from 'react-dom'

import { startMs } from '../shared/event-time'
import type { CalendarEvent, EventFields, EventsResult } from '../shared/types'
import type { RequestFailed } from './calendar-api'
import { createEventFeed, type FeedKind } from './calendar-events'
import { startOfDay } from './dates'
import { listen, narrowWindow, nextFrame, useLatestRun, useScoped } from './dom-effects'
import { fieldsOf, movedFields, shiftedByDays } from './editing'
import { occurrenceKey } from './event-copies'
import { dateOf, dayOfText, timeAt } from './grid/days'
import { isSameTime, minutesOf, movedTo, type Draft, type DrawnEvent } from './grid/drawn'
import type { GridHandle, Hit } from './grid/grid'
import type { ViewHandlers } from './grid/HourAxis'
import { MonthGrid } from './grid/MonthGrid'
import { MorePopover } from './grid/MorePopover'
import { TimeGrid } from './grid/TimeGrid'
import { useDrag } from './grid/use-drag'
import { YearGrid } from './grid/YearGrid'
import type { Settings } from './settings'
import { isPanView, type ViewName } from './views'

export type { ViewName } from './views'

interface Options {
  /** The view the calendar opens in, read from localStorage before mount so there is no second switch. */
  initialView?: ViewName
  /** The events between two instants, from every account, with what went wrong for an account. */
  loadEvents: (start: string, end: string) => Effect.Effect<EventsResult, RequestFailed>
  colorOf(sourceId: string): string
  /** A calendar's place in the sidebar, for which copy of an event goes on top. */
  orderOf(sourceId: string): number
  isVisible(sourceId: string): boolean
  settings(): Settings
  /** The event whose details are open, marked wherever it is drawn. */
  openEvent: Atom.Atom<CalendarEvent | null>
  onEventClick(event: CalendarEvent, anchor: DOMRect): void
  /** The user tried to drag an event that guests may change, which only Google Calendar can do. */
  onGuestDrag(): void
  onEventContextMenu(event: CalendarEvent): void
  /** A right-click on empty time, or on an empty part of a day in the all-day row or the month view. */
  onEmptyContextMenu(start: Date, allDay: boolean): void
  /** The time grid's own controls: the all-day chevron and the time zone corner. */
  handlers: ViewHandlers | null
  /** A drag or resize; call `revert` if the change is cancelled or fails. */
  onEventMove(event: CalendarEvent, fields: EventFields, revert: () => void): void
  /** A drag across empty time, or a double-click on it (one hour, or one day in the all-day row). */
  onSelect(start: Date, end: Date, allDay: boolean): void
  onLoaded(result: EventsResult, start: Date, end: Date): void
  onDatesChange(view: { type: ViewName; start: Date; end: Date; current: Date }): void
  /**
   * The user scrolled the calendar with a wheel or a trackpad. Not called when MyCal scrolls it, such as
   * to show an event, so what opens after that stays open.
   */
  onUserScroll(): void
}

export interface CalendarHandle {
  today: () => void
  prev: () => void
  next: () => void
  gotoDate: (date: Date) => void
  changeView: (view: ViewName) => void
  /** Re-applies visibility using the cached events. */
  redraw: () => void
  /** Picks up a change to Settings, such as a new week start or time format. */
  applySettings: () => void
  /** Fetches fresh events from the providers. */
  reload: () => void
  /**
   * Holds the events on screen as they are while a change is sent, and answers what lets them go. A
   * change can take two requests, such as a new time and then another calendar; drawn in between, the
   * event would be one the next action finds no longer there.
   */
  holdChanges: () => () => void
  /**
   * Goes to an event's day and hour. Answers where the event is drawn, or to the top of the calendar
   * when it is not on screen a few seconds later, as for a hidden calendar.
   */
  showEvent: (event: CalendarEvent) => Effect.Effect<DOMRect>
}

const SHOW_EVENT_WAIT_MS = 3000
const DAY_TEXT_LENGTH = '2026-12-24'.length

const feedKind = (view: ViewName): FeedKind => {
  if (isPanView(view)) return 'time'
  return view === 'dayGridMonth' ? 'month' : 'year'
}

const eventElement = (target: EventTarget): HTMLElement | null =>
  target instanceof Element ? target.closest<HTMLElement>('.nt-event') : null

/** What an event was dropped to, shown until the change arrives with the events. */
interface Move {
  from: DrawnEvent
  to: DrawnEvent
}

/** The fields of a dropped event. */
function droppedFields({ event, spansDays, firstDay }: DrawnEvent, { when }: Draft): EventFields {
  // A timed event drawn over whole days keeps its times.
  if (spansDays) return shiftedByDays(fieldsOf(event), when.firstDay - firstDay)
  return movedFields(fieldsOf(event), when.start, when.end, when.allDay)
}

const startOf = ({ day, minutes }: Hit): Date => timeAt(day, minutes ?? 0)

interface Props {
  options: Options
  /** How the rest of the app steers the calendar. */
  handle: Ref<CalendarHandle>
}

/**
 * The calendar: the grid of the view the user chose, its events, and what the pointer does with them. It
 * draws again only through its handle, which reads the settings when it draws. Memo keeps it out of App's
 * draws, since App draws on every settings change.
 */
export const CalendarView = memo(function CalendarView({ options, handle }: Props): JSX.Element {
  const el = useRef<HTMLDivElement>(null)
  const grid = useRef<GridHandle>(null)
  const narrow = useAtomValue(narrowWindow)
  const [, redraw] = useReducer((draws: number) => draws + 1, 0)
  const [shown, setShown] = useState(() => ({
    view: options.initialView ?? 'timeGridWeek',
    opens: startOfDay(new Date()),
  }))
  const [loaded, setLoaded] = useState<readonly DrawnEvent[]>([])
  const [dots, setDots] = useState(() => new Map<string, string[]>())
  const [moves, setMoves] = useState<ReadonlyMap<string, Move>>(new Map())
  const [draft, setDraft] = useState<Draft | null>(null)
  const [more, setMore] = useState<{ day: number; keys: ReadonlySet<string>; anchor: DOMRect } | null>(null)
  const settings = options.settings()
  const { view, opens } = shown

  const inBackground = useLatestRun()
  const [hold] = useState(() => ({
    pointer: false,
    /** How many changes are being sent; the events on screen wait for them as for a press. */
    changes: 0,
    applied: settings,
    // What was last reported as in view, to carry a date from one view to the next.
    inView: { start: opens, end: opens },
  }))
  const [feed] = useState(() =>
    createEventFeed({
      options,
      draw: setLoaded,
      markYear: setDots,
      held: () => hold.pointer || hold.changes > 0,
      inBackground,
    }),
  )

  const items = useMemo(
    () =>
      moves.size === 0
        ? loaded
        : loaded.map((item) => {
            const move = moves.get(item.id)
            // The event came with a change, such as its new time: it is drawn as it is now.
            return move?.from === item ? move.to : item
          }),
    [loaded, moves],
  )
  const byKey = useMemo(() => new Map(items.map((item) => [item.key, item])), [items])
  const itemAt = (target: EventTarget): DrawnEvent | undefined =>
    byKey.get(eventElement(target)?.dataset['occurrence'] ?? '')

  const report = (from: number, to: number, current: Date): void => {
    const start = dateOf(from)
    const end = dateOf(to)
    hold.inView = { start, end }
    options.onDatesChange({ type: view, start, end, current })
    feed.show(feedKind(view), { from, to })
  }

  const open = (next: ViewName, date: Date): void => {
    flushSync(() => {
      setMore(null)
      setShown({ view: next, opens: date })
    })
  }

  const onDrop = (dropped: Draft): void => {
    const { item, when } = dropped
    if (!item) {
      options.onSelect(when.start, when.end, when.allDay)
      return
    }
    const from = loaded.find((candidate) => candidate.id === item.id)
    if (!from || isSameTime(when, item)) return
    const fields = droppedFields(from, dropped)
    const move = { from, to: movedTo(from, fields) }
    setMoves((before) => new Map(before).set(item.id, move))
    options.onEventMove(from.event, fields, () => {
      setMoves((before) => new Map([...before].filter(([, other]) => other !== move)))
    })
  }
  // A drag outlives the draw it began in; it ends with the newest events.
  const live = useRef(onDrop)
  live.current = onDrop
  const drag = useDrag({
    grid: () => grid.current,
    draw: setDraft,
    onGuestDrag: () => options.onGuestDrag(),
    onDrop: (dropped) => live.current(dropped),
  })

  /** The empty time or day under the pointer. */
  const emptyAt = ({ target, clientX, clientY }: MouseEvent): Hit | null => {
    if (!(target instanceof Element) || target.closest('.nt-event, button')) return null
    const date = target.closest<HTMLElement>('[data-date]')?.dataset['date']
    if (date?.length !== DAY_TEXT_LENGTH) return null
    return grid.current?.hit(clientX, clientY) ?? { day: dayOfText(date), minutes: null }
  }

  const onPointerDown = (e: PointerEvent): void => {
    if (e.button !== 0 || !(e.target instanceof Element)) return
    const item = itemAt(e.target)
    if (!item && (!emptyAt(e) || e.target.closest('[role="columnheader"]'))) return
    const list = e.target.closest<HTMLElement>('[data-more-day]')?.dataset['moreDay']
    drag.start({
      x: e.clientX,
      y: e.clientY,
      item: item ?? null,
      resizes: e.target.matches('[data-grip]'),
      ...(list !== undefined && { day: Number(list) }),
    })
  }

  const openEvent = (target: EventTarget): boolean => {
    const element = eventElement(target)
    const item = itemAt(target)
    if (!element || !item) return false
    setMore(null)
    options.onEventClick(item.event, element.getBoundingClientRect())
    return true
  }

  const showEvent = (event: CalendarEvent): Effect.Effect<DOMRect> =>
    Effect.suspend(() => {
      const start = new Date(startMs(event))
      grid.current?.goTo(start)
      // An hour above the event, so it does not sit at the top edge.
      if (!event.allDay) grid.current?.scrollToTime?.(start.getHours() === 0 ? 0 : minutesOf(start) - 60)
      const root = el.current?.getBoundingClientRect() ?? new DOMRect()
      const fallback = new DOMRect(root.x + root.width / 2, root.y, 0, 0)
      // Neither year view nor a hidden calendar has an event element to wait for.
      if (view === 'multiMonthYear' || !options.isVisible(event.sourceId)) return Effect.succeed(fallback)
      const drawnAt = (): DOMRect | null => {
        const area = grid.current?.scroller()?.area ?? root
        const rect = document.querySelector(occurrenceSelector(event))?.getBoundingClientRect()
        const middle = rect ? rect.left + rect.width / 2 : Number.NaN
        return rect && rect.height > 0 && middle > area.left && middle < area.right ? rect : null
      }
      // The events of a day not looked at before are drawn a moment after the day itself: look again at
      // each frame, and give up on one that is not drawn.
      return Effect.sync(drawnAt).pipe(
        Effect.flatMap((rect) => (rect ? Effect.succeed(rect) : nextFrame.pipe(Effect.andThen(Effect.fail(rect))))),
        Effect.eventually,
        Effect.timeoutOrElse({
          duration: SHOW_EVENT_WAIT_MS,
          orElse: () => Effect.succeed(fallback),
        }),
      )
    })

  useImperativeHandle(handle, () => ({
    today: () => grid.current?.goTo(new Date()),
    prev: () => grid.current?.step(-1),
    next: () => grid.current?.step(1),
    gotoDate: (date) => grid.current?.goTo(date),
    changeView: (next) => {
      // Today, when it is in view; otherwise where the view starts.
      const today = startOfDay(new Date())
      const { start, end } = hold.inView
      open(next, today >= start && today < end ? today : (grid.current?.shown() ?? today))
    },
    redraw: feed.redraw,
    applySettings: () => {
      const before = hold.applied
      const now = options.settings()
      hold.applied = now
      // A new week start moves the week in view to start on that day; other settings leave a pan alone.
      if (now.weekStart === before.weekStart) flushSync(redraw)
      else open(view, grid.current?.shown() ?? opens)
      if (now.showDeclined !== before.showDeclined || now.showWorkingLocation !== before.showWorkingLocation) {
        feed.redraw()
      }
    },
    reload: feed.reload,
    holdChanges: () => {
      hold.changes += 1
      return () => {
        hold.changes -= 1
        feed.released()
      }
    },
    showEvent,
  }))
  // The pointer can come up anywhere: a drag may end outside the calendar.
  useScoped(
    () =>
      Effect.gen(function* () {
        const scope = yield* Effect.scope
        const release = Effect.gen(function* () {
          if (!hold.pointer) return
          hold.pointer = false
          // After the drag's own handler for the same release, which drops what was dragged.
          yield* Effect.sleep(0)
          feed.released()
        })
        const released = (): Effect.Effect<void> => Effect.asVoid(Effect.forkIn(release, scope))
        yield* listen(document, 'pointerup', released, { capture: true })
        yield* listen(document, 'pointercancel', released, { capture: true })
      }),
    [feed, hold],
  )

  const shared = {
    ref: grid,
    opens,
    settings,
    items,
    draft,
    report,
    onMore: (day: number, events: readonly DrawnEvent[], anchor: DOMRect): void => {
      setMore({ day, keys: new Set(events.map(({ key }) => key)), anchor })
    },
  }
  return (
    // The keys and the pointer are for the events inside, each a button of its own.
    <div
      className={`calendar${draft ? ' is-dragging' : ''}`}
      id="calendar"
      ref={el}
      onClickCapture={(e) => {
        // The key of a button is a click too, one of no pointer.
        if (e.detail > 0 && drag.isEnding()) e.stopPropagation()
      }}
      onClick={(e) => {
        openEvent(e.target)
      }}
      onKeyDown={(e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return
        if (e.target instanceof Element && e.target.matches('.nt-event') && openEvent(e.target)) e.preventDefault()
      }}
      onPointerDownCapture={() => {
        hold.pointer = true
        drag.forget()
      }}
      onPointerDown={onPointerDown}
      onContextMenu={(e) => {
        const item = itemAt(e.target)
        const empty = item ? null : emptyAt(e)
        if (!item && !empty) return
        e.preventDefault()
        if (item) options.onEventContextMenu(item.event)
        if (empty) options.onEmptyContextMenu(startOf(empty), empty.minutes === null)
      }}
      // The browser's own double-click, so it follows the macOS double-click speed. One hour, or one day.
      onDoubleClick={(e) => {
        const empty = emptyAt(e)
        if (!empty) return
        const { day, minutes } = empty
        const end = minutes === null ? dateOf(day + 1) : timeAt(day, minutes + 60)
        options.onSelect(startOf(empty), end, minutes === null)
      }}
      onWheel={() => {
        options.onUserScroll()
      }}
    >
      <OpenEventMark open={options.openEvent} />
      {isPanView(view) && <TimeGrid {...shared} view={view} handlers={options.handlers} narrow={narrow} />}
      {/* Its rows are weeks, so another first day of the week makes other rows. */}
      {view === 'dayGridMonth' && <MonthGrid {...shared} key={settings.weekStart} />}
      {view === 'multiMonthYear' && (
        <YearGrid ref={grid} opens={opens} settings={settings} dots={dots} report={report} onOpen={open} />
      )}
      {more && (
        <MorePopover
          day={more.day}
          anchor={more.anchor}
          items={items.filter(({ key }) => more.keys.has(key))}
          use24Hour={settings.use24Hour}
          onClose={() => {
            setMore(null)
          }}
        />
      )}
    </div>
  )
})

export const occurrenceSelector = (event: CalendarEvent): string =>
  `#calendar [data-occurrence="${CSS.escape(occurrenceKey(event))}"]`

/** Marks the open event. A rule finds its element by its occurrence, so no event has to be drawn again. */
function OpenEventMark({ open }: { open: Atom.Atom<CalendarEvent | null> }): JSX.Element | null {
  const event = useAtomValue(open)
  if (!event) return null
  const at = occurrenceSelector(event)
  return (
    <style>
      {`${at}.nt-event { box-shadow: var(--mc-open-ring); z-index: 4; } ${at}.nt-line-event { background: var(--mc-selected); }`}
    </style>
  )
}
