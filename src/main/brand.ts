import { readFileSync } from 'node:fs'

import { app, nativeImage, nativeTheme } from 'electron'

import dockDark from '../../resources/brand/dock-icon-dark.png?asset'
import dockLight from '../../resources/brand/dock-icon-light.png?asset'

function setDockIcon(): void {
  // Read through Node, which can read from inside the packaged app's archive.
  const file = readFileSync(nativeTheme.shouldUseDarkColors ? dockDark : dockLight)
  app.dock?.setIcon(nativeImage.createFromBuffer(file))
}

/**
 * Shows MyCal's icon in the Dock, light or dark with the appearance. The packaged app has its icon from
 * build/icon.icns, which cannot change while it runs; `pnpm dev` would show Electron's icon without this.
 */
export function showDockIcon(): void {
  setDockIcon()
  nativeTheme.on('updated', setDockIcon)
}
