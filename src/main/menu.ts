import { app, BrowserWindow, Menu, type MenuItemConstructorOptions } from 'electron'

import { channels } from '../shared/channels'
import { quitCompletely } from './brand'

function send(channel: string, ...args: unknown[]): void {
  const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
  win?.webContents.send(channel, ...args)
}

/** What the Help menu does. The main process sets these once it can answer them. */
export const help = {
  copyDebugInfo: (): void => {
    // Set in ipc.ts.
  },
  reportProblem: (): void => {
    // Set in ipc.ts.
  },
}

/** What ⌘Q does. index.ts sets it: MyCal leaves the screen and keeps running in the menu bar. */
export const menuBar = {
  goTo: (): void => {
    // Set in index.ts.
  },
}

/** Default keys for the menu items the user can reassign in Settings, by item ID. */
const DEFAULT_KEYS: Record<string, string> = {
  settings: 'Cmd+,',
  'command-menu': 'Cmd+K',
  'toggle-sidebar': 'Cmd+\\',
  refresh: 'Cmd+R',
  'zoom-in': 'Cmd+Plus',
  'zoom-out': 'Cmd+-',
  'zoom-reset': 'Cmd+0',
}

/**
 * macOS's standard menus plus MyCal's: Settings…, Toggle Sidebar and zoom, which changes the time grid's hour
 * height instead of zooming the whole page. `keys` holds the user's keys by item ID; an empty key means none.
 */
export function installMenu(keys: Record<string, string> = {}): void {
  const key = (id: string): string | undefined => {
    const chosen = keys[id] ?? DEFAULT_KEYS[id]
    return chosen === '' ? undefined : chosen
  }
  const item = (id: string, label: string, click: () => void): MenuItemConstructorOptions => ({
    id,
    label,
    accelerator: key(id),
    click,
  })
  const zoomItems: MenuItemConstructorOptions[] = [
    item('zoom-in', 'Zoom In', () => send(channels.onZoom, 1)),
    // ⌘= is the same key as ⌘+ without Shift, so it zooms in too while the default is kept.
    ...(key('zoom-in') === DEFAULT_KEYS['zoom-in']
      ? [
          {
            label: 'Zoom In',
            accelerator: 'Cmd+=',
            visible: false,
            acceleratorWorksWhenHidden: true,
            click: () => send(channels.onZoom, 1),
          },
        ]
      : []),
    item('zoom-out', 'Zoom Out', () => send(channels.onZoom, -1)),
    item('zoom-reset', 'Actual Size', () => send(channels.onZoom, 0)),
  ]
  const template: MenuItemConstructorOptions[] = [
    {
      role: 'appMenu',
      submenu: [
        { role: 'about' },
        item('check-for-updates', 'Check for Updates…', () => send(channels.onCheckForUpdates)),
        { type: 'separator' },
        item('settings', 'Settings…', () => send(channels.onOpenSettings)),
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        {
          id: 'to-menu-bar',
          label: 'Close to Menu Bar',
          accelerator: 'Cmd+Q',
          click: () => {
            menuBar.goTo()
          },
        },
        quitCompletely,
      ],
    },
    {
      label: 'File',
      submenu: [item('import', 'Import…', () => send(channels.onImport))],
    },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        item('command-menu', 'Command Menu…', () => send(channels.onOpenCommandMenu)),
        { type: 'separator' },
        item('toggle-sidebar', 'Toggle Sidebar', () => send(channels.onToggleSidebar)),
        item('refresh', 'Refresh', () => send(channels.onRefresh)),
        { type: 'separator' },
        ...zoomItems,
        { type: 'separator' },
        { role: 'togglefullscreen' },
        ...(app.isPackaged
          ? []
          : ([
              { type: 'separator' },
              // ⌘R is Refresh.
              { role: 'reload', accelerator: 'Cmd+Shift+R' },
              { role: 'toggleDevTools' },
            ] as const)),
      ],
    },
    { role: 'windowMenu' },
    {
      role: 'help',
      submenu: [
        {
          id: 'copy-debug-info',
          label: 'Copy Debug Info',
          click: () => {
            help.copyDebugInfo()
          },
        },
        {
          id: 'report-problem',
          label: 'Report a Problem…',
          click: () => {
            help.reportProblem()
          },
        },
      ],
    },
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}
