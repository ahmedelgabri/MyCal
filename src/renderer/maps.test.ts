import { describe, expect, it } from 'vitest'

import { namesRooms } from './maps'

describe('namesRooms', () => {
  const rooms = [{ name: 'Quiet Room 3 (10) [Video]' }, { name: 'Lisbon, 2nd floor' }]

  it('takes a location that only names the rooms, as Google writes it, as rooms', () => {
    expect(namesRooms('Quiet Room 3 (10) [Video]', rooms)).toBe(true)
    expect(namesRooms('Quiet Room 3 (10) [Video], Lisbon, 2nd floor', rooms)).toBe(true)
  })

  it('takes a place that is more than the rooms, or an event without rooms, as a place', () => {
    expect(namesRooms('Lisbon, 2nd floor, Rua Augusta 1', rooms)).toBe(false)
    expect(namesRooms('Keizersgracht 566, Amsterdam', [])).toBe(false)
  })
})
