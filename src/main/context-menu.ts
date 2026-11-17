import { BrowserWindow, Menu, type MenuItemConstructorOptions } from 'electron'

import type { ContextMenuItem } from '../shared/types'

/**
 * End-to-end tests cannot click native menus. In test mode the menu is not shown; its items wait here
 * until the test picks one with `choose`, through Playwright's access to the main process.
 */
export interface PendingTestMenu {
  items: ContextMenuItem[]
  choose: (id: string | null) => void
}

declare global {
  var e2eContextMenu: PendingTestMenu | undefined
}

function template(items: ContextMenuItem[], pick: (id: string) => void): MenuItemConstructorOptions[] {
  return items.map((item) =>
    'separator' in item
      ? { type: 'separator' }
      : {
          label: item.label,
          enabled: item.enabled ?? true,
          ...(item.submenu ? { submenu: template(item.submenu, pick) } : { click: () => pick(item.id) }),
        },
  )
}

export async function showContextMenu(
  window: BrowserWindow | null,
  items: ContextMenuItem[],
  testMode: boolean,
): Promise<string | null> {
  const { promise, resolve } = Promise.withResolvers<string | null>()
  if (testMode) {
    globalThis.e2eContextMenu = {
      items,
      choose: (id): void => {
        globalThis.e2eContextMenu = undefined
        resolve(id)
      },
    }
    return promise
  }

  const menu = Menu.buildFromTemplate(
    template(items, (id) => {
      resolve(id)
    }),
  )
  menu.popup({
    ...(window ? { window } : {}),
    // The close callback may come before or after the click handler; a click always wins, since a promise
    // keeps its first value.
    callback: () => {
      setTimeout(() => {
        resolve(null)
      }, 100)
    },
  })
  return promise
}
