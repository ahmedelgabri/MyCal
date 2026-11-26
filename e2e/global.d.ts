import type { CalendarApi } from '../src/shared/api'

declare global {
  interface Window {
    /** The tests' handle on the main process, set up by the end-to-end init script. */
    e2eCalendar: CalendarApi
  }
}
