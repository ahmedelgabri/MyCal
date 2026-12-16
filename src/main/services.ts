/**
 * The main process's services, each under its own key, and what they share: the signals that tell the
 * window, problems.log for what goes wrong where no one waits, and timers. `layers.ts` builds them.
 */
import { Cause, Context, Effect, ErrorReporter, Logger, LogLevel, Schedule, type Layer } from 'effect'
import type { StackFrame } from 'effect/References'

import type { AskedBlocks } from '../shared/api'
import type { DesktopFailed, StoreFailed } from '../shared/errors'
import type { BlockStop, CalendarEvent, SyncStatus } from '../shared/types'
import type { AccountService } from './accounts/service'
import type { AccountStore, Codec } from './accounts/store'
import type { Alerts } from './alerts'
import type { BlockService, Writer } from './block-service'
import { annotateBlocks, type LinkStore } from './blocks'
import type { ProblemLog } from './debug-info'
import type { Desktop } from './desktop'
import type { BlockEngine } from './engine/engine'
import { keyText } from './engine/record'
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
  /** The write queue settled a write: the blocks of its event are checked now. */
  blocksDue: []
  /** The block deletes that wait for the user's answer. */
  blocksHeld: [AskedBlocks]
  /** How many blocks MyCal could not update for a while. */
  blocksFailing: [number]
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
/** The engine that makes blocks follow their originals; see `engine/engine.ts`. */
export class Engine extends Context.Service<Engine, BlockEngine>()('mycal/Engine') {}
export class Writes extends Context.Service<Writes, WriteQueue>()('mycal/Writes') {}
export class Feeds extends Context.Service<Feeds, FeedService>()('mycal/Feeds') {}
export class AlertTimers extends Context.Service<AlertTimers, Alerts>()('mycal/AlertTimers') {}
export class MenuBar extends Context.Service<MenuBar, MenuBarEvents>()('mycal/MenuBar') {}
/** The events MyCal holds for a range, from every calendar, as the window shows them, without asking the accounts. */
export class HeldEvents extends Context.Service<
  HeldEvents,
  (range: TimeRange) => Effect.Effect<CalendarEvent[], StoreFailed>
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
  | Engine
  | Writes
  | Feeds
  | AlertTimers
  | MenuBar
  | HeldEvents

/** The named effects a failure came through, the nearest first: the frames Effect keeps with its cause. */
const pathOf = (cause: Cause.Cause<unknown>): string => {
  const names = new Set<string>()
  const add = (frame: StackFrame | undefined): void => {
    if (frame === undefined) return
    // `Effect.fn` keeps a second frame for where the function was defined.
    if (!frame.name.endsWith(' (definition)')) names.add(frame.name)
    add(frame.parent)
  }
  for (const reason of cause.reasons) add(Context.getOrUndefined(Cause.reasonAnnotations(reason), Cause.StackTrace))
  return names.size === 0 ? '' : `, in ${[...names].join(' < ')}`
}

/**
 * Writes what no one else would see to problems.log: a defect, or a failure in a fiber nothing waits for,
 * with the named functions it came through. The log leaves out mail addresses.
 */
export const reportProblems: Layer.Layer<never, never, Problems> = ErrorReporter.layer([
  Problems.useSync((problems) =>
    ErrorReporter.make(({ error, cause }) => {
      problems.add(`Unexpected: ${String(error)}${pathOf(cause)}`)
    }),
  ),
])

/**
 * Writes each warning and error an effect logs to problems.log, and nothing else: `Effect.logWarning` is
 * how the main process notes a problem for the debug report.
 */
export const logProblems: Layer.Layer<never, never, Problems> = Logger.layer([
  Problems.useSync((problems) =>
    Logger.make(({ logLevel, message }) => {
      if (!LogLevel.isGreaterThanOrEqualTo(logLevel, 'Warn')) return
      problems.add((Array.isArray(message) ? message : [message]).map(String).join(' '))
    }),
  ),
])

/** Runs `effect` for what it does. What goes wrong in it, which no caller is there to see, goes to problems.log. */
export const reported = <A, E, R>(
  effect: Effect.Effect<A, E, R>,
  options?: { defectsOnly: boolean },
): Effect.Effect<void, never, R> =>
  // oxlint-disable-next-line mycal/logged-ignore -- `withErrorReporting` has put it in problems.log.
  effect.pipe(Effect.withErrorReporting(options), Effect.ignoreCause)

/**
 * Runs `tick` every `ms`, as `setInterval` did: the first after one wait, and each in a fiber of its own, so
 * a slow tick holds back neither the next nor the end of the beat. Interrupting the beat stops the ticks to
 * come; one that runs ends on its own. A tick that fails goes to problems.log, and the beat goes on.
 */
export const every = <E, R>(ms: number, tick: Effect.Effect<unknown, E, R>): Effect.Effect<void, never, R> =>
  Effect.schedule(Effect.forkDetach(reported(tick)), Schedule.spaced(ms)).pipe(Effect.asVoid)

/**
 * Marks the blocks MyCal does not update now. One changed elsewhere is deleted as an event, with what
 * the user could do to it before it was marked as a block.
 */
const markStopped = (
  before: CalendarEvent[],
  marked: CalendarEvent[],
  stopped: ReadonlyMap<string, BlockStop>,
): CalendarEvent[] => {
  const byKey = new Map(before.map((event) => [keyText(event), event]))
  return marked.map((event) => {
    const key = keyText(event)
    const blockStopped = event.blockOf && stopped.get(key)
    const hasStoppedRef = event.blocks?.some((ref) => stopped.has(keyText(ref))) ?? false
    if (!blockStopped && !hasStoppedRef) return event
    const organizer = blockStopped === 'changed' && byKey.get(key)?.editable === true
    const deletable = blockStopped === 'changed' ? (event.deletable ?? organizer) : undefined
    const blocks = event.blocks?.map((ref) => {
      const why = stopped.get(keyText(ref))
      return why ? { ...ref, stopped: why } : ref
    })
    return {
      ...event,
      ...(blockStopped ? { blockStopped } : {}),
      ...(deletable === undefined ? {} : { deletable }),
      ...(organizer ? { blockOrganizer: true as const } : {}),
      ...(blocks ? { blocks } : {}),
    }
  })
}

/**
 * Events as the window shows them: with the changes that wait to be sent, and with blocks marked, by
 * their tags and by the links still in `blocks.json`.
 */
export const asShown = Effect.fn('services.asShown')(function* (
  writes: WriteQueue,
  links: LinkStore,
  engine: BlockEngine,
  events: CalendarEvent[],
): Effect.fn.Return<CalendarEvent[], StoreFailed> {
  const shown = withPendingWrites(events, yield* writes.pending())
  const [{ links: tagged, stopped }, savedLinks] = yield* Effect.all([engine.shown(shown), links.list()], {
    concurrency: 'unbounded',
  })
  const marked = annotateBlocks(shown, [...savedLinks, ...tagged])
  return stopped.size === 0 ? marked : markStopped(shown, marked, stopped)
})
