import type { CalendarApi, CalendarBridge } from '../shared/api'

declare global {
  interface Window {
    /** What the preload script exposes; the window uses `calendar`. */
    calendarBridge: CalendarBridge
    calendar: CalendarApi
  }
}
