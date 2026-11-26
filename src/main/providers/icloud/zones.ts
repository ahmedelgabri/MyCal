import ICAL from 'ical.js'
import { tzlib_get_ical_block } from 'timezones-ical-library'

import { unsupported } from './resource'

export function calendarZone(root: ICAL.Component, tzid: string): ICAL.Timezone {
  const existing = root.getTimeZoneByID(tzid)
  if (existing !== null && existing !== undefined) return existing
  if (tzid === 'UTC' || tzid === 'Etc/UTC') return ICAL.Timezone.utcTimezone
  const data = tzlib_get_ical_block(tzid)
  const text = Array.isArray(data) ? data[0] : undefined
  if (text !== undefined && text !== '') {
    const zone = new ICAL.Component(ICAL.parse(text) as unknown[])
    if (zone.name === 'vtimezone') {
      zone.updatePropertyWithValue('tzid', tzid)
      root.addSubcomponent(zone)
      const saved = root.getTimeZoneByID(tzid)
      if (saved !== null && saved !== undefined) return saved
    }
  }
  throw unsupported('MyCal does not have the time zone rules for this iCloud series.')
}

export function inZone(time: ICAL.Time, zone: ICAL.Timezone): ICAL.Time {
  if (time.isDate || time.zone === zone) return time
  if (zone === ICAL.Timezone.localTimezone) return ICAL.Time.fromJSDate(time.toJSDate(), false)
  const converted = time.convertToZone(zone)
  const difference = time.toUnixTime() - converted.toUnixTime()
  if (difference !== 0) converted.adjust(0, 0, 0, difference)
  if (converted.toUnixTime() !== time.toUnixTime()) {
    throw unsupported('This iCloud time is ambiguous in its time zone. Pick another time.')
  }
  return converted
}
