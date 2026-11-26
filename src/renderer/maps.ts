import type { MapsApp } from './settings'

const NAMES: Record<MapsApp, string> = { apple: 'Apple Maps', google: 'Google Maps' }

/**
 * Where a place opens, and the map's name. Both are web addresses that need no key: macOS opens Apple
 * Maps' in the Maps app, and Google Maps' opens in the browser.
 */
export function mapLink(app: MapsApp, place: string): { name: string; url: string } {
  const query = encodeURIComponent(place)
  return {
    name: NAMES[app],
    url:
      app === 'apple'
        ? `https://maps.apple.com/?q=${query}`
        : `https://www.google.com/maps/search/?api=1&query=${query}`,
  }
}
