import type { CalendarBridge } from '../shared/api'

declare global {
  interface ImportMetaEnv {
    readonly MYCAL_WEBKIT?: string
  }

  interface Window {
    /** What the preload script exposes; the window uses `calendar` from calendar-api.ts. */
    calendarBridge: CalendarBridge
    /** Set by the Tauri app only: the first language of macOS. */
    calendarLanguage?: string
  }
}
