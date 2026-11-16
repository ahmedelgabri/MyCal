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

/** A small palette beside the anchor. Resolves with the picked color, or null when dismissed. */
export async function openColorPicker(anchor: DOMRect, current: string): Promise<string | null> {
  const panel = document.createElement('div')
  panel.className = 'color-picker'
  panel.setAttribute('role', 'listbox')
  document.body.append(panel)

  return new Promise((resolve) => {
    const done = (color: string | null): void => {
      document.removeEventListener('mousedown', outside)
      document.removeEventListener('keydown', escape)
      panel.remove()
      resolve(color)
    }
    const outside = (e: MouseEvent): void => {
      if (!panel.contains(e.target as Node)) done(null)
    }
    const escape = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') done(null)
    }

    panel.append(
      ...CALENDAR_COLORS.map((color) => {
        const swatch = document.createElement('button')
        swatch.type = 'button'
        swatch.className = 'color-swatch'
        swatch.style.background = color
        swatch.setAttribute('role', 'option')
        swatch.setAttribute('aria-label', color)
        swatch.setAttribute('aria-selected', String(color.toLowerCase() === current.toLowerCase()))
        swatch.addEventListener('click', () => done(color))
        return swatch
      }),
    )
    panel.style.left = `${Math.min(anchor.right + 6, window.innerWidth - 180)}px`
    panel.style.top = `${Math.min(anchor.top - 4, window.innerHeight - 110)}px`
    // Listen after this click finishes, or it would close the picker at once.
    setTimeout(() => {
      document.addEventListener('mousedown', outside)
      document.addEventListener('keydown', escape)
    })
  })
}
