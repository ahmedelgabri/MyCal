import { Effect } from 'effect'

import type { ContextMenuItem } from '../shared/types'
import { menuPointer } from './menu-pointer'
import { openPopup } from './popup'

/** Ends with the chosen item's ID, or null when dismissed with Escape or a click elsewhere. */
export const showMenu = (items: ContextMenuItem[]): Effect.Effect<string | null> =>
  items.length === 0
    ? Effect.succeed(null)
    : Effect.tryPromise(async () => import('./kit/Menu')).pipe(
        Effect.orDie,
        Effect.flatMap(({ Menu }) =>
          openPopup<string>((close) => <Menu items={items} at={menuPointer()} onClose={close} />),
        ),
      )
