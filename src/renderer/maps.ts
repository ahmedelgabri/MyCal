/** Where a place opens: Google Maps in the browser, which needs no key. */
export const mapUrl = (place: string): string =>
  `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(place)}`

/**
 * Whether the location only names the event's rooms, as Google writes it when rooms are booked, one after
 * the other with commas. A room is no place on a map. A room's own name may hold a comma too.
 */
export function namesRooms(place: string, rooms: readonly { name: string }[] = []): boolean {
  const names = rooms.map((room) => room.name.trim()).filter((name) => name !== '')
  let rest = place
  for (const name of names) rest = rest.replaceAll(name, '')
  return names.length > 0 && rest !== place && /^[\s,;]*$/u.test(rest)
}
