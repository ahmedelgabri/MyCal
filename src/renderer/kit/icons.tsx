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
