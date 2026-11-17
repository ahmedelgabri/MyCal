import { Calendar, joinClassNames, type CalendarOptions, type EventInput, type EventSourceFuncInfo } from 'fullcalendar'
import dayGridPlugin from 'fullcalendar/daygrid'
import interactionPlugin from 'fullcalendar/interaction'
import formaTheme from 'fullcalendar/themes/forma'
import timeGridPlugin from 'fullcalendar/timegrid'

import 'fullcalendar/skeleton.css'
import 'fullcalendar/themes/forma/theme.css'
import './calendar-theme.css'
import type { CalendarEvent, EventFields, SourceError, WorkingLocation } from '../shared/types'
import { daySpan, formatHour, formatTime } from './dates'
import { fieldsOf, localDate, movedFields, shiftedByDays } from './editing'
import { placeEvent } from './event-placement'
import type { Settings } from './settings'

export type ViewName = 'timeGridDay' | 'timeGridWeek' | 'dayGridMonth'

interface Options {
  colorOf(sourceId: string): string
  isVisible(sourceId: string): boolean
  settings(): Settings
  onEventClick(event: CalendarEvent, anchor: DOMRect): void
  /** A drag or resize; call `revert` if the change is cancelled or fails. */
  onEventMove(event: CalendarEvent, fields: EventFields, revert: () => void): void
  /** A drag across empty time, or a double-click on it (one hour, or one day in the all-day row). */
  onSelect(start: Date, end: Date, allDay: boolean): void
  onErrors(errors: SourceError[]): void
  onDatesChange(view: { type: ViewName; start: Date; end: Date; current: Date }): void
}

export interface CalendarView {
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
}

const element = (className: string, text: string): HTMLElement => {
  const el = document.createElement('div')
  el.className = className
  el.textContent = text
  return el
}

const WORKING_LOCATION_ICONS: Record<WorkingLocation, string> = {
  home: 'M2.5 7.5 8 3l5.5 4.5M4 6.5V13h3V9.5h2V13h3V6.5',
  office: 'M3 13.5V3h7v10.5M10 6.5h3v7M5 5h1M7.5 5h1M5 7.5h1M7.5 7.5h1M5 10h1M7.5 10h1M2 13.5h12',
  other: 'M8 14s4.5-4.2 4.5-7.5a4.5 4.5 0 0 0-9 0C3.5 9.8 8 14 8 14ZM8 8a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Z',
}

function workingLocationIcon(kind: WorkingLocation): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 16 16')
  svg.setAttribute('class', 'ev-icon')
  svg.setAttribute('aria-hidden', 'true')
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
  path.setAttribute('d', WORKING_LOCATION_ICONS[kind])
  svg.append(path)
  return svg
}

const DOUBLE_CLICK_MS = 400

/** The FullCalendar options that come from Settings. */
function settingsOptions(
  settings: Settings,
): Pick<CalendarOptions, 'firstDay' | 'weekends' | 'weekNumbers' | 'businessHours'> {
  return {
    firstDay: settings.weekStart,
    weekends: settings.showWeekends,
    weekNumbers: settings.showWeekNumbers,
    businessHours: settings.shadeWorkingHours
      ? { daysOfWeek: [1, 2, 3, 4, 5], startTime: settings.workStart, endTime: settings.workEnd }
      : false,
  }
}

export function createCalendarView(el: HTMLElement, options: Options): CalendarView {
  // Remember the last fetch so toggling a calendar's visibility does not hit the network.
  let cache: { key: string; events: CalendarEvent[] } | undefined
  // Fetches can overlap, such as the first, empty load and the reload after a sign-in. Only the newest may
  // fill the cache; otherwise a slow older fetch would replace newer events at the next redraw.
  let newestFetch = 0

  async function fetchEvents(key: string, start: Date, end: Date): Promise<CalendarEvent[]> {
    newestFetch += 1
    const fetchId = newestFetch
    const result = await window.calendar.events(start.toISOString(), end.toISOString())
    if (fetchId === newestFetch) {
      cache = { key, events: result.events }
      options.onErrors(result.errors)
    }
    return result.events
  }

  const toInput = (event: CalendarEvent): EventInput => {
    const placement = placeEvent(event)
    return {
      id: `${event.sourceId}|${event.id}`,
      title: event.title,
      start: placement.start,
      end: placement.end,
      allDay: placement.allDay,
      color: event.color ?? options.colorOf(event.sourceId),
      className: joinClassNames(...placement.classNames),
      // Only events the user may change can be dragged; the calendar must be writable too.
      editable: event.editable,
      durationEditable: event.editable && !placement.spansDays,
      extendedProps: { event, spansDays: placement.spansDays, order: placement.order },
    }
  }

  const slotLabel =
    (): CalendarOptions['slotHeaderContent'] =>
    ({ date, isMinor }) =>
      isMinor ? '' : formatHour(date, options.settings().use24Hour)

  let lastClick: { time: number; at: number } | undefined

  // A typed variable, so every callback below is checked against FullCalendar's types.
  const calendarOptions: CalendarOptions = {
    plugins: [timeGridPlugin, dayGridPlugin, interactionPlugin, formaTheme],
    initialView: 'timeGridWeek',
    headerToolbar: false,
    height: '100%',
    ...settingsOptions(options.settings()),
    nowIndicator: true,
    // Half an hour early so the 8 AM label is not clipped by the all-day row.
    scrollTime: '07:30:00',
    slotDuration: '00:30:00',
    // Overlapping events sit side by side instead of stacking.
    slotEventOverlap: false,
    dayMaxEvents: true,
    // Below this height an event gets one line with title and start time, like Notion.
    eventShortHeight: 34,
    // Two half-hour slots make a 48px hour, Notion's density.
    slotMinHeight: 24,
    allDayHeaderContent: '',
    // ISO weeks, as most of Europe counts them.
    weekNumberCalculation: 'ISO',
    eventOrder: 'order,start,-duration,allDay,title',
    views: {
      timeGrid: { dayHeaderAlign: 'center' },
      dayGrid: { dayHeaderAlign: 'center' },
    },

    // Class options add to Forma's classes rather than replacing them.
    dayHeaderInnerClass: 'nt-day-header-inner',
    slotHeaderClass: 'nt-slot-header',
    slotHeaderInnerClass: 'nt-slot-label',
    slotLaneClass: ({ isMinor }) => isMinor && 'nt-slot-minor',
    dayCellClass: ({ isOther }) => isOther && 'nt-other-day',
    dayCellTopInnerClass: ({ isOther }) => (isOther ? 'nt-day-number is-other' : 'nt-day-number'),
    columnEventClass: 'nt-column-event',
    columnEventTitleClass: ({ isShort }) => !isShort && 'nt-column-title',
    columnEventTimeClass: ({ isShort }) => !isShort && 'nt-column-time',
    eventClass: ({ isPast }) => isPast && 'is-past',

    slotHeaderContent: slotLabel(),

    dayHeaderContent: ({ date, isToday, view }) => {
      const weekday = element('dh-weekday', date.toLocaleDateString(undefined, { weekday: 'short' }))
      if (view.type === 'dayGridMonth') return { domNodes: [weekday] }
      const day = element(`dh-date${isToday ? ' is-today' : ''}`, String(date.getDate()))
      return { domNodes: [weekday, day] }
    },

    eventContent: ({ event, isShort, isStart, timeClass, titleClass, view }) => {
      // The placeholder FullCalendar draws while dragging across empty time has no event behind it.
      const workingLocation = (event.extendedProps['event'] as CalendarEvent | undefined)?.workingLocation
      if (workingLocation) return { domNodes: [workingLocationIcon(workingLocation), element('ev-title', event.title)] }
      if (event.extendedProps['spansDays'] === true && isStart && event.start) {
        // Like Google Calendar: "On-call, 11:00" on the first day.
        const original = new Date((event.extendedProps['event'] as CalendarEvent).start)
        const time = formatTime(original, options.settings().use24Hour)
        return { domNodes: [element(`${titleClass} ev-title`, `${event.title}, ${time}`)] }
      }
      const title = element(`${titleClass} ev-title`, event.title)
      if (event.allDay || view.type === 'dayGridMonth') return { domNodes: [title] }

      const { start } = event
      if (!start) return { domNodes: [title] }
      const { use24Hour } = options.settings()
      const end = event.end ?? start
      const time = element(
        `${timeClass} ev-time`,
        isShort ? formatTime(start, use24Hour) : `${formatTime(start, use24Hour)} – ${formatTime(end, use24Hour)}`,
      )
      return { domNodes: [title, time] }
    },

    events: async (info: EventSourceFuncInfo): Promise<EventInput[]> => {
      const key = `${info.startStr}|${info.endStr}`
      const events = cache?.key === key ? cache.events : await fetchEvents(key, info.start, info.end)
      const { showDeclined, showWorkingLocation } = options.settings()
      return events
        .filter(
          (e) =>
            options.isVisible(e.sourceId) &&
            (showDeclined || e.response !== 'declined') &&
            (showWorkingLocation || !e.workingLocation),
        )
        .map((event) => toInput(event))
    },

    selectable: true,
    selectMirror: true,
    // A plain click on empty time selects nothing; a drag of a few pixels does.
    selectMinDistance: 5,
    select: ({ start, end, allDay }) => {
      calendar.unselect()
      options.onSelect(start, end, allDay)
    },
    // FullCalendar has no double-click hook, so two clicks on the same slot in quick succession count as one.
    dateClick: ({ date, allDay }) => {
      const now = Date.now()
      const isDouble = lastClick?.time === date.getTime() && now - lastClick.at < DOUBLE_CLICK_MS
      lastClick = isDouble ? undefined : { time: date.getTime(), at: now }
      if (!isDouble) return
      const end = allDay
        ? new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1)
        : new Date(date.getTime() + 60 * 60 * 1000)
      options.onSelect(date, end, allDay)
    },

    eventDrop: ({ event, revert }) => moved(event, revert),
    eventResize: ({ event, revert }) => moved(event, revert),

    eventClick: ({ event, el: eventEl }) => {
      options.onEventClick(event.extendedProps['event'] as CalendarEvent, eventEl.getBoundingClientRect())
    },

    datesSet: ({ view }) => {
      options.onDatesChange({
        type: view.type as ViewName,
        start: view.activeStart,
        end: view.activeEnd,
        current: calendar.getDate(),
      })
    },
  }
  const calendar = new Calendar(el, calendarOptions)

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

  calendar.render()

  return {
    today: () => calendar.today(),
    prev: () => calendar.prev(),
    next: () => calendar.next(),
    gotoDate: (date: Date) => calendar.gotoDate(date),
    changeView: (view: ViewName) => calendar.changeView(view),
    redraw: () => calendar.refetchEvents(),
    applySettings: () => {
      const changed = settingsOptions(options.settings())
      for (const [name, value] of Object.entries(changed)) calendar.setOption(name as keyof CalendarOptions, value)
      // A new function makes FullCalendar draw the hour labels again in the new format.
      calendar.setOption('slotHeaderContent', slotLabel())
      calendar.refetchEvents()
    },
    reload: () => {
      cache = undefined
      calendar.refetchEvents()
    },
  }
}
