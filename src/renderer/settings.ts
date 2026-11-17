import { readJsonSetting, writeSetting } from './storage'

/** Everything the Settings window controls. Missing values fall back to the defaults below. */
export interface Settings {
  showDeclined: boolean
  showWorkingLocation: boolean
}

export const DEFAULT_SETTINGS: Settings = {
  showDeclined: false,
  showWorkingLocation: true,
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
