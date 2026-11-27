/**
 * The main process's services, each under its own key, and what they share: the signals that tell the
 * window, problems.log for what goes wrong where no one waits, and timers. `layers.ts` builds them.
 */
import { Context, Effect, ErrorReporter, Schedule, type Layer } from 'effect'

import type { DesktopFailed, StoreFailed } from '../shared/errors'
import type { CalendarEvent, SyncStatus } from '../shared/types'
import type { AccountService } from './accounts/service'
import type { AccountStore, Codec } from './accounts/store'
import type { Alerts } from './alerts'
import type { BlockService, Writer } from './block-service'
import { annotateBlocks, type LinkStore } from './blocks'
import type { ProblemLog } from './debug-info'
import type { Desktop } from './desktop'
import type { FeedService } from './feeds/service'
import type { GoogleClientStore } from './google-client'
import type { EventKit } from './macos/eventkit'
import type { MenuBarEvents } from './menu-bar-events'
import { withPendingWrites, type WriteQueue } from './pending-writes'
import type { Providers } from './providers'
import type { TimeRange } from './providers/types'
import type { EventStore } from './store/event-store'

/** What the services tell the window, through `ipc.ts`, without depending on it or on each other. */
interface SignalArgs {
  /** The events MyCal holds changed. */
  eventsChanged: []
  /** An account was found signed out, or is signed in again. */
  accountsChanged: []
  syncStatus: [SyncStatus]
  /** A calendar from a link started or stopped failing. */
  feedsChanged: []
  /** Lines for the user that no request of theirs waits for. */
  notice: [string[]]
  /** The user clicked an alert. */
  showEvent: []
}

type Listener<K extends keyof SignalArgs> = (...args: SignalArgs[K]) => void

export interface SignalHub {
  emit: <K extends keyof SignalArgs>(name: K, ...args: SignalArgs[K]) => void
  on: <K extends keyof SignalArgs>(name: K, listener: Listener<K>) => void
}

/** Listeners run at once, in the order they came, as the callbacks they stand for did. */
export function makeSignals(): SignalHub {
  const listeners = new Map<keyof SignalArgs, Listener<never>[]>()
  return {
    emit(name, ...args) {
      for (const listener of listeners.get(name) ?? []) (listener as Listener<typeof name>)(...args)
    },
    on(name, listener) {
      listeners.set(name, [...(listeners.get(name) ?? []), listener])
    },
  }
}

/** Opens sign-in pages in the browser, and the last one again for the user who closed it or cannot find it. */
export interface SignInPages {
  open: (url: string) => Effect.Effect<void, DesktopFailed>
  reopen: Effect.Effect<void, DesktopFailed>
}

export class Problems extends Context.Service<Problems, ProblemLog>()('mycal/Problems') {}
export class Signals extends Context.Service<Signals, SignalHub>()('mycal/Signals') {}
/** The Keychain, or plain text in tests. */
export class Secrets extends Context.Service<Secrets, Codec>()('mycal/Secrets') {}
export class EventDb extends Context.Service<EventDb, EventStore>()('mycal/EventDb') {}
export class AccountFile extends Context.Service<AccountFile, AccountStore>()('mycal/AccountFile') {}
export class GoogleClientFile extends Context.Service<GoogleClientFile, GoogleClientStore>()(
  'mycal/GoogleClientFile',
) {}
export class BlockLinks extends Context.Service<BlockLinks, LinkStore>()('mycal/BlockLinks') {}
export class MacHelper extends Context.Service<MacHelper, EventKit>()('mycal/MacHelper') {}
export class ProviderAdapters extends Context.Service<ProviderAdapters, Providers>()('mycal/ProviderAdapters') {}
export class SignIn extends Context.Service<SignIn, SignInPages>()('mycal/SignIn') {}
/** Notifications, the clipboard and links: real, or recorded in tests. */
export class DesktopActions extends Context.Service<DesktopActions, Desktop>()('mycal/DesktopActions') {}
export class Accounts extends Context.Service<Accounts, AccountService>()('mycal/Accounts') {}
/** The writer for a calendar: the helper for one on this Mac, the account for the others. */
export class Writers extends Context.Service<Writers, (sourceId: string) => Writer>()('mycal/Writers') {}
export class Blocks extends Context.Service<Blocks, BlockService>()('mycal/Blocks') {}
export class Writes extends Context.Service<Writes, WriteQueue>()('mycal/Writes') {}
export class Feeds extends Context.Service<Feeds, FeedService>()('mycal/Feeds') {}
export class AlertTimers extends Context.Service<AlertTimers, Alerts>()('mycal/AlertTimers') {}
export class MenuBar extends Context.Service<MenuBar, MenuBarEvents>()('mycal/MenuBar') {}
/** The events MyCal holds for a range, from every calendar, as the window shows them, without asking the accounts. */
export class HeldEvents extends Context.Service<
  HeldEvents,
  (range: TimeRange) => Effect.Effect<CalendarEvent[], unknown>
>()('mycal/HeldEvents') {}

export type MainServices =
  | Problems
  | Signals
  | Secrets
  | EventDb
  | AccountFile
  | GoogleClientFile
  | BlockLinks
  | MacHelper
  | ProviderAdapters
  | SignIn
  | DesktopActions
  | Accounts
  | Writers
  | Blocks
  | Writes
  | Feeds
  | AlertTimers
  | MenuBar
  | HeldEvents

/**
 * Writes what no one else would see to problems.log: a defect, or a failure in a fiber nothing waits for.
 * The log leaves out mail addresses.
 */
export const reportProblems: Layer.Layer<never, never, Problems> = ErrorReporter.layer([
  Problems.useSync((problems) =>
    ErrorReporter.make(({ error }) => {
      problems.add(`Unexpected: ${String(error)}`)
    }),
  ),
])

/** Runs `effect` for what it does. What goes wrong in it, which no caller is there to see, goes to problems.log. */
export const reported = <A, E, R>(
  effect: Effect.Effect<A, E, R>,
  options?: { defectsOnly: boolean },
): Effect.Effect<void, never, R> => effect.pipe(Effect.withErrorReporting(options), Effect.ignoreCause)

/**
 * Runs `tick` every `ms`, as `setInterval` did: the first after one wait, and each in a fiber of its own, so
 * a slow tick holds back neither the next nor the end of the beat. Interrupting the beat stops the ticks to
 * come; one that runs ends on its own. A tick that fails goes to problems.log, and the beat goes on.
 */
export const every = <E, R>(ms: number, tick: Effect.Effect<unknown, E, R>): Effect.Effect<void, never, R> =>
  Effect.schedule(Effect.forkDetach(reported(tick)), Schedule.spaced(ms)).pipe(Effect.asVoid)

/** Events as the window shows them: with the changes that wait to be sent, and with blocks marked. */
export const asShown = (
  writes: WriteQueue,
  links: LinkStore,
  events: CalendarEvent[],
): Effect.Effect<CalendarEvent[], StoreFailed> =>
  Effect.all([links.list(), writes.pending()]).pipe(
    Effect.map(([linked, pending]) => annotateBlocks(withPendingWrites(events, pending), linked)),
  )
