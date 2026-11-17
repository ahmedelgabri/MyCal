import type { JSX } from 'react'

import { AnchoredPopover } from './AnchoredPopover'
import { openPopup } from './popup'

/** Google Calendar's calendar colors, so a color picked here looks familiar there too. */
export const CALENDAR_COLORS = [
  '#d50000',
  '#e67c73',
  '#f4511e',
  '#f6bf26',
  '#33b679',
  '#0b8043',
  '#039be5',
  '#3f51b5',
  '#7986cb',
  '#8e24aa',
  '#795548',
  '#616161',
]

function ColorPicker({
  anchor,
  current,
  close,
}: {
  anchor: DOMRect
  current: string
  close: (color: string | null) => void
}): JSX.Element {
  return (
    <AnchoredPopover
      anchor={anchor}
      side="bottom"
      align="end"
      label="Calendar color"
      className="w-auto"
      onClose={() => {
        close(null)
      }}
    >
      {/* main.tsx keeps a peeking sidebar open while the pointer is in here. */}
      <div className="grid grid-cols-6 gap-1.5" role="listbox" aria-label="Colors" data-color-picker>
        {CALENDAR_COLORS.map((color) => (
          <button
            key={color}
            type="button"
            className="size-5.5 rounded-full outline-offset-2 aria-selected:outline-2 aria-selected:outline-foreground"
            style={{ background: color }}
            role="option"
            aria-label={color}
            aria-selected={color.toLowerCase() === current.toLowerCase()}
            onClick={() => {
              close(color)
            }}
          />
        ))}
      </div>
    </AnchoredPopover>
  )
}

/** A small palette beside the anchor. Resolves with the picked color, or null when dismissed. */
export async function openColorPicker(anchor: DOMRect, current: string): Promise<string | null> {
  return openPopup<string>((close) => <ColorPicker anchor={anchor} current={current} close={close} />)
}
