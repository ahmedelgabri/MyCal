import { describe, expect, it } from 'vitest'

import type { ZoneColumn } from './settings'
import { addZoneColumn, moveZoneColumn, removeZoneColumn, searchZones, zoneCatalog } from './zone-columns'

const winter = new Date('2026-11-18T12:00:00Z')
const catalog = zoneCatalog(winter, [
  'Europe/Amsterdam',
  'America/Los_Angeles',
  'Asia/Kolkata',
  'America/Argentina/Buenos_Aires',
])

describe('zoneCatalog', () => {
  it('names zones by city and region with their offset, west to east', () => {
    expect(catalog.map((e) => [e.city, e.region, e.offset])).toEqual([
      ['Los Angeles', 'America', 'GMT-8'],
      ['Buenos Aires', 'America / Argentina', 'GMT-3'],
      ['Amsterdam', 'Europe', 'GMT+1'],
      ['Kolkata', 'Asia', 'GMT+5:30'],
    ])
  })
})

describe('searchZones', () => {
  it('finds zones by city, region or offset', () => {
    expect(searchZones(catalog, 'los').map((e) => e.city)).toEqual(['Los Angeles'])
    expect(searchZones(catalog, 'america').map((e) => e.city)).toEqual(['Los Angeles', 'Buenos Aires'])
    expect(searchZones(catalog, 'gmt+5').map((e) => e.city)).toEqual(['Kolkata'])
  })
})

describe('zone columns', () => {
  const local: ZoneColumn = { zone: 'local', label: '' }
  const sf: ZoneColumn = { zone: 'America/Los_Angeles', label: 'SF' }

  it('adds new zones on the left, once, up to four columns', () => {
    expect(addZoneColumn([local], 'Asia/Tokyo')).toEqual([{ zone: 'Asia/Tokyo', label: '' }, local])
    expect(addZoneColumn([sf, local], 'America/Los_Angeles')).toEqual([sf, local])
    const full = [sf, local, { zone: 'UTC', label: '' }, { zone: 'Asia/Tokyo', label: '' }]
    expect(addZoneColumn(full, 'Europe/London')).toBe(full)
  })

  it('moves a column and keeps this Mac’s zone when asked to remove it', () => {
    expect(moveZoneColumn([sf, local], 0, 1)).toEqual([local, sf])
    expect(removeZoneColumn([sf, local], 1)).toEqual([sf, local])
    expect(removeZoneColumn([sf, local], 0)).toEqual([local])
  })
})
