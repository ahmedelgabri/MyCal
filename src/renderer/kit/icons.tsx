import type { JSX } from 'react'

/** The kit's own few icons, drawn with the stroke the stylesheet gives every svg. */
function icon(path: string): (props: { className?: string }) => JSX.Element {
  return ({ className }) => (
    <svg viewBox="0 0 16 16" className={className} aria-hidden>
      <path d={path} />
    </svg>
  )
}

export const Tick = icon('m3.5 8.5 3 3 6-7')
export const Copy = icon('M5.5 5.5h7v7h-7zM3.5 10.5v-7h7')
export const UpDown = icon('m5 6.5 3-3 3 3M5 9.5l3 3 3-3')
export const Cross = icon('m4 4 8 8M12 4l-8 8')

/** A circle as a path, so an icon can stay one path. */
const circle = (cx: number, cy: number, r: number): string =>
  `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`

export const Pencil = icon('m10.5 3 2.5 2.5-7 7H3.5V10z')
export const Bin = icon('M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.5 8.5h6l.5-8.5')
export const Dots = icon('M3.5 8h.01M8 8h.01M12.5 8h.01')
export const Camera = icon(
  'M3.5 4.5h5A1.5 1.5 0 0 1 10 6v4a1.5 1.5 0 0 1-1.5 1.5h-5A1.5 1.5 0 0 1 2 10V6a1.5 1.5 0 0 1 1.5-1.5zM10 7l4-2v6l-4-2',
)
export const Pin = icon(`M8 14s4-3.8 4-7a4 4 0 0 0-8 0c0 3.2 4 7 4 7z${circle(8, 7, 1.3)}`)
export const People = icon(
  `${circle(6, 6, 2.2)}M2 13c.4-2.2 2-3.3 4-3.3s3.6 1.1 4 3.3M10.5 4a2.2 2.2 0 0 1 0 4.3M12 10c1.1.5 1.8 1.5 2 3`,
)
export const Lines = icon('M3 4.5h10M3 8h10M3 11.5h6')
export const Glass = icon(`${circle(7, 7, 4.2)}M10.2 10.2l3 3`)
export const Plus = icon('M8 3.5v9M3.5 8h9')
export const CalendarIcon = icon(
  'M4.5 3.5h7a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2h-7a2 2 0 0 1-2-2v-6a2 2 0 0 1 2-2zM2.5 6.5h11M5.5 2v3M10.5 2v3',
)
export const PersonIcon = icon(`${circle(8, 5.5, 2.5)}M3 13.5c.6-2.5 2.5-3.8 5-3.8s4.400 1.300 5 3.800`)
export const Return = icon('M12.5 4v4.5h-8M7 6 4.5 8.5 7 11')
export const Gear = icon(
  `${circle(8, 8, 2)}M8 2v1.8M8 12.2V14M2 8h1.8M12.2 8H14M3.8 3.8 5 5M11 11l1.2 1.2M12.2 3.8 11 5M5 11l-1.2 1.2`,
)
export const Refresh = icon('M13 8a5 5 0 1 1-1.5-3.6M13 2.5v2.4h-2.4')
export const Clock = icon(`${circle(8, 8, 5.5)}M8 5v3l2 1.5`)
export const Repeat = icon('M3 7a4 4 0 0 1 4-3h5l-2-2M13 9a4 4 0 0 1-4 3H4l2 2')
export const Away = icon('M9.5 2.5h3v11h-3M6.5 5.5 9 8l-2.5 2.5M9 8H3')
export const Focus = icon(`${circle(8, 8, 5.5)}${circle(8, 8, 1.8)}`)
export const Office = icon('M3.5 2.5h9v11h-9zM6 5.5h1M9 5.5h1M6 8h1M9 8h1M7 13.5v-2.5h2v2.5')
export const LinkIcon = icon(
  'M7 9a2.8 2.8 0 0 0 4 0l2-2a2.8 2.8 0 0 0-4-4l-.8.8M9 7a2.8 2.8 0 0 0-4 0l-2 2a2.8 2.8 0 0 0 4 4l.8-.8',
)
export const Bell = icon('M4 11V7.5a4 4 0 0 1 8 0V11l1.2 1.5H2.8zM6.5 14h3')
export const MutedBell = icon('M2 2l12 12M6 4a4 4 0 0 1 6 3.5V10M4 6v5l-1.2 1.5H10M6.5 14h3')
export const Keys = icon(
  'M3.5 4h9a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-9a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM4.5 7h.01M7 7h.01M9.5 7h.01M12 7h.01M5 9.5h6',
)
export const Info = icon(`${circle(8, 8, 5.5)}M8 7.5V11M8 5.2v.01`)
export const Looks = icon(`${circle(8, 8, 5.5)}M8 2.5v11M8 5h4.3M8 8h5.5M8 11h4.3`)
export const ChevronRight = icon('M6 3.5 10.5 8 6 12.5')
export const Cloud = icon('M4 12a2.8 2.8 0 0 1-.5-5.5 4.5 4.5 0 0 1 8.5.5 2.5 2.5 0 0 1 0 5Z')
export const Mac = icon(
  'M3.5 3h9A1.5 1.5 0 0 1 14 4.5v5A1.5 1.5 0 0 1 12.5 11h-9A1.5 1.5 0 0 1 2 9.500v-5A1.500 1.500 0 0 1 3.500 3zM6 13.5h4M8 11v2.5',
)
export const GoogleG = icon('M13 8.2H8.3M13 8a5 5 0 1 1-1.5-3.600')
