import { useAtomValue } from '@effect/atom-react'
import FullCalendar, {
  joinClassNames,
  type CalendarApi,
  type CalendarOptions,
  type CalendarRef,
} from '@fullcalendar/react'
import dayGridPlugin from '@fullcalendar/react/daygrid'
import interactionPlugin from '@fullcalendar/react/interaction'
import multiMonthPlugin from '@fullcalendar/react/multimonth'
import formaTheme from '@fullcalendar/react/themes/forma'
import timeGridPlugin from '@fullcalendar/react/timegrid'
import { Deferred, Effect } from 'effect'
import type { Atom } from 'effect/reactivity'
import { memo, useImperativeHandle, useLayoutEffect, useReducer, useRef, useState, type JSX, type Ref } from 'react'
import { flushSync } from 'react-dom'

import { startMs } from '../shared/event-time'
import type { CalendarEvent, EventFields, EventsResult } from '../shared/types'
import { useAllDayFit } from './all-day-row'
import type { RequestFailed } from './calendar-api'
import { createEventFeed } from './calendar-events'
import { safeColor } from './colors'
import { daySpan, formatTime, formatWeekday, startOfDay } from './dates'
import { listen, nextFrame, reported, run, useLatestRun, useScoped, narrowWindow, whenIdle } from './dom-effects'
import { EVENT_KIND_LABELS, fieldsOf, localDate, movedFields, shiftedByDays, slotStart } from './editing'
import { occurrenceKey, type Stacked } from './event-copies'
import { onlyGuestDeclined } from './event-placement'
import { Icon, ICONS, WORKING_LOCATION_ICONS } from './icons'
import { Away, Focus } from './kit/icons'
import { MONTH_VIEW, useMonthScroll, type MonthScroll } from './month-scroll'
import { useOverlapLayout, type OverlapLayout } from './overlap-layout'
import { addDays, daysShown, isPanView, monthRange, panBuffer, visibleColumns, type PanViewName } from './panning'
import { isUserScroll, scrollSyncPlugin } from './scroll-sync'
import type { Settings } from './settings'
import { useGridSizes, type GridSizes } from './use-grid-sizes'
import { usePanning, type Panning } from './use-panning'
import { settingsOptions, type ViewHandlers } from './view-options'
import { FC_VIEWS, hasDayCells, VIEW_NAMES, type ViewName } from './views'
import { dotClass } from './year-dots'
import { MONTH_MIN_WIDTH, moveYearFocus, useYearScroll, YEAR_VIEW, type YearScroll } from './year-scroll'

import '@fullcalendar/react/skeleton.css'
export type { ViewName } from './views'

/** The width, in pixels, of the stripe each further copy gets on an event drawn in a day cell. */
const COPY_STRIPE_PX = 3

interface Options {
  /** The view the calendar opens in, read from localStorage before mount so there is no second switch. */
  initialView?: ViewName
  /** A live window can prepare for a swipe. Embedded previews already navigate to their sample dates. */
  preparePanAtIdle?: boolean
  rememberAxisWidth?: boolean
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
  /** Picks up a new week start or time format, then redraws. */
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
const DRAG_START_PX = 5

/** Calls `tell` once if the mouse, pressed on an element that cannot be dragged, moves as for a drag. */
const tellOnDrag = (down: MouseEvent, tell: () => void): Effect.Effect<void> =>
  Effect.gen(function* () {
    const dragged = yield* Deferred.make<boolean>()
    yield* listen(document, 'mousemove', (move) =>
      Math.hypot(move.clientX - down.clientX, move.clientY - down.clientY) < DRAG_START_PX
        ? Effect.void
        : Deferred.succeed(dragged, true),
    )
    const cancel = (): Effect.Effect<boolean> => Deferred.succeed(dragged, false)
    yield* listen(document, 'mouseup', cancel)
    yield* listen(document, 'contextmenu', cancel)
    yield* listen(document, 'dragstart', cancel)
    yield* listen(window, 'blur', cancel)
    return yield* Deferred.await(dragged)
  }).pipe(
    Effect.scoped,
    Effect.flatMap((dragged) => (dragged ? Effect.sync(tell) : Effect.void)),
  )

/**
 * The slot under the pointer, read from the grid elements there: day cells carry data-date and the time
 * grid's slot rows data-time. Without a time, the pointer is in the all-day row or the month view.
 */
function slotUnder(e: MouseEvent): { start: Date; allDay: boolean } | null {
  const stack = document.elementsFromPoint(e.clientX, e.clientY).filter((n) => n instanceof HTMLElement)
  const date = stack.find((n) => n.dataset['date'] !== undefined)?.dataset['date']
  if (date === undefined) return null
  const time = stack.find((n) => n.dataset['time'] !== undefined)?.dataset['time']
  return { start: slotStart(date, time), allDay: time === undefined }
}

/**
 * What steers FullCalendar for the component below, through its options and its API: panning, the endless
 * month and the year need more than the options give.
 */
interface Steering {
  calendarOptions: CalendarOptions
  viewOptions: (narrow: boolean) => CalendarOptions
  /** Run once FullCalendar is on screen. */
  start: Effect.Effect<void>
  /** Tells the app which dates are in view. */
  reportView: (start: Date, end: Date, current: Date) => Effect.Effect<void>
  /** Puts every view's scroll position back, after a size was reported. */
  placeView: Effect.Effect<void>
  /** Draws the view again with the sizes and settings of this moment. */
  applyViewOptions: Effect.Effect<void>
  /** A right-click on an event or empty time. */
  onContextMenu: (e: MouseEvent) => void
  /** A primary press on an event: warns when dragging a guest-modifiable event. */
  onMouseDown: (e: MouseEvent) => void
  /** A double-click there. */
  onEmptyDoubleClick: (e: MouseEvent) => void
  /** A pointer went down on the calendar. */
  press: () => void
  /** The pointer is up again, anywhere. Ends after FullCalendar's own handler for it has run. */
  release: Effect.Effect<void>
  openMonth: (date: Date) => void
  handle: CalendarHandle
}

/** What the component and its hooks own, and the steering uses. */
interface Parts {
  /** The calendar's element, once it is on screen. */
  el: () => HTMLElement | null
  calendar: () => CalendarApi
  options: Options
  month: MonthScroll
  year: YearScroll
  panning: Panning
  overlaps: OverlapLayout
  sizes: GridSizes
  /** Draws the component again, with the view options of that moment. */
  redraw: () => void
  /** Current pan buffer size (compact on first paint, full once expanded). */
  bufferOf: (view: PanViewName) => number
  /** True during the intermediate redraw right before gotoDate shifts the expanded pan buffer into place. */
  expanding: () => boolean
  /** Runs the background buffer fill scoped to CalendarView's lifetime. */
  scheduleBackground: (effect: Effect.Effect<void>) => void
}

function createSteering({
  el,
  calendar,
  options,
  month,
  year,
  panning,
  overlaps,
  sizes,
  redraw,
  bufferOf,
  expanding,
  scheduleBackground,
}: Parts): Steering {
  /** The options from Settings, plus the wide range and the column width that make a view pannable. */
  function viewOptions(narrow: boolean): CalendarOptions {
    const next = settingsOptions(options.settings(), options.handlers, narrow)
    const { showWeekends, dayCount } = options.settings()
    const pannable = (name: PanViewName): object => ({
      duration: { days: daysShown(name, dayCount) + 2 * bufferOf(name) },
      // Exactly one window of columns fills the grid; the rest is reached by panning.
      dayMinWidth: sizes.gridWidth() / visibleColumns(name, showWeekends, dayCount),
    })
    return {
      ...next,
      views: {
        ...next.views,
        timeGridWeek: pannable('timeGridWeek'),
        timeGridDays: { type: 'timeGrid', ...pannable('timeGridDays') },
        timeGridDay: pannable('timeGridDay'),
        [MONTH_VIEW]: {
          type: 'dayGrid',
          visibleRange: monthRange,
          scrollTimeReset: true,
          // FullCalendar makes a row a sixth of the grid's width over this ratio, so six rows fill the grid.
          aspectRatio: sizes.monthSize().width / sizes.monthSize().height,
        },
        [YEAR_VIEW]: {
          type: 'multiMonth',
          duration: { years: 1 },
          // Equal week heights keep dates aligned across neighboring months.
          fixedWeekCount: true,
          singleMonthMinWidth: MONTH_MIN_WIDTH,
          // The year is in the top bar; a small month shows its own days only.
          singleMonthTitleFormat: { month: 'long' },
          showNonCurrentDates: false,
          // A click on a day's number opens that day.
          navLinks: true,
          navLinkDayClick: (date: Date) => {
            Effect.runSync(switchView('timeGridDay', date))
          },
        },
      },
    }
  }

  const startView: ViewName = options.initialView ?? 'timeGridWeek'
  // The view the user chose. FullCalendar's own word for it lags behind during a change.
  let shownView: ViewName = startView
  let pointerDown = false
  /** How many changes are being sent; the events on screen wait for them as for a press. */
  let changing = 0
  const feed = createEventFeed({
    options,
    calendar,
    shownView: () => shownView,
    visibleRange: () => {
      if (!isPanView(shownView)) return null
      const start = addDays(panning.focus(), -1)
      const end = addDays(panning.focus(), daysShown(shownView, options.settings().dayCount) + 1)
      return { start, end }
    },
    expanding,
    scheduleBackground,
    markYear: (days) => {
      Effect.runSync(year.mark(days))
    },
    pressed: () => pointerDown || changing > 0,
  })
  // Where each event is drawn, to open an event's details next to it.
  const eventElements = new Map<string, HTMLElement>()
  // Delegated lookup from event element to its CalendarEvent, avoiding thousands of per-event DOM listeners.
  const eventByEl = new WeakMap<HTMLElement, CalendarEvent>()
  // A typed variable, so every callback below is checked against FullCalendar's types.
  const calendarOptions: CalendarOptions = {
    plugins: [timeGridPlugin, dayGridPlugin, multiMonthPlugin, interactionPlugin, formaTheme, scrollSyncPlugin],
    initialView: FC_VIEWS[startView] ?? startView,
    initialDate: isPanView(startView) ? addDays(panning.focus(), -bufferOf(startView)) : startOfDay(new Date()),
    headerToolbar: false,
    height: '100%',
    nowIndicator: true,
    nowIndicatorLineClass: 'nt-now-line',
    nowIndicatorDotClass: 'nt-now-dot',
    nowIndicatorHeaderClass: 'nt-now-head',
    nowIndicatorHeaderContent: ({ date }) => (
      <span className="nt-now-time">{formatTime(date, options.settings().use24Hour)}</span>
    ),
    // Panning moves the drawn range; the grid must stay at the hour the user scrolled to.
    scrollTimeReset: false,
    // Half an hour early so the 8 AM label is not clipped by the all-day row.
    scrollTime: '07:30:00',
    slotDuration: '00:30:00',
    // MyCal places overlapping events itself, see layOutOverlaps below.
    slotEventOverlap: false,
    dayMaxEvents: true,
    // Below this height an event gets one line with title and start time, like Notion.
    eventShortHeight: 34,
    // ISO weeks, as most of Europe counts them.
    weekNumberCalculation: 'ISO',
    eventOrder: 'order,start,-duration,allDay,title',

    // Class options add to Forma's classes rather than replacing them.
    dayHeaderInnerClass: 'nt-day-header-inner',
    slotHeaderClass: 'nt-slot-header',
    allDayHeaderClass: 'nt-all-day-header',
    nonBusinessHoursClass: 'nt-off-hours',
    dayRowClass: 'nt-day-row',
    slotHeaderInnerClass: 'nt-slot-label',
    slotLaneClass: ({ isMinor }) => isMinor && 'nt-slot-minor',
    dayCellTopClass: ({ date, view }) =>
      joinClassNames('nt-day-top', view.type === YEAR_VIEW && dotClass(localDate(date))),
    dayCellTopInnerClass: 'nt-day-number',
    // The month view: a timed event is a line with a dot, and each week has its number in a column at the left.
    listItemEventClass: 'nt-line-event',
    listItemEventBeforeClass: 'nt-line-dot',
    moreLinkClass: 'nt-more',
    moreLinkContent: ({ num }) => `${num} more`,
    inlineWeekNumberClass: 'nt-week-number',
    inlineWeekNumberContent: ({ num }) => num,
    dayHeaderRowClass: 'nt-day-header-row',
    dayCellClass: ({ isToday, dow, view }) =>
      view.type === MONTH_VIEW &&
      joinClassNames('nt-month-cell', isToday && 'is-today', (dow === 0 || dow === 6) && 'is-weekend'),
    dayCellTopContent: ({ date, dayNumberText, view }) =>
      view.type === MONTH_VIEW && date.getDate() === 1
        ? date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
        : dayNumberText,
    singleMonthClass: 'nt-month',
    singleMonthHeaderClass: 'nt-month-header',
    singleMonthHeaderInnerClass: 'nt-month-title',
    // Named so the styles can take away the frame FullCalendar draws around the grid.
    viewClass: 'nt-view',
    tableClass: 'nt-table',
    slotHeaderDividerClass: 'nt-slot-divider',
    columnEventClass: 'nt-column-event',
    columnEventTitleClass: ({ isShort }) => !isShort && 'nt-column-title',
    columnEventTimeClass: ({ isShort }) => !isShort && 'nt-column-time',
    // nt-event marks every event, so clicks on empty time can tell events apart.
    eventClass: ({ event, isPast, isMirror, isResizing }) =>
      joinClassNames(
        'nt-event',
        isPast && 'is-past',
        // What the pointer draws: a drag across empty time has no event behind it, so it is the new event.
        isMirror && (event.extendedProps['event'] === undefined ? 'is-new' : isResizing ? 'is-resizing' : 'is-lifted'),
      ),

    dayHeaderContent: ({ date, isToday, view }) => (
      <>
        <div className="dh-weekday">{formatWeekday(date, view.type === YEAR_VIEW ? 'narrow' : 'short')}</div>
        {!hasDayCells(view.type) && (
          <div
            className={`dh-date${isToday ? ' is-today' : ''}`}
            data-day-number
            aria-current={isToday ? 'date' : undefined}
          >
            {date.getDate()}
          </div>
        )}
      </>
    ),

    eventContent: ({ event, isShort, isStart, isMirror, isResizing, timeClass, titleClass, view }) => {
      // The placeholder FullCalendar draws while dragging across empty time has no event behind it.
      const original = event.extendedProps['event'] as CalendarEvent | undefined
      if (original?.workingLocation) {
        return (
          <>
            <Icon path={WORKING_LOCATION_ICONS[original.workingLocation]} className="ev-icon" />
            <div className="ev-title">{event.title}</div>
          </>
        )
      }
      const { use24Hour } = options.settings()
      if (original && event.extendedProps['spansDays'] === true && isStart) {
        // Like Google Calendar: "On-call, 11:00" on the first day.
        return (
          <div className={`${titleClass} ev-title`}>
            {event.title}, {formatTime(new Date(original.start), use24Hour)}
          </div>
        )
      }
      const title = (
        <EventTitle
          className={titleClass}
          original={original}
          title={original === undefined && isMirror ? 'New event' : event.title}
        />
      )
      const { start } = event
      if (event.allDay || !start) return title
      if (hasDayCells(view.type)) {
        return (
          <>
            <span className="ev-lead-time">{formatTime(start, use24Hour)}</span>
            {title}
          </>
        )
      }
      const end = event.end ?? start
      const stack = event.extendedProps['stack'] as Stacked['stack']
      const from = formatTime(start, use24Hour)
      const to = formatTime(end, use24Hour)
      return (
        <>
          {/* While the pointer moves, resizes or draws an event, a label says the time it will have. */}
          {isMirror && (
            <span className={`ev-pill${isResizing ? ' is-end' : ''}`}>
              {isResizing ? `Ends ${to}` : `${from} – ${to}`}
            </span>
          )}
          {title}
          <div className={`${timeClass} ev-time`}>
            {from}
            {!isShort && <span className="ev-end"> – {to}</span>}
          </div>
          {/* The top card of a stack of copies names the calendars the event is on, each by its color. */}
          {stack?.place === 0 && !isShort && (
            <div className="ev-also" role="img" aria-label={`On ${stack.colors.length} calendars`}>
              {stack.colors.map((color, at) => (
                // The colors have no other name, and their order does not change.
                <i key={at} style={{ background: color }} />
              ))}
            </div>
          )}
        </>
      )
    },

    // A view fetch gives events new internal IDs. In WebKit a press can hit
    // the old card after FullCalendar switched IDs but before React painted.
    // Commit the new cards in the same turn as accepting the source result.
    events:
      import.meta.env.MYCAL_WEBKIT === 'true'
        ? (info, success, failure) => {
            const pending = feed.source(info)
            run(
              Effect.tryPromise(async () => pending).pipe(
                Effect.match({
                  onSuccess: (events) => flushSync(() => success(events)),
                  onFailure: failure,
                }),
              ),
            )
          }
        : feed.source,

    selectable: true,
    selectMirror: true,
    // A plain click on empty time selects nothing; a drag of a few pixels does.
    selectMinDistance: 5,
    select: ({ start, end, allDay }) => {
      calendar().unselect()
      options.onSelect(start, end, allDay)
    },

    eventDrop: ({ event, revert }) => moved(event, revert),
    eventResize: ({ event, revert }) => moved(event, revert),

    eventDidMount: ({ event, el: eventEl }) => {
      // FullCalendar draws an event as a button. This says what kind of button, to a screen reader and to tests.
      const original = event.extendedProps['event'] as CalendarEvent | undefined
      eventEl.setAttribute('aria-roledescription', original?.workingLocation ? 'working location' : 'event')
      if (!original) return
      eventElements.set(occurrenceKey(original), eventEl)
      eventEl.dataset['occurrence'] = occurrenceKey(original)
      const stack = event.extendedProps['stack'] as Stacked['stack']
      // In a day cell only the top copy is drawn: one stripe for each of the other calendars.
      const stripes = (stack?.colors ?? []).slice(1)
      const inDayCell = hasDayCells(FC_VIEWS[shownView] ?? '')
      if (stripes.length > 0 && (event.allDay || inDayCell)) {
        eventEl.style.boxShadow = stripes
          .map((color, i) => `inset ${(i + 1) * COPY_STRIPE_PX}px 0 0 ${safeColor(color)}`)
          .toReversed()
          .join(', ')
        eventEl.style.paddingInlineStart = `${stripes.length * COPY_STRIPE_PX}px`
        eventEl.dataset['copies'] = String(stripes.length + 1)
      }
      // Only the time grid draws events over each other. In a day cell they are lines, one under the other.
      if (!event.allDay && !inDayCell) overlaps.add(eventEl, event)
      eventByEl.set(eventEl, original)
    },

    eventWillUnmount: ({ event, el: eventEl }) => {
      const original = event.extendedProps['event'] as CalendarEvent | undefined
      // A redraw mounts the new element before the old one goes; only the old one's entry is dropped.
      if (original && eventElements.get(occurrenceKey(original)) === eventEl) {
        eventElements.delete(occurrenceKey(original))
      }
      overlaps.remove(eventEl)
    },
    // A drag or a resize changes an event's times without drawing it again.
    eventsSet: () => {
      overlaps.changed()
    },

    eventClick: ({ event, el: eventEl }) => {
      options.onEventClick(event.extendedProps['event'] as CalendarEvent, eventEl.getBoundingClientRect())
    },

    viewDidMount: ({ view }) => {
      // Each view scrolls in its own way, so each marks its own scroller.
      Effect.runSync(sizes.watch(view.type === YEAR_VIEW ? year.attach : month.attach))
    },

    datesSet: ({ view }) => {
      // The first draw reports its dates before the calendar's API is here; `start` below places it.
      if (!started) return
      if (isPanView(view.type)) Effect.runSync(panning.place)
      else Effect.runSync(view.type === YEAR_VIEW ? year.place : month.place)
    },
  }

  // Each draw finishes before the next line runs, since the code below reads the grid right after a change.
  const draw = Effect.sync(() => {
    flushSync(redraw)
  })
  let started = false

  // What was last reported as in view, to carry a date from one view to the next.
  let inView = { start: panning.focus(), end: panning.focus() }
  const reportView = (start: Date, end: Date, current: Date): Effect.Effect<void> =>
    Effect.sync(() => {
      inView = { start, end }
      const { type } = calendar().view
      options.onDatesChange({ type: VIEW_NAMES[type] ?? (type as ViewName), start, end, current })
    })
  const placeView = Effect.suspend(() => {
    const { type } = calendar().view
    if (isPanView(type)) return panning.place
    return type === YEAR_VIEW ? year.place : month.place
  })

  const applyViewOptions = Effect.gen(function* () {
    yield* draw
    yield* placeView
  })

  // Delegated from the calendar root so mounting thousands of events adds no per-event DOM listeners.
  function eventFromTarget(target: EventTarget | null): CalendarEvent | undefined {
    const eventEl = target instanceof Element ? target.closest<HTMLElement>('.nt-event') : null
    return eventEl ? eventByEl.get(eventEl) : undefined
  }
  function onContextMenu(e: MouseEvent): void {
    const original = eventFromTarget(e.target)
    if (original) {
      e.preventDefault()
      options.onEventContextMenu(original)
      return
    }
    if (e.defaultPrevented) return
    const slot = slotUnder(e)
    if (!slot) return
    e.preventDefault()
    options.onEmptyContextMenu(slot.start, slot.allDay)
  }
  function onMouseDown(e: MouseEvent): void {
    if (e.button !== 0) return
    const original = eventFromTarget(e.target)
    if (original?.guestsCanModify !== true) return
    run(
      tellOnDrag(e, () => {
        options.onGuestDrag()
      }),
    )
  }
  // The browser's own double-click, so it follows the macOS double-click speed. One hour, or one day.
  function onEmptyDoubleClick(e: MouseEvent): void {
    if (e.target instanceof Element && e.target.closest('.nt-event')) return
    const slot = slotUnder(e)
    if (!slot) return
    const { start, allDay } = slot
    const end = allDay
      ? new Date(start.getFullYear(), start.getMonth(), start.getDate() + 1)
      : new Date(start.getTime() + 60 * 60 * 1000)
    options.onSelect(start, end, allDay)
  }

  function moved(
    event: { start: Date | null; end: Date | null; allDay: boolean; extendedProps: Record<string, unknown> },
    revert: () => void,
  ): void {
    const original = event.extendedProps['event'] as CalendarEvent
    if (!event.start) {
      revert()
      return
    }
    if (event.extendedProps['spansDays'] === true) {
      // Dropped back into the all-day row: move by whole days. Dropped into the time grid: not supported.
      const span = daySpan(new Date(original.start), new Date(original.end))
      if (!event.allDay || span === null) {
        revert()
        return
      }
      const days = Math.round((Date.parse(localDate(event.start)) - Date.parse(span.start)) / (24 * 60 * 60 * 1000))
      options.onEventMove(original, shiftedByDays(fieldsOf(original), days), revert)
      return
    }
    options.onEventMove(original, movedFields(fieldsOf(original), event.start, event.end, event.allDay), revert)
  }

  let { weekStart, use24Hour, showDeclined, showWorkingLocation } = options.settings()

  /** The date to keep when the view changes: today when it is in view, otherwise where the view starts. */
  const anchor = Effect.suspend(() => {
    const today = startOfDay(new Date())
    if (today >= inView.start && today < inView.end) return Effect.succeed(today)
    return shownStart
  })

  /** Where the view on screen starts: its first day, month or year. */
  const shownStart = Effect.sync(() => {
    const { type } = calendar().view
    if (isPanView(type)) return panning.focus()
    return type === YEAR_VIEW ? year.shown() : month.shown()
  })

  const goTo = (date: Date): Effect.Effect<void> =>
    Effect.suspend(() => {
      const { type } = calendar().view
      if (isPanView(type)) return panning.show(panning.firstDay(type, date))
      return type === YEAR_VIEW ? year.goTo(date) : month.goTo(date)
    })

  const stepView = (direction: -1 | 1): Effect.Effect<void> =>
    Effect.suspend(() => {
      const { type } = calendar().view
      if (isPanView(type)) return panning.step(direction)
      return type === YEAR_VIEW ? year.step(direction) : month.step(direction)
    })

  const switchView = (view: ViewName, date: Date): Effect.Effect<void> =>
    Effect.gen(function* () {
      const fromYear = calendar().view.type === YEAR_VIEW
      // Before the change: FullCalendar asks for the new view's events while it still names the old view.
      shownView = view
      flushSync(() => {
        calendar().changeView(FC_VIEWS[view] ?? view)
      })
      yield* goTo(date)
      // FullCalendar keeps the events it has while the new dates lie inside the old ones. The year view
      // gave it none, so a view opened from there must ask again.
      if (fromYear) calendar().refetchEvents()
    })

  const handle: CalendarHandle = {
    holdChanges: () => {
      changing += 1
      return () => {
        changing -= 1
        feed.released()
      }
    },
    today: () => {
      Effect.runSync(goTo(new Date()))
    },
    prev: () => {
      Effect.runSync(stepView(-1))
    },
    next: () => {
      Effect.runSync(stepView(1))
    },
    gotoDate: (date) => {
      Effect.runSync(goTo(date))
    },
    changeView: (view: ViewName) => {
      Effect.runSync(Effect.flatMap(anchor, (date) => switchView(view, date)))
    },
    redraw: () => {
      feed.redraw()
    },
    applySettings: () => {
      Effect.runSync(
        Effect.gen(function* () {
          yield* applyViewOptions
          // A new week start moves the week in view to start on that day; other settings leave a pan alone.
          const next = options.settings()
          if (next.weekStart !== weekStart) {
            weekStart = next.weekStart
            yield* goTo(yield* shownStart)
          }
          const formatChanged = next.use24Hour !== use24Hour
          const filterChanged = next.showDeclined !== showDeclined || next.showWorkingLocation !== showWorkingLocation
          use24Hour = next.use24Hour
          showDeclined = next.showDeclined
          showWorkingLocation = next.showWorkingLocation
          if (formatChanged) {
            calendar().refetchEvents()
            return
          }
          if (filterChanged) feed.redraw()
        }),
      )
    },
    reload: () => {
      run(feed.follow)
    },
    showEvent: (event) =>
      Effect.suspend(() => {
        const start = new Date(startMs(event))
        Effect.runSync(goTo(start))
        if (!event.allDay && isPanView(calendar().view.type)) {
          // An hour above the event in wall-clock time so DST days stay aligned and it does not sit at the top edge.
          const hours = Math.max(start.getHours() - 1, 0)
          const minutes = start.getHours() === 0 ? 0 : start.getMinutes()
          calendar().scrollToTime({ hours, minutes })
        }
        const area = el()?.getBoundingClientRect() ?? new DOMRect()
        const fallback = new DOMRect(area.x + area.width / 2, area.y, 0, 0)
        // Neither year view nor a hidden calendar has an event element to wait for.
        if (calendar().view.type === YEAR_VIEW || !options.isVisible(event.sourceId)) return Effect.succeed(fallback)
        const drawnAt = (): DOMRect | null => {
          const box = eventElements.get(occurrenceKey(event))
          const rect = box?.isConnected === true ? box.getBoundingClientRect() : null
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
      }),
  }

  return {
    calendarOptions,
    viewOptions,
    reportView,
    placeView,
    applyViewOptions,
    onContextMenu,
    onMouseDown,
    onEmptyDoubleClick,
    openMonth: (date) => {
      Effect.runSync(switchView('dayGridMonth', date))
    },
    press() {
      pointerDown = true
    },
    release: Effect.gen(function* () {
      if (!pointerDown) return
      pointerDown = false
      // After FullCalendar's own handler for the same release, which drops what was dragged.
      yield* Effect.sleep(0)
      feed.released()
    }),
    start: Effect.gen(function* () {
      started = true
      const { type } = calendar().view
      if (isPanView(type)) yield* panning.place
      else yield* type === YEAR_VIEW ? year.place : month.place
    }),
    handle,
  }
}

interface Props {
  options: Options
  /** How the rest of the app steers the calendar. */
  handle: Ref<CalendarHandle>
}

/**
 * The calendar grid. FullCalendar draws it; the hooks here own what MyCal adds to it. It draws again only
 * through its handle, which reads the settings when it draws. Memo keeps it out of App's draws: App draws
 * on every settings change, and FullCalendar would draw all over again.
 */
export const CalendarView = memo(function CalendarView({ options, handle }: Props): JSX.Element {
  const el = useRef<HTMLDivElement>(null)
  const calendarRef = useRef<CalendarRef>(null)
  const dim = useRef<HTMLStyleElement>(null)
  const dots = useRef<HTMLStyleElement>(null)
  const [, redraw] = useReducer((draws: number) => draws + 1, 0)
  const narrow = useAtomValue(narrowWindow)
  const [ready, setReady] = useState(false)
  const scheduleBackground = useLatestRun()
  const [panState] = useState(() => ({
    expanded: !isPanView(options.initialView ?? 'timeGridWeek'),
    expanding: false,
  }))
  const bufferOf = (view: PanViewName): number => panBuffer(view, panState.expanded)
  const expanding = (): boolean => panState.expanding
  const expandBuffer = (): void => {
    if (panState.expanded) return
    panState.expanded = true
    panState.expanding = true
    flushSync(redraw)
    panState.expanding = false
  }

  // The parts below are made once and call each other when something happens, not while this draws. So
  // the ones made first can name the steering, which is made last.
  const root = (): HTMLElement | null => el.current
  const api = (): CalendarApi => apiOf(calendarRef.current)
  const report = (start: Date, end: Date, current: Date): Effect.Effect<void> =>
    steering.reportView(start, end, current)
  const allDayRow = useAllDayFit(el)
  const month = useMonthScroll({
    el: root,
    dim: () => dim.current,
    calendar: api,
    weekStart: () => options.settings().weekStart,
    report,
  })
  const year = useYearScroll({
    el: root,
    dots: () => dots.current,
    calendar: api,
    report: (start, end) => report(start, end, start),
  })
  const panning = usePanning({
    el: root,
    calendar: api,
    settings: () => options.settings(),
    initialView: options.initialView ?? 'timeGridWeek',
    bufferOf,
    expandBuffer,
    allDay: allDayRow,
    report,
  })
  const overlaps = useOverlapLayout(() => options.settings().slotHeight)
  const sizes = useGridSizes({
    rememberAxisWidth: options.rememberAxisWidth ?? true,
    el: root,
    onResized: Effect.suspend(() => steering.applyViewOptions),
    onSettled: Effect.suspend(() => steering.placeView),
  })
  const [steering] = useState(() =>
    createSteering({
      el: root,
      calendar: api,
      options,
      month,
      year,
      panning,
      overlaps,
      sizes,
      redraw,
      bufferOf,
      expanding,
      scheduleBackground,
    }),
  )

  // The column width comes from the element's size, so the element is there before FullCalendar.
  useLayoutEffect(() => {
    Effect.runSync(sizes.measure)
    setReady(true)
  }, [sizes])
  useLayoutEffect(() => {
    if (ready) Effect.runSync(steering.start)
  }, [ready, steering])
  useScoped(() => {
    if (!ready || options.preparePanAtIdle !== true || panState.expanded) return Effect.void
    return reported(
      Effect.gen(function* () {
        yield* whenIdle
        // Navigation can expand the grid while we wait. Never move it under a swipe or a drag.
        if (!panState.expanded && !isUserScroll()) yield* panning.show(panning.focus())
      }),
    )
  }, [ready, options.preparePanAtIdle, panState, panning])
  useImperativeHandle(handle, () => steering.handle, [steering])
  // The pointer can come up anywhere: a drag may end outside the calendar.
  useScoped(
    () =>
      Effect.gen(function* () {
        const scope = yield* Effect.scope
        const released = (): Effect.Effect<void> => Effect.asVoid(Effect.forkIn(steering.release, scope))
        yield* listen(document, 'pointerup', released, { capture: true })
        yield* listen(document, 'pointercancel', released, { capture: true })
      }),
    [steering],
  )

  // FullCalendar has no month navigation callback. Its links bypass MyCal's scrolling month.
  const openMonth = (e: React.SyntheticEvent): void => {
    if (!(e.target instanceof HTMLElement) || !e.target.matches('.nt-month-title[role="link"]')) return
    const key = e.target.closest<HTMLElement>('.nt-month')?.dataset['date']
    if (key === undefined) return
    e.preventDefault()
    e.stopPropagation()
    steering.openMonth(slotStart(`${key}-01`))
  }

  return (
    <div
      className="calendar"
      id="calendar"
      ref={el}
      onClickCapture={openMonth}
      onKeyDownCapture={(e) => {
        if (e.key === 'Enter' || e.key === ' ') openMonth(e)
        else moveYearFocus(e, options.settings().showWeekends)
      }}
      onPointerDownCapture={() => {
        steering.press()
      }}
      onMouseDown={(e) => {
        steering.onMouseDown(e.nativeEvent)
      }}
      onContextMenu={(e) => {
        steering.onContextMenu(e.nativeEvent)
      }}
      onDoubleClick={(e) => {
        steering.onEmptyDoubleClick(e.nativeEvent)
      }}
      onWheel={() => {
        options.onUserScroll()
      }}
    >
      <style ref={dim} />
      <style ref={dots} />
      <OpenEventMark open={options.openEvent} />
      {ready && <FullCalendar ref={calendarRef} {...steering.calendarOptions} {...steering.viewOptions(narrow)} />}
    </div>
  )
})

/** An event's title, after what the event is marked with: the other guest said no, or the kind of time. */
function EventTitle({
  className,
  original,
  title,
}: {
  className: string
  original: CalendarEvent | undefined
  title: string
}): JSX.Element {
  return (
    <div className={`${className} ev-title`}>
      {original && onlyGuestDeclined(original) && (
        <span role="img" aria-label="The other guest declined" title="The other guest declined">
          <Icon path={ICONS.cross} className="ev-cross" />
        </span>
      )}
      {original?.kind && (
        <span role="img" aria-label={EVENT_KIND_LABELS[original.kind]} title={EVENT_KIND_LABELS[original.kind]}>
          {original.kind === 'outOfOffice' ? <Away className="ev-kind" /> : <Focus className="ev-kind" />}
        </span>
      )}
      {title}
    </div>
  )
}

export const occurrenceSelector = (event: CalendarEvent): string =>
  `#calendar [data-occurrence="${CSS.escape(occurrenceKey(event))}"]`

/**
 * FullCalendar draws an event again, in a new element, whenever its day is drawn again. A rule finds the
 * open event's element by its occurrence, so the mark is there on each new element too.
 */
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

function apiOf(calendar: CalendarRef | null): CalendarApi {
  if (!calendar) throw new Error('FullCalendar is not drawn yet')
  return calendar.getApi()
}
