import type { JSX } from 'preact'
import { useCallback, useRef } from 'preact/hooks'

import { openPopup, useDismiss, usePlacement } from './popup'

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
  const panel = useRef<HTMLDivElement>(null)
  usePlacement(panel, anchor.right + 6, anchor.top - 4)
  const inside = useCallback((target: Node) => panel.current?.contains(target) === true, [])
  const dismiss = useCallback(() => {
    close(null)
  }, [close])
  useDismiss(inside, dismiss)
  return (
    <div class="color-picker" role="listbox" ref={panel}>
      {CALENDAR_COLORS.map((color) => (
        <button
          key={color}
          type="button"
          class="color-swatch"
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
  )
}

/** A small palette beside the anchor. Resolves with the picked color, or null when dismissed. */
export async function openColorPicker(anchor: DOMRect, current: string): Promise<string | null> {
  return openPopup<string>((close) => <ColorPicker anchor={anchor} current={current} close={close} />)
}
