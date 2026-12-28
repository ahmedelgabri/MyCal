import { randomUUID } from 'node:crypto'
import path from 'node:path'

import {
  Cause,
  Clock,
  Context,
  Deferred,
  Effect,
  Exit,
  Fiber,
  FiberSet,
  ManagedRuntime,
  Schema,
  Scope,
  Semaphore,
} from 'effect'
import {
  app,
  autoUpdater,
  BrowserWindow,
  dialog,
  ipcMain,
  nativeTheme,
  powerMonitor,
  systemPreferences,
  type OpenDialogOptions,
} from 'electron'

import { REQUEST_ARGS, type Answer, type BlockOrigin, type CalendarApi, type Request } from '../shared/api'
import { channels } from '../shared/channels'
import type { CommandCalendar } from '../shared/commands'
import { type BlockFailed, DesktopFailed, InvalidInput, NotSupported, sendable, StoreFailed } from '../shared/errors'
import { eventSearch } from '../shared/event-search'
import { matchingPeople } from '../shared/search'
import { canMoveBetween, isFeedSource, isICloudSource, isMacSource } from '../shared/sources'
import { counted } from '../shared/text'
import type {
  BlockMode,
  Contact,
  CurrentRepeat,
  EditScope,
  EventChange,
  EventFields,
  EventKey,
  EventIntent,
  EventsResult,
  GoogleClient,
  ImportResult,
  ImportedEvent,
  InviteReply,
  NotificationPrefs,
  MenuBarPrefs,
  PlaceSuggestion,
  Provider,
  SyncStatus,
  WorkingLocationChange,
} from '../shared/types'
import { MAX_SUGGESTIONS } from './accounts/service'
import type { SourceFailure } from './block-service'
import { sameKey } from './blocks'
import { setDockIcon, showUpdateInMenuBar } from './brand'
import { makeCommandLine } from './command-line'
import { serveCommands, type CommandServer } from './command-server'
import { debugReport, type ProblemLog } from './debug-info'
import { isOldLink } from './engine/migrate'
import { hashOf } from './engine/tag'
import { openedLink } from './event-links'
import { importOf, openedFile, readImportFile, takeOpenedFile } from './import-files'
import { mainLayer, nativeMac } from './layers'
import { occurrenceId, type HelperError } from './macos/eventkit'
import { help, installMenu } from './menu'
import { unidentified, withPendingWrites, type PendingWrite } from './pending-writes'
import { strong } from './providers/icloud/ids'
import {
  Accounts,
  AlertTimers,
  HeldEvents,
  MenuBar,
  asShown,
  BlockLinks,
  Blocks,
  DesktopActions,
  Engine,
  EventDb,
  every,
  Feeds,
  GoogleClientFile,
  MacHelper,
  reported,
  SignIn,
  Signals,
  Writers,
  Writes,
} from './services'
import { errorMessage } from './settle'
import { makeSyncTurns } from './sync-turns'
import type { TestMode } from './test-mode'
import { makeAutomaticUpdates, makeUpdates, UPDATE_FEED } from './updates'

const COMMIT = import.meta.env.MAIN_VITE_COMMIT
const NEW_ISSUE_URL = 'https://github.com/ahmedelgabri/MyCal/issues/new/choose'
const MAC_LOCATION_SETTINGS = 'x-apple.systempreferences:com.apple.preference.security?Privacy_LocationServices'
/** How many matching contacts Google is asked about for a person's calendar: as many as one free/busy request takes. */
const PEOPLE_ASKED = 50
/** How many letters Location needs before MyCal asks Apple Maps. */
const MAP_SEARCH_FROM = 3
const DAY_MS = 24 * 60 * 60 * 1000
/** The name under which the event store keeps how often feeds are fetched. */
const FEED_MINUTES = 'feed-refresh-minutes'
const DEFAULT_FEED_MINUTES = 15
const MAC_NOTIFICATION_SETTINGS = 'x-apple.systempreferences:com.apple.Notifications-Settings.extension'
const MAC_PRIVACY_SETTINGS = 'x-apple.systempreferences:com.apple.preference.security?Privacy_Calendars'

const FILL_CHECK_MS = 30 * 60 * 1000
/** How often MyCal asks the accounts what changed. */
const SYNC_MS = 60_000
/** A window that gets the focus asks at once, unless MyCal asked with the window in front less than this ago. */
const FOCUS_SYNC_FLOOR_MS = 30_000
/** Tests change the fake Google server and expect MyCal to follow within the time a test waits. */
const TEST_SYNC_MS = 1000
const CONTACTS_CHECK_MS = 60 * 60 * 1000
const RETRY_WRITES_MS = 30_000

/** Tells every window something it did not ask for. */
function send(channel: string, ...args: unknown[]): void {
  for (const win of BrowserWindow.getAllWindows()) win.webContents.send(channel, ...args)
}

/** Shows the user lines no request of theirs is waiting for, such as a change an account refused. */
function notice(lines: string[]): void {
  if (lines.length > 0) send(channels.onNotice, lines.join('\n'))
}

const QUIT_WAIT_MS = 5000
/** Ending the runtime closes the helper's watcher and the event store; it should take a moment at most. */
const DISPOSE_WAIT_MS = 2000

/** Asks the window to send what it holds back, and answers when it did. */
const sentBy = (win: Electron.BrowserWindow): Effect.Effect<null> =>
  Effect.suspend(() => {
    if (win.isDestroyed() || win.webContents.isLoading()) return Effect.succeed(null)
    return Effect.callback<null>((resume) => {
      const cleanup = (): void => {
        ipcMain.removeListener(channels.onQuit, answered)
        if (!win.isDestroyed()) {
          win.removeListener('closed', answered)
          win.webContents.removeListener('render-process-gone', answered)
        }
      }
      const answered = (): void => {
        cleanup()
        resume(Effect.succeed(null))
      }
      ipcMain.once(channels.onQuit, answered)
      win.once('closed', answered)
      win.webContents.once('render-process-gone', answered)
      win.webContents.send(channels.onQuit)
      return Effect.sync(cleanup)
    })
  })

/** MyCal has one window at most; with none, nothing waits there. */
const windowSent = Effect.suspend(() => {
  const [win] = BrowserWindow.getAllWindows()
  return win ? sentBy(win) : Effect.void
})

const canWaitForICloud = (fields: EventFields): boolean =>
  (fields.guests?.length ?? 0) === 0 && fields.notifyGuests !== true && !fields.repeat && !fields.special

/** Requests carrying secrets replace schema failure messages so credentials never appear in errors or logs. */
const REDACTED_INPUT_ERRORS: Partial<Record<Request, string>> = {
  connectICloud: 'Invalid iCloud sign-in details.',
  saveGoogleClient: 'Invalid Google client details.',
}

/**
 * Registers every IPC channel upfront so the window can open immediately, and returns the effect that
 * builds the services, wires the handlers, opens the command socket and starts the periodic timers.
 * Any IPC request arriving before the services finish starting waits on `ready`.
 */
export function prepareIpc(
  testMode: TestMode | null,
  openWindow: () => void,
  problems: ProblemLog,
): { dispatch: (name: Request, args: unknown[]) => Promise<Answer<unknown>>; start: Effect.Effect<void, StoreFailed> } {
  const runtime = ManagedRuntime.make(mainLayer(testMode, problems))
  const ready = Deferred.makeUnsafe<true, StoreFailed>()
  let isReady = false
  const handlers = new Map<Request, (args: unknown[]) => Effect.Effect<Answer<unknown>>>()

  /**
   * Answers a request from the window. Its arguments are checked first: ones that do not fit are a bug in
   * the window, a defect that goes to problems.log. Decoders compile on first use to keep startup fast.
   */
  const handle = <K extends Request, A, E>(
    name: K,
    answer: (...args: Parameters<CalendarApi[K]>) => Effect.Effect<A, E>,
  ): void => {
    let checked: ((input: unknown) => Effect.Effect<Parameters<CalendarApi[K]>, Schema.SchemaError>) | undefined
    const redactedError = REDACTED_INPUT_ERRORS[name]
    handlers.set(name, (args) => {
      checked ??= Schema.decodeUnknownEffect(REQUEST_ARGS[name])
      return checked(args).pipe(
        (decoded) =>
          redactedError === undefined
            ? decoded.pipe(Effect.orDie)
            : decoded.pipe(Effect.mapError(() => new InvalidInput({ message: redactedError }))),
        Effect.flatMap((given) => answer(...given).pipe(Effect.withSpan(`ipc.${name}`))),
        // A file MyCal cannot read or write is for the problem report, as it was when it threw.
        Effect.tapError((error) =>
          error instanceof StoreFailed ? Effect.logWarning(`Store: ${error.message}`) : Effect.void,
        ),
        Effect.map((value): Answer<A> => ({ ok: true, value })),
        // A defect still rejects, and goes to problems.log.
        Effect.catch((error) => Effect.succeed<Answer<A>>({ ok: false, error: sendable(error) })),
        Effect.withErrorReporting({ defectsOnly: true }),
      )
    })
  }

  const runNamed = (name: Request, args: unknown[]): Effect.Effect<Answer<unknown>> => {
    const runHandler = handlers.get(name)
    return runHandler ? runHandler(args) : Effect.die(new Error(`Missing IPC handler: ${name}`))
  }

  const dispatch = async (name: Request, args: unknown[]): Promise<Answer<unknown>> =>
    runtime.runPromise(
      isReady
        ? runNamed(name, args)
        : Deferred.await(ready).pipe(
            Effect.flatMap(() => runNamed(name, args)),
            Effect.catch((error) => Effect.succeed<Answer<unknown>>({ ok: false, error: sendable(error) })),
            Effect.withErrorReporting({ defectsOnly: true }),
          ),
    )

  // All periodic timers and the command socket live in scopes closed before `runtime.disposeEffect` at quit,
  // so no tick runs against a closed event store.
  const timersScope = Scope.makeUnsafe()
  const commandsScope = Scope.makeUnsafe()
  let drainOnQuit: Effect.Effect<void, StoreFailed> = Effect.void

  // A delete that waits for "Undo", and the changes in the queue, go out before MyCal quits. A slow or
  // missing connection holds the quit for a few seconds at most; what is left goes out at the next start.
  // Then Electron closes the windows, and only after that does the runtime end, with the timers, the alerts
  // and the helper's watcher: a window that still asks would find no runtime, and fail.
  let restartForUpdate: (() => void) | undefined
  let quitting = false
  app.on('before-quit', (event) => {
    if (quitting) return
    quitting = true
    event.preventDefault()
    // What is not sent in time waits for the next start, as the comment above says.
    const sendWhatWaits = windowSent.pipe(
      Effect.andThen(Effect.suspend(() => drainOnQuit)),
      Effect.timeout(QUIT_WAIT_MS),
      Effect.ignore({ log: 'Warn', message: 'Not sent before quit: the changes that wait' }),
    )
    // oxlint-disable-next-line eslint/no-restricted-properties -- The quit goes on after the runtime, so it is not a fiber of it.
    void Effect.runPromise(
      // oxlint-disable-next-line mycal/no-effect-promise -- `sendWhatWaits` lets every failure go, so this does not reject.
      Effect.promise(async () => runtime.runPromise(sendWhatWaits)).pipe(
        // quitAndInstall closes the windows first, so ask them to send pending changes before calling it.
        Effect.ensuring(
          Effect.sync(() => {
            if (restartForUpdate) restartForUpdate()
            else app.quit()
          }),
        ),
      ),
    )
  })
  // Electron asks this when the windows are closed. `app.quit` does nothing once this was held back, so
  // `app.exit` ends MyCal; it does not ask again.
  let disposing = false
  app.on('will-quit', (event) => {
    event.preventDefault()
    if (disposing) return
    disposing = true
    // oxlint-disable-next-line eslint/no-restricted-properties -- This ends the runtime, and a fiber of the runtime cannot do that.
    void Effect.runPromise(
      Scope.close(timersScope, Exit.void).pipe(
        Effect.andThen(Scope.close(commandsScope, Exit.void)),
        // oxlint-disable-next-line mycal/logged-ignore -- The runtime that logs is the one that ends here.
        Effect.andThen(runtime.disposeEffect.pipe(Effect.timeout(DISPOSE_WAIT_MS), Effect.ignore)),
        Effect.ensuring(Effect.sync(() => app.exit())),
      ),
    )
  })

  const boot = Effect.gen(function* () {
    const services = yield* runtime.contextEffect
    const signals = Context.get(services, Signals)
    const eventStore = Context.get(services, EventDb)
    const googleClient = Context.get(services, GoogleClientFile)
    const desktop = Context.get(services, DesktopActions)
    const signIn = Context.get(services, SignIn)
    const links = Context.get(services, BlockLinks)
    const mac = Context.get(services, MacHelper)
    const accounts = Context.get(services, Accounts)
    const writerFor = Context.get(services, Writers)
    const blocks = Context.get(services, Blocks)
    const engine = Context.get(services, Engine)
    const writes = Context.get(services, Writes)
    const feeds = Context.get(services, Feeds)
    const alerts = Context.get(services, AlertTimers)
    const menuBarEvents = Context.get(services, MenuBar)
    drainOnQuit = writes.drain

    /** Runs an effect that no one waits for. What goes wrong in it goes to problems.log. */
    const background = <E>(effect: Effect.Effect<unknown, E>): void => {
      runtime.runFork(reported(effect))
    }

    const heldEvents = Context.get(services, HeldEvents)
    // Share one local read across keystrokes, never across a change to the calendars.
    const [searchable, invalidateSearch] = yield* Effect.cachedInvalidateWithTTL(
      heldEvents('all').pipe(Effect.map(eventSearch)),
      (exit) => (Exit.isSuccess(exit) ? '30 seconds' : 0),
    )
    const refreshLocalViews = (): void => {
      background(invalidateSearch)
      background(alerts.replan)
      background(menuBarEvents.refresh)
    }

    // NSSystemTimeZoneDidChangeNotification reaches the app even with no window open.
    systemPreferences.subscribeLocalNotification('kCFTimeZoneSystemTimeZoneDidChangeNotification', () => {
      // Removing TZ tells Node to ask macOS again instead of using V8's cached zone.
      // oxlint-disable-next-line node/no-process-env -- Reset only this process's time zone.
      delete process.env['TZ']
      background(menuBarEvents.refresh)
    })

    // The events MyCal holds changed: the window draws them again, and the alert timers follow.
    signals.on('eventsChanged', () => {
      send(channels.onEventsChanged)
      refreshLocalViews()
    })
    signals.on('accountsChanged', () => {
      background(invalidateSearch)
      send(channels.onAccountsChanged)
    })
    // The count of blocks that keep failing goes with every status; the sync line shows it while the accounts answer.
    let failingBlocks = 0
    const withBlocks = (status: SyncStatus): SyncStatus =>
      failingBlocks === 0 ? status : { ...status, blocks: failingBlocks }
    signals.on('blocksFailing', (count) => {
      if (count === failingBlocks) return
      failingBlocks = count
      send(channels.onSyncStatus, withBlocks(accounts.syncStatus()))
    })
    signals.on('syncStatus', (status) => {
      send(channels.onSyncStatus, withBlocks(status))
      if (status.state !== 'ok') background(Effect.logWarning(`Sync ${status.state}: ${status.message}`))
      // An account answered again: send what the user changed in the meantime.
      if (status.state === 'ok') background(writes.drain)
    })
    signals.on('feedsChanged', () => {
      background(invalidateSearch)
      send(channels.onFeedsChanged)
    })
    signals.on('notice', notice)
    // Blocks follow after every sync, change sent or link fetched; a pass that has nothing to do reads nothing.
    const followBlocks = (): void => {
      background(engine.pass)
    }
    signals.on('blocksDue', followBlocks)
    signals.on('blocksHeld', (held) => {
      send(channels.onHeldBlocks, held)
    })
    signals.on('showEvent', () => {
      openWindow()
      // A window that is open asks for the event now; one that just opened asks when it has loaded.
      send(channels.onShowEvent)
    })

    const runTimer = yield* FiberSet.makeRuntime().pipe(Effect.provide(services), Scope.provide(timersScope))

    let feedBeat: Fiber.Fiber<void, StoreFailed> | undefined
    const fetchFeedsEvery = (minutes: number): void => {
      feedBeat?.interruptUnsafe()
      feedBeat = runTimer(every(minutes * 60_000, feeds.refresh()))
    }

    // One fill at a time. It skips what is fresh, so it is asked for often: whenever the window lists the
    // accounts, and on a timer, which keeps the store current while MyCal runs without a window.
    const filling = Semaphore.makeUnsafe(1)
    const fill = Semaphore.withPermitsIfAvailable(filling, 1, accounts.fillStore())
    const fillStore = (): void => {
      background(fill)
    }
    // Between fills, each calendar is asked only for what changed. That keeps events made elsewhere, and
    // their alerts, current while MyCal has no window.
    // With the window in front, iCloud is asked as often as Google: the user is looking.
    const turns = makeSyncTurns(
      (watched) => accounts.syncChanges(false, watched).pipe(Effect.andThen(engine.pass)),
      () => BrowserWindow.getFocusedWindow() !== null,
      FOCUS_SYNC_FLOOR_MS,
    )
    app.on('browser-window-focus', () => {
      background(turns.onFocus)
    })
    handle('listAccounts', (cached?: boolean) =>
      cached === true ? accounts.list(true) : accounts.list().pipe(Effect.tap(() => Effect.sync(fillStore))),
    )
    handle('addAccount', (provider: Provider) => accounts.add(provider))
    const afterReconnect = (): void => {
      background(writes.drain)
      fillStore()
      background(accounts.syncChanges())
    }
    handle('connectICloud', (email, password, reconnectId) =>
      accounts
        .connectICloud(email, password, reconnectId)
        .pipe(Effect.tap(() => Effect.sync(reconnectId === undefined ? fillStore : afterReconnect))),
    )
    handle('blocksFromAccount', (id: string) => engine.blocksFrom(id))
    handle('removeAccount', (id: string, deleteBlocks?: string) =>
      Effect.gen(function* () {
        // What waits for the account goes first, so no block is deleted from an event that is about to change.
        yield* writes.drain
        // No block is written while the account goes: a check that runs is waited for, and none starts.
        const left = yield* engine.removeAccount(
          id,
          deleteBlocks,
          Effect.all([accounts.remove(id), writes.forget(id), links.removeAccount(id)], { discard: true }),
        )
        if (left > 0) notice([`${counted(left, 'block')} could not be deleted and stay on their calendars.`])
      }).pipe(Effect.tap(() => Effect.sync(refreshLocalViews))),
    )
    handle('heldBlocks', () => engine.held)
    handle('answerHeldBlocks', (choice: 'delete' | 'keep', batch: string) =>
      engine.answerHold(choice, batch).pipe(Effect.tap(() => Effect.sync(refreshLocalViews))),
    )
    handle('reconnectAccount', (id: string) =>
      accounts.reconnect(id).pipe(Effect.tap(() => Effect.sync(afterReconnect))),
    )
    // A change made in macOS Calendar, or by a sync of one of its accounts, shows in the window at once.
    const watchMac = mac.watch(() => {
      // The change can be a calendar as well as an event, so the window reads both again.
      send(channels.onMacCalendarsChanged)
      signals.emit('eventsChanged')
    })
    handle('macCalendars', () =>
      mac.calendars().pipe(Effect.tap((found) => (found.access === 'granted' ? watchMac : Effect.void))),
    )
    handle('requestMacAccess', () => mac.requestAccess().pipe(Effect.tap(() => watchMac)))
    handle('openMacPrivacySettings', () => desktop.open(MAC_PRIVACY_SETTINGS))

    // Timers stand still while the Mac sleeps. At wake, send what waits, fill the store if it is due and
    // have the window look for changes, instead of leaving each to its next turn.
    // A refresh by hand does the same. The window shows that it runs, so this ends when the accounts and
    // the links have answered. A failure there is for the next turn; a defect goes to problems.log.
    const catchUp = Effect.gen(function* () {
      fillStore()
      signals.emit('eventsChanged')
      yield* Effect.all(
        [
          // A store failure in the queue is for problems.log, as when the drain ran beside the refresh.
          reported(writes.drain),
          reported(accounts.syncChanges(true), { defectsOnly: true }),
          reported(feeds.refresh(), { defectsOnly: true }),
        ],
        { concurrency: 'unbounded', discard: true },
      )
      // Asked for by hand, or after a sleep: the blocks that failed do not wait out their time.
      background(engine.retry)
    }).pipe(Effect.withSpan('ipc.catchUp'))
    powerMonitor.on('resume', () => {
      background(catchUp)
    })
    handle('refresh', () => catchUp)

    // The `mycal` command asks over a socket in the profile folder; opened after handlers are live so it does not delay first paint.
    const commandsReady = Deferred.makeUnsafe<CommandServer>()
    handle('setCalendarList', (calendars: readonly CommandCalendar[]) =>
      Deferred.await(commandsReady).pipe(Effect.flatMap((commands) => commands.setCalendars(calendars))),
    )
    handle('noteProblem', (message: string) =>
      Effect.sync(() => {
        problems.add(`Window: ${message}`)
      }),
    )

    // Settings puts `mycal` in /usr/local/bin. A development build has no command to link.
    const commandLine = makeCommandLine({
      command: app.isPackaged ? path.join(process.resourcesPath, 'bin', 'mycal') : null,
      dir: '/usr/local/bin',
      homebrewDir: '/opt/homebrew/bin',
      runAsAdmin: desktop.runAsAdmin,
    })
    handle('commandLine', () => commandLine.status)
    handle('installCommandLine', () => commandLine.install)
    handle('removeCommandLine', () => commandLine.remove)

    const iCloudBase = (
      sourceId: string,
      id: string,
      revision: string | undefined,
      action: 'edit' | 'delete',
    ): Effect.Effect<{ uid: string; title: string } | null, StoreFailed> =>
      eventStore.cachedEvent(sourceId, id).pipe(
        Effect.map((event) => {
          if (event === null || event.uid === undefined || !strong(revision ?? null) || event.revision !== revision)
            return null
          if (event.recurring || event.scheduling !== false) return null
          if (!(action === 'edit' ? event.editable : event.deletable === true)) return null
          return { uid: event.uid, title: event.title }
        }),
      )

    /**
     * A change the user made directly, not through the queue, that the account has: the old code moves
     * blocks on this Mac's calendars, and the engine checks the others now.
     */
    const changedHere = Effect.fn('ipc.changedHere')(function* (
      event: EventKey,
      how: 'changed' | 'deleted',
      legacy: Effect.Effect<string[], StoreFailed>,
      of?: { scope?: EditScope; uid?: string },
    ): Effect.fn.Return<string[], StoreFailed> {
      const warnings = yield* legacy
      yield* engine.originalChanged(event, how, of)
      followBlocks()
      return warnings
    })

    /** The UID of an event as MyCal holds it, for telling its blocks which event the user acted on. */
    const heldUid = (sourceId: string, id: string): Effect.Effect<{ uid?: string }, StoreFailed> =>
      eventStore
        .cachedEvent(sourceId, id)
        .pipe(Effect.map((event) => (event?.uid === undefined ? {} : { uid: event.uid })))

    handle('dismissWriteIssue', (key) => writes.dismissIssue(key))
    handle('createEvent', (sourceId: string, fields: EventFields) =>
      Effect.gen(function* () {
        if (isMacSource(sourceId)) return yield* mac.createEvent(sourceId, fields)
        const icloud = isICloudSource(sourceId)
        if (icloud && !canWaitForICloud(fields)) return yield* accounts.createEvent(sourceId, fields)
        const uid = randomUUID()
        const write: PendingWrite = {
          kind: 'create',
          sourceId,
          tempId: `pending-${uid.replaceAll('-', '')}`,
          fields,
          ...(icloud ? { icloud: { uid } } : {}),
        }
        yield* writes.add(write)
        const [created] = withPendingWrites([], [write])
        if (!created) return yield* Effect.die(new Error('The event could not be queued.'))
        return created
      }).pipe(Effect.tap(() => Effect.sync(refreshLocalViews))),
    )
    handle('chooseImportFile', () =>
      Effect.gen(function* () {
        const [win] = BrowserWindow.getAllWindows()
        const options: OpenDialogOptions = {
          properties: ['openFile'],
          filters: [{ name: 'Calendar files', extensions: ['ics'] }],
        }
        const { filePaths } = yield* Effect.tryPromise({
          try: async () => (win ? dialog.showOpenDialog(win, options) : dialog.showOpenDialog(options)),
          catch: (error) => new DesktopFailed({ message: errorMessage(error) }),
        })
        const [file] = filePaths
        return file === undefined ? null : yield* readImportFile(file)
      }),
    )
    handle('readImport', (name: string, text: string) => importOf(name, text))
    handle('takeImportFile', () => takeOpenedFile)
    openedFile.onGiven(() => {
      openWindow()
      send(channels.onImportFile)
    })
    handle('takeOpenedLink', () => Effect.sync(() => openedLink.take() ?? null))
    openedLink.onGiven(() => {
      openWindow()
      // As for a notification: an open window asks for the link now, one that just opened when it has loaded.
      send(channels.onShowEvent)
    })
    const importToMac = Effect.fn('ipc.importToMac')(function* (
      sourceId: string,
      event: ImportedEvent,
    ): Effect.fn.Return<void, NotSupported | HelperError> {
      const { series } = event
      if (series && !series.rule) {
        return yield* new NotSupported({
          message: 'It repeats in a way that MyCal cannot write to a calendar on this Mac.',
        })
      }
      const created = yield* mac.createEvent(sourceId, {
        title: event.title,
        start: event.start,
        end: event.end,
        allDay: event.allDay,
        busy: event.busy,
        ...(event.location === undefined ? {} : { location: event.location }),
        ...(event.description === undefined ? {} : { description: event.description }),
        ...(series?.rule ? { repeat: series.rule } : {}),
      })
      // EventKit takes a rule, not the days a series leaves out; those are taken out one by one.
      return yield* Effect.forEach(series?.skipped ?? [], (start) => mac.deleteEvent(created.id, start, 'this'), {
        discard: true,
      })
    })
    handle('importEvents', (sourceId: string, events: ImportedEvent[], again: string[]) =>
      Effect.gen(function* () {
        const result: ImportResult = { imported: 0, failed: [] }
        // One at a time: an account limits how fast it takes writes.
        yield* Effect.forEach(
          events,
          (event) =>
            Effect.suspend((): Effect.Effect<void, SourceFailure> =>
              isMacSource(sourceId)
                ? importToMac(sourceId, event)
                : accounts.importEvent(sourceId, event, !again.includes(event.uid)),
            ).pipe(
              Effect.matchCause({
                onSuccess: () => {
                  result.imported += 1
                },
                onFailure: (cause) => {
                  result.failed.push({ title: event.title, message: errorMessage(Cause.squash(cause)) })
                },
              }),
            ),
          { discard: true },
        )
        signals.emit('eventsChanged')
        return result
      }),
    )
    handle('updateEvent', (change: EventChange) =>
      Effect.gen(function* () {
        if (isICloudSource(change.sourceId)) {
          const base =
            canWaitForICloud(change.fields) && canWaitForICloud(change.previous)
              ? yield* iCloudBase(change.sourceId, change.id, change.revision, 'edit')
              : null
          if (base === null) {
            const uid = yield* heldUid(change.sourceId, change.id)
            yield* accounts.updateEvent(change)
            return yield* changedHere(change, 'changed', blocks.follow(change), { scope: change.scope, ...uid })
          }
          yield* writes.add({ kind: 'update', change, icloud: base })
          return []
        }
        if (!isMacSource(change.sourceId)) {
          yield* writes.add({ kind: 'update', change })
          return []
        }
        const id = yield* mac.updateEvent(change)
        const warnings = yield* blocks.follow(change)
        // The ID of a Mac occurrence ends in its start, so a move gives it a new one, and its blocks must stay
        // linked to it. For a series the helper answers with the series' first event: the moved occurrence's
        // new ID is its own identifier and its new start.
        const moved = change.scope === 'this' ? id : occurrenceId(change.id, change.fields.start)
        if (moved !== change.id) yield* links.renameSource(change, { sourceId: change.sourceId, id: moved })
        return warnings
      }).pipe(Effect.tap(() => Effect.sync(refreshLocalViews))),
    )
    handle(
      'deleteEvent',
      (
        sourceId: string,
        id: string,
        start: string,
        scope: EditScope,
        notifyGuests?: boolean,
        revision?: string,
        shownUid?: string,
      ) =>
        Effect.gen(function* () {
          if (isMacSource(sourceId)) {
            yield* mac.deleteEvent(id, start, scope)
            return yield* blocks.forget({ sourceId, id }, start)
          }
          if (shownUid === undefined) return yield* unidentified()
          const direct = isICloudSource(sourceId)
          // The UID of the event the window showed: the delete is held to it, and so are its blocks.
          const uid = { uid: shownUid }
          const base = direct && notifyGuests !== true ? yield* iCloudBase(sourceId, id, revision, 'delete') : null
          // What MyCal holds is another event than the one shown: not queued; the account decides.
          const icloud = base?.uid === shownUid ? base : null
          if (direct && icloud === null) {
            const held = yield* accounts.deleteEvent(sourceId, id, scope, notifyGuests, revision, shownUid)
            return yield* changedHere({ sourceId, id }, 'deleted', blocks.forget({ sourceId, id }, start), {
              scope,
              ...(held ? uid : {}),
            })
          }
          yield* writes.add({
            kind: 'delete',
            sourceId,
            id,
            start,
            scope,
            ...(notifyGuests === true ? { notifyGuests } : {}),
            ...(icloud === null ? {} : { icloud, revision }),
            ...uid,
          })
          return []
        }).pipe(Effect.tap(() => Effect.sync(refreshLocalViews))),
    )
    handle('requestMacContacts', () => mac.contactsAccess(true).pipe(Effect.asVoid))
    handle('secondaryDates', nativeMac.secondaryDates)
    // Read when asked for and never stored by the main process: the window keeps it with the sky's setting.
    handle('macPlace', (shouldAsk: boolean) => mac.place(shouldAsk))
    handle('openLocationPrivacySettings', () => desktop.open(MAC_LOCATION_SETTINGS))
    handle('searchEvents', (text: string) =>
      Effect.gen(function* () {
        if (!text.trim()) return []
        const search = yield* searchable
        return search(text, yield* Clock.currentTimeMillis)
      }),
    )
    handle('searchContacts', (text: string) =>
      Effect.gen(function* () {
        const fromAccounts = yield* accounts.searchContacts(text)
        if (text.trim() === '' || fromAccounts.length >= MAX_SUGGESTIONS) return fromAccounts
        // Contacts on this Mac are read when asked for and never stored by MyCal.
        const fromMac = yield* mac.searchContacts(text.trim(), MAX_SUGGESTIONS).pipe(
          Effect.withErrorReporting({ defectsOnly: true }),
          Effect.catchCause(() => Effect.succeed<Contact[]>([])),
        )
        const known = new Set(fromAccounts.map((contact) => contact.email))
        return [...fromAccounts, ...fromMac.filter((contact) => !known.has(contact.email))].slice(0, MAX_SUGGESTIONS)
      }),
    )
    // Only the accounts' contacts, which Google has already: Google is asked about each, and the contacts on
    // this Mac never leave it. More are asked about than shown, as many may have no calendar to see.
    handle('searchPeople', (text: string) =>
      Effect.gen(function* () {
        if (!text.trim()) return []
        const found = matchingPeople(yield* eventStore.people(), text).slice(0, PEOPLE_ASKED)
        const seeable = yield* accounts.seeablePeople(found.map((contact) => contact.email))
        return found.filter((contact) => seeable.has(contact.email.toLowerCase())).slice(0, MAX_SUGGESTIONS)
      }),
    )
    handle('searchRooms', (sourceId: string, text: string, start: string, end: string) =>
      accounts.searchRooms(sourceId, text, { start, end }),
    )
    handle('searchPlaces', (text: string, maps: boolean) =>
      Effect.gen(function* () {
        const typed = text.trim()
        if (typed === '') return []
        const [past, found] = yield* Effect.all(
          [
            eventStore.searchLocations(typed, MAX_SUGGESTIONS),
            // A word or two is too little to search a map with, and each search goes to Apple.
            maps && typed.length >= MAP_SEARCH_FROM ? mac.searchMapPlaces(typed) : Effect.succeed([]),
          ],
          { concurrency: 'unbounded' },
        )
        const places: PlaceSuggestion[] = [
          ...past.map((name): PlaceSuggestion => ({ name, from: 'past' })),
          ...found.map(({ title, subtitle }): PlaceSuggestion =>
            subtitle === '' ? { name: title, from: 'maps' } : { name: title, address: subtitle, from: 'maps' },
          ),
        ]
        return places.slice(0, MAX_SUGGESTIONS)
      }),
    )
    handle('lookUpPerson', (address: string, saved: boolean) => accounts.lookUpPerson(address, saved))
    handle('removePerson', (sourceId: string) => accounts.removePerson(sourceId))
    handle('savePerson', (sourceId: string) => accounts.savePerson(sourceId))
    handle('listFeeds', () => feeds.list())
    handle('reopenSignIn', () => signIn.reopen)
    handle('addFeed', (link: string, title: string) =>
      feeds.add(link, title).pipe(Effect.tap(() => Effect.sync(refreshLocalViews))),
    )
    handle('previewFeed', (link: string) => feeds.preview(link))
    handle('renameFeed', (sourceId: string, title: string) => feeds.rename(sourceId, title))
    handle('removeFeed', (sourceId: string) =>
      feeds.remove(sourceId).pipe(Effect.tap(() => Effect.sync(refreshLocalViews))),
    )
    handle('setFeedRefreshMinutes', (minutes: number) =>
      Effect.gen(function* () {
        // Only when it changes: the window sends its settings at every start, and that must not restart the wait.
        if ((yield* eventStore.setting(FEED_MINUTES)) === String(minutes)) return
        yield* eventStore.saveSetting(FEED_MINUTES, String(minutes))
        fetchFeedsEvery(minutes)
      }),
    )
    handle('repeatOf', (event: EventKey, start: string): Effect.Effect<CurrentRepeat, SourceFailure> =>
      isMacSource(event.sourceId) ? mac.repeatOf(event.id, start) : accounts.repeatOf(event.sourceId, event.id),
    )
    // The changes below go to the account directly. Queued writes go first, so the account gets every
    // change in the order the user made it.
    handle('setWorkingLocation', (event: EventKey, change: WorkingLocationChange | null) =>
      writes.drain.pipe(
        Effect.andThen(accounts.setWorkingLocation(event.sourceId, event.id, change)),
        Effect.tap(() => Effect.sync(refreshLocalViews)),
      ),
    )
    handle('respond', (event: EventIntent, reply: InviteReply, scope: EditScope, note?: string) => {
      if (isMacSource(event.sourceId))
        return Effect.fail(
          new NotSupported({ message: 'macOS does not let apps answer invitations. Answer in Calendar.' }),
        )
      const replyNow = heldUid(event.sourceId, event.id).pipe(
        Effect.flatMap((uid) =>
          // An answer never removes blocks by itself: each block's own occurrence is read, since one of a
          // series can have its own answer. The UID only says which blocks to check first.
          accounts
            .respond(event.sourceId, event.id, reply, scope, note, event.revision)
            .pipe(Effect.andThen(changedHere(event, 'changed', Effect.succeed([]), { scope, ...uid }))),
        ),
        Effect.tap(() => Effect.sync(refreshLocalViews)),
        Effect.asVoid,
      )
      return isICloudSource(event.sourceId) ? replyNow : writes.drain.pipe(Effect.andThen(replyNow))
    })
    handle('moveEvent', (event: EventIntent, start: string, targetSourceId: string) =>
      Effect.gen(function* () {
        if (!canMoveBetween(event.sourceId, targetSourceId)) {
          return yield* new NotSupported({
            message: 'Events can only move between calendars of one account, or between calendars on this Mac.',
          })
        }
        if (!isICloudSource(event.sourceId)) yield* writes.drain
        if (isMacSource(event.sourceId)) {
          const id = yield* writerFor(event.sourceId).move(event, start, targetSourceId)
          // The editor changes the time first, and that gave a Mac event a new ID, the one its blocks are linked by.
          const current = { ...event, id: occurrenceId(event.id, start) }
          return yield* links.renameSource(current, { sourceId: targetSourceId, id })
        }
        // Google and iCloud keep the event's ID when it moves. Blocks on this Mac's calendars keep their link.
        const to = { sourceId: targetSourceId, id: event.id }
        yield* engine.move(event, to, writerFor(event.sourceId).move(event, start, targetSourceId))
        yield* links.renameSource(event, to)
      }).pipe(Effect.tap(() => Effect.sync(refreshLocalViews))),
    )
    // A block that involves a calendar on this Mac, or of an event from a link, is linked in `blocks.json`
    // and follows only what MyCal changes; any other is tagged and follows changes made anywhere.
    handle('blockEvent', (source: EventKey, fields: EventFields, targetSourceId: string, mode: BlockMode) => {
      const create: Effect.Effect<void, SourceFailure | BlockFailed> = isOldLink({
        source,
        target: { sourceId: targetSourceId },
      })
        ? blocks.create(source, fields, targetSourceId, mode)
        : engine.create(source, targetSourceId, mode)
      return writes.drain.pipe(
        Effect.andThen(create),
        Effect.tap(() => Effect.sync(refreshLocalViews)),
      )
    })
    handle('removeBlock', (block: EventKey, start: string, of?: BlockOrigin) =>
      Effect.gen(function* () {
        yield* writes.drain
        const link = (yield* links.list()).find(({ target }) => sameKey(target, block))
        if (link === undefined) {
          const uidh = of?.uidh ?? (of?.uid === undefined ? undefined : hashOf('uid', of.uid))
          return yield* engine.remove(
            block,
            of && { sourceId: of.sourceId, id: of.id, ...(uidh === undefined ? {} : { uidh }) },
          )
        }
        if (isOldLink(link)) return yield* blocks.remove(block, start)
        // A link not tagged yet: deleted only while it is still an untagged plain event.
        yield* engine.removeUntagged(block)
        yield* links.removeEvent(block)
      }).pipe(Effect.tap(() => Effect.sync(refreshLocalViews))),
    )

    handle('setMenuShortcuts', (keys: Record<string, string>) =>
      Effect.sync(() => {
        installMenu(keys)
      }),
    )
    handle('setAppearance', (appearance: 'system' | 'light' | 'dark') =>
      Effect.sync(() => {
        nativeTheme.themeSource = appearance
      }),
    )
    handle('setDockIcon', (png: string) =>
      Effect.sync(() => {
        // A test run must not change the Dock.
        if (testMode === null) setDockIcon(png)
      }),
    )
    handle('setOpenAtLogin', (openAtLogin: boolean) =>
      Effect.sync(() => {
        // Under `pnpm dev` this would register Electron itself as a login item.
        if (app.isPackaged) app.setLoginItemSettings({ openAtLogin })
      }),
    )

    handle('setNotifications', (prefs: NotificationPrefs) => alerts.setPrefs(prefs))
    handle('setMenuBar', (prefs: MenuBarPrefs) => menuBarEvents.setPrefs(prefs))
    handle('takeEventToShow', () => Effect.sync(() => alerts.takeEventToShow()))
    const updateFeed =
      app.isPackaged && import.meta.env.MAIN_VITE_RELEASE === 'true' ? UPDATE_FEED : testMode?.updateFeed
    const restart = (): void => {
      if (quitting || !updates.ready()) return
      restartForUpdate = () =>
        updates.restart(() => {
          restartForUpdate = undefined
          quitting = false
          problems.add('MyCal could not restart to install the update.')
          openWindow()
        })
      app.quit()
    }
    const updates = makeUpdates(autoUpdater, app.getVersion(), updateFeed, ({ version }) => {
      showUpdateInMenuBar(version, restart)
      send(channels.onUpdateReady)
    })
    handle('readyUpdate', () => Effect.sync(updates.ready))
    handle('restartToUpdate', () => Effect.sync(restart))
    handle('checkForUpdate', () => updates.check)

    const automatic = yield* makeAutomaticUpdates(eventStore, () => background(updates.check))
    const checkAutomatically = updates.check.pipe(Effect.when(automatic.enabled))
    handle('setAutomaticUpdates', automatic.set)
    handle('testNotification', () =>
      Effect.sync(() => {
        alerts.test()
      }),
    )
    handle('openNotificationSettings', () => desktop.open(MAC_NOTIFICATION_SETTINGS))
    const copyDebugInfo = Effect.gen(function* () {
      const [listed, macCalendars, client] = yield* Effect.all(
        [accounts.list(), mac.calendars(), googleClient.status()],
        { concurrency: 'unbounded' },
      )
      const sync = accounts.syncStatus()
      const waiting = yield* writes.pending()
      const byProvider = Map.groupBy(listed.accounts, ({ provider }) => provider)
      const counts = (provider: Provider): { accounts: number; calendars: number } => {
        const group = byProvider.get(provider) ?? []
        return {
          accounts: group.length,
          calendars: group.reduce((count, { calendars }) => count + calendars.length, 0),
        }
      }
      const google = counts('google')
      const icloud = counts('icloud')
      yield* desktop.copy(
        debugReport(
          {
            MyCal: app.getVersion(),
            Commit: COMMIT ?? 'local build',
            Packaged: app.isPackaged,
            Electron: process.versions.electron,
            macOS: process.getSystemVersion(),
            Chip: process.arch,
            'Google client': client.source,
            'Google accounts': google.accounts,
            'Google calendars': google.calendars,
            'iCloud accounts': icloud.accounts,
            'iCloud calendars': icloud.calendars,
            'Mac calendar access': macCalendars.access,
            'Mac calendars': macCalendars.calendars.length,
            Sync: sync.state,
            'Last answer from an account':
              sync.lastSuccess === null ? 'none' : new Date(sync.lastSuccess).toISOString(),
            'Changes waiting to be sent': waiting.length,
            'Opened at login': app.getLoginItemSettings().openAtLogin,
          },
          problems.recent(),
        ),
      )
      notice(['Debug info copied. It holds no events, calendar names or addresses.'])
    }).pipe(Effect.withSpan('ipc.copyDebugInfo'))
    help.copyDebugInfo = () => {
      background(copyDebugInfo)
    }
    help.reportProblem = () => {
      background(desktop.open(NEW_ISSUE_URL))
    }
    handle('syncStatus', () => Effect.sync(() => withBlocks(accounts.syncStatus())))
    handle('googleClient', () => googleClient.status())
    handle('saveGoogleClient', (client: GoogleClient | null) => googleClient.save(client))
    handle('copyText', (text: string) => desktop.copy(text))
    handle('appVersion', () => Effect.sync(() => app.getVersion()))
    handle('copyDebugInfo', () => copyDebugInfo)

    handle('setCalendarColor', (sourceId: string, color: string): Effect.Effect<void, SourceFailure> =>
      isFeedSource(sourceId)
        ? feeds.setColor(sourceId, color)
        : isMacSource(sourceId)
          ? mac.setCalendarColor(sourceId, color)
          : accounts.setCalendarColor(sourceId, color),
    )

    handle('events', (start: string, end: string) =>
      Effect.gen(function* () {
        const range = { start: new Date(start), end: new Date(end) }
        if (Number.isNaN(range.start.getTime()) || Number.isNaN(range.end.getTime())) {
          return yield* new InvalidInput({ message: 'Invalid date range.' })
        }
        const results = yield* Effect.all([accounts.events(range), mac.events(range), feeds.events(range)], {
          concurrency: 'unbounded',
        })
        for (const error of results.flatMap((r) => r.errors)) yield* Effect.logWarning(`Events: ${error.message}`)
        const shown: EventsResult = {
          events: yield* asShown(
            writes,
            links,
            engine,
            results.flatMap((r) => r.events),
          ),
          errors: [...results.flatMap((r) => r.errors), ...(yield* writes.issues())],
        }
        return shown
      }),
    )

    // Every handler is wired: unblock any requests the window already sent before starting background work.
    if (updateFeed !== undefined) {
      background(checkAutomatically)
      runTimer(every(DAY_MS, checkAutomatically))
    }
    isReady = true
    yield* Deferred.succeed(ready, true)

    const savedMinutes = Number((yield* eventStore.setting(FEED_MINUTES)) ?? DEFAULT_FEED_MINUTES)
    const validMinutes =
      Number.isInteger(savedMinutes) && savedMinutes >= 1 && savedMinutes <= 1440 ? savedMinutes : DEFAULT_FEED_MINUTES
    fetchFeedsEvery(validMinutes)
    runTimer(every(FILL_CHECK_MS, fill))
    runTimer(every(testMode ? TEST_SYNC_MS : SYNC_MS, turns.onTimer))
    runTimer(every(RETRY_WRITES_MS, writes.drain))
    runTimer(every(CONTACTS_CHECK_MS, accounts.refreshContacts()))

    background(feeds.refresh())
    background(watchMac)
    background(writes.drain.pipe(Effect.andThen(engine.pass)))
    background(accounts.refreshContacts())

    const commands = yield* serveCommands({
      socket: path.join(app.getPath('userData'), 'mycal.sock'),
      updateVersion: () => updates.ready()?.version,
      calendarsFile: path.join(app.getPath('userData'), 'calendars.json'),
      heldEvents,
      menuBar: menuBarEvents.view,
      refresh: catchUp,
      open: (link) => {
        openedLink.give(link)
      },
    }).pipe(Scope.provide(commandsScope))
    yield* Deferred.succeed(commandsReady, commands)
  }).pipe(
    Effect.onError((cause) => Deferred.failCause(ready, cause)),
    Effect.withSpan('ipc.prepareIpc'),
  )

  return { dispatch, start: boot }
}
