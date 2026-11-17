import type { JSX } from 'react'

import type { WorkingLocation } from '../shared/types'

/** 16×16 stroke icons, drawn in the current text color. */
export const ICONS = {
  chevron: 'm4.5 6 3.5 3.5L11.5 6',
  cross: 'm4 4 8 8M12 4l-8 8',
  video:
    'M2.5 5.5A1.5 1.5 0 0 1 4 4h5.5A1.5 1.5 0 0 1 11 5.5v5A1.5 1.5 0 0 1 9.5 12H4a1.5 1.5 0 0 1-1.5-1.5v-5ZM11 7l2.5-1.5v5L11 9',
  home: 'M2.5 7.5 8 3l5.5 4.5M4 6.5V13h3V9.5h2V13h3V6.5',
  office: 'M3 13.5V3h7v10.5M10 6.5h3v7M5 5h1M7.5 5h1M5 7.5h1M7.5 7.5h1M5 10h1M7.5 10h1M2 13.5h12',
  pin: 'M8 14s4.5-4.2 4.5-7.5a4.5 4.5 0 0 0-9 0C3.5 9.8 8 14 8 14ZM8 8a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Z',
}

/** The icon in front of a working location label. */
export const WORKING_LOCATION_ICONS: Record<WorkingLocation, string> = {
  home: ICONS.home,
  office: ICONS.office,
  other: ICONS.pin,
}

export function Icon({ path, className }: { path: string; className?: string }): JSX.Element {
  return (
    <svg viewBox="0 0 16 16" className={className} aria-hidden="true">
      <path d={path} />
    </svg>
  )
}
