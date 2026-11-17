import type { WorkingLocation } from '../shared/types'

/** 16×16 stroke icons, drawn in the current text color. */
export const ICONS = {
  chevron: 'm4.5 6 3.5 3.5L11.5 6',
  video:
    'M2.5 5.5A1.5 1.5 0 0 1 4 4h5.5A1.5 1.5 0 0 1 11 5.5v5A1.5 1.5 0 0 1 9.5 12H4a1.5 1.5 0 0 1-1.5-1.5v-5ZM11 7l2.5-1.5v5L11 9',
}

const WORKING_LOCATION_ICONS: Record<WorkingLocation, string> = {
  home: 'M2.5 7.5 8 3l5.5 4.5M4 6.5V13h3V9.5h2V13h3V6.5',
  office: 'M3 13.5V3h7v10.5M10 6.5h3v7M5 5h1M7.5 5h1M5 7.5h1M7.5 7.5h1M5 10h1M7.5 10h1M2 13.5h12',
  other: 'M8 14s4.5-4.2 4.5-7.5a4.5 4.5 0 0 0-9 0C3.5 9.8 8 14 8 14ZM8 8a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Z',
}

export function svgIcon(path: string, className?: string): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 16 16')
  if (className !== undefined) svg.setAttribute('class', className)
  svg.setAttribute('aria-hidden', 'true')
  const shape = document.createElementNS('http://www.w3.org/2000/svg', 'path')
  shape.setAttribute('d', path)
  svg.append(shape)
  return svg
}

/** The home, office or pin icon in front of a working location label. */
export const workingLocationIcon = (kind: WorkingLocation): SVGSVGElement =>
  svgIcon(WORKING_LOCATION_ICONS[kind], 'ev-icon')
