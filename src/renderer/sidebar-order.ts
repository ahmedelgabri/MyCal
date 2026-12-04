import type { AccountCalendar, AccountWithCalendars, CalendarFeed, MacCalendar } from '../shared/types'

/** A group of calendars in the sidebar: the user can move it as a whole, and its calendars inside it. */
export type SidebarGroup =
  | { key: string; kind: 'account'; account: AccountWithCalendars; index: number; calendars: AccountCalendar[] }
  | { key: string; kind: 'people'; calendars: AccountCalendar[] }
  | { key: string; kind: 'feeds'; calendars: CalendarFeed[] }
  | { key: string; kind: 'mac'; account: string; calendars: MacCalendar[] }

interface Listed {
  accounts: AccountWithCalendars[]
  feeds: CalendarFeed[]
  /** @deprecated Calendars on this Mac go away on 1 January 2027 (#233). Remove this with them. */
  mac: MacCalendar[]
}

/** What the user gave a place comes first, in that order. The rest follows as it was. */
function inOrder<T>(items: T[], keyOf: (item: T) => string, order: string[]): T[] {
  const place = (item: T): number => {
    const index = order.indexOf(keyOf(item))
    return index === -1 ? order.length : index
  }
  return items.toSorted((a, b) => place(a) - place(b))
}

/**
 * macOS gives some calendars, such as one subscribed to by its link, an account of their own with the
 * calendar's name. As a group of its own that is the same name twice, so these share one group.
 */
export const standsAlone = (calendar: MacCalendar, all: MacCalendar[]): boolean =>
  calendar.title === calendar.account && all.filter((other) => other.account === calendar.account).length === 1

/**
 * The sidebar's groups from top to bottom, each with its calendars. `order` holds the keys of the
 * groups and calendars the user moved. Without it: the accounts, the people, the calendars from links,
 * then the accounts on this Mac and its calendars with no account to speak of.
 */
export function sidebarGroups({ accounts, feeds, mac }: Listed, order: string[]): SidebarGroup[] {
  const sorted = <T extends { id: string }>(calendars: T[]): T[] => inOrder(calendars, (c) => c.id, order)
  const alone = mac.filter((c) => standsAlone(c, mac))
  const people = accounts.flatMap((account) => account.calendars.filter((c) => c.person))
  const groups: SidebarGroup[] = [
    ...accounts.map((account, index) => ({
      key: `account:${account.id}`,
      kind: 'account' as const,
      account,
      index,
      calendars: sorted(account.calendars.filter((c) => !c.person)),
    })),
    { key: 'people', kind: 'people' as const, calendars: sorted(people) },
    { key: 'feeds', kind: 'feeds' as const, calendars: sorted(feeds) },
    ...[
      ...Map.groupBy(
        mac.filter((c) => !alone.includes(c)),
        (c) => c.account,
      ),
    ].map(([account, calendars]) => ({
      key: `mac-account:${account}`,
      kind: 'mac' as const,
      account,
      calendars: sorted(calendars),
    })),
    {
      key: 'mac-alone',
      kind: 'mac' as const,
      account: 'Other calendars',
      calendars: sorted(alone),
    },
  ]
  return inOrder(
    groups.filter((group) => group.kind === 'account' || group.calendars.length > 0),
    (group) => group.key,
    order,
  )
}

/** `keys` with one key moved to just before, or just after, another. */
export function moved(keys: string[], key: string, target: string, after: boolean): string[] {
  const rest = keys.filter((other) => other !== key)
  return rest.toSpliced(rest.indexOf(target) + (after ? 1 : 0), 0, key)
}
