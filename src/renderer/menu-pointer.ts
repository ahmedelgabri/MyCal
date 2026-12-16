import { Effect } from 'effect'

import { listen, useScoped } from './dom-effects'

// Menus open where the pointer last was: right-clicks and clicks both land here first.
let pointer = { x: 0, y: 0 }

/** Last pointer position recorded by `useMenuPointer`. */
export const menuPointer = (): { x: number; y: number } => pointer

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
