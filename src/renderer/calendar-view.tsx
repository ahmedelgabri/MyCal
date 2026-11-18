import FullCalendar, {
  joinClassNames,
  type CalendarApi,
  type CalendarOptions,
  type CalendarRef,
  type EventInput,
  type EventSourceFuncInfo,
} from '@fullcalendar/react'
import dayGridPlugin from '@fullcalendar/react/daygrid'
import interactionPlugin from '@fullcalendar/react/interaction'
import multiMonthPlugin from '@fullcalendar/react/multimonth'
import formaTheme from '@fullcalendar/react/themes/forma'
import timeGridPlugin from '@fullcalendar/react/timegrid'

import '@fullcalendar/react/skeleton.css'
import { useImperativeHandle, useLayoutEffect, useReducer, useRef, useState, type JSX, type Ref } from 'react'
import { flushSync } from 'react-dom'

import { startMs } from '../shared/event-time'
import type { CalendarEvent, EventFields, SourceError } from '../shared/types'
import { useAllDayFit } from './all-day-row'
import { daySpan, formatTime, startOfDay } from './dates'
import { fieldsOf, localDate, movedFields, shiftedByDays, slotStart } from './editing'
import { stackCopies, type Stacked } from './event-copies'
import { drawnId, eventChanges } from './event-diff'
import { placeOverlaps, type Span } from './event-overlap'
import { onlyGuestDeclined, placeEvent } from './event-placement'
import { Icon, ICONS, WORKING_LOCATION_ICONS } from './icons'
import { MONTH_VIEW, useMonthScroll, type MonthScroll } from './month-scroll'
import {
  addDays,
  columnAt,
  columnDates,
  columnOf,
  daysShown,
  isPanView,
  monthRange,
  nearEdge,
  PAN_VIEWS,
  startOfWeek,
  visibleColumns,
  yearInView,
  type PanViewName,
} from './panning'
import { isUserScroll, panGrid, scrollSyncPlugin } from './scroll-sync'
import type { Settings } from './settings'
import { settingsOptions, type ViewHandlers } from './view-options'
import { dotsByDay } from './year-dots'
import { useYearScroll, YEAR_VIEW, yearRange, type YearScroll } from './year-scroll'

/** How far in, in pixels, an event sits for each event it is drawn over. */
const OVERLAP_INDENT = 12
/** The height of an event's title and time. An event drawn over another must start below these. */
const EVENT_HEADER_PX = 40
/** Events that share the width reach this far under the next one, as a share of their own width. */
const SHARED_OVERLAP = 0.5
/** How far, in pixels, each card of a stack of copies sits in from the card under it. */
const STACK_STEP = 6
/** More copies of one event than anyone has; keeps the cards of a stack between two overlap layers. */
const MAX_STACK = 16
/** The width, in pixels, of the stripe each further copy gets on an event drawn in a day cell. */
const COPY_STRIPE_PX = 3
const HALF_HOUR_MS = 30 * 60 * 1000

export type ViewName = 'timeGridDay' | 'timeGridDays' | 'timeGridWeek' | 'dayGridMonth' | 'multiMonthYear'

/** MyCal's own month and year views, by the name the rest of the app knows them by. */
const FC_VIEWS: Partial<Record<ViewName, string>> = { dayGridMonth: MONTH_VIEW, multiMonthYear: YEAR_VIEW }
const VIEW_NAMES: Record<string, ViewName> = { [MONTH_VIEW]: 'dayGridMonth', [YEAR_VIEW]: 'multiMonthYear' }
/** The month and year views draw days as cells; the others draw them as columns of hours. */
const hasDayCells = (type: string): boolean => type === MONTH_VIEW || type === YEAR_VIEW

interface Options {
  colorOf(sourceId: string): string
  /** A calendar's place in the sidebar, for which copy of an event goes on top. */
  orderOf(sourceId: string): number
  isVisible(sourceId: string): boolean
  settings(): Settings
  onEventClick(event: CalendarEvent, anchor: DOMRect): void
  /** The user tried to drag an event that guests may change, which only Google Calendar can do. */
  onGuestDrag(): void
  onEventContextMenu(event: CalendarEvent): void
  /** A right-click on empty time, or on an empty part of a day in the all-day row or the month view. */
  onEmptyContextMenu(start: Date, allDay: boolean): void
  /** The time grid's own controls: the all-day chevron and the time zone corner. */
  handlers: ViewHandlers
  /** A drag or resize; call `revert` if the change is cancelled or fails. */
  onEventMove(event: CalendarEvent, fields: EventFields, revert: () => void): void
  /** A drag across empty time, or a double-click on it (one hour, or one day in the all-day row). */
  onSelect(start: Date, end: Date, allDay: boolean): void
  onErrors(errors: SourceError[]): void
  onDatesChange(view: { type: ViewName; start: Date; end: Date; current: Date }): void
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
   * Goes to an event's day and hour. Resolves to where the event is drawn, or to the top of the calendar
   * when it is not on screen a few seconds later, as for a hidden calendar.
   */
  showEvent: (event: CalendarEvent) => Promise<DOMRect>
}

const SHOW_EVENT_WAIT_MS = 3000
const DRAG_START_PX = 5

/** Calls `tell` once if the mouse, pressed on an element that cannot be dragged, moves as for a drag. */
function tellOnDrag(down: MouseEvent, tell: () => void): void {
  const stop = new AbortController()
  const { signal } = stop
  document.addEventListener(
    'mousemove',
    (move) => {
      if (Math.hypot(move.clientX - down.clientX, move.clientY - down.clientY) < DRAG_START_PX) return
      stop.abort()
      tell()
    },
    { signal },
  )
  document.addEventListener(
    'mouseup',
    () => {
      stop.abort()
    },
    { signal },
  )
}
const HOUR_MS = 60 * 60 * 1000
const occurrenceKey = (event: CalendarEvent): string => `${event.sourceId}|${event.id}|${event.start}`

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

type Drawn = Stacked & { color: string }

/** What steers FullCalendar for the component below: its options, and what to do once it is drawn. */
interface Controller {
  calendarOptions: CalendarOptions
  viewOptions: () => CalendarOptions
  /** Called once FullCalendar is on screen. */
  start: (api: CalendarApi) => void
  /** Tells the app which dates are in view. */
  reportView: (start: Date, end: Date, current: Date) => void
  stop: () => void
  handle: CalendarHandle
}

/** What the component's hooks own and the controller steers. */
interface Parts {
  allDayRow: ReturnType<typeof useAllDayFit>
  month: MonthScroll
  year: YearScroll
}

/** `redraw` draws the component again, with the view options of that moment. */
function createController(el: HTMLElement, options: Options, parts: Parts, redraw: () => void): Controller {
  const { allDayRow, month, year } = parts
  // Ends the listeners on the calendar's element when the component goes.
  const stopped = new AbortController()
  const { signal } = stopped

  // Remember the last fetch so toggling a calendar's visibility does not hit the network.
  let cache: { key: string; start: Date; end: Date; events: CalendarEvent[] } | undefined
  // Fetches can overlap, such as the first, empty load and the reload after a sign-in. Only the newest may
  // fill the cache; otherwise a slow older fetch would replace newer events at the next redraw.
  let newestFetch = 0

  async function fetchEvents(key: string, start: Date, end: Date): Promise<CalendarEvent[]> {
    newestFetch += 1
    const fetchId = newestFetch
    const result = await window.calendar.events(start.toISOString(), end.toISOString())
    if (fetchId === newestFetch) {
      cache = { key, start, end, events: result.events }
      options.onErrors(result.errors)
    }
    return result.events
  }

  const colorOf = (event: CalendarEvent): string => event.color ?? options.colorOf(event.sourceId)

  /** The events the sidebar and Settings let through. */
  function shownOf(events: CalendarEvent[]): CalendarEvent[] {
    const { showDeclined, showWorkingLocation } = options.settings()
    return events.filter(
      (e) =>
        options.isVisible(e.sourceId) &&
        (showDeclined || e.response !== 'declined') &&
        (showWorkingLocation || !e.workingLocation),
    )
  }

  /**
   * What FullCalendar gets to draw: the events let through, with the copies of one event in a stack.
   * In the time grid each copy is a card. A day cell has no room for cards on each other, so there
   * only the top copy is drawn, with a stripe for each of the others.
   */
  function drawnOf(events: CalendarEvent[]): Drawn[] {
    return stackCopies(shownOf(events), { colorOf, orderOf: (sourceId) => options.orderOf(sourceId) })
      .filter(
        ({ event, stack }) =>
          !stack || stack.place === 0 || !(hasDayCells(FC_VIEWS[shownView] ?? '') || placeEvent(event).allDay),
      )
      .map((item) => ({ ...item, color: colorOf(item.event) }))
  }
  // What is on screen now. A calendar's color can change while its events stay the same, as when the list
  // of calendars arrives after the events from the store, so this is kept and not worked out again.
  let onScreen: Drawn[] = []

  /**
   * Fetches the dates on screen again and changes only what changed: an event that is the same stays as
   * it is, with its element. A plain refetch would draw every event again, which flickers and takes an
   * event away from under the pointer.
   */
  async function followChanges(): Promise<void> {
    const held = cache
    // Nothing drawn from a fetch yet, or the year view, which draws dots and no events.
    if (!held || calendar.view.type === YEAR_VIEW) {
      cache = undefined
      calendar.refetchEvents()
      return
    }
    try {
      const fresh = await fetchEvents(held.key, held.start, held.end)
      // The view moved to other dates meanwhile; its own fetch has the new events.
      if (cache?.events !== fresh) return
      const next = drawnOf(fresh)
      const { remove, add } = eventChanges(onScreen, next)
      onScreen = next
      for (const id of remove) calendar.getEventById(id)?.remove()
      // `true` puts the event with the fetched ones, so the next fetch replaces it like them.
      for (const item of add) calendar.addEvent(toInput(item), true)
    } catch {
      // The main process did not answer; a plain fetch reports that the usual way.
      cache = undefined
      calendar.refetchEvents()
    }
  }

  const toInput = ({ event, stack, color }: Drawn): EventInput => {
    const placement = placeEvent(event)
    return {
      id: drawnId(event),
      title: event.title,
      start: placement.start,
      end: placement.end,
      allDay: placement.allDay,
      color,
      className: joinClassNames(...placement.classNames),
      // Only events the user may change can be dragged; the calendar must be writable too.
      editable: event.editable,
      durationEditable: event.editable && !placement.spansDays,
      extendedProps: { event, stack, spansDays: placement.spansDays, order: placement.order },
    }
  }

  // The first day shown in the day and week views. FullCalendar draws more days around it, see panning.ts.
  let focus = startOfWeek(startOfDay(new Date()), options.settings().weekStart)
  // How far, in pixels, a pan has moved past the focus day's left edge.
  let focusOffset = 0
  // The grid's width without the hour labels. A guess until the grid exists and can be measured.
  let gridWidth = el.clientWidth
  // The month view's rows area, for the same reason.
  let monthSize = { width: el.clientWidth, height: el.clientHeight }

  /** The options from Settings, plus the wide range and the column width that make a view pannable. */
  function viewOptions(): CalendarOptions {
    const next = settingsOptions(options.settings(), options.handlers)
    const { showWeekends, dayCount } = options.settings()
    const pannable = (name: PanViewName): object => ({
      duration: { days: daysShown(name, dayCount) + 2 * PAN_VIEWS[name].buffer },
      // Exactly one window of columns fills the grid; the rest is reached by panning.
      dayMinWidth: gridWidth / visibleColumns(name, showWeekends, dayCount),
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
          aspectRatio: monthSize.width / monthSize.height,
        },
        [YEAR_VIEW]: {
          type: 'multiMonth',
          visibleRange: yearRange,
          // The whole year at once: four months across where the window allows it.
          multiMonthMaxColumns: 4,
          singleMonthMinWidth: 220,
          // A click on a day's number opens that day.
          navLinks: true,
          navLinkDayClick: (date: Date) => {
            switchView('timeGridDay', date)
          },
        },
      },
    }
  }

  // The view the user chose. FullCalendar's own word for it lags behind during a change.
  let shownView: ViewName = 'timeGridWeek'
  // Where each event is drawn, to open an event's details next to it.
  const eventElements = new Map<string, HTMLElement>()
  // The timed events on screen, by their element, for placing those that overlap.
  const timedEvents = new Map<
    HTMLElement,
    { start: Date | null; end: Date | null; extendedProps: Record<string, unknown> }
  >()
  let overlapFrame: number | undefined
  /** Many events appear in one draw; they are placed once, before the next paint. */
  function overlapsChanged(): void {
    overlapFrame ??= requestAnimationFrame(() => {
      overlapFrame = undefined
      layOutOverlaps()
    })
  }

  /**
   * Places the events of each day column with placeOverlaps, in place of FullCalendar's side-by-side
   * columns. FullCalendar sets each event's box with inline styles; these are set as important, so they
   * stay when FullCalendar writes its own again.
   */
  function layOutOverlaps(): void {
    interface Card {
      box: HTMLElement
      span: Span
      stack: Stacked['stack']
    }
    const columns = new Map<Element, Card[]>()
    for (const [eventEl, { start, end, extendedProps }] of timedEvents) {
      const box = eventEl.parentElement
      const column = eventEl.closest('[data-date]')
      if (!box || !column || !start) continue
      const span = { start: start.getTime(), end: (end ?? start).getTime() }
      const stack = extendedProps['stack'] as Stacked['stack']
      columns.set(column, [...(columns.get(column) ?? []), { box, span, stack }])
    }
    // A slot is half an hour, so this is how long the title and time of an event are at the current zoom.
    const headerMs = (EVENT_HEADER_PX / options.settings().slotHeight) * HALF_HOUR_MS
    for (const cards of columns.values()) {
      // The copies of one event take one place, the top card's; the others go under it.
      const placed = cards.filter((card) => !card.stack || card.stack.place === 0)
      const placements = placeOverlaps(
        placed.map((card) => card.span),
        headerMs,
      )
      for (const [i, top] of placed.entries()) {
        const placement = placements[i]
        if (!placement) continue
        const { depth, column, columns: count } = placement
        const width = `(100% - ${depth * OVERLAP_INDENT}px) / ${count}`
        const after = count - column - 1
        const copies = top.stack ? cards.filter((card) => card.stack?.id === top.stack?.id) : [top]
        for (const { box, stack } of copies) {
          // Each card of a stack sits a step further in than the one under it, so every card's
          // colored edge shows. The top card is the furthest in.
          const above = copies.length - 1 - (stack?.place ?? 0)
          const set = (property: string, value: string): void => {
            box.style.setProperty(property, value, 'important')
          }
          set('inset-inline-start', `calc(${depth * OVERLAP_INDENT + above * STACK_STEP}px + ${column} * ${width})`)
          set('inset-inline-end', `calc(${Math.max(after - SHARED_OVERLAP, 0)} * ${width})`)
          set('margin-inline-end', '0')
          set('z-index', String((depth * count + column + 1) * MAX_STACK + above))
        }
      }
    }
  }

  // A typed variable, so every callback below is checked against FullCalendar's types.
  const calendarOptions: CalendarOptions = {
    plugins: [timeGridPlugin, dayGridPlugin, multiMonthPlugin, interactionPlugin, formaTheme, scrollSyncPlugin],
    initialView: 'timeGridWeek',
    initialDate: addDays(focus, -PAN_VIEWS.timeGridWeek.buffer),
    headerToolbar: false,
    height: '100%',
    nowIndicator: true,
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
    dayCellTopClass: 'nt-day-top',
    dayCellTopInnerClass: 'nt-day-number',
    columnEventClass: 'nt-column-event',
    columnEventTitleClass: ({ isShort }) => !isShort && 'nt-column-title',
    columnEventTimeClass: ({ isShort }) => !isShort && 'nt-column-time',
    // nt-event marks every event, so clicks on empty time can tell events apart.
    eventClass: ({ isPast }) => joinClassNames('nt-event', isPast && 'is-past'),

    dayHeaderContent: ({ date, isToday, view }) => (
      <>
        <div className="dh-weekday">{date.toLocaleDateString(undefined, { weekday: 'short' })}</div>
        {!hasDayCells(view.type) && <div className={`dh-date${isToday ? ' is-today' : ''}`}>{date.getDate()}</div>}
      </>
    ),

    eventContent: ({ event, isShort, isStart, timeClass, titleClass, view }) => {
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
        <div className={`${titleClass} ev-title`}>
          {original && onlyGuestDeclined(original) && (
            <span role="img" aria-label="The other guest declined" title="The other guest declined">
              <Icon path={ICONS.cross} className="ev-cross" />
            </span>
          )}
          {event.title}
        </div>
      )
      const { start } = event
      if (event.allDay || hasDayCells(view.type) || !start) return title
      const end = event.end ?? start
      return (
        <>
          {title}
          <div className={`${timeClass} ev-time`}>
            {isShort ? formatTime(start, use24Hour) : `${formatTime(start, use24Hour)} – ${formatTime(end, use24Hour)}`}
          </div>
        </>
      )
    },

    events: async (info: EventSourceFuncInfo): Promise<EventInput[]> => {
      // The year view draws the years before and after too, so the months scroll on, but it loads only
      // the year in view: three years of events made it freeze. A scroll that rests in another year
      // draws again around that year, which loads its events.
      // FullCalendar asks for events before its own view and date say what is drawn, so the range it
      // asks for decides.
      const shownYear = yearInView(info.start, info.end)
      const start = shownYear === undefined ? info.start : new Date(shownYear, 0, 1)
      const end = shownYear === undefined ? info.end : new Date(shownYear + 1, 0, 1)
      const key = `${start.toISOString()}|${end.toISOString()}`
      const events = cache?.key === key ? cache.events : await fetchEvents(key, start, end)
      if (shownYear === undefined) {
        const items = drawnOf(events)
        // FullCalendar draws only the answer to its newest fetch, the one that fills the cache.
        if (cache?.events === events) onScreen = items
        return items.map((item) => toInput(item))
      }
      const shown = shownOf(events)
      // A day in the year view is too small for its events. FullCalendar gets none to lay out; each
      // event is a dot in its color. A working location is a label for the day, not an event.
      const dots = shown
        .filter((event) => !event.workingLocation)
        .map((event) => ({ start: event.start, end: event.end, color: colorOf(event) }))
      year.mark(dotsByDay(dots))
      return []
    },

    selectable: true,
    selectMirror: true,
    // A plain click on empty time selects nothing; a drag of a few pixels does.
    selectMinDistance: 5,
    select: ({ start, end, allDay }) => {
      calendar.unselect()
      options.onSelect(start, end, allDay)
    },

    eventDrop: ({ event, revert }) => moved(event, revert),
    eventResize: ({ event, revert }) => moved(event, revert),

    eventDidMount: ({ event, el: eventEl }) => {
      const original = event.extendedProps['event'] as CalendarEvent | undefined
      if (!original) return
      eventElements.set(occurrenceKey(original), eventEl)
      const stack = event.extendedProps['stack'] as Stacked['stack']
      // In a day cell only the top copy is drawn: one stripe for each of the other calendars.
      const stripes = (stack?.colors ?? []).slice(1)
      if (stripes.length > 0 && (event.allDay || hasDayCells(FC_VIEWS[shownView] ?? ''))) {
        eventEl.style.boxShadow = stripes
          .map((color, i) => `inset ${(i + 1) * COPY_STRIPE_PX}px 0 0 ${color}`)
          .toReversed()
          .join(', ')
        eventEl.style.paddingInlineStart = `${stripes.length * COPY_STRIPE_PX}px`
        eventEl.dataset['copies'] = String(stripes.length + 1)
      }
      if (!event.allDay) {
        timedEvents.set(eventEl, event)
        overlapsChanged()
      }
      eventEl.addEventListener('contextmenu', (e) => {
        e.preventDefault()
        options.onEventContextMenu(original)
      })
      if (original.guestsCanModify === true) {
        eventEl.addEventListener('mousedown', (down) => {
          tellOnDrag(down, () => {
            options.onGuestDrag()
          })
        })
      }
    },

    eventWillUnmount: ({ event, el: eventEl }) => {
      const original = event.extendedProps['event'] as CalendarEvent | undefined
      // A redraw mounts the new element before the old one goes; only the old one's entry is dropped.
      if (original && eventElements.get(occurrenceKey(original)) === eventEl) {
        eventElements.delete(occurrenceKey(original))
      }
      if (timedEvents.delete(eventEl)) overlapsChanged()
    },
    // A drag or a resize changes an event's times without drawing it again.
    eventsSet: () => {
      overlapsChanged()
    },

    eventClick: ({ event, el: eventEl }) => {
      options.onEventClick(event.extendedProps['event'] as CalendarEvent, eventEl.getBoundingClientRect())
    },

    viewDidMount: ({ view }) => {
      sizes.disconnect()
      const grid = panGrid(el)
      if (!grid) {
        // Each view scrolls in its own way, so each marks its own scroller.
        const rows = view.type === YEAR_VIEW ? year.attach() : month.attach()
        if (rows) sizes.observe(rows)
        return
      }
      sizes.observe(grid)
      // The grid's content gets its full width one step after the grid appears.
      if (grid.firstElementChild) sizes.observe(grid.firstElementChild)
    },

    datesSet: ({ view }) => {
      // The first draw reports its dates before the calendar's API is here; `start` below places it.
      if (!started) return
      if (isPanView(view.type)) place()
      else if (view.type === YEAR_VIEW) year.place()
      else month.place()
    },
  }

  // The column width follows the grid's width: a window resize, the sidebar, or wider hour labels. Once
  // the columns have that width, the focus day goes back to the left edge.
  const sizes = new ResizeObserver(() => {
    const grid = panGrid(el)
    const rows = el.querySelector('[data-month-scroll]')
    const resized =
      (grid !== null && grid.clientWidth !== gridWidth) ||
      (rows !== null && (rows.clientWidth !== monthSize.width || rows.clientHeight !== monthSize.height))
    if (grid) gridWidth = grid.clientWidth
    if (rows) monthSize = { width: rows.clientWidth, height: rows.clientHeight }
    if (resized) applyViewOptions()
    else placeView()
  })

  // Each draw finishes before the next line runs, since the code below reads the grid right after a change.
  function draw(): void {
    flushSync(redraw)
  }
  let started = false
  let calendar: CalendarApi

  // What was last reported as in view, to carry a date from one view to the next.
  let inView = { start: focus, end: focus }
  function reportView(start: Date, end: Date, current: Date): void {
    inView = { start, end }
    const { type } = calendar.view
    options.onDatesChange({ type: VIEW_NAMES[type] ?? (type as ViewName), start, end, current })
  }
  function placeView(): void {
    place()
    month.place()
    year.place()
  }

  /** The pannable view on screen with its grid and columns. Null in the month view, and until the grid is laid out. */
  function pan(): { grid: HTMLElement; columns: Date[]; columnWidth: number; visible: number; buffer: number } | null {
    const { type, activeStart, activeEnd } = calendar.view
    const grid = panGrid(el)
    if (!isPanView(type) || !grid) return null
    const { showWeekends, dayCount } = options.settings()
    const columns = columnDates(activeStart, activeEnd, showWeekends)
    const visible = visibleColumns(type, showWeekends, dayCount)
    const columnWidth = grid.scrollWidth / columns.length
    // Until FullCalendar has measured the grid, the columns are squeezed into it and positions mean nothing.
    if (Math.abs(columnWidth * visible - grid.clientWidth) > 1) return null
    return { grid, columns, columnWidth, visible, buffer: PAN_VIEWS[type].buffer }
  }

  /** Puts the focus day at the grid's left edge, or as far past it as the pan was, and reports the days in view. */
  function place(): void {
    const now = pan()
    if (!now) return
    const { grid, columns, columnWidth, visible } = now
    const index = columnOf(columns, focus)
    grid.scrollLeft = index * columnWidth + focusOffset
    allDayRow.changed(true)
    reportDays(columns, index, visible)
  }

  function reportDays(columns: Date[], index: number, visible: number): void {
    const first = columns[index]
    const last = columns[index + visible - 1]
    if (!first || !last) return
    focus = first
    reportView(first, addDays(last, 1), first)
  }

  function show(date: Date): void {
    const { type } = calendar.view
    if (!isPanView(type)) return
    focus = startOfDay(date)
    focusOffset = 0
    const start = addDays(focus, -PAN_VIEWS[type].buffer)
    flushSync(() => {
      calendar.gotoDate(start)
    })
    place()
  }

  function step(direction: -1 | 1): void {
    const now = pan()
    if (!now) return
    const day = now.columns[columnOf(now.columns, focus) + direction * now.visible]
    if (day) show(day)
  }

  /** The day a view opens on: a week view shows a whole week, from the week start in Settings. */
  const firstDay = (view: ViewName, date: Date): Date =>
    view === 'timeGridWeek' ? startOfWeek(date, options.settings().weekStart) : date

  // The title and the mini calendar follow the pan. Scroll events do not bubble, so these listen on the
  // way down.
  el.addEventListener(
    'scroll',
    (e) => {
      if (!isUserScroll()) return
      const now = pan()
      if (!now || e.target !== now.grid) return
      const { grid, columns, columnWidth, visible } = now
      const index = columnAt(grid.scrollLeft, columnWidth, columns.length, visible)
      const day = columns[index]
      if (!day) return
      focusOffset = grid.scrollLeft - index * columnWidth
      allDayRow.changed(false)
      if (day.getTime() !== focus.getTime()) reportDays(columns, index, visible)
    },
    { capture: true, passive: true, signal },
  )
  // The drawn range moves only once a pan has come to rest. Moving it in the middle of a pan means
  // setting the scroll position while the trackpad's momentum is still setting it too.
  el.addEventListener(
    'scrollend',
    (e) => {
      const now = pan()
      if (!now || e.target !== now.grid) return
      allDayRow.changed(true)
      const { grid, columns, columnWidth, visible, buffer } = now
      const index = columnAt(grid.scrollLeft, columnWidth, columns.length, visible)
      const day = columns[index]
      if (!day || !nearEdge(index, columns.length, visible)) return
      focus = day
      focusOffset = 0
      flushSync(() => {
        calendar.gotoDate(addDays(day, -buffer))
      })
      place()
    },
    { capture: true, passive: true, signal },
  )

  function applyViewOptions(): void {
    draw()
    placeView()
  }

  // FullCalendar has no hooks for these. Events handle their own right-click first and prevent the default.
  el.addEventListener(
    'contextmenu',
    (e) => {
      if (e.defaultPrevented) return
      const slot = slotUnder(e)
      if (!slot) return
      e.preventDefault()
      options.onEmptyContextMenu(slot.start, slot.allDay)
    },
    { signal },
  )
  // The browser's own double-click, so it follows the macOS double-click speed. One hour, or one day.
  el.addEventListener(
    'dblclick',
    (e) => {
      if (e.target instanceof Element && e.target.closest('.nt-event')) return
      const slot = slotUnder(e)
      if (!slot) return
      const { start, allDay } = slot
      const end = allDay
        ? new Date(start.getFullYear(), start.getMonth(), start.getDate() + 1)
        : new Date(start.getTime() + 60 * 60 * 1000)
      options.onSelect(start, end, allDay)
    },
    { signal },
  )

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

  let { weekStart } = options.settings()

  /** The date to keep when the view changes: today when it is in view, otherwise where the view starts. */
  function anchor(): Date {
    const today = startOfDay(new Date())
    if (today >= inView.start && today < inView.end) return today
    return shownStart()
  }

  /** Where the view on screen starts: its first day, month or year. */
  function shownStart(): Date {
    const { type } = calendar.view
    if (isPanView(type)) return focus
    return type === YEAR_VIEW ? year.shown() : month.shown()
  }

  function goTo(date: Date): void {
    const { type } = calendar.view
    if (isPanView(type)) show(firstDay(type, date))
    else if (type === YEAR_VIEW) year.goTo(date)
    else month.goTo(date)
  }

  /** The year view has no scrolling of its own: it moves a year at a time. */
  function stepView(direction: -1 | 1): void {
    const { type } = calendar.view
    if (isPanView(type)) step(direction)
    else if (type === YEAR_VIEW) year.step(direction)
    else month.step(direction)
  }

  function switchView(view: ViewName, date: Date): void {
    const fromYear = calendar.view.type === YEAR_VIEW
    // Before the change: FullCalendar asks for the new view's events while it still names the old view.
    shownView = view
    flushSync(() => {
      calendar.changeView(FC_VIEWS[view] ?? view)
    })
    goTo(date)
    // FullCalendar keeps the events it has while the new dates lie inside the old ones. The year view
    // gave it none, so a view opened from there must ask again.
    if (fromYear) calendar.refetchEvents()
  }

  const handle: CalendarHandle = {
    today: () => {
      goTo(new Date())
    },
    prev: () => {
      stepView(-1)
    },
    next: () => {
      stepView(1)
    },
    gotoDate: goTo,
    changeView: (view: ViewName) => {
      switchView(view, anchor())
    },
    redraw: () => calendar.refetchEvents(),
    applySettings: () => {
      applyViewOptions()
      // A new week start moves the week in view to start on that day; other settings leave a pan alone.
      const { weekStart: nextWeekStart } = options.settings()
      if (nextWeekStart !== weekStart) {
        weekStart = nextWeekStart
        goTo(shownStart())
      }
      calendar.refetchEvents()
    },
    reload: () => {
      void followChanges()
    },
    async showEvent(event) {
      const start = new Date(startMs(event))
      goTo(start)
      if (!event.allDay && isPanView(calendar.view.type)) {
        // An hour above the event, so it does not sit at the very top edge.
        const sinceMidnight = start.getTime() - startOfDay(start).getTime()
        calendar.scrollToTime({ milliseconds: Math.max(sinceMidnight - HOUR_MS, 0) })
      }
      const deadline = performance.now() + SHOW_EVENT_WAIT_MS
      const area = el.getBoundingClientRect()
      // The events of a day not looked at before are drawn a moment after the day itself.
      const drawn = async (): Promise<DOMRect> => {
        const box = eventElements.get(occurrenceKey(event))
        const rect = box?.isConnected === true ? box.getBoundingClientRect() : null
        const middle = rect ? rect.left + rect.width / 2 : Number.NaN
        if (rect && rect.height > 0 && middle > area.left && middle < area.right) return rect
        if (performance.now() > deadline) return new DOMRect(area.x + area.width / 2, area.y, 0, 0)
        await new Promise((resolve) => {
          requestAnimationFrame(resolve)
        })
        return drawn()
      }
      return drawn()
    },
  }

  return {
    calendarOptions,
    viewOptions,
    reportView,
    start(api) {
      calendar = api
      started = true
      place()
    },
    stop() {
      stopped.abort()
      sizes.disconnect()
    },
    handle,
  }
}

interface Props {
  options: Options
  /** How the rest of the app steers the calendar. */
  handle: Ref<CalendarHandle | null>
}

/**
 * The calendar grid. FullCalendar draws it; a controller made for this element steers FullCalendar
 * through its API, since panning, the endless month and the year need more than its options give.
 */
export function CalendarView({ options, handle }: Props): JSX.Element {
  const el = useRef<HTMLDivElement>(null)
  const calendarRef = useRef<CalendarRef>(null)
  const dim = useRef<HTMLStyleElement>(null)
  const dots = useRef<HTMLStyleElement>(null)
  const [, redraw] = useReducer((draws: number) => draws + 1, 0)
  const [controller, setController] = useState<Controller | null>(null)
  // The scrollers report through the controller, which is made after them.
  const report = useRef<Controller['reportView']>(null)

  const api = (): CalendarApi => apiOf(calendarRef.current)
  const allDayRow = useAllDayFit(el)
  const month = useMonthScroll({
    el: () => el.current,
    dim: () => dim.current,
    calendar: api,
    weekStart: () => options.settings().weekStart,
    report: (start, end, current) => report.current?.(start, end, current),
  })
  const year = useYearScroll({
    el: () => el.current,
    dots: () => dots.current,
    calendar: api,
    report: (start, end) => report.current?.(start, end, start),
  })

  // The controller measures the element for the column width, so the element is there before FullCalendar.
  useLayoutEffect(() => {
    const made = el.current ? createController(el.current, options, { allDayRow, month, year }, redraw) : null
    report.current = made?.reportView ?? null
    setController(made)
    return (): void => made?.stop()
  }, [options, allDayRow, month, year])
  useLayoutEffect(() => {
    const drawn = calendarRef.current?.getApi()
    if (controller && drawn) controller.start(drawn)
  }, [controller])
  useImperativeHandle<CalendarHandle | null, CalendarHandle | null>(handle, () => controller?.handle ?? null, [
    controller,
  ])

  return (
    <div className="calendar" id="calendar" ref={el}>
      <style ref={dim} />
      <style ref={dots} />
      {controller && <FullCalendar ref={calendarRef} {...controller.calendarOptions} {...controller.viewOptions()} />}
    </div>
  )
}

function apiOf(calendar: CalendarRef | null): CalendarApi {
  if (!calendar) throw new Error('FullCalendar is not drawn yet')
  return calendar.getApi()
}
