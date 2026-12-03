/**
 * Builds the main process's services. Test mode chooses its stand-ins here and nowhere else: plain text
 * for the Keychain, a recorded desktop, the fake helper, the Google stand-in and its client, and links
 * served locally. `test-mode.ts` makes sure those can only point at the test's own folder and machine.
 */
import path from 'node:path'

import { Effect, Layer, Match } from 'effect'
import { app, safeStorage } from 'electron'

import { KeychainFailed, type DesktopFailed, type StoreFailed } from '../shared/errors'
import { startMs } from '../shared/event-time'
import { isFeedSource, isICloudSource, isMacSource } from '../shared/sources'
import { hasText } from '../shared/text'
import type { CalendarEvent, GoogleClient } from '../shared/types'
import { createAccountService, googleBlockId, type AccountService } from './accounts/service'
import { createAccountStore, type Codec } from './accounts/store'
import { makeAlerts } from './alerts'
import { createBlockService, type BlockService, type Writer } from './block-service'
import { createLinkStore } from './blocks'
import { createProblemLog } from './debug-info'
import { openExternal, realDesktop, recordingDesktop } from './desktop'
import { makeBlockEngine, type BlockEngine } from './engine/engine'
import type { BlockIO } from './engine/io'
import { keyText } from './engine/record'
import { makeFeedService, type FeedService } from './feeds/service'
import { createGoogleClientStore } from './google-client'
import { makeEventKit, type EventKit } from './macos/eventkit'
import { fakeLocator, moduleLocator } from './macos/location'
import { makeMenuBarEvents } from './menu-bar-events'
import { createWriteQueue, type PendingWrite, type QueuedWrite } from './pending-writes'
import { createProviders } from './providers'
import { icloudBlockId } from './providers/icloud/client'
import type { TimeRange } from './providers/types'
import {
  AccountFile,
  Accounts,
  AlertTimers,
  MenuBar,
  HeldEvents,
  asShown,
  BlockLinks,
  Blocks,
  DesktopActions,
  Engine,
  EventDb,
  Feeds,
  GoogleClientFile,
  MacHelper,
  makeSignals,
  Problems,
  ProviderAdapters,
  reportProblems,
  Secrets,
  SignIn,
  Signals,
  Writers,
  Writes,
  type MainServices,
  type SignalHub,
  type SignInPages,
} from './services'
import { errorMessage } from './settle'
import { openEventStore } from './store/event-store'
import { followSignInRedirect, isLoopback, type TestMode } from './test-mode'

/**
 * Stored events are shown at once; when they are older than this, they are also fetched again and the
 * window follows if they changed.
 */
const STALE_AFTER_MS = 20_000

const inProfile = (name: string): string => path.join(app.getPath('userData'), name)

function binPath(name: string): string {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'bin', name)
    : path.join(app.getAppPath(), 'resources', 'bin', name)
}

/** The client a build carries when `.env.local` had one at build time. Published builds have none. */
function builtInGoogleClient(): GoogleClient | null {
  const id = import.meta.env.MAIN_VITE_GOOGLE_CLIENT_ID
  const secret = import.meta.env.MAIN_VITE_GOOGLE_CLIENT_SECRET
  return hasText(id) && hasText(secret) ? { id, secret } : null
}

const keychainFailed = (error: unknown): KeychainFailed => new KeychainFailed({ message: errorMessage(error) })

/** Encrypts tokens with the macOS Keychain. Tests keep fake tokens in plain text and never touch the Keychain. */
const keychainCodec: Codec = {
  encrypt: (plain) =>
    Effect.tryPromise({
      try: async () => (await safeStorage.encryptStringAsync(plain)).toString('base64'),
      catch: keychainFailed,
    }),
  decrypt: (cipher) =>
    Effect.tryPromise({
      try: async () => {
        const { result, shouldReEncrypt } = await safeStorage.decryptStringAsync(Buffer.from(cipher, 'base64'))
        return { plain: result, stale: shouldReEncrypt }
      },
      catch: keychainFailed,
    }),
}
const plainCodec: Codec = {
  encrypt: (plain) => Effect.succeed(plain),
  decrypt: (cipher) => Effect.succeed({ plain: cipher, stale: false }),
}

function signInPages(openBrowser: (url: string) => Effect.Effect<void, DesktopFailed>): SignInPages {
  let last: string | null = null
  return {
    open: (url) =>
      Effect.suspend(() => {
        last = url
        return openBrowser(url)
      }),
    reopen: Effect.suspend(() => (last === null ? Effect.void : openBrowser(last))),
  }
}

function writersFor(mac: EventKit, accounts: AccountService): (sourceId: string) => Writer {
  const macWriter: Writer = {
    create: (sourceId, fields) => mac.createEvent(sourceId, fields),
    update: (change) => mac.updateEvent(change),
    delete: (_sourceId, id, start, scope) => mac.deleteEvent(id, start, scope),
    move: (event, start, targetSourceId) => mac.moveEvent(event.id, start, targetSourceId),
  }
  const accountWriter: Writer = {
    create: (sourceId, fields) => accounts.createEvent(sourceId, fields),
    // Google keeps an event's ID when it moves.
    update: (change) => accounts.updateEvent(change).pipe(Effect.as(change.id)),
    delete: (sourceId, id, _start, scope) => Effect.asVoid(accounts.deleteEvent(sourceId, id, scope)),
    // Google keeps an event's ID when it moves to another calendar.
    move: (event, _start, targetSourceId) =>
      accounts.moveEvent(event.sourceId, event.id, targetSourceId, event.revision).pipe(Effect.as(event.id)),
  }
  const icloudWriter: Writer = {
    ...accountWriter,
    create: (sourceId, fields) => accounts.createEvent(sourceId, fields, undefined, true),
    update: (change) =>
      accounts
        .blockRevision(change.sourceId, change.id)
        .pipe(Effect.flatMap((revision) => accountWriter.update({ ...change, revision }))),
    delete: (sourceId, id, _start, scope) =>
      accounts.blockRevision(sourceId, id).pipe(
        Effect.flatMap((revision) => accounts.deleteEvent(sourceId, id, scope, undefined, revision)),
        Effect.asVoid,
      ),
  }
  return (sourceId) => (isMacSource(sourceId) ? macWriter : isICloudSource(sourceId) ? icloudWriter : accountWriter)
}

/**
 * The ID a queued new event gets at Google, chosen before it is sent, so a second try after a lost answer
 * finds the event made and does not make another. Google takes 5 to 1024 of 0-9 and a-v; hex is in that.
 */
const eventIdOf = (tempId: string): string => tempId.replace(/^pending-/u, '').replaceAll('-', '')

/**
 * Sends one queued write to its account. Whether the account itself confirmed a delete held to the event
 * MyCal means.
 */
const sendWrite = (
  accounts: AccountService,
  write: PendingWrite,
  keep: (write: PendingWrite) => Effect.Effect<void>,
): Effect.Effect<boolean, unknown> => {
  // A queued iCloud write goes only to the UID and revision in its journal.
  if (write.icloud !== undefined) return accounts.sendICloudWrite(write, keep)
  return Match.value(write).pipe(
    Match.withReturnType<Effect.Effect<boolean, unknown>>(),
    Match.discriminatorsExhaustive('kind')({
      create: ({ sourceId, fields, tempId }) =>
        accounts.createEvent(sourceId, fields, eventIdOf(tempId)).pipe(Effect.as(false)),
      update: (update) =>
        accounts
          .updateEvent(update.change, {
            ...(update.series === undefined ? {} : { kept: update.series }),
            keep: (series) => keep({ ...update, series }),
          })
          .pipe(Effect.as(false)),
      delete: ({ sourceId, id, scope, notifyGuests, uid }) =>
        accounts.deleteEvent(sourceId, id, scope, notifyGuests, undefined, uid),
    }),
  )
}

/**
 * Sends one queued write to its account. Once the account has the change, the engine checks the event's
 * blocks; the old code still moves the blocks on calendars of this Mac.
 */
const performWith =
  (accounts: AccountService, blocks: BlockService, engine: BlockEngine, signals: SignalHub) =>
  (write: PendingWrite, keep: (write: PendingWrite) => Effect.Effect<void>): Effect.Effect<void, unknown> =>
    Effect.gen(function* () {
      // Whether the account itself confirmed a delete held to the event MyCal means; only then do its blocks
      // go with it. One whose result was only read back, as after a restart, leaves them to the normal check.
      const held = yield* sendWrite(accounts, write, keep)

      if (write.kind === 'update') {
        signals.emit('notice', yield* blocks.follow(write.change))
        yield* engine.originalChanged({ sourceId: write.change.sourceId, id: write.change.id }, 'changed')
      }
      if (write.kind === 'delete') {
        signals.emit('notice', yield* blocks.forget({ sourceId: write.sourceId, id: write.id }, write.start))
        // The UID the write itself was held to: for iCloud, the journal's.
        const uid = write.icloud?.uid ?? write.uid
        yield* engine.originalChanged({ sourceId: write.sourceId, id: write.id }, 'deleted', {
          scope: write.scope,
          ...(held && uid !== undefined ? { uid } : {}),
        })
      }
    }).pipe(Effect.withSpan('layers.performWith'))

/** The minute an event starts in: enough to read that one event again. */
function startOf(event: CalendarEvent): TimeRange {
  const start = startMs(event)
  return { start: new Date(start), end: new Date(start + 60_000) }
}

const accountsLayer = (
  testMode: TestMode | null,
): Layer.Layer<Accounts, StoreFailed, Signals | AccountFile | ProviderAdapters | SignIn | EventDb> =>
  Layer.effect(
    Accounts,
    Effect.gen(function* () {
      const signals = yield* Signals
      return yield* createAccountService(yield* AccountFile, {
        providers: yield* ProviderAdapters,
        ...(testMode?.icloudUrl === undefined
          ? {}
          : {
              icloud: {
                send: async (input: string | URL | Request, init?: RequestInit) => {
                  const target = new URL(testMode.icloudUrl ?? '')
                  target.pathname = new URL(input instanceof Request ? input.url : input).pathname
                  return fetch(target, init)
                },
                pollMs: 1_000,
                // A test waits for the next poll after a failed one; the real wait doubles up to 40 minutes.
                maxBackoffMs: 1_000,
              },
            }),
        openBrowser: (yield* SignIn).open,
        events: yield* EventDb,
        // Tests change the fake Google server directly and expect the window to follow at once.
        staleAfterMs: testMode ? 0 : STALE_AFTER_MS,
        onEventsChanged: () => {
          signals.emit('eventsChanged')
        },
        onAccountsChanged: () => {
          signals.emit('accountsChanged')
        },
        onSyncStatus: (status) => {
          signals.emit('syncStatus', status)
        },
      })
    }).pipe(Effect.withSpan('layers.accounts')),
  )

const feedsLayer = (testMode: TestMode | null): Layer.Layer<Feeds, never, Signals | EventDb | Secrets> =>
  Layer.effect(
    Feeds,
    Effect.gen(function* () {
      const signals = yield* Signals
      return yield* makeFeedService({
        store: yield* EventDb,
        codec: yield* Secrets,
        // A feed's link carries the calendar; over plain http anyone on the way could read it. A test
        // serves its feeds locally.
        allowsUrl: (url) => url.protocol === 'https:' || (testMode !== null && isLoopback(url.href)),
        onEventsChanged: () => {
          signals.emit('eventsChanged')
        },
        onFeedsChanged: () => {
          signals.emit('feedsChanged')
        },
      })
    }).pipe(Effect.withSpan('layers.feeds')),
  )

const writersLayer = Layer.effect(
  Writers,
  Effect.gen(function* () {
    return writersFor(yield* MacHelper, yield* Accounts)
  }).pipe(Effect.withSpan('layers.writers')),
)

const followed = (sourceId: string): boolean => !isMacSource(sourceId) && !isFeedSource(sourceId)

/** What the engine asks of the calendars: those of Google and iCloud accounts. */
function blockIO(accounts: AccountService, feeds: FeedService): BlockIO {
  // Calendars on this Mac and from links keep the old way; the engine never reads them.
  const elsewhere = { kind: 'unknown', reason: 'not a Google or iCloud calendar' } as const
  return {
    readBlock: (key) => (followed(key.sourceId) ? accounts.blockFacts(key) : Effect.succeed(elsewhere)),
    readOriginal: (key) => (followed(key.sourceId) ? accounts.originalFacts(key) : Effect.succeed(elsewhere)),
    write: (key, write, etag) => accounts.writeBlock(key, write, etag),
    create: (sourceId, uid, fields, tag) => accounts.createBlock(sourceId, uid, fields, tag),
    blockId: (sourceId, uid) => (isICloudSource(sourceId) ? icloudBlockId(uid) : googleBlockId(uid)),
    sourceIds: () =>
      Effect.all([accounts.sourceIds(), feeds.list().pipe(Effect.map((listed) => listed.map((feed) => feed.id)))]).pipe(
        Effect.map(([own, linked]) => [...own, ...linked]),
        Effect.orElseSucceed(() => []),
      ),
  }
}

/** The event a queued write changes. A failed iCloud write waits for the user to dismiss it, not to be sent. */
function waitingEvent({ write }: QueuedWrite): string[] {
  if (write.icloud?.failure !== undefined) return []
  if (write.kind === 'update') return [keyText(write.change)]
  return write.kind === 'delete' ? [keyText(write)] : []
}

const engineLayer = Layer.effect(
  Engine,
  Effect.gen(function* () {
    const store = yield* EventDb
    const signals = yield* Signals
    return makeBlockEngine({
      io: blockIO(yield* Accounts, yield* Feeds),
      store: store.blocks,
      links: yield* BlockLinks,
      events: store,
      // Read from the store, not the queue, which needs the engine itself.
      queued: () =>
        store.pendingWrites().pipe(
          Effect.map((queued) => new Set(queued.flatMap(waitingEvent))),
          Effect.orElseSucceed(() => new Set<string>()),
        ),
      problems: yield* Problems,
      onHeld: (held) => {
        signals.emit('blocksHeld', held)
      },
      onFailing: (count) => {
        signals.emit('blocksFailing', count)
      },
      onStopped: () => {
        signals.emit('eventsChanged')
      },
    })
  }).pipe(Effect.withSpan('layers.engine')),
)

const blocksLayer = Layer.effect(
  Blocks,
  Effect.gen(function* () {
    return createBlockService(yield* BlockLinks, yield* Writers)
  }).pipe(Effect.withSpan('layers.blocks')),
)

// Changes to account calendars are shown at once and sent from a queue, so they also work without a
// connection. Changes to calendars on this Mac are local and fast, so `ipc.ts` makes them directly.
const writesLayer = Layer.effect(
  Writes,
  Effect.gen(function* () {
    const signals = yield* Signals
    const problems = yield* Problems
    return createWriteQueue({
      store: yield* EventDb,
      perform: performWith(yield* Accounts, yield* Blocks, yield* Engine, signals),
      // The queue hands the event to the engine only once its own row is gone, so the engine does not wait for it.
      onSettled: () => {
        signals.emit('eventsChanged')
        signals.emit('blocksDue')
      },
      onRefused: (message) => {
        problems.add(`Change refused: ${message}`)
        signals.emit('notice', [message])
      },
    })
  }).pipe(Effect.withSpan('layers.writes')),
)

/** The events MyCal holds for a range, from every calendar, as the window shows them, without asking the accounts. */
const heldEventsReader = Effect.gen(function* () {
  const accounts = yield* Accounts
  const mac = yield* MacHelper
  const feeds = yield* Feeds
  const writes = yield* Writes
  const links = yield* BlockLinks
  const engine = yield* Engine
  return (range: TimeRange): Effect.Effect<CalendarEvent[], unknown> =>
    Effect.gen(function* () {
      const stored = yield* accounts.storedEvents(range)
      const { events: onMac } = yield* mac.events(range)
      const { events: fromFeeds } = yield* feeds.events(range)
      return yield* asShown(writes, links, engine, [...stored, ...onMac, ...fromFeeds])
    })
}).pipe(Effect.withSpan('layers.heldEventsReader'))

const alertsLayer = Layer.effect(
  AlertTimers,
  Effect.gen(function* () {
    const accounts = yield* Accounts
    const mac = yield* MacHelper
    const feeds = yield* Feeds
    const signals = yield* Signals
    return yield* makeAlerts({
      file: inProfile('notifications.json'),
      desktop: yield* DesktopActions,
      heldEvents: yield* HeldEvents,
      reread: (event) => {
        // A feed is fetched on its own beat; what MyCal holds of it is what there is.
        const fresh = isFeedSource(event.sourceId)
          ? feeds.events(startOf(event)).pipe(Effect.map((found) => found.events))
          : isMacSource(event.sourceId)
            ? mac.events(startOf(event)).pipe(Effect.map((found) => found.events))
            : accounts.refreshEvents(event.sourceId, startOf(event))
        return fresh.pipe(Effect.map((events) => events.find((candidate) => candidate.id === event.id)))
      },
      onOpenEvent: () => {
        signals.emit('showEvent')
      },
    })
  }).pipe(Effect.withSpan('layers.alerts')),
)

const menuBarLayer = Layer.effect(
  MenuBar,
  Effect.gen(function* () {
    const alerts = yield* AlertTimers
    return yield* makeMenuBarEvents({
      file: inProfile('menu-bar.json'),
      desktop: yield* DesktopActions,
      heldEvents: yield* HeldEvents,
      openEvent: alerts.openEvent,
    })
  }).pipe(Effect.withSpan('layers.menuBar')),
)

/** Every service of the main process, each built once, with what it needs. Scoped ones end with the layer. */
export function mainLayer(testMode: TestMode | null): Layer.Layer<MainServices, StoreFailed> {
  // Test mode never uses the client built into this build: that one belongs to a real Google project.
  const googleClient = testMode ? testMode.googleClient : builtInGoogleClient()
  const base = Layer.mergeAll(
    Layer.succeed(Secrets, testMode ? plainCodec : keychainCodec),
    Layer.sync(Signals, makeSignals),
    // Closed when MyCal quits, after every service that uses it has ended.
    Layer.effect(
      EventDb,
      Problems.use((problems) => openEventStore(inProfile('events.db'), problems)),
    ),
    Layer.sync(BlockLinks, () => createLinkStore(inProfile('blocks.json'))),
    Layer.effect(
      MacHelper,
      testMode
        ? makeEventKit(testMode.helper, fakeLocator(testMode.helper))
        : makeEventKit(binPath('eventkit-helper'), moduleLocator(binPath('location.node'))),
    ),
    // A test run shows no notification, leaves the clipboard alone and opens nothing outside MyCal.
    Layer.sync(DesktopActions, () => (testMode ? recordingDesktop() : realDesktop())),
    Layer.sync(SignIn, () => signInPages(testMode ? followSignInRedirect : openExternal)),
  )
  const files = Layer.mergeAll(
    Layer.effect(
      AccountFile,
      Secrets.useSync((codec) => createAccountStore(inProfile('accounts.json'), codec)),
    ),
    Layer.effect(
      GoogleClientFile,
      Secrets.useSync((codec) => createGoogleClientStore(inProfile('google-client.json'), codec, googleClient)),
    ),
  )
  const providers = Layer.effect(
    ProviderAdapters,
    GoogleClientFile.useSync((clients) => createProviders(() => clients.current(), testMode?.google)),
  )
  return menuBarLayer.pipe(
    Layer.provideMerge(alertsLayer),
    Layer.provideMerge(Layer.effect(HeldEvents, heldEventsReader)),
    Layer.provideMerge(writesLayer),
    Layer.provideMerge(Layer.mergeAll(blocksLayer, engineLayer)),
    Layer.provideMerge(writersLayer),
    Layer.provideMerge(Layer.mergeAll(accountsLayer(testMode), feedsLayer(testMode))),
    Layer.provideMerge(providers),
    Layer.provideMerge(files),
    Layer.provideMerge(base),
    // Every service is built with it, so fibers they start report to problems.log too.
    Layer.provideMerge(reportProblems),
    Layer.provideMerge(Layer.sync(Problems, () => createProblemLog(inProfile('problems.log')))),
  )
}
