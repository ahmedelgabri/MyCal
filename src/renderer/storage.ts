import { Option, Schema } from 'effect'

// Settings kept in localStorage are conveniences; when storage is unavailable they reset next launch.

const getItem = Option.liftThrowable((key: string) => localStorage.getItem(key))
// A setting that cannot be written is simply not remembered.
const setItem = Option.liftThrowable((key: string, value: string) => {
  localStorage.setItem(key, value)
})

export const readSetting = (key: string): string | null => Option.getOrNull(getItem(key))

export function writeSetting(key: string, value: string): void {
  setItem(key, value)
}

/** A JSON setting as `schema` reads it, or the fallback when it is missing, malformed or not that shape. */
export function readJsonSetting<A>(key: string, schema: Schema.Decoder<A>, fallback: A): A {
  const raw = readSetting(key)
  if (raw === null) return fallback
  return Option.getOrElse(Schema.decodeUnknownOption(Schema.fromJsonString(schema))(raw), () => fallback)
}
