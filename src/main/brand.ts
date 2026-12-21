import { readFileSync } from 'node:fs'

import {
  app,
  Menu,
  nativeImage,
  nativeTheme,
  systemPreferences,
  Tray,
  type MenuItemConstructorOptions,
  type NativeImage,
} from 'electron'

import dockDark from '../../resources/brand/dock-icon-dark.png?asset'
import dockLight from '../../resources/brand/dock-icon-light.png?asset'
import trayIcon from '../../resources/brand/trayTemplate.png?asset'
import trayIcon2x from '../../resources/brand/trayTemplate@2x.png?asset'
import type { CalendarEvent } from '../shared/types'
import type { MenuBarView } from './desktop'

const dockIcons = new Map<boolean, NativeImage>()

/**
 * Whether macOS draws the Dock icon itself: in the Clear and Tinted icon styles of macOS 26 and later, from
 * the layered build/icon.icon. A picture set as the Dock icon would take its place, flat and in color.
 */
function macDrawsIcon(): boolean {
  return (
    app.isPackaged && /^(?:Clear|Tinted)/u.test(systemPreferences.getUserDefault('AppleIconAppearanceTheme', 'string'))
  )
}

/** Shows a picture as the Dock icon, or gives the Dock back the app's own icon when macOS draws it. */
function showInDock(image: NativeImage): void {
  // An empty picture gives the Dock back the icon of the app.
  app.dock?.setIcon(macDrawsIcon() ? nativeImage.createEmpty() : image)
}

/**
 * Shows MyCal's icon in the Dock until the window draws the one of the theme. The packaged app has its
 * icon from build/icon.icns already; `pnpm dev` would show Electron's icon without this.
 */
export function showDockIcon(): void {
  const dark = nativeTheme.shouldUseDarkColors
  let image = dockIcons.get(dark)
  if (!image) {
    // Read through Node, which can read from inside the packaged app's archive.
    image = nativeImage.createFromBuffer(readFileSync(dark ? dockDark : dockLight))
    dockIcons.set(dark, image)
  }
  showInDock(image)
}

/**
 * Shows a picture the window drew as the Dock icon: the icon of the theme, for a light or a dark Mac.
 * macOS has no icon per theme for an app that does not run, so this holds only while MyCal runs.
 */
export function setDockIcon(png: string): void {
  const image = nativeImage.createFromDataURL(png)
  if (!image.isEmpty()) showInDock(image)
}

/** Ends MyCal, unlike ⌘Q, which sends it to the menu bar. The app menu, the menu bar icon and the Dock offer it. */
export const quitCompletely: MenuItemConstructorOptions = {
  id: 'quit-completely',
  label: 'Quit MyCal Completely',
  click: () => {
    app.quit()
  },
}

/** The Dock icon's menu. macOS adds its own Quit below, which ends MyCal too. */
export function setDockMenu(): void {
  app.dock?.setMenu(Menu.buildFromTemplate([quitCompletely]))
}

// Kept here so the icon is not removed from the menu bar when nothing else refers to it.
let menuBarIcon: Tray | undefined
let openApp = (): void => {
  // Set with the icon.
}
/** The events of the days the menu lists, as its items; shown again when the icon comes after them. */
let eventItems: MenuItemConstructorOptions[] = []
let updateItem: MenuItemConstructorOptions | undefined
let nextEvent = ''
let menuSignature = ''
let drawnTitle: string | undefined
let drawnMenu: string | undefined

function drawMenuBarIcon(): void {
  if (!menuBarIcon) return
  if (drawnTitle !== nextEvent) {
    menuBarIcon.setTitle(nextEvent, { fontType: 'monospacedDigit' })
    drawnTitle = nextEvent
  }
  if (drawnMenu !== menuSignature) {
    menuBarIcon.setContextMenu(
      Menu.buildFromTemplate([
        ...eventItems,
        ...(eventItems.length > 0 ? [{ type: 'separator' } as const] : []),
        { label: 'Open MyCal', click: openApp },
        ...(updateItem ? [updateItem] : []),
        { type: 'separator' },
        quitCompletely,
      ]),
    )
    drawnMenu = menuSignature
  }
}

export function showUpdateInMenuBar(version: string, restart: () => void): void {
  updateItem = { label: `Restart to Update (${version})`, click: restart }
  drawnMenu = undefined
  drawMenuBarIcon()
}

/** Shows the next event by the icon, and today's events in its menu; picking one runs `open`. */
export function showInMenuBar(view: MenuBarView, open: (event: CalendarEvent) => void): void {
  nextEvent = view.title
  const sig: string[] = []
  eventItems = view.days.flatMap((day): MenuItemConstructorOptions[] => {
    if (day.heading !== undefined) sig.push(`H:${day.heading}`)
    return [
      ...(day.heading === undefined ? [] : [{ type: 'header' as const, label: day.heading }]),
      ...day.items.map(({ event, label }) => {
        sig.push(`E:${event.sourceId}/${event.id}/${event.start}/${label}`)
        return {
          label,
          click: () => {
            open(event)
          },
        }
      }),
    ]
  })
  menuSignature = sig.join('\n')
  drawMenuBarIcon()
}

/**
 * Puts MyCal in the menu bar. MyCal keeps running there when its window is closed, to send waiting
 * changes and keep the stored events fresh; the icon is how the window comes back.
 */
export function showMenuBarIcon(openWindow: () => void): void {
  const image = nativeImage.createFromBuffer(readFileSync(trayIcon))
  image.addRepresentation({ scaleFactor: 2, buffer: readFileSync(trayIcon2x) })
  // A template image is black with transparency; macOS colors it for a light or a dark menu bar.
  image.setTemplateImage(true)
  menuBarIcon = new Tray(image)
  menuBarIcon.setToolTip('MyCal')
  openApp = openWindow
  drawnTitle = undefined
  drawnMenu = undefined
  drawMenuBarIcon()
}
