import path from 'node:path'

import { app, BrowserWindow, clipboard, ipcMain, nativeTheme, safeStorage, shell } from 'electron'

import { channels } from '../shared/api'
import { canMoveBetween, isMacSource } from '../shared/sources'
import { hasText } from '../shared/text'
import type {
  BlockMode,
  EditScope,
  EventChange,
  EventFields,
  EventKey,
  GoogleClient,
  InviteReply,
  EventsResult,
  Provider,
  WorkingLocationChange,
} from '../shared/types'
import { createAccountService } from './accounts/service'
import { createAccountStore, type Codec } from './accounts/store'
import { createBlockService, type Writer } from './block-service'
import { annotateBlocks, createLinkStore } from './blocks'
import { createGoogleClientStore } from './google-client'
import { createEventKit } from './macos/eventkit'
import { installMenu } from './menu'
import { createProviders } from './providers'
import { openEventStore } from './store/event-store'
import { followSignInRedirect, type TestMode } from './test-mode'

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

/** The client a build carries when `.env.local` had one at build time. Published builds have none. */
function builtInGoogleClient(): GoogleClient | null {
  const id = import.meta.env.MAIN_VITE_GOOGLE_CLIENT_ID
  const secret = import.meta.env.MAIN_VITE_GOOGLE_CLIENT_SECRET
  return hasText(id) && hasText(secret) ? { id, secret } : null
}

export function registerIpc(testMode: TestMode | null): void {
  const codec = testMode ? plainCodec : keychainCodec
  const store = createAccountStore(path.join(app.getPath('userData'), 'accounts.json'), codec)
  // Test mode never uses the client built into this build: that one belongs to a real Google project.
  const googleClient = createGoogleClientStore(
    path.join(app.getPath('userData'), 'google-client.json'),
    codec,
    testMode ? testMode.googleClient : builtInGoogleClient(),
  )
  const accounts = createAccountService(store, {
    providers: createProviders(async () => googleClient.current(), testMode?.google),
    openBrowser: testMode ? followSignInRedirect : async (url): Promise<void> => shell.openExternal(url),
    events: openEventStore(path.join(app.getPath('userData'), 'events.db')),
    // Tests change the fake Google server directly and expect the window to follow at once.
    staleAfterMs: testMode ? 0 : STALE_AFTER_MS,
    onEventsChanged: () => {
      for (const win of BrowserWindow.getAllWindows()) win.webContents.send(channels.onEventsChanged)
    },
    onSyncStatus: (status) => {
      for (const win of BrowserWindow.getAllWindows()) win.webContents.send(channels.onSyncStatus, status)
    },
  })
  const mac = createEventKit(testMode?.helper ?? helperPath())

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

  // One fill at a time; it is asked for whenever the window lists the accounts, and skips what is fresh.
  let filling: Promise<void> | undefined
  ipcMain.handle(channels.listAccounts, async () => {
    const listed = await accounts.list()
    filling ??= accounts.fillStore().finally(() => {
      filling = undefined
    })
    return listed
  })
  ipcMain.handle(channels.addAccount, async (_e, provider: Provider) => accounts.add(provider))
  ipcMain.handle(channels.removeAccount, async (_e, id: string) => accounts.remove(id))
  ipcMain.handle(channels.macCalendars, async () => mac.calendars())
  ipcMain.handle(channels.requestMacAccess, async () => mac.requestAccess())
  ipcMain.handle(channels.openMacPrivacySettings, async () => shell.openExternal(MAC_PRIVACY_SETTINGS))

  ipcMain.handle(channels.createEvent, async (_e, sourceId: string, fields: EventFields) =>
    writerFor(sourceId).create(sourceId, fields),
  )
  ipcMain.handle(channels.updateEvent, async (_e, change: EventChange): Promise<string[]> => {
    await writerFor(change.sourceId).update(change)
    return blocks.follow(change)
  })
  ipcMain.handle(
    channels.deleteEvent,
    async (_e, sourceId: string, id: string, start: string, scope: EditScope): Promise<string[]> => {
      await writerFor(sourceId).delete(sourceId, id, start, scope)
      return blocks.forget({ sourceId, id }, start)
    },
  )
  ipcMain.handle(channels.setWorkingLocation, async (_e, event: EventKey, change: WorkingLocationChange | null) =>
    accounts.setWorkingLocation(event.sourceId, event.id, change),
  )
  ipcMain.handle(channels.respond, async (_e, event: EventKey, reply: InviteReply, scope: EditScope, note?: string) => {
    if (isMacSource(event.sourceId)) throw new Error('macOS does not let apps answer invitations. Answer in Calendar.')
    await accounts.respond(event.sourceId, event.id, reply, scope, note)
  })
  ipcMain.handle(channels.moveEvent, async (_e, event: EventKey, start: string, targetSourceId: string) => {
    if (!canMoveBetween(event.sourceId, targetSourceId)) {
      throw new Error('Events can only move between calendars of one account, or between calendars on this Mac.')
    }
    const id = await writerFor(event.sourceId).move(event, start, targetSourceId)
    await links.renameSource(event, { sourceId: targetSourceId, id })
  })
  ipcMain.handle(
    channels.blockEvent,
    async (_e, source: EventKey, fields: EventFields, targetSourceId: string, mode: BlockMode) =>
      blocks.create(source, fields, targetSourceId, mode),
  )
  ipcMain.handle(channels.removeBlock, async (_e, block: EventKey, start: string) => blocks.remove(block, start))

  ipcMain.handle(channels.setMenuShortcuts, (_e, keys: Record<string, string>) => {
    installMenu(keys)
  })
  ipcMain.handle(channels.setAppearance, (_e, appearance: 'system' | 'light' | 'dark') => {
    nativeTheme.themeSource = appearance
  })
  ipcMain.handle(channels.syncStatus, () => accounts.syncStatus())
  ipcMain.handle(channels.googleClient, async () => googleClient.status())
  ipcMain.handle(channels.saveGoogleClient, async (_e, client: GoogleClient | null) => googleClient.save(client))
  ipcMain.handle(channels.copyText, async (_e, text: string) => clipboard.writeText(text))

  ipcMain.handle(channels.setCalendarColor, async (_e, sourceId: string, color: string) =>
    isMacSource(sourceId) ? mac.setCalendarColor(sourceId, color) : accounts.setCalendarColor(sourceId, color),
  )

  ipcMain.handle(channels.events, async (_e, start: string, end: string): Promise<EventsResult> => {
    const range = { start: new Date(start), end: new Date(end) }
    const results = await Promise.all([accounts.events(range), mac.events(range)])
    return {
      events: annotateBlocks(
        results.flatMap((r) => r.events),
        await links.list(),
      ),
      errors: results.flatMap((r) => r.errors),
    }
  })
}
