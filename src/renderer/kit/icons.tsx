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
