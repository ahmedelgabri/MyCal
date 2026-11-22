import { Option, Schema } from 'effect'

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

/** A JSON setting as `schema` reads it, or the fallback when it is missing, malformed or not that shape. */
export function readJsonSetting<A>(key: string, schema: Schema.Decoder<A>, fallback: A): A {
  const raw = readSetting(key)
  if (raw === null) return fallback
  return Option.getOrElse(Schema.decodeUnknownOption(Schema.fromJsonString(schema))(raw), () => fallback)
}
