import { LOCAL_ZONE, MAX_ZONE_COLUMNS, type ZoneColumn } from './settings'

/** A time zone as the picker lists it: "Los Angeles", "America", "GMT-8". */
export interface ZoneEntry {
  zone: string
  city: string
  region: string
  offset: string
  offsetMinutes: number
}

function offsetOf(zone: string, now: Date): { offset: string; minutes: number } {
  const name =
    new Intl.DateTimeFormat('en', { timeZone: zone, timeZoneName: 'shortOffset' })
      .formatToParts(now)
      .find((part) => part.type === 'timeZoneName')?.value ?? 'GMT'
  const match = /^GMT(?<sign>[+-])(?<hours>\d+)(?::(?<minutes>\d+))?$/u.exec(name)
  if (!match?.groups) return { offset: 'GMT+0', minutes: 0 }
  const { sign, hours = '0', minutes = '0' } = match.groups
  return { offset: name, minutes: (sign === '-' ? -1 : 1) * (Number(hours) * 60 + Number(minutes)) }
}

/** Every zone the system knows, west to east, then by city. */
export function zoneCatalog(now: Date, zones = Intl.supportedValuesOf('timeZone')): ZoneEntry[] {
  return zones
    .map((zone) => {
      const parts = zone.split('/')
      const { offset, minutes } = offsetOf(zone, now)
      return {
        zone,
        city: (parts.at(-1) ?? zone).replaceAll('_', ' '),
        region: parts.slice(0, -1).join(' / ').replaceAll('_', ' '),
        offset,
        offsetMinutes: minutes,
      }
    })
    .toSorted((a, b) => a.offsetMinutes - b.offsetMinutes || a.city.localeCompare(b.city))
}

/** Matches every word of the query against the city, region, zone ID and offset; cities that start with it first. */
export function searchZones(entries: ZoneEntry[], query: string): ZoneEntry[] {
  const words = query.toLowerCase().split(/\s+/u).filter(Boolean)
  if (words.length === 0) return entries
  const matches = entries.filter((entry) => {
    const text = `${entry.city} ${entry.region} ${entry.zone} ${entry.offset}`.toLowerCase()
    return words.every((word) => text.includes(word))
  })
  const first = words[0] ?? ''
  return matches.toSorted(
    (a, b) => Number(!a.city.toLowerCase().startsWith(first)) - Number(!b.city.toLowerCase().startsWith(first)),
  )
}

/** New zones go on the left, as in Google Calendar; a zone already shown is not added twice. */
export function addZoneColumn(columns: readonly ZoneColumn[], zone: string): readonly ZoneColumn[] {
  if (columns.length >= MAX_ZONE_COLUMNS || columns.some((c) => c.zone === zone)) return columns
  return [{ zone, label: '' }, ...columns]
}

export function moveZoneColumn(columns: readonly ZoneColumn[], from: number, to: number): readonly ZoneColumn[] {
  const moved = columns[from]
  if (moved === undefined || to < 0 || to >= columns.length) return columns
  return columns.toSpliced(from, 1).toSpliced(to, 0, moved)
}

/** This Mac's zone always stays. */
export function removeZoneColumn(columns: readonly ZoneColumn[], index: number): readonly ZoneColumn[] {
  return columns[index]?.zone === LOCAL_ZONE ? columns : columns.toSpliced(index, 1)
}
