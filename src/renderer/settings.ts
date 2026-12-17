import { Option, Schema } from 'effect'
import type { Atom } from 'effect/reactivity'

import { MenuBarDaysSchema } from '../shared/types'
import { keptAtom, registry } from './registry'
import { SHORTCUT_ACTIONS } from './shortcut-keys'
import { readJsonSetting, writeSetting } from './storage'

const ZoneColumnSchema = Schema.Struct({ zone: Schema.String, label: Schema.String })
export type ZoneColumn = typeof ZoneColumnSchema.Type

export const LOCAL_ZONE = 'local'
export const MAX_ZONE_COLUMNS = 4

const LOCAL_IANA_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone

/** The IANA zone a column shows; this Mac's zone for the local column. */
export const zoneOf = (column: ZoneColumn): string => (column.zone === LOCAL_ZONE ? LOCAL_IANA_ZONE : column.zone)

const AppearanceSchema = Schema.Literals(['system', 'light', 'dark'])

/** A set of colors, corners and typefaces. "classic" is MyCal's first look and the default; its values are in tokens.css. */
const ThemeNameSchema = Schema.Literals(['classic', 'daylight', 'pebble', 'dial'])
export type ThemeName = typeof ThemeNameSchema.Type

/** The themes, with a line on what each is like. */
export const THEMES: { name: ThemeName; label: string; note: string }[] = [
  { name: 'classic', label: 'Classic', note: 'Plain and quiet.' },
  { name: 'daylight', label: 'Daylight', note: 'Cool paper, a warm sun.' },
  { name: 'pebble', label: 'Pebble', note: 'Soft, round, one violet.' },
  { name: 'dial', label: 'Dial', note: 'Hairlines and a serif.' },
]

/** The map a place in an event opens in. */

const AnimationsSchema = Schema.Literals(['on', 'off'])

const ShortcutsSchema = Schema.Record(Schema.Literals(SHORTCUT_ACTIONS), Schema.optional(Schema.String))

/** A whole number, as the pickers in Settings give. */
const Whole = Schema.Number.check(Schema.isInt())

/** Everything the Settings window controls. A stored value MyCal cannot use falls back to its default below. */
const SettingsSchema = Schema.Struct({
  theme: ThemeNameSchema,
  /** The icon in the Dock while MyCal runs: the theme's own, or one theme's whatever the theme is. */
  appIcon: Schema.Union([Schema.Literal('theme'), ThemeNameSchema]),
  animations: AnimationsSchema,
  /** How animations feel when they run: at the theme's own pace, or faster and over a shorter way. */
  animationFeel: Schema.Literals(['natural', 'snappy']),
  /** A sky behind the logo that follows the time of day. */
  sky: Schema.Boolean,
  /** The sky follows the real sunrise and sunset where this Mac is, not fixed hours. Needs the macOS permission. */
  realSun: Schema.Boolean,
  /** Where this Mac was, to about 11 km, when MyCal last asked macOS; null until it did. Kept so the sky is right at once at the next start. */
  sunPlace: Schema.NullOr(Schema.Struct({ latitude: Schema.Finite, longitude: Schema.Finite })),
  appearance: AppearanceSchema,
  /** macOS opens MyCal at login, in the menu bar only, so changes are sent and events stay fresh. */
  openAtLogin: Schema.Boolean,
  /** macOS notifications for events on account calendars, at the alert times each event has. */
  notifications: Schema.Boolean,
  /** Looks once a day whether a newer MyCal is out. */
  checkForUpdates: Schema.Boolean,
  /** Source IDs of calendars that show no notifications. */
  mutedCalendars: Schema.Array(Schema.String),
  /** Source IDs of calendars whose events the menu bar leaves out. */
  menuBarHidden: Schema.Array(Schema.String),
  /** All-day events in the menu bar icon's menu, with today's other events. */
  menuBarAllDay: Schema.Boolean,
  /** How many days the menu bar icon's menu lists, from today. */
  menuBarDays: MenuBarDaysSchema,
  /** Suggests guests from the Google accounts' contacts. Needs extra permissions, so it is off until asked for. */
  suggestGuests: Schema.Boolean,
  autoGoogleMeet: Schema.Boolean,
  /** Suggests guests from macOS Contacts. Needs the macOS permission, so it is off until asked for. */
  suggestMacContacts: Schema.Boolean,
  /** Suggests places from Apple Maps for an event's location; what is typed there goes to Apple. */
  suggestMapPlaces: Schema.Boolean,
  /** Asks Google for the Workspace's list of rooms. Needs another permission, so it is off until asked for. */
  workspaceRooms: Schema.Boolean,
  /** How often, in minutes, MyCal fetches the calendars it reads from links. */
  feedRefreshMinutes: Whole,
  /** Keys the user picked, in accelerator format; actions not listed use their default. */
  shortcuts: ShortcutsSchema,
  /** How many days the N-day view shows, 2 to 6. */
  dayCount: Whole.check(Schema.isBetween({ minimum: 2, maximum: 6 })),
  /** 0 is Sunday, 1 is Monday, as in Date.getDay(). */
  weekStart: Whole.check(Schema.isBetween({ minimum: 0, maximum: 6 })),
  use24Hour: Schema.Boolean,
  showWeekends: Schema.Boolean,
  showWeekNumbers: Schema.Boolean,
  /** Shades time outside working hours, Monday to Friday. Times are `HH:MM`. */
  shadeWorkingHours: Schema.Boolean,
  workStart: Schema.String,
  workEnd: Schema.String,
  showDeclined: Schema.Boolean,
  showWorkingLocation: Schema.Boolean,
  /** Height of a half-hour slot in pixels; ⌘+ and ⌘− step through ZOOM_LEVELS. */
  slotHeight: Schema.Finite,
  /**
   * The time grid's hour columns, left to right: up to four, one of them this Mac's zone (`zone: 'local'`).
   * Other zones are IANA names like `America/Los_Angeles`; an empty label shows the zone's short name.
   */
  zoneColumns: Schema.Array(ZoneColumnSchema),
  /** Day and week views show one row of all-day events, then "+N more". */
  allDayCollapsed: Schema.Boolean,
  sidebarMode: Schema.Literals(['calendars', 'agenda']),
  showUpNext: Schema.Boolean,
  sidebarSide: Schema.Literals(['left', 'right']),
  /** Toggled with ⌘\ or View > Toggle Sidebar. */
  sidebarHidden: Schema.Boolean,
  /** While hidden, the sidebar slides over the calendar when the pointer reaches the window's edge. */
  revealSidebarAtEdge: Schema.Boolean,
})
export type Settings = typeof SettingsSchema.Type

export const SIDEBAR_MODES: { label: string; value: Settings['sidebarMode'] }[] = [
  { label: 'Calendars', value: 'calendars' },
  { label: 'Agenda', value: 'agenda' },
]

export const DEFAULT_SETTINGS: Settings = {
  theme: 'classic',
  appIcon: 'theme',
  animations: 'on',
  animationFeel: 'natural',
  sky: true,
  realSun: false,
  sunPlace: null,
  appearance: 'system',
  openAtLogin: false,
  notifications: true,
  checkForUpdates: true,
  suggestGuests: false,
  autoGoogleMeet: true,
  suggestMapPlaces: true,
  workspaceRooms: false,
  suggestMacContacts: false,
  feedRefreshMinutes: 15,
  mutedCalendars: [],
  menuBarHidden: [],
  menuBarAllDay: false,
  menuBarDays: 1,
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
  sidebarMode: 'calendars',
  showUpNext: true,
  sidebarSide: 'right',
  sidebarHidden: false,
  revealSidebarAtEdge: true,
}

/** Half-hour slot heights; 24 px makes Notion's 48 px hour. */
const ZOOM_LEVELS = [14, 18, 24, 32, 40, 52]

/** The next zoom level up (1) or down (-1), or the default (0). */
export function zoomedSlotHeight(current: number, step: number): number {
  if (step === 0) return DEFAULT_SETTINGS.slotHeight
  const index = ZOOM_LEVELS.findIndex((level) => level >= current)
  const at = index === -1 ? ZOOM_LEVELS.length - 1 : index
  return ZOOM_LEVELS[Math.min(Math.max(at + step, 0), ZOOM_LEVELS.length - 1)] ?? current
}

const STORAGE_KEY = 'settings'

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

/**
 * The settings as stored, each one checked on its own: one that is missing, or that MyCal cannot use, such
 * as one an older MyCal wrote another way, gets its default and leaves the others as they are.
 */
export function storedSettings(stored: unknown): Settings {
  const given = isRecord(stored) ? stored : {}
  const checked = Object.entries(SettingsSchema.fields).map(([name, field]) => [
    name,
    Option.getOrElse(Schema.decodeUnknownOption(field)(given[name]), () => DEFAULT_SETTINGS[name as keyof Settings]),
  ])
  return Object.fromEntries(checked) as Settings
}

export interface SettingsStore {
  /** The current settings as an atom: components read it with `useAtomValue` and draw again when it changes. */
  state: Atom.Atom<Settings>
  get: () => Settings
  update: (patch: Partial<Settings>) => void
  /** Calls `listener` after each update with the new settings and the ones the update set. */
  onChange: (listener: (settings: Settings, changed: Partial<Settings>) => void) => void
}

/** The settings as saved last: for a part of the window that opens on its own, such as the event form. */
export const savedSettings = (): Settings => storedSettings(readJsonSetting(STORAGE_KEY, Schema.Unknown, {}))

export function createSettingsStore(): SettingsStore {
  const state = keptAtom<Settings>(savedSettings())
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
