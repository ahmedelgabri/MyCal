/** Where a place opens: Google Maps in the browser, which needs no key. */
export const mapUrl = (place: string): string =>
  `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(place)}`
