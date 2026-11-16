import type { CalendarApi } from '../shared/api'

declare global {
  interface Window {
    calendar: CalendarApi
  }
}
