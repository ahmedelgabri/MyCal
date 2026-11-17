import { readJsonSetting, writeSetting } from './storage'

/** Everything the Settings window controls. Missing values fall back to the defaults below. */
export interface Settings {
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
  sidebarSide: 'left' | 'right'
  /** The sidebar slides in over the calendar when the pointer reaches its edge. */
  hideSidebar: boolean
}

export const DEFAULT_SETTINGS: Settings = {
  weekStart: 1,
  use24Hour: true,
  showWeekends: true,
  showWeekNumbers: true,
  shadeWorkingHours: true,
  workStart: '09:00',
  workEnd: '18:00',
  showDeclined: false,
  showWorkingLocation: true,
  sidebarSide: 'right',
  hideSidebar: false,
}

const STORAGE_KEY = 'settings'

export interface SettingsStore {
  get: () => Settings
  update: (patch: Partial<Settings>) => void
  /** Called after every update with the new settings. */
  onChange: (listener: (settings: Settings) => void) => void
}

export function createSettingsStore(): SettingsStore {
  let current: Settings = { ...DEFAULT_SETTINGS, ...readJsonSetting<Partial<Settings>>(STORAGE_KEY, {}) }
  const listeners: ((settings: Settings) => void)[] = []
  return {
    get: () => current,
    update(patch) {
      current = { ...current, ...patch }
      writeSetting(STORAGE_KEY, JSON.stringify(current))
      for (const listener of listeners) listener(current)
    },
    onChange(listener) {
      listeners.push(listener)
    },
  }
}
