import type { CalendarBridge } from '../shared/api'

declare global {
  interface Window {
    /** What the preload script exposes; the window uses `calendar` from calendar-api.ts. */
    calendarBridge: CalendarBridge
  }
}
