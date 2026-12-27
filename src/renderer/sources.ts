import { Effect, Option, Schema } from 'effect'
import { Atom } from 'effect/reactivity'

import { FALLBACK_COLOR, PROVIDER_LABELS } from '../shared/sources'
import type {
  Account,
  AccountCalendar,
  AccountsResult,
  CalendarChoice,
  CalendarFeed,
  MacCalendar,
  MacCalendars,
  SourceError,
} from '../shared/types'
import { answerOf, askAgain, askedList } from './asked-list'
import { calendar, type RequestFailed } from './calendar-api'
import type { CalendarLook } from './calendar-events'
import { colorFor } from './colors'
import { keptAtom, registry } from './registry'
import { sidebarGroups, standsAlone } from './sidebar-order'
import { readJsonSetting, writeSetting } from './storage'

const HIDDEN_KEY = 'hidden-accounts'
const COLLAPSED_KEY = 'collapsed-groups'
const ORDER_KEY = 'sidebar-order'
/** Remembered calendar colors so the first render draws events in their real colors before lists arrive. */
const COLORS_KEY = 'calendar-colors'
/** Each calendar keeps the color set in its own app; this fallback only shows before lists load. */

/** @deprecated Calendars on this Mac go away on 1 January 2027 (#233). Remove this with them. */
export const NO_MAC_CALENDARS: MacCalendars = { access: 'unsupported', calendars: [] }

/**
 * macOS Calendar shows calendars without an account under "On My Mac".
 *
 * @deprecated Calendars on this Mac go away on 1 January 2027 (#233). Remove this with them.
 */
export const macAccountName = (account: string): string => (account === '' ? 'On My Mac' : account)

/**
 * The lists the sidebar shows, from the main process. Asked for again on purpose after a sign-in, a removal
 * or a color change, never in the background.
 */
const accountsList = askedList(calendar.listAccounts())
const feedsList = askedList(calendar.listFeeds())
/** @deprecated Calendars on this Mac go away on 1 January 2027 (#233). Remove this with them. */
const macCalendarsList = askedList(calendar.macCalendars())
export const accountsAnswer = answerOf(accountsList)
export const feedsAnswer = answerOf(feedsList)
/** @deprecated Calendars on this Mac go away on 1 January 2027 (#233). Remove this with them. */
export const macCalendarsAnswer = answerOf(macCalendarsList)
/** Whether a Google account is connected: other people's calendars, and some settings, work only with one. */
export const hasGoogle = Atom.keepAlive(
  Atom.make((get) => (get(accountsAnswer)?.accounts ?? []).some((account) => account.provider === 'google')),
)

const accounts = (): AccountsResult['accounts'] => registry.get(accountsAnswer)?.accounts ?? []
/** @deprecated Calendars on this Mac go away on 1 January 2027 (#233). Remove this with them. */
const mac = (): MacCalendars => registry.get(macCalendarsAnswer) ?? NO_MAC_CALENDARS

/**
 * The account a Mac calendar is named with: none when macOS made the account for that calendar alone.
 *
 * @deprecated Calendars on this Mac go away on 1 January 2027 (#233). Remove this with them.
 */
const macAccountOf = (macCalendar: MacCalendar): string =>
  standsAlone(macCalendar, mac().calendars) ? '' : macAccountName(macCalendar.account)
// A calendar read from a link without a color of its own takes the palette, after the accounts.
const feeds = (): (CalendarFeed & { color: string })[] =>
  (registry.get(feedsAnswer) ?? []).map((feed, i) => ({
    ...feed,
    color: feed.color ?? colorFor(accounts().length + i),
  }))

// Account calendars without a provider color take the palette by account order.
const accountCalendars = (): (AccountCalendar & { account: Account; color: string })[] => {
  // Each person looked up takes the next palette color after the accounts, so they tell apart from the
  // account they are read through.
  let person = accounts().length
  return accounts().flatMap((account, i) =>
    account.calendars.map((c) => {
      const fallback = c.person ? colorFor(person) : colorFor(i)
      if (c.person) person += 1
      return { ...c, account, color: c.color ?? fallback }
    }),
  )
}

const unordered = (): (CalendarChoice & { writable: boolean })[] => [
  ...accountCalendars().map((c) => ({
    sourceId: c.id,
    title: c.title,
    // Another person's calendar is named by its address; the account it is read through adds nothing.
    ...(c.person
      ? {}
      : { account: { id: c.account.id, name: c.account.email, from: PROVIDER_LABELS[c.account.provider] } }),
    color: c.color,
    writable: c.writable,
    ...(c.primary === true ? { specialTypes: true } : {}),
    ...(c.canAddMeet === undefined ? {} : { canAddMeet: c.canAddMeet }),
    ...(c.canInvite === true ? { canInvite: true } : {}),
    ...(c.canMove === true ? { canMove: true } : {}),
  })),
  ...mac().calendars.map((c) => ({
    sourceId: c.id,
    title: c.title,
    // macOS Calendar gives MyCal an account's name, not its ID.
    ...(macAccountOf(c) === '' ? {} : { account: { id: `mac:${c.account}`, name: macAccountOf(c), from: 'This Mac' } }),
    color: c.color,
    writable: c.writable,
  })),
  ...feeds().map((feed) => ({
    sourceId: feed.id,
    title: feed.title,
    account: { id: feed.id, name: feed.host, from: 'From a link' },
    color: feed.color,
    writable: false,
  })),
]

export interface Sources {
  /** Account calendar IDs remembered from the last launch, to detect added or removed calendars on startup. */
  cachedAccountCalendarIds: ReadonlySet<string>
  /** Calendars turned off in the sidebar, kept between launches. */
  hidden: Atom.Atom<ReadonlySet<string>>
  /** Errors from the last event load, shown next to their account or section. */
  eventErrors: Atom.Writable<SourceError[]>
  /** The groups and calendars the user moved in the sidebar, by key, in their order. */
  order: Atom.Atom<string[]>
  /** Keeps a new order for the groups, or for the calendars of one group. */
  reorder: (keys: string[]) => void
  isVisible: (sourceId: string) => boolean
  toggle: (sourceId: string) => void
  /** The accounts whose list of calendars is folded away in the sidebar, by group key; kept between launches. */
  collapsed: Atom.Atom<ReadonlySet<string>>
  toggleCollapsed: (key: string) => void
  /** Hides every listed calendar except this one. */
  showOnly: (sourceId: string) => void
  colorOf: (sourceId: string) => string
  /** Which calendars show, in which color and order, for what draws their events. */
  look: Atom.Atom<CalendarLook>
  labelOf: (sourceId: string) => { calendar: string; account: string }
  /** Every calendar in the sidebar, in its order. */
  calendars: () => CalendarChoice[]
  writableCalendars: () => CalendarChoice[]
  /** Seeds the sidebar immediately from stored calendar lists in SQLite before the live network refresh finishes. */
  seedAccounts: Effect.Effect<void, RequestFailed>
  /** Asks the main process for each list again, and ends when it is there. */
  loadAccounts: Effect.Effect<void, RequestFailed>
  /** @deprecated Calendars on this Mac go away on 1 January 2027 (#233). Remove this with them. */
  loadMacCalendars: Effect.Effect<void, RequestFailed>
  loadFeeds: Effect.Effect<void, RequestFailed>
  /** @deprecated Calendars on this Mac go away on 1 January 2027 (#233). Remove this with them. */
  setMacCalendars: (next: MacCalendars) => void
}

/** Calendar IDs, as the sidebar stores its lists. */
const Names = Schema.mutable(Schema.Array(Schema.String))
const CachedColors = Schema.Record(Schema.String, Schema.String)

export function createSources(): Sources {
  const hidden = keptAtom<ReadonlySet<string>>(new Set(readJsonSetting(HIDDEN_KEY, Names, [])))
  const setHidden = (next: ReadonlySet<string>): void => {
    registry.set(hidden, next)
    writeSetting(HIDDEN_KEY, JSON.stringify([...next]))
  }
  const collapsed = keptAtom<ReadonlySet<string>>(new Set(readJsonSetting(COLLAPSED_KEY, Names, [])))
  const order = keptAtom<string[]>(readJsonSetting(ORDER_KEY, Names, []))
  const cachedColors = readJsonSetting(COLORS_KEY, CachedColors, {})
  const cachedAccountCalendarIds = new Set(
    Object.keys(cachedColors).filter((id) => !id.startsWith('mac:') && !id.startsWith('ics:')),
  )
  /** Every calendar as a choice in a list, named with its account, in the sidebar's order. */
  const choicesAtom = Atom.keepAlive(
    Atom.make((get) => {
      const accs = get(accountsAnswer)?.accounts ?? []
      const feedList = get(feedsAnswer) ?? []
      const macList = (get(macCalendarsAnswer) ?? NO_MAC_CALENDARS).calendars
      const places = sidebarGroups({ accounts: accs, feeds: feedList, mac: macList }, get(order)).flatMap((group) =>
        group.calendars.map((c) => c.id),
      )
      const rank = new Map(places.map((id, i) => [id, i]))
      return unordered().toSorted((a, b) => (rank.get(a.sourceId) ?? -1) - (rank.get(b.sourceId) ?? -1))
    }),
  )
  let lastWrittenColors = JSON.stringify(cachedColors)
  const colorMapAtom = Atom.keepAlive(
    Atom.make((get) => {
      // Depend on all sources so updates refresh the map; feeds() and accountCalendars() fill palette fallbacks.
      const feedsLoaded = get(feedsAnswer)
      const accountsLoaded = get(accountsAnswer)
      const macLoaded = get(macCalendarsAnswer)
      const allLoaded = feedsLoaded !== undefined && accountsLoaded !== undefined && macLoaded !== undefined
      const map = new Map<string, string>(allLoaded ? [] : Object.entries(cachedColors))
      for (const feed of feeds()) map.set(feed.id, feed.color)
      for (const c of (macLoaded ?? NO_MAC_CALENDARS).calendars) {
        if (c.color !== undefined) map.set(c.id, c.color)
      }
      for (const c of accountCalendars()) map.set(c.id, c.color)
      if (feedsLoaded !== undefined || accountsLoaded !== undefined || macLoaded !== undefined) {
        const serialized = JSON.stringify(Object.fromEntries(map))
        if (serialized !== lastWrittenColors) {
          lastWrittenColors = serialized
          writeSetting(COLORS_KEY, serialized)
        }
      }
      return map
    }),
  )
  const orderMapAtom = Atom.keepAlive(
    Atom.make((get) => new Map(get(choicesAtom).map((choice, index) => [choice.sourceId, index]))),
  )
  const look = Atom.keepAlive(
    Atom.make((get): CalendarLook => {
      const off = get(hidden)
      const colors = get(colorMapAtom)
      const places = get(orderMapAtom)
      return {
        isVisible: (sourceId) => !off.has(sourceId),
        colorOf: (sourceId) => colors.get(sourceId) ?? FALLBACK_COLOR,
        orderOf: (sourceId) => places.get(sourceId) ?? -1,
      }
    }),
  )
  const choices = (): (CalendarChoice & { writable: boolean })[] => registry.get(choicesAtom)
  const listed = (): string[] => choices().map((choice) => choice.sourceId)

  return {
    cachedAccountCalendarIds,
    hidden,
    eventErrors: keptAtom<SourceError[]>([]),
    order,
    reorder(keys) {
      const next = [...registry.get(order).filter((key) => !keys.includes(key)), ...keys]
      registry.set(order, next)
      writeSetting(ORDER_KEY, JSON.stringify(next))
    },
    look,
    isVisible: (sourceId) => registry.get(look).isVisible(sourceId),
    collapsed,
    toggleCollapsed(key) {
      const next = new Set(registry.get(collapsed))
      if (!next.delete(key)) next.add(key)
      registry.set(collapsed, next)
      writeSetting(COLLAPSED_KEY, JSON.stringify([...next]))
    },
    toggle(sourceId) {
      const next = new Set(registry.get(hidden))
      if (!next.delete(sourceId)) next.add(sourceId)
      setHidden(next)
    },
    showOnly(sourceId) {
      setHidden(new Set(listed().filter((id) => id !== sourceId)))
    },
    colorOf: (sourceId) => registry.get(look).colorOf(sourceId),
    labelOf(sourceId) {
      const fromAccount = accountCalendars().find((c) => c.id === sourceId)
      if (fromAccount)
        return { calendar: fromAccount.title, account: fromAccount.person ? '' : fromAccount.account.email }
      const feed = feeds().find((f) => f.id === sourceId)
      if (feed) return { calendar: feed.title, account: feed.host }
      const fromMac = mac().calendars.find((c) => c.id === sourceId)
      return fromMac
        ? { calendar: fromMac.title, account: macAccountOf(fromMac) }
        : { calendar: 'Calendar', account: '' }
    },
    calendars: () => choices().map(({ writable: _writable, ...choice }) => choice),
    writableCalendars: () =>
      choices()
        .filter((choice) => choice.writable)
        .map(({ writable: _writable, ...choice }) => choice),
    seedAccounts: calendar.listAccounts(true).pipe(
      Effect.tap((cached) =>
        Effect.sync(() => {
          if (
            cached.accounts.some((account) => account.calendars.length > 0) &&
            registry.get(accountsAnswer) === undefined
          ) {
            registry.set(accountsList, Option.some(cached))
          }
        }),
      ),
      Effect.asVoid,
    ),
    loadAccounts: askAgain(registry, accountsList),
    loadMacCalendars: askAgain(registry, macCalendarsList),
    loadFeeds: askAgain(registry, feedsList),
    setMacCalendars(next) {
      registry.set(macCalendarsList, Option.some(next))
    },
  }
}
