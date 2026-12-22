import { createRequire, enableCompileCache } from 'node:module'
import os from 'node:os'
import path from 'node:path'

import { Deferred, Effect, Fiber, Layer, Ref } from 'effect'
import { app, BrowserWindow, dialog, ipcMain, nativeTheme, screen, session } from 'electron'

import { serviceLock } from '../cli/service-lock'
import type { Request } from '../shared/api'
import { channels, isRequest } from '../shared/channels'
import { setDockMenu, showDockIcon, showMenuBarIcon } from './brand'
import { createProblemLog } from './debug-info'
import { openExternal as openOutside } from './desktop'
import { openedLink } from './event-links'
import { openedFile } from './import-files'
import { installMenu, menuBar } from './menu'
import { logProblems, Problems } from './problem-logger'
import { blockRemoteFetch, readTestMode } from './test-mode'
import { initialWindowState, loadWindowState, trackWindowState, type WindowState } from './window-state'

const SAFE_PROTOCOLS = new Set(['https:', 'http:', 'mailto:'])

// Keep V8 heaps compact in a long-lived desktop app instead of trading tens of MB for peak throughput.
app.commandLine.appendSwitch('js-flags', '--optimize-for-size')

// oxlint-disable-next-line node/no-process-env -- end-to-end tests turn test mode on only through the environment.
const testMode = readTestMode(process.env, { packaged: app.isPackaged, tmpdir: os.tmpdir() })
if (testMode) {
  app.setPath('userData', testMode.userData)
  blockRemoteFetch()
  // A test window behind other windows would otherwise stop laying out, and results would depend on the screen.
  app.commandLine.appendSwitch('disable-backgrounding-occluded-windows')
}
const preparing = app.isPackaged && process.argv.includes('--prepare-next')
if (preparing) {
  // Redirect Chromium storage synchronously, before Electron emits ready.
  createRequire(import.meta.url)(path.join(app.getAppPath(), 'scripts/transfer-profile.mjs'))
}
const primary = !preparing && (testMode !== null || app.requestSingleInstanceLock())
if (!primary && !preparing) app.quit()
const bin = app.isPackaged ? path.join(process.resourcesPath, 'bin') : path.join(app.getAppPath(), 'resources', 'bin')
const isolated = import.meta.env.MAIN_VITE_RELEASE !== 'true' && app.commandLine.hasSwitch('user-data-dir')
const refusal = primary ? serviceLock(bin, false, isolated ? app.getPath('userData') : testMode?.userData) : ''
if (refusal) {
  if (testMode || process.argv.includes('--background') || app.getLoginItemSettings().wasOpenedAtLogin)
    process.stderr.write(refusal + '\n')
  else dialog.showErrorBox('Cannot open MyCal', refusal)
  app.exit(1)
}

// Cache compiled V8 bytecode across launches so repeat starts skip re-parsing main and IPC chunks.
if (primary && !refusal) {
  enableCompileCache(path.join(app.getPath('userData'), 'v8-compile-cache'))
}

// One log for the main process: what this file runs before the app's runtime is there, and after it ended
// at quit, goes to problems.log too.
const problems = createProblemLog(path.join(app.getPath('userData'), 'problems.log'))
const logged = Layer.provide(logProblems, Layer.succeed(Problems, problems))
/** Runs an effect of this file. What it logs goes to problems.log. */
const run = async <A, E>(effect: Effect.Effect<A, E>): Promise<A> =>
  Effect.runPromise(effect.pipe(Effect.provide(logged)))

/** Links leave the app through the default browser, except in tests, where nothing may open outside. */
function openExternal(url: string): void {
  if (testMode === null) void run(openOutside(url).pipe(Effect.ignore({ log: 'Warn', message: 'Not opened: a link' })))
}

function isSafeExternalUrl(url: string): boolean {
  return URL.canParse(url) && SAFE_PROTOCOLS.has(new URL(url).protocol)
}

const stateFile = path.join(app.getPath('userData'), 'window-state.json')

const createWindow = (prefetched?: WindowState): Effect.Effect<void> =>
  Effect.gen(function* () {
    const saved = prefetched ?? (yield* loadWindowState(stateFile))
    const { bounds, maximized } = initialWindowState(
      saved,
      screen.getAllDisplays().map((d) => d.workArea),
    )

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
      if (isSafeExternalUrl(url)) openExternal(url)
      return { action: 'deny' }
    })
    // A plain link click would otherwise replace the app's own page.
    win.webContents.on('will-navigate', (event, url) => {
      event.preventDefault()
      if (isSafeExternalUrl(url)) openExternal(url)
    })

    if (testMode === null && maximized) win.maximize()
    yield* trackWindowState(win, stateFile)

    // oxlint-disable-next-line node/no-process-env -- electron-vite passes its dev server URL only this way.
    const devUrl = app.isPackaged ? undefined : process.env['ELECTRON_RENDERER_URL']
    if (devUrl !== undefined && devUrl !== '') {
      void win.loadURL(devUrl)
    } else {
      void win.loadFile(path.join(import.meta.dirname, '../renderer/index.html'))
    }
  }).pipe(Effect.withSpan('main.createWindow'))

// The window is made after its saved size is read. A second ask in that moment waits for the same window.
// Checks `pollUnsafe()` instead of clearing in `ensuring` so a prefetched window that finishes synchronously
// inside `runFork` never leaves `creating` pinned to the ended fiber.
let creating: Fiber.Fiber<void> | undefined
const openNewWindow = (prefetched?: WindowState): Effect.Effect<void> =>
  Effect.suspend(() => {
    if (creating === undefined || creating.pollUnsafe() !== undefined) {
      creating = Effect.runFork(createWindow(prefetched).pipe(Effect.provide(logged)))
    }
    return Fiber.join(creating)
  })
const newWindow = openNewWindow()

/** Brings the window to the front, or opens it again after it was closed. */
function openWindow(): void {
  // Back from the menu bar after ⌘Q, MyCal is in the Dock again.
  if (app.dock?.isVisible() === false)
    void run(
      Effect.tryPromise(async () => app.dock?.show()).pipe(
        Effect.ignore({ log: 'Warn', message: 'Not shown: the Dock icon' }),
      ),
    )
  const [win] = BrowserWindow.getAllWindows()
  if (!win) {
    // Refresh the default Dock icon in case macOS switched light/dark while MyCal sat in the menu bar.
    if (testMode === null) showDockIcon()
    void run(newWindow)
    return
  }
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
}

// ⌘Q closes the window and takes MyCal out of the Dock; it keeps running in the menu bar, whose menu quits it.
menuBar.goTo = () => {
  for (const win of BrowserWindow.getAllWindows()) win.close()
  // A test run must not change the Dock.
  if (testMode === null) app.dock?.hide()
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

type IpcDispatcher = (name: Request, args: unknown[]) => Promise<unknown>

const start = Effect.gen(function* () {
  if (!primary || refusal) return
  // Load saved window bounds and the IPC/services chunk while Chromium initializes so main entry stays tiny.
  const savedState = yield* Effect.forkChild(loadWindowState(stateFile))
  const ipcModule = yield* Effect.forkChild(Effect.tryPromise(async () => import('./ipc')).pipe(Effect.orDie))
  // oxlint-disable-next-line mycal/no-effect-promise -- `whenReady` does not reject.
  yield* Effect.promise(async () => app.whenReady())
  // MyCal uses native macOS modules for location and contacts; the renderer never needs browser permissions.
  session.defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) => {
    callback(false)
  })
  session.defaultSession.setPermissionCheckHandler(() => false)
  app.on('second-instance', openWindow)

  // Register lightweight IPC forwarding stubs right away so the window can open without waiting for `import('./ipc')`.
  const attached = Ref.makeUnsafe<IpcDispatcher | null>(null)
  const dispatcher = Deferred.makeUnsafe<IpcDispatcher>()
  const forward =
    (name: Request) =>
    async (_event: Electron.IpcMainInvokeEvent, ...args: unknown[]): Promise<unknown> => {
      const current = Ref.getUnsafe(attached)
      if (current !== null) return current(name, args)
      return run(
        Deferred.await(dispatcher).pipe(
          Effect.flatMap((dispatch) => Effect.tryPromise(async () => dispatch(name, args)).pipe(Effect.orDie)),
        ),
      )
    }
  for (const [name, channel] of Object.entries(channels)) {
    if (isRequest(name)) ipcMain.handle(channel, forward(name))
  }

  // Opened by macOS at login, or by the `mycal` command, MyCal starts in the menu bar only.
  const atLogin = testMode === null && app.getLoginItemSettings().wasOpenedAtLogin
  const initialWindow =
    !atLogin && !process.argv.includes('--background')
      ? yield* Effect.forkChild(Fiber.join(savedState).pipe(Effect.flatMap((saved) => openNewWindow(saved))))
      : undefined

  // Attach the real IPC dispatcher and boot SQLite/services concurrently with renderer HTML/JS boot.
  const services = yield* Effect.forkChild(
    Fiber.join(ipcModule).pipe(
      Effect.flatMap(({ prepareIpc }) =>
        Effect.gen(function* () {
          const prepared = prepareIpc(testMode, openWindow, problems)
          yield* Ref.set(attached, prepared.dispatch)
          yield* Deferred.succeed(dispatcher, prepared.dispatch)
          return yield* prepared.start
        }),
      ),
    ),
  )

  if (initialWindow) yield* Fiber.join(initialWindow)
  installMenu()
  // "About MyCal" shows MyCal's version; under `pnpm dev` it would show Electron's.
  app.setAboutPanelOptions({ applicationName: 'MyCal', applicationVersion: app.getVersion() })
  // A test run must not change the Dock or the menu bar.
  if (testMode === null) {
    showDockIcon()
    setDockMenu()
    showMenuBarIcon(openWindow)
  }
  app.on('activate', openWindow)
  yield* Fiber.join(services)
}).pipe(Effect.withSpan('main.start'))

// Not awaited: Electron fires `ready` only after the entry module finishes evaluating.
void run(start)

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
