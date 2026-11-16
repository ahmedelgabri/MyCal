// Settings kept in localStorage are conveniences; when storage is unavailable they reset next launch.

export function readSetting(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

export function writeSetting(key: string, value: string): void {
  try {
    localStorage.setItem(key, value)
  } catch {
    // Nothing to do: the setting is simply not remembered.
  }
}

/** Parses a JSON setting, or returns the fallback when it is missing or malformed. */
export function readJsonSetting<T>(key: string, fallback: T): T {
  const raw = readSetting(key)
  if (raw === null) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}
