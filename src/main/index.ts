import path from 'node:path'

import { app, BrowserWindow, nativeTheme, screen, shell } from 'electron'

import { registerIpc } from './ipc'
import { fitToDisplays, loadWindowState, trackWindowState } from './window-state'

const SAFE_PROTOCOLS = new Set(['https:', 'http:', 'mailto:'])

function isSafeExternalUrl(url: string): boolean {
  return URL.canParse(url) && SAFE_PROTOCOLS.has(new URL(url).protocol)
}

async function createWindow(): Promise<void> {
  const stateFile = path.join(app.getPath('userData'), 'window-state.json')
  const saved = await loadWindowState(stateFile)
  const bounds = saved
    ? fitToDisplays(
        saved.bounds,
        screen.getAllDisplays().map((d) => d.workArea),
      )
    : { width: 1280, height: 820 }

  const win = new BrowserWindow({
    ...bounds,
    minWidth: 800,
    minHeight: 500,
    // Traffic lights sit inside the sidebar, as in Notion Calendar.
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 18, y: 18 },
    // Matches the page background so there is no white flash in dark mode.
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#191919' : '#ffffff',
    webPreferences: {
      preload: path.join(import.meta.dirname, '../preload/index.cjs'),
      sandbox: true,
      contextIsolation: true,
    },
  })

  // Event details come from other people's invitations, so their links are untrusted.
  // Only web and mail links leave the app, and only through the default browser or mail app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isSafeExternalUrl(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  // A plain link click would otherwise replace the app's own page.
  win.webContents.on('will-navigate', (event, url) => {
    event.preventDefault()
    if (isSafeExternalUrl(url)) void shell.openExternal(url)
  })

  if (saved?.maximized) win.maximize()
  trackWindowState(win, stateFile)

  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (devUrl) {
    void win.loadURL(devUrl)
  } else {
    void win.loadFile(path.join(import.meta.dirname, '../renderer/index.html'))
  }
}

void app.whenReady().then(async () => {
  registerIpc()
  await createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) void createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
