import os from 'node:os'
import path from 'node:path'

import { Effect } from 'effect'
import { app, BrowserWindow, nativeTheme, screen, shell } from 'electron'

import { showDockIcon, showMenuBarIcon } from './brand'
import { openedLink } from './event-links'
import { openedFile } from './import-files'
import { registerIpc } from './ipc'
import { installMenu } from './menu'
import { blockRemoteFetch, readTestMode } from './test-mode'
import { fitToDisplays, loadWindowState, trackWindowState } from './window-state'

const SAFE_PROTOCOLS = new Set(['https:', 'http:', 'mailto:'])

// oxlint-disable-next-line node/no-process-env -- end-to-end tests turn test mode on only through the environment.
const testMode = readTestMode(process.env, { packaged: app.isPackaged, tmpdir: os.tmpdir() })
if (testMode) {
  app.setPath('userData', testMode.userData)
  blockRemoteFetch()
  // A test window behind other windows would otherwise stop laying out, and results would depend on the screen.
  app.commandLine.appendSwitch('disable-backgrounding-occluded-windows')
}

/** Links leave the app through the default browser, except in tests, where nothing may open outside. */
async function openExternal(url: string): Promise<void> {
  if (testMode === null) await shell.openExternal(url)
}

function isSafeExternalUrl(url: string): boolean {
  return URL.canParse(url) && SAFE_PROTOCOLS.has(new URL(url).protocol)
}

async function createWindow(): Promise<void> {
  const stateFile = path.join(app.getPath('userData'), 'window-state.json')
  const saved = await Effect.runPromise(loadWindowState(stateFile))
  const bounds = saved
    ? fitToDisplays(
        saved.bounds,
        screen.getAllDisplays().map((d) => d.workArea),
      )
    : { width: 1280, height: 820 }

  const win = new BrowserWindow({
    ...bounds,
    minWidth: 480,
    minHeight: 500,
    // End-to-end tests drive the window without showing it, so a test run doesn't take over the screen.
    show: testMode === null,
    // Traffic lights sit inside the sidebar, as in Notion Calendar.
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 18, y: 18 },
    // Matches the page background so there is no white flash in dark mode.
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#191919' : '#ffffff',
    webPreferences: {
      preload: path.join(import.meta.dirname, '../preload/index.cjs'),
      sandbox: true,
      contextIsolation: true,
      backgroundThrottling: testMode === null,
    },
  })

  // Event details come from other people's invitations, so their links are untrusted.
  // Only web and mail links leave the app, and only through the default browser or mail app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isSafeExternalUrl(url)) void openExternal(url)
    return { action: 'deny' }
  })
  // A plain link click would otherwise replace the app's own page.
  win.webContents.on('will-navigate', (event, url) => {
    event.preventDefault()
    if (isSafeExternalUrl(url)) void openExternal(url)
  })

  // MyCal always opens maximized; the remembered bounds are where the window goes when un-maximized.
  if (testMode === null) win.maximize()
  trackWindowState(win, stateFile)

  // oxlint-disable-next-line node/no-process-env -- electron-vite passes its dev server URL only this way.
  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (devUrl !== undefined && devUrl !== '') {
    void win.loadURL(devUrl)
  } else {
    void win.loadFile(path.join(import.meta.dirname, '../renderer/index.html'))
  }
}

// The window is made after its saved size is read. A second ask in that moment waits for the same window.
let creating: Promise<void> | undefined
async function newWindow(): Promise<void> {
  creating ??= createWindow().finally(() => {
    creating = undefined
  })
  return creating
}

/** Brings the window to the front, or opens it again after it was closed. */
function openWindow(): void {
  const [win] = BrowserWindow.getAllWindows()
  if (!win) {
    void newWindow()
    return
  }
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
}

// macOS can hand over a file or a link before MyCal is ready, so this listens from the first line on.
app.on('open-file', (event, file) => {
  event.preventDefault()
  openedFile.give(file)
})
app.on('open-url', (event, url) => {
  event.preventDefault()
  openedLink.give(url)
})

async function start(): Promise<void> {
  await app.whenReady()
  await registerIpc(testMode, openWindow)
  installMenu()
  // "About MyCal" shows MyCal's version; under `pnpm dev` it would show Electron's.
  app.setAboutPanelOptions({ applicationName: 'MyCal', applicationVersion: app.getVersion() })
  // A test run must not change the Dock or the menu bar.
  if (testMode === null) {
    showDockIcon()
    showMenuBarIcon(openWindow)
  }
  // Opened by macOS at login, MyCal starts in the menu bar only.
  const atLogin = testMode === null && app.getLoginItemSettings().wasOpenedAtLogin
  if (!atLogin) await newWindow()
  app.on('activate', openWindow)
}

// oxlint-disable-next-line unicorn/prefer-top-level-await -- Electron fires `ready` only after the entry module finishes evaluating, so awaiting it at the top level hangs.
void start()

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
