import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import path from 'node:path'

import { Effect } from 'effect'
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  nativeTheme,
  powerMonitor,
  safeStorage,
  shell,
  type OpenDialogOptions,
} from 'electron'

import { channels } from '../shared/api'
import { startMs } from '../shared/event-time'
import { canMoveBetween, isFeedSource, isMacSource } from '../shared/sources'
import { hasText } from '../shared/text'
import type {
  BlockMode,
  CalendarEvent,
  Contact,
  EditScope,
  EventChange,
  EventFields,
  EventKey,
  EventsResult,
  GoogleClient,
  ImportFile,
  ImportResult,
  ImportedEvent,
  InviteReply,
  MacAccess,
  NotificationPrefs,
  Provider,
  WorkingLocationChange,
} from '../shared/types'
import { createAccountService, MAX_SUGGESTIONS } from './accounts/service'
import { createAccountStore, type Codec } from './accounts/store'
import { startAlerts, type Alerts } from './alerts'
import { createBlockService, type Writer } from './block-service'
import { annotateBlocks, createLinkStore } from './blocks'
import { setDockIcon } from './brand'
import { createProblemLog, debugReport } from './debug-info'
import { realDesktop, recordingDesktop } from './desktop'
import { readImport } from './feeds/import'
import { createFeedService } from './feeds/service'
import { createGoogleClientStore } from './google-client'
import { onFileOpened, readImportFile, takeOpenedFile } from './import-files'
import { createEventKit, occurrenceId } from './macos/eventkit'
import { help, installMenu } from './menu'
import { createWriteQueue, withPendingWrites, type PendingWrite } from './pending-writes'
import { createProviders } from './providers'
import type { TimeRange } from './providers/types'
import { inTurn } from './settle'
import { openEventStore } from './store/event-store'
import { followSignInRedirect, isLoopback, type TestMode } from './test-mode'
import { CASK_URL, findUpdate } from './updates'

const NEW_ISSUE_URL = 'https://github.com/ahmedelgabri/MyCal/issues/new/choose'
const MAC_LOCATION_SETTINGS = 'x-apple.systempreferences:com.apple.preference.security?Privacy_LocationServices'
const MAC_CONTACTS_SETTINGS = 'x-apple.systempreferences:com.apple.preference.security?Privacy_Contacts'
/** The name under which the event store keeps whether macOS Contacts may be searched for guests. */
const MAC_CONTACTS = 'mac-contact-suggestions'
/** The name under which the event store keeps how often feeds are fetched. */
const FEED_MINUTES = 'feed-refresh-minutes'
const DEFAULT_FEED_MINUTES = 15
const MAC_NOTIFICATION_SETTINGS = 'x-apple.systempreferences:com.apple.Notifications-Settings.extension'
const MAC_PRIVACY_SETTINGS = 'x-apple.systempreferences:com.apple.preference.security?Privacy_Calendars'

function helperPath(): string {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'bin', 'eventkit-helper')
    : path.join(app.getAppPath(), 'resources', 'bin', 'eventkit-helper')
}

/** Encrypts tokens with the macOS Keychain. Tests keep fake tokens in plain text and never touch the Keychain. */
const keychainCodec: Codec = {
  encrypt: async (plain: string) => (await safeStorage.encryptStringAsync(plain)).toString('base64'),
  decrypt: async (cipher: string) => {
    const { result, shouldReEncrypt } = await safeStorage.decryptStringAsync(Buffer.from(cipher, 'base64'))
    return { plain: result, stale: shouldReEncrypt }
  },
}
const plainCodec: Codec = {
  encrypt: async (plain: string) => plain,
  decrypt: async (cipher: string) => ({ plain: cipher, stale: false }),
}

/**
 * Stored events are shown at once; when they are older than this, they are also fetched again and the
 * window follows if they changed.
 */
const STALE_AFTER_MS = 20_000
const FILL_CHECK_MS = 30 * 60 * 1000
/** How often MyCal asks the accounts what changed. */
const SYNC_MS = 60_000
/** Tests change the fake Google server and expect MyCal to follow within the time a test waits. */
const TEST_SYNC_MS = 1000
const CONTACTS_CHECK_MS = 60 * 60 * 1000
const RETRY_WRITES_MS = 30_000

/** The client a build carries when `.env.local` had one at build time. Published builds have none. */
function builtInGoogleClient(): GoogleClient | null {
  const id = import.meta.env.MAIN_VITE_GOOGLE_CLIENT_ID
  const secret = import.meta.env.MAIN_VITE_GOOGLE_CLIENT_SECRET
  return hasText(id) && hasText(secret) ? { id, secret } : null
}

/** Tells every window something it did not ask for. */
function send(channel: string, ...args: unknown[]): void {
  for (const win of BrowserWindow.getAllWindows()) win.webContents.send(channel, ...args)
}

/** Shows the user lines no request of theirs is waiting for, such as a change an account refused. */
function notice(lines: string[]): void {
  if (lines.length > 0) send(channels.onNotice, lines.join('\n'))
}

/** The minute an event starts in: enough to read that one event again. */
function startOf(event: CalendarEvent): TimeRange {
  const start = startMs(event)
  return { start: new Date(start), end: new Date(start + 60_000) }
}

/**
 * The ID a queued new event gets at Google, chosen before it is sent, so a second try after a lost answer
 * finds the event made and does not make another. Google takes 5 to 1024 of 0-9 and a-v; hex is in that.
 */
const eventIdOf = (tempId: string): string => tempId.replace(/^pending-/u, '').replaceAll('-', '')

const QUIT_WAIT_MS = 5000

const wait = async (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms)
  })

/** Asks the window to send what it holds back, and answers when it did. MyCal has one window at most. */
async function windowSent(): Promise<void> {
  const [win] = BrowserWindow.getAllWindows()
  if (!win) return
  const answered = new Promise<void>((resolve) => {
    ipcMain.once(channels.onQuit, () => {
      resolve()
    })
  })
  win.webContents.send(channels.onQuit)
  await answered
}

async function sendWhatWaits(drain: () => Promise<void>): Promise<void> {
  await windowSent()
  await drain()
}

export function registerIpc(testMode: TestMode | null, openWindow: () => void): void {
  const codec = testMode ? plainCodec : keychainCodec
  const store = createAccountStore(path.join(app.getPath('userData'), 'accounts.json'), codec)
  // Test mode never uses the client built into this build: that one belongs to a real Google project.
  const googleClient = createGoogleClientStore(
    path.join(app.getPath('userData'), 'google-client.json'),
    codec,
    testMode ? testMode.googleClient : builtInGoogleClient(),
  )
  const eventStore = openEventStore(path.join(app.getPath('userData'), 'events.db'))
  const problems = createProblemLog(path.join(app.getPath('userData'), 'problems.log'))
  // A test run shows no notification, leaves the clipboard alone and opens nothing outside MyCal.
  const desktop = testMode ? recordingDesktop() : realDesktop()
  let alerts: Alerts | null = null
  /** The events MyCal holds changed: the window draws them again, and the alert timers follow. */
  const eventsChanged = (): void => {
    send(channels.onEventsChanged)
    alerts?.replan()
  }
  const openBrowser = testMode ? followSignInRedirect : async (url: string): Promise<void> => shell.openExternal(url)
  // The page of the last sign-in, for the user who closed it or cannot find it.
  let signInPage: string | null = null
  const accounts = createAccountService(store, {
    providers: createProviders(async () => Effect.runPromise(googleClient.current()), testMode?.google),
    openBrowser: async (url): Promise<void> => {
      signInPage = url
      await openBrowser(url)
    },
    events: eventStore,
    // Tests change the fake Google server directly and expect the window to follow at once.
    staleAfterMs: testMode ? 0 : STALE_AFTER_MS,
    onEventsChanged: eventsChanged,
    onAccountsChanged: () => {
      send(channels.onAccountsChanged)
    },
    onSyncStatus: (status) => {
      send(channels.onSyncStatus, status)
      if (status.state !== 'ok') problems.add(`Sync ${status.state}: ${status.message}`)
      // An account answered again: send what the user changed in the meantime.
      if (status.state === 'ok') void writes.drain()
    },
  })
  const mac = createEventKit(testMode?.helper ?? helperPath())
  const feeds = createFeedService({
    store: eventStore,
    codec,
    // A feed's link carries the calendar; over plain http anyone on the way could read it. A test
    // serves its feeds locally.
    allowsUrl: (url) => url.protocol === 'https:' || (testMode !== null && isLoopback(url.href)),
    onEventsChanged: eventsChanged,
    onFeedsChanged: () => {
      send(channels.onFeedsChanged)
    },
  })
  let feedTimer: ReturnType<typeof setInterval> | undefined
  const fetchFeedsEvery = (minutes: number): void => {
    clearInterval(feedTimer)
    feedTimer = setInterval(
      () => {
        void feeds.refresh()
      },
      testMode ? TEST_SYNC_MS : minutes * 60_000,
    )
  }
  fetchFeedsEvery(Number(eventStore.setting(FEED_MINUTES) ?? DEFAULT_FEED_MINUTES))
  void feeds.refresh()

  const macWriter: Writer = {
    create: async (sourceId, fields) => mac.createEvent(sourceId, fields),
    update: async (change) => mac.updateEvent(change),
    delete: async (_sourceId, id, start, scope) => mac.deleteEvent(id, start, scope),
    move: async (event, start, targetSourceId) => mac.moveEvent(event.id, start, targetSourceId),
  }
  const accountWriter: Writer = {
    create: async (sourceId, fields) => accounts.createEvent(sourceId, fields),
    // Google keeps an event's ID when it moves.
    update: async (change) => {
      await accounts.updateEvent(change)
      return change.id
    },
    delete: async (sourceId, id, _start, scope) => accounts.deleteEvent(sourceId, id, scope),
    // Google keeps an event's ID when it moves to another calendar.
    move: async (event, _start, targetSourceId) => {
      await accounts.moveEvent(event.sourceId, event.id, targetSourceId)
      return event.id
    },
  }
  const writerFor = (sourceId: string): Writer => (isMacSource(sourceId) ? macWriter : accountWriter)

  const links = createLinkStore(path.join(app.getPath('userData'), 'blocks.json'))
  const blocks = createBlockService(links, writerFor)

  // One fill at a time. It skips what is fresh, so it is asked for often: whenever the window lists the
  // accounts, and on a timer, which keeps the store current while MyCal runs without a window.
  let filling: Promise<void> | undefined
  const fillStore = (): void => {
    filling ??= accounts.fillStore().finally(() => {
      filling = undefined
    })
  }
  setInterval(fillStore, FILL_CHECK_MS)
  // Between fills, each calendar is asked only for what changed. That keeps events made elsewhere, and
  // their alerts, current while MyCal has no window.
  const syncChanges = (): void => {
    void accounts.syncChanges()
  }
  setInterval(syncChanges, testMode ? TEST_SYNC_MS : SYNC_MS)
  ipcMain.handle(channels.listAccounts, async () => {
    const listed = await accounts.list()
    fillStore()
    return listed
  })
  ipcMain.handle(channels.addAccount, async (_e, provider: Provider) => accounts.add(provider))
  ipcMain.handle(channels.removeAccount, async (_e, id: string) => {
    await accounts.remove(id)
    writes.forget(id)
    await Effect.runPromise(links.removeAccount(id))
  })
  ipcMain.handle(channels.reconnectAccount, async (_e, id: string) => {
    await accounts.reconnect(id)
    // Back in: send what waited and catch up on what changed meanwhile.
    void writes.drain()
    fillStore()
    syncChanges()
  })
  ipcMain.handle(channels.macCalendars, async () => mac.calendars())
  // A change made in macOS Calendar, or by a sync of one of its accounts, shows in the window at once.
  const watchMac = (): void => {
    mac.watch(() => {
      // The change can be a calendar as well as an event, so the window reads both again.
      send(channels.onMacCalendarsChanged)
      eventsChanged()
    })
  }
  watchMac()
  ipcMain.handle(channels.requestMacAccess, async () => {
    const calendars = await mac.requestAccess()
    watchMac()
    return calendars
  })
  ipcMain.handle(channels.openMacPrivacySettings, async () => desktop.open(MAC_PRIVACY_SETTINGS))

  // Changes to account calendars are shown at once and sent from a queue, so they also work without a
  // connection. Blocks follow once the account has the change. Changes to calendars on this Mac are
  // local and fast, so they are made directly.
  const writes = createWriteQueue({
    store: eventStore,
    async perform(write, keep) {
      if (write.kind === 'create') {
        await accounts.createEvent(write.sourceId, write.fields, eventIdOf(write.tempId))
      } else if (write.kind === 'update') {
        await accounts.updateEvent(write.change, {
          ...(write.series === undefined ? {} : { kept: write.series }),
          keep: (series) => {
            keep({ ...write, series })
          },
        })
        notice(await blocks.follow(write.change))
      } else {
        await accounts.deleteEvent(write.sourceId, write.id, write.scope, write.notifyGuests)
        notice(await blocks.forget({ sourceId: write.sourceId, id: write.id }, write.start))
      }
    },
    onSettled: eventsChanged,
    onRefused: (message) => {
      problems.add(`Change refused: ${message}`)
      notice([message])
    },
  })
  // Writes left from the last run, and a retry for those that wait for a connection.
  void writes.drain()

  // A delete that waits for "Undo", and the changes in the queue, go out before MyCal quits. A slow or
  // missing connection holds the quit for a few seconds at most; what is left goes out at the next start.
  let quitting = false
  app.on('before-quit', (event) => {
    if (quitting) return
    quitting = true
    event.preventDefault()
    void Promise.race([sendWhatWaits(writes.drain), wait(QUIT_WAIT_MS)]).finally(() => {
      app.quit()
    })
  })
  setInterval(() => {
    void writes.drain()
  }, RETRY_WRITES_MS)

  // Timers stand still while the Mac sleeps. At wake, send what waits, fill the store if it is due and
  // have the window look for changes, instead of leaving each to its next turn.
  // A refresh by hand does the same. The window shows that it runs, so this ends when the accounts and
  // the links have answered.
  const catchUp = async (): Promise<void> => {
    void writes.drain()
    fillStore()
    eventsChanged()
    await Promise.allSettled([accounts.syncChanges(), feeds.refresh()])
  }
  powerMonitor.on('resume', () => {
    void catchUp()
  })
  ipcMain.handle(channels.refresh, catchUp)

  ipcMain.handle(channels.createEvent, async (_e, sourceId: string, fields: EventFields): Promise<CalendarEvent> => {
    if (isMacSource(sourceId)) return macWriter.create(sourceId, fields)
    const write: PendingWrite = {
      kind: 'create',
      sourceId,
      tempId: `pending-${randomUUID().replaceAll('-', '')}`,
      fields,
    }
    writes.add(write)
    const [created] = withPendingWrites([], [write])
    if (!created) throw new Error('The event could not be queued.')
    return created
  })
  ipcMain.handle(channels.chooseImportFile, async (): Promise<ImportFile | null> => {
    const [win] = BrowserWindow.getAllWindows()
    const options: OpenDialogOptions = {
      properties: ['openFile'],
      filters: [{ name: 'Calendar files', extensions: ['ics'] }],
    }
    const { filePaths } = await (win ? dialog.showOpenDialog(win, options) : dialog.showOpenDialog(options))
    const [file] = filePaths
    return file === undefined ? null : readImportFile(file)
  })
  ipcMain.handle(channels.readImport, (_e, name: string, text: string): ImportFile => ({
    name,
    events: readImport(text),
  }))
  ipcMain.handle(channels.takeImportFile, takeOpenedFile)
  onFileOpened(() => {
    openWindow()
    send(channels.onImportFile)
  })
  const importToMac = async (sourceId: string, event: ImportedEvent): Promise<void> => {
    const { series } = event
    if (series && !series.rule) {
      throw new Error('It repeats in a way that MyCal cannot write to a calendar on this Mac.')
    }
    const created = await mac.createEvent(sourceId, {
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
    await inTurn(series?.skipped ?? [], async (start) => mac.deleteEvent(created.id, start, 'this'))
  }
  ipcMain.handle(
    channels.importEvents,
    async (_e, sourceId: string, events: ImportedEvent[], again: string[]): Promise<ImportResult> => {
      const result: ImportResult = { imported: 0, failed: [] }
      // One at a time: an account limits how fast it takes writes.
      await inTurn(events, async (event) => {
        try {
          await (isMacSource(sourceId)
            ? importToMac(sourceId, event)
            : accounts.importEvent(sourceId, event, !again.includes(event.uid)))
          result.imported += 1
        } catch (error) {
          result.failed.push({ title: event.title, message: error instanceof Error ? error.message : String(error) })
        }
      })
      eventsChanged()
      return result
    },
  )
  ipcMain.handle(channels.updateEvent, async (_e, change: EventChange): Promise<string[]> => {
    if (isMacSource(change.sourceId)) {
      const id = await macWriter.update(change)
      const warnings = await blocks.follow(change)
      // The ID of a Mac occurrence ends in its start, so a move gives it a new one, and its blocks must stay
      // linked to it. For a series the helper answers with the series' first event: the moved occurrence's
      // new ID is its own identifier and its new start.
      const moved = change.scope === 'this' ? id : occurrenceId(change.id, change.fields.start)
      if (moved !== change.id)
        await Effect.runPromise(links.renameSource(change, { sourceId: change.sourceId, id: moved }))
      return warnings
    }
    writes.add({ kind: 'update', change })
    return []
  })
  ipcMain.handle(
    channels.deleteEvent,
    async (
      _e,
      sourceId: string,
      id: string,
      start: string,
      scope: EditScope,
      notifyGuests?: boolean,
    ): Promise<string[]> => {
      if (isMacSource(sourceId)) {
        await macWriter.delete(sourceId, id, start, scope)
        return blocks.forget({ sourceId, id }, start)
      }
      writes.add({ kind: 'delete', sourceId, id, start, scope, ...(notifyGuests === true ? { notifyGuests } : {}) })
      return []
    },
  )
  ipcMain.handle(channels.setContactSuggestions, (_e, enabled: boolean) => {
    accounts.setContactSuggestions(enabled)
  })
  // A search waits for an answer from macOS that is still to come: the window asks again at each start,
  // and a guest typed meanwhile would find no one on this Mac.
  let contactsAsked: Promise<unknown> = Promise.resolve()
  ipcMain.handle(channels.setMacContactSuggestions, async (_e, enabled: boolean): Promise<MacAccess> => {
    const asking = mac.contactsAccess(enabled)
    contactsAsked = asking.catch(() => null)
    const access = await asking
    eventStore.saveSetting(MAC_CONTACTS, enabled && access === 'granted' ? 'on' : 'off')
    return access
  })
  ipcMain.handle(channels.openContactsPrivacySettings, async () => desktop.open(MAC_CONTACTS_SETTINGS))
  // Read when asked for and never stored by the main process: the window keeps it with the sky's setting.
  ipcMain.handle(channels.macPlace, async (_e, shouldAsk: boolean) => mac.place(shouldAsk))
  ipcMain.handle(channels.openLocationPrivacySettings, async () => desktop.open(MAC_LOCATION_SETTINGS))
  ipcMain.handle(channels.searchContacts, async (_e, text: string): Promise<Contact[]> => {
    await contactsAsked
    const fromAccounts = accounts.searchContacts(text)
    if (eventStore.setting(MAC_CONTACTS) !== 'on' || text.trim() === '') return fromAccounts
    // Contacts on this Mac are read when asked for and never stored by MyCal.
    const fromMac = await mac.searchContacts(text.trim(), MAX_SUGGESTIONS).catch(() => [])
    const known = new Set(fromAccounts.map((contact) => contact.email))
    return [...fromAccounts, ...fromMac.filter((contact) => !known.has(contact.email))].slice(0, MAX_SUGGESTIONS)
  })
  // Contacts change slowly: once at the start and then once a day is enough.
  void accounts.refreshContacts()
  setInterval(() => {
    void accounts.refreshContacts()
  }, CONTACTS_CHECK_MS)
  ipcMain.handle(channels.lookUpPerson, async (_e, address: string, saved: boolean) =>
    accounts.lookUpPerson(address, saved),
  )
  ipcMain.handle(channels.removePerson, (_e, sourceId: string) => {
    accounts.removePerson(sourceId)
  })
  ipcMain.handle(channels.savePerson, (_e, sourceId: string) => {
    accounts.savePerson(sourceId)
  })
  ipcMain.handle(channels.listFeeds, async () => feeds.list())
  ipcMain.handle(channels.reopenSignIn, async () => {
    if (signInPage !== null) await openBrowser(signInPage)
  })
  ipcMain.handle(channels.addFeed, async (_e, link: string, title: string) => feeds.add(link, title))
  ipcMain.handle(channels.previewFeed, async (_e, link: string) => feeds.preview(link))
  ipcMain.handle(channels.renameFeed, (_e, sourceId: string, title: string) => {
    feeds.rename(sourceId, title)
  })
  ipcMain.handle(channels.removeFeed, (_e, sourceId: string) => {
    feeds.remove(sourceId)
  })
  ipcMain.handle(channels.setFeedRefreshMinutes, (_e, minutes: number) => {
    // Only when it changes: the window sends its settings at every start, and that must not restart the wait.
    if (eventStore.setting(FEED_MINUTES) === String(minutes)) return
    eventStore.saveSetting(FEED_MINUTES, String(minutes))
    fetchFeedsEvery(minutes)
  })
  ipcMain.handle(channels.repeatOf, async (_e, event: EventKey, start: string) =>
    isMacSource(event.sourceId) ? mac.repeatOf(event.id, start) : accounts.repeatOf(event.sourceId, event.id),
  )
  // The changes below go to the account directly. Queued writes go first, so the account gets every
  // change in the order the user made it.
  ipcMain.handle(channels.setWorkingLocation, async (_e, event: EventKey, change: WorkingLocationChange | null) => {
    await writes.drain()
    await accounts.setWorkingLocation(event.sourceId, event.id, change)
  })
  ipcMain.handle(channels.respond, async (_e, event: EventKey, reply: InviteReply, scope: EditScope, note?: string) => {
    if (isMacSource(event.sourceId)) throw new Error('macOS does not let apps answer invitations. Answer in Calendar.')
    await writes.drain()
    await accounts.respond(event.sourceId, event.id, reply, scope, note)
  })
  ipcMain.handle(channels.moveEvent, async (_e, event: EventKey, start: string, targetSourceId: string) => {
    if (!canMoveBetween(event.sourceId, targetSourceId)) {
      throw new Error('Events can only move between calendars of one account, or between calendars on this Mac.')
    }
    await writes.drain()
    const id = await writerFor(event.sourceId).move(event, start, targetSourceId)
    // The editor changes the time first, and that gave a Mac event a new ID, the one its blocks are linked by.
    const current = isMacSource(event.sourceId) ? { ...event, id: occurrenceId(event.id, start) } : event
    await Effect.runPromise(links.renameSource(current, { sourceId: targetSourceId, id }))
  })
  ipcMain.handle(
    channels.blockEvent,
    async (_e, source: EventKey, fields: EventFields, targetSourceId: string, mode: BlockMode) => {
      await writes.drain()
      await blocks.create(source, fields, targetSourceId, mode)
    },
  )
  ipcMain.handle(channels.removeBlock, async (_e, block: EventKey, start: string) => {
    await writes.drain()
    await blocks.remove(block, start)
  })

  ipcMain.handle(channels.setMenuShortcuts, (_e, keys: Record<string, string>) => {
    installMenu(keys)
  })
  ipcMain.handle(channels.setAppearance, (_e, appearance: 'system' | 'light' | 'dark') => {
    nativeTheme.themeSource = appearance
  })
  ipcMain.handle(channels.setDockIcon, (_e, png: string) => {
    // A test run must not change the Dock.
    if (testMode === null) setDockIcon(png)
  })
  ipcMain.handle(channels.setOpenAtLogin, (_e, openAtLogin: boolean) => {
    // Under `pnpm dev` this would register Electron itself as a login item.
    if (app.isPackaged) app.setLoginItemSettings({ openAtLogin })
  })
  /** Events as the window shows them: with the changes that wait to be sent, and with blocks marked. */
  const asShown = async (events: CalendarEvent[]): Promise<CalendarEvent[]> =>
    annotateBlocks(withPendingWrites(events, writes.pending()), await Effect.runPromise(links.list()))

  alerts = startAlerts({
    file: path.join(app.getPath('userData'), 'notifications.json'),
    desktop,
    heldEvents: async (range) =>
      asShown([
        ...(await accounts.storedEvents(range)),
        ...(await mac.events(range)).events,
        ...feeds.events(range).events,
      ]),
    async reread(event) {
      // A feed is fetched on its own beat; what MyCal holds of it is what there is.
      const fresh = isFeedSource(event.sourceId)
        ? feeds.events(startOf(event)).events
        : isMacSource(event.sourceId)
          ? (await mac.events(startOf(event))).events
          : await accounts.refreshEvents(event.sourceId, startOf(event))
      return fresh.find((candidate) => candidate.id === event.id)
    },
    onOpenEvent: () => {
      openWindow()
      // A window that is open asks for the event now; one that just opened asks when it has loaded.
      send(channels.onShowEvent)
    },
  })
  ipcMain.handle(channels.setNotifications, (_e, prefs: NotificationPrefs) => {
    alerts?.setPrefs(prefs)
  })
  ipcMain.handle(channels.takeEventToShow, () => alerts?.takeEventToShow() ?? null)
  ipcMain.handle(channels.checkForUpdate, async () =>
    findUpdate({
      current: testMode?.updates.version ?? app.getVersion(),
      fetchCask: async () => {
        const answer = await fetch(testMode?.updates.caskUrl ?? CASK_URL)
        if (!answer.ok) throw new Error(`The cask could not be read (${answer.status})`)
        return answer.text()
      },
      // Homebrew on Apple Silicon keeps what it installed here.
      viaHomebrew: existsSync('/opt/homebrew/Caskroom/mycal'),
    }),
  )
  ipcMain.handle(channels.testNotification, () => {
    alerts?.test()
  })
  ipcMain.handle(channels.openNotificationSettings, async () => desktop.open(MAC_NOTIFICATION_SETTINGS))
  const copyDebugInfo = async (): Promise<void> => {
    const [listed, macCalendars, client] = await Promise.all([
      accounts.list(),
      mac.calendars(),
      Effect.runPromise(googleClient.status()),
    ])
    const sync = accounts.syncStatus()
    await desktop.copy(
      debugReport(
        {
          MyCal: app.getVersion(),
          Packaged: app.isPackaged,
          Electron: process.versions.electron,
          macOS: process.getSystemVersion(),
          Chip: process.arch,
          'Google client': client.source,
          'Google accounts': listed.accounts.length,
          'Google calendars': listed.accounts.reduce((count, account) => count + account.calendars.length, 0),
          'Mac calendar access': macCalendars.access,
          'Mac calendars': macCalendars.calendars.length,
          Sync: sync.state,
          'Last answer from an account': sync.lastSuccess === null ? 'none' : new Date(sync.lastSuccess).toISOString(),
          'Changes waiting to be sent': writes.pending().length,
          'Opened at login': app.getLoginItemSettings().openAtLogin,
        },
        problems.recent(),
      ),
    )
    notice(['Debug info copied. It holds no events, calendar names or addresses.'])
  }
  help.copyDebugInfo = (): void => {
    void copyDebugInfo()
  }
  help.reportProblem = (): void => {
    void desktop.open(NEW_ISSUE_URL)
  }
  ipcMain.handle(channels.syncStatus, () => accounts.syncStatus())
  ipcMain.handle(channels.googleClient, async () => Effect.runPromise(googleClient.status()))
  ipcMain.handle(channels.saveGoogleClient, async (_e, client: GoogleClient | null) =>
    Effect.runPromise(googleClient.save(client)),
  )
  ipcMain.handle(channels.copyText, async (_e, text: string) => desktop.copy(text))
  ipcMain.handle(channels.appVersion, () => testMode?.updates.version ?? app.getVersion())
  ipcMain.handle(channels.copyDebugInfo, copyDebugInfo)

  ipcMain.handle(channels.setCalendarColor, async (_e, sourceId: string, color: string) =>
    isFeedSource(sourceId)
      ? feeds.setColor(sourceId, color)
      : isMacSource(sourceId)
        ? mac.setCalendarColor(sourceId, color)
        : accounts.setCalendarColor(sourceId, color),
  )

  ipcMain.handle(channels.events, async (_e, start: string, end: string): Promise<EventsResult> => {
    const range = { start: new Date(start), end: new Date(end) }
    const results = [...(await Promise.all([accounts.events(range), mac.events(range)])), feeds.events(range)]
    for (const error of results.flatMap((r) => r.errors)) problems.add(`Events: ${error.message}`)
    // The window asks again after every change the user makes, so the alert timers follow those too.
    alerts?.replan()
    return { events: await asShown(results.flatMap((r) => r.events)), errors: results.flatMap((r) => r.errors) }
  })
}
