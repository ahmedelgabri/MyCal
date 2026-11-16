import { Calendar, type EventInput } from '@fullcalendar/core'
import dayGridPlugin from '@fullcalendar/daygrid'
import timeGridPlugin from '@fullcalendar/timegrid'
import type { AccountError, CalendarEvent } from '../shared/types'
import { FIRST_DAY_OF_WEEK } from './dates'

/** Events shorter than this get a single line with title and time. */
const SHORT_EVENT_MS = 45 * 60 * 1000

const formatTime = (d: Date): string => d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
const formatRange = (start: Date, end: Date): string => `${formatTime(start)} – ${formatTime(end)}`

export type ViewName = 'timeGridDay' | 'timeGridWeek' | 'dayGridMonth'

interface Options {
  colorOf(accountId: string): string
  isVisible(accountId: string): boolean
  onErrors(errors: AccountError[]): void
  onDatesChange(view: { type: ViewName; title: string; start: Date; end: Date; current: Date }): void
}

export function createCalendarView(el: HTMLElement, options: Options) {
  // Remember the last fetch so toggling a calendar's visibility does not hit the network.
  let cache: { key: string; events: CalendarEvent[] } | undefined

  const toInput = (event: CalendarEvent): EventInput => ({
    id: `${event.accountId}|${event.id}`,
    title: event.title,
    start: event.start,
    end: event.end,
    allDay: event.allDay,
    classNames: event.busy ? [] : ['is-free'],
    extendedProps: { color: options.colorOf(event.accountId) },
  })

  const calendar = new Calendar(el, {
    plugins: [timeGridPlugin, dayGridPlugin],
    initialView: 'timeGridWeek',
    headerToolbar: false,
    height: '100%',
    firstDay: FIRST_DAY_OF_WEEK,
    nowIndicator: true,
    // Half an hour early so the 8 AM label is not clipped by the all-day row.
    scrollTime: '07:30:00',
    allDayText: '',
    slotDuration: '00:30:00',
    // Overlapping events sit side by side instead of stacking.
    slotEventOverlap: false,
    dayMaxEvents: true,

    // FullCalendar formats with its bundled English locale; Intl follows the system's 12 or 24 hour setting.
    slotLabelContent: ({ date }) => date.toLocaleTimeString(undefined, { hour: 'numeric' }),

    eventClassNames: ({ event }) =>
      event.end && event.end.getTime() - event.start!.getTime() < SHORT_EVENT_MS ? ['is-short'] : [],

    dayHeaderContent: ({ date, isToday, view }) => {
      const weekday = date.toLocaleDateString(undefined, { weekday: 'short' })
      if (view.type === 'dayGridMonth') return { html: `<span class="dh-weekday">${weekday}</span>` }
      return {
        html: `<span class="dh-weekday">${weekday}</span><span class="dh-date${isToday ? ' is-today' : ''}">${date.getDate()}</span>`,
      }
    },

    eventDidMount: ({ el: eventEl, event }) => {
      eventEl.style.setProperty('--ev', String(event.extendedProps['color']))
    },

    eventContent: ({ event, view }) => {
      const title = document.createElement('div')
      title.className = 'ev-title'
      title.textContent = event.title
      if (event.allDay || view.type === 'dayGridMonth') return { domNodes: [title] }

      const time = document.createElement('div')
      time.className = 'ev-time'
      const end = event.end ?? event.start!
      // Short events have one line, so like Notion they show only the start time.
      time.textContent =
        end.getTime() - event.start!.getTime() < SHORT_EVENT_MS
          ? formatTime(event.start!)
          : formatRange(event.start!, end)
      return { domNodes: [title, time] }
    },

    events: async (info, success, failure) => {
      const key = `${info.startStr}|${info.endStr}`
      try {
        if (cache?.key !== key) {
          const result = await window.calendar.events(info.start.toISOString(), info.end.toISOString())
          cache = { key, events: result.events }
          options.onErrors(result.errors)
        }
        success(cache.events.filter((e) => options.isVisible(e.accountId)).map(toInput))
      } catch (err) {
        failure(err as Error)
      }
    },

    datesSet: ({ view }) => {
      options.onDatesChange({
        type: view.type as ViewName,
        title: view.title,
        start: view.activeStart,
        end: view.activeEnd,
        current: calendar.getDate(),
      })
    },
  })

  calendar.render()

  return {
    today: () => calendar.today(),
    prev: () => calendar.prev(),
    next: () => calendar.next(),
    gotoDate: (date: Date) => calendar.gotoDate(date),
    changeView: (view: ViewName) => calendar.changeView(view),
    /** Re-applies visibility using the cached events. */
    redraw: () => calendar.refetchEvents(),
    /** Fetches fresh events from the providers. */
    reload: () => {
      cache = undefined
      calendar.refetchEvents()
    },
  }
}
