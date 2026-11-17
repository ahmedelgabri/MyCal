import { createStore, type ReadonlyStore } from '@tanstack/react-store'

import type { ShortcutAction } from './shortcut-keys'
import { readJsonSetting, writeSetting } from './storage'

/** Everything the Settings window controls. Missing values fall back to the defaults below. */
export interface ZoneColumn {
  zone: string
  label: string
}

export const LOCAL_ZONE = 'local'
export const MAX_ZONE_COLUMNS = 4

/** The IANA zone a column shows; this Mac's zone for the local column. */
export const zoneOf = (column: ZoneColumn): string =>
  column.zone === LOCAL_ZONE ? Intl.DateTimeFormat().resolvedOptions().timeZone : column.zone

export type Appearance = 'system' | 'light' | 'dark'

/** MyCal's own Notion-like colors, or one of shadcn's base colors. Both have a light and a dark set. */
export const COLOR_THEMES = ['mycal', 'neutral', 'stone', 'zinc', 'mauve', 'olive', 'mist', 'taupe'] as const
export type ColorTheme = (typeof COLOR_THEMES)[number]

/** How the calendar grid is drawn: MyCal's own look on the plain Forma theme, or one of the shadcn flavors. */
export const CALENDAR_LOOKS = ['mycal', 'monarch', 'forma', 'breezy', 'pulse', 'classic'] as const
export type CalendarLook = (typeof CALENDAR_LOOKS)[number]

/** The shadcn style of dialogs, menus and form controls. */
export const UI_STYLES = ['mira', 'lyra', 'rhea'] as const
export type UiStyle = (typeof UI_STYLES)[number]

export interface Settings {
  appearance: Appearance
  colorTheme: ColorTheme
  calendarLook: CalendarLook
  uiStyle: UiStyle
  /** Keys the user picked, in accelerator format; actions not listed use their default. */
  shortcuts: Partial<Record<ShortcutAction, string>>
  /** 0 is Sunday, 1 is Monday, as in Date.getDay(). */
  weekStart: number
  use24Hour: boolean
  showWeekends: boolean
  showWeekNumbers: boolean
  /** Shades time outside working hours, Monday to Friday. Times are `HH:MM`. */
  shadeWorkingHours: boolean
  workStart: string
  workEnd: string
  showDeclined: boolean
  showWorkingLocation: boolean
  /** Height of a half-hour slot in pixels; ⌘+ and ⌘− step through ZOOM_LEVELS. */
  slotHeight: number
  /**
   * The time grid's hour columns, left to right: up to four, one of them this Mac's zone (`zone: 'local'`).
   * Other zones are IANA names like `America/Los_Angeles`; an empty label shows the zone's short name.
   */
  zoneColumns: ZoneColumn[]
  /** Day and week views show one row of all-day events, then "+N more". */
  allDayCollapsed: boolean
  sidebarSide: 'left' | 'right'
  /** Toggled with ⌘\ or View > Toggle Sidebar. */
  sidebarHidden: boolean
  /** While hidden, the sidebar slides over the calendar when the pointer reaches the window's edge. */
  revealSidebarAtEdge: boolean
}

export const DEFAULT_SETTINGS: Settings = {
  appearance: 'system',
  colorTheme: 'mycal',
  calendarLook: 'mycal',
  uiStyle: 'mira',
  shortcuts: {},
  weekStart: 1,
  use24Hour: true,
  showWeekends: true,
  showWeekNumbers: true,
  shadeWorkingHours: true,
  workStart: '09:00',
  workEnd: '18:00',
  showDeclined: false,
  showWorkingLocation: true,
  slotHeight: 24,
  zoneColumns: [{ zone: 'local', label: '' }],
  allDayCollapsed: false,
  sidebarSide: 'right',
  sidebarHidden: false,
  revealSidebarAtEdge: true,
}

/** Half-hour slot heights; 24 px makes Notion's 48 px hour. */
export const ZOOM_LEVELS = [14, 18, 24, 32, 40, 52]

/** The next zoom level up (1) or down (-1), or the default (0). */
export function zoomedSlotHeight(current: number, step: number): number {
  if (step === 0) return DEFAULT_SETTINGS.slotHeight
  const index = ZOOM_LEVELS.findIndex((level) => level >= current)
  const at = index === -1 ? ZOOM_LEVELS.length - 1 : index
  return ZOOM_LEVELS[Math.min(Math.max(at + step, 0), ZOOM_LEVELS.length - 1)] ?? current
}

const STORAGE_KEY = 'settings'

export interface SettingsStore {
  /** The current settings as a store: components read it with `useSelector` and draw again when it changes. */
  state: Pick<ReadonlyStore<Settings>, 'get' | 'subscribe'>
  get: () => Settings
  update: (patch: Partial<Settings>) => void
  /** Called after every update with the new settings. */
  onChange: (listener: (settings: Settings) => void) => void
}

export function createSettingsStore(): SettingsStore {
  const state = createStore<Settings>({ ...DEFAULT_SETTINGS, ...readJsonSetting<Partial<Settings>>(STORAGE_KEY, {}) })
  const listeners: ((settings: Settings) => void)[] = []
  return {
    state,
    get: () => state.get(),
    update(patch) {
      state.setState((previous) => ({ ...previous, ...patch }))
      writeSetting(STORAGE_KEY, JSON.stringify(state.get()))
      for (const listener of listeners) listener(state.get())
    },
    onChange(listener) {
      listeners.push(listener)
    },
  }
}
