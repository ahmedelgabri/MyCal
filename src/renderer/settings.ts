import type { Atom } from 'effect/reactivity'

import { keptAtom, registry } from './registry'
import type { ShortcutAction } from './shortcut-keys'
import { readJsonSetting, writeSetting } from './storage'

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

/** A set of colors, corners and typefaces. "classic" is MyCal's first look and the default; its values are in tokens.css. */
export type ThemeName = 'classic' | 'daylight' | 'pebble' | 'dial'

/** Everything the Settings window controls. Missing values fall back to the defaults below. */
/** Whether things animate: as macOS says with "Reduce motion", always, or never. */
export type Animations = 'system' | 'on' | 'off'

export interface Settings {
  theme: ThemeName
  /** The icon in the Dock while MyCal runs: the theme's own, or one theme's whatever the theme is. */
  appIcon: 'theme' | ThemeName
  animations: Animations
  /** How animations feel when they run: at the theme's own pace, or faster and over a shorter way. */
  animationFeel: 'natural' | 'snappy'
  /** A sky behind the logo that follows the time of day. */
  sky: boolean
  /** The sky follows the real sunrise and sunset where this Mac is, not fixed hours. Needs the macOS permission. */
  realSun: boolean
  /** Where this Mac was, to about 11 km, when MyCal last asked macOS; null until it did. Kept so the sky is right at once at the next start. */
  sunPlace: { latitude: number; longitude: number } | null
  appearance: Appearance
  /** macOS opens MyCal at login, in the menu bar only, so changes are sent and events stay fresh. */
  openAtLogin: boolean
  /** macOS notifications for events on account calendars, at the alert times each event has. */
  notifications: boolean
  /** Looks once a day whether a newer MyCal is out. */
  checkForUpdates: boolean
  /** Source IDs of calendars that show no notifications. */
  mutedCalendars: string[]
  /** Suggests guests from the Google accounts' contacts. Needs extra permissions, so it is off until asked for. */
  suggestGuests: boolean
  /** Suggests guests from macOS Contacts. Needs the macOS permission, so it is off until asked for. */
  suggestMacContacts: boolean
  /** How often, in minutes, MyCal fetches the calendars it reads from links. */
  feedRefreshMinutes: number
  /** Keys the user picked, in accelerator format; actions not listed use their default. */
  shortcuts: Partial<Record<ShortcutAction, string>>
  /** How many days the N-day view shows, 2 to 6. */
  dayCount: number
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
  theme: 'classic',
  appIcon: 'theme',
  animations: 'system',
  animationFeel: 'natural',
  sky: true,
  realSun: false,
  sunPlace: null,
  appearance: 'system',
  openAtLogin: false,
  notifications: true,
  checkForUpdates: true,
  suggestGuests: false,
  suggestMacContacts: false,
  feedRefreshMinutes: 15,
  mutedCalendars: [],
  shortcuts: {},
  dayCount: 4,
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
  /** The current settings as an atom: components read it with `useAtomValue` and draw again when it changes. */
  state: Atom.Atom<Settings>
  get: () => Settings
  update: (patch: Partial<Settings>) => void
  /** Calls `listener` after each update with the new settings and the ones the update set. */
  onChange: (listener: (settings: Settings, changed: Partial<Settings>) => void) => void
}

export function createSettingsStore(): SettingsStore {
  const state = keptAtom<Settings>({ ...DEFAULT_SETTINGS, ...readJsonSetting<Partial<Settings>>(STORAGE_KEY, {}) })
  const listeners: ((settings: Settings, changed: Partial<Settings>) => void)[] = []
  return {
    state,
    get: () => registry.get(state),
    update(patch) {
      registry.update(state, (previous) => ({ ...previous, ...patch }))
      writeSetting(STORAGE_KEY, JSON.stringify(registry.get(state)))
      for (const listener of listeners) listener(registry.get(state), patch)
    },
    onChange(listener) {
      listeners.push(listener)
    },
  }
}
