import { useEffect } from 'react'

import type { ContextMenuItem } from '../shared/types'
import { Menu } from './kit/Menu'
import { openPopup } from './popup'

// Menus open where the pointer last was: right-clicks and clicks both land here first.
let pointer = { x: 0, y: 0 }

/** Keeps track of where the pointer last went down. The app calls this once. */
export function useMenuPointer(): void {
  useEffect(() => {
    const stopped = new AbortController()
    document.addEventListener(
      'pointerdown',
      (e) => {
        pointer = { x: e.clientX, y: e.clientY }
      },
      { capture: true, signal: stopped.signal },
    )
    return (): void => {
      stopped.abort()
    }
  }, [])
}

/** Resolves with the chosen item's ID, or null when dismissed with Escape or a click elsewhere. */
export async function showMenu(items: ContextMenuItem[]): Promise<string | null> {
  return openPopup<string>((close) => <Menu items={items} at={pointer} onClose={close} />)
}
