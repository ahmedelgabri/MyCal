import { Effect } from 'effect'

import type { ContextMenuItem } from '../shared/types'
import { listen, useScoped } from './dom-effects'
import { Menu } from './kit/Menu'
import { openPopup } from './popup'

// Menus open where the pointer last was: right-clicks and clicks both land here first.
let pointer = { x: 0, y: 0 }

/** Keeps track of where the pointer last went down. The app calls this once. */
export function useMenuPointer(): void {
  useScoped(
    () =>
      listen(
        document,
        'pointerdown',
        (e) =>
          Effect.sync(() => {
            pointer = { x: e.clientX, y: e.clientY }
          }),
        { capture: true },
      ),
    [],
  )
}

/** Ends with the chosen item's ID, or null when dismissed with Escape or a click elsewhere. */
export const showMenu = (items: ContextMenuItem[]): Effect.Effect<string | null> =>
  items.length === 0
    ? Effect.succeed(null)
    : openPopup<string>((close) => <Menu items={items} at={pointer} onClose={close} />)
