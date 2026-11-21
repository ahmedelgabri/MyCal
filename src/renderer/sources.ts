import { QueryClient } from '@tanstack/react-query'
import { createStore, type Store } from '@tanstack/react-store'

import type {
  AccountCalendar,
  AccountsResult,
  CalendarChoice,
  CalendarFeed,
  MacCalendar,
  MacCalendars,
  SourceError,
} from '../shared/types'
import { colorFor } from './colors'
import { sidebarGroups, standsAlone } from './sidebar-order'
import { readJsonSetting, writeSetting } from './storage'

const HIDDEN_KEY = 'hidden-accounts'
const COLLAPSED_KEY = 'collapsed-groups'
const ORDER_KEY = 'sidebar-order'
/** Each calendar keeps the color set in its own app; this fallback only shows before lists load. */
const FALLBACK_COLOR = '#8e8e93'

export const NO_MAC_CALENDARS: MacCalendars = { access: 'unsupported', calendars: [] }

/** macOS Calendar shows calendars without an account under "On My Mac". */
export const macAccountName = (account: string): string => (account === '' ? 'On My Mac' : account)

/** The two lists the sidebar shows, loaded from the main process and cached by TanStack Query. */
export const accountsQuery = {
  queryKey: ['accounts'],
  queryFn: async (): Promise<AccountsResult> => window.calendar.listAccounts(),
  // Refreshed on purpose after sign-in, removal or a color change, never in the background.
  staleTime: Number.POSITIVE_INFINITY,
}
export const feedsQuery = {
  queryKey: ['feeds'],
  queryFn: async (): Promise<CalendarFeed[]> => window.calendar.listFeeds(),
  staleTime: Number.POSITIVE_INFINITY,
}
export const macCalendarsQuery = {
  queryKey: ['mac-calendars'],
  queryFn: async (): Promise<MacCalendars> => window.calendar.macCalendars(),
  staleTime: Number.POSITIVE_INFINITY,
}

export interface Sources {
  client: QueryClient
  /** Calendars turned off in the sidebar, kept between launches. */
  hidden: Pick<Store<ReadonlySet<string>>, 'get' | 'subscribe'>
  /** Errors from the last event load, shown next to their account or section. */
  eventErrors: Store<SourceError[]>
  /** The groups and calendars the user moved in the sidebar, by key, in their order. */
  order: Pick<Store<string[]>, 'get' | 'subscribe'>
  /** Keeps a new order for the groups, or for the calendars of one group. */
  reorder: (keys: string[]) => void
  isVisible: (sourceId: string) => boolean
  toggle: (sourceId: string) => void
  /** The accounts whose list of calendars is folded away in the sidebar, by group key; kept between launches. */
  collapsed: Pick<Store<ReadonlySet<string>>, 'get' | 'subscribe'>
  toggleCollapsed: (key: string) => void
  /** Hides every listed calendar except this one. */
  showOnly: (sourceId: string) => void
  colorOf: (sourceId: string) => string
  labelOf: (sourceId: string) => { calendar: string; account: string }
  /** Every calendar in the sidebar, in its order. */
  calendars: () => CalendarChoice[]
  writableCalendars: () => CalendarChoice[]
  loadAccounts: () => Promise<void>
  loadMacCalendars: () => Promise<void>
  loadFeeds: () => Promise<void>
  setMacCalendars: (next: MacCalendars) => void
}

export function createSources(client: QueryClient): Sources {
  const hidden = createStore<ReadonlySet<string>>(new Set(readJsonSetting<string[]>(HIDDEN_KEY, [])))
  const setHidden = (next: ReadonlySet<string>): void => {
    hidden.setState(() => next)
    writeSetting(HIDDEN_KEY, JSON.stringify([...next]))
  }
  const collapsed = createStore<ReadonlySet<string>>(new Set(readJsonSetting<string[]>(COLLAPSED_KEY, [])))
  const order = createStore<string[]>(readJsonSetting<string[]>(ORDER_KEY, []))
  const accounts = (): AccountsResult['accounts'] =>
    client.getQueryData<AccountsResult>(accountsQuery.queryKey)?.accounts ?? []
  const mac = (): MacCalendars => client.getQueryData<MacCalendars>(macCalendarsQuery.queryKey) ?? NO_MAC_CALENDARS
  /** The account a Mac calendar is named with: none when macOS made the account for that calendar alone. */
  const macAccountOf = (calendar: MacCalendar): string =>
    standsAlone(calendar, mac().calendars) ? '' : macAccountName(calendar.account)
  // A calendar read from a link without a color of its own takes the palette, after the accounts.
  const feeds = (): (CalendarFeed & { color: string })[] =>
    (client.getQueryData<CalendarFeed[]>(feedsQuery.queryKey) ?? []).map((feed, i) => ({
      ...feed,
      color: feed.color ?? colorFor(accounts().length + i),
    }))
  // Account calendars without a provider color take the palette by account order.
  const accountCalendars = (): (AccountCalendar & { email: string; color: string })[] => {
    // Each person looked up takes the next palette color after the accounts, so they tell apart from the
    // account they are read through.
    let person = accounts().length
    return accounts().flatMap((account, i) =>
      account.calendars.map((c) => {
        const fallback = c.person ? colorFor(person) : colorFor(i)
        if (c.person) person += 1
        return { ...c, email: account.email, color: c.color ?? fallback }
      }),
    )
  }
  /** Every calendar as a choice in a list, named with its account, in the sidebar's order. */
  const choices = (): (CalendarChoice & { writable: boolean })[] => {
    const places = sidebarGroups({ accounts: accounts(), feeds: feeds(), mac: mac().calendars }, order.get()).flatMap(
      (group) => group.calendars.map((c) => c.id),
    )
    return unordered().toSorted((a, b) => places.indexOf(a.sourceId) - places.indexOf(b.sourceId))
  }
  const unordered = (): (CalendarChoice & { writable: boolean })[] => [
    ...accountCalendars().map((c) => ({
      sourceId: c.id,
      // Another person's calendar is named by its address; the account it is read through adds nothing.
      label: c.person ? c.title : `${c.title} · ${c.email}`,
      color: c.color,
      writable: c.writable,
      ...(c.primary === true ? { specialTypes: true } : {}),
    })),
    ...mac().calendars.map((c) => ({
      sourceId: c.id,
      label: macAccountOf(c) === '' ? c.title : `${c.title} · ${macAccountOf(c)}`,
      color: c.color,
      writable: c.writable,
    })),
    ...feeds().map((feed) => ({
      sourceId: feed.id,
      label: `${feed.title} · ${feed.host}`,
      color: feed.color,
      writable: false,
    })),
  ]
  const listed = (): string[] => choices().map((choice) => choice.sourceId)

  return {
    client,
    hidden,
    eventErrors: createStore<SourceError[]>([]),
    order,
    reorder(keys) {
      const next = [...order.get().filter((key) => !keys.includes(key)), ...keys]
      order.setState(() => next)
      writeSetting(ORDER_KEY, JSON.stringify(next))
    },
    isVisible: (sourceId) => !hidden.get().has(sourceId),
    collapsed,
    toggleCollapsed(key) {
      const next = new Set(collapsed.get())
      if (!next.delete(key)) next.add(key)
      collapsed.setState(() => next)
      writeSetting(COLLAPSED_KEY, JSON.stringify([...next]))
    },
    toggle(sourceId) {
      const next = new Set(hidden.get())
      if (!next.delete(sourceId)) next.add(sourceId)
      setHidden(next)
    },
    showOnly(sourceId) {
      setHidden(new Set(listed().filter((id) => id !== sourceId)))
    },
    colorOf: (sourceId) =>
      accountCalendars().find((c) => c.id === sourceId)?.color ??
      mac().calendars.find((c) => c.id === sourceId)?.color ??
      feeds().find((feed) => feed.id === sourceId)?.color ??
      FALLBACK_COLOR,
    labelOf(sourceId) {
      const fromAccount = accountCalendars().find((c) => c.id === sourceId)
      if (fromAccount) return { calendar: fromAccount.title, account: fromAccount.person ? '' : fromAccount.email }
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
    async loadAccounts() {
      await client.query({ ...accountsQuery, staleTime: 0 })
    },
    async loadMacCalendars() {
      await client.query({ ...macCalendarsQuery, staleTime: 0 })
    },
    async loadFeeds() {
      await client.query({ ...feedsQuery, staleTime: 0 })
    },
    setMacCalendars(next) {
      client.setQueryData(macCalendarsQuery.queryKey, next)
    },
  }
}
