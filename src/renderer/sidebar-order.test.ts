import { describe, expect, it } from 'vitest'

import type { AccountWithCalendars } from '../shared/types'
import { moved, sidebarGroups } from './sidebar-order'

const account = (id: string, calendars: string[]): AccountWithCalendars => ({
  id,
  email: `${id}@example.com`,
  provider: 'google',
  calendars: calendars.map((name) => ({ id: `${id}/${name}`, title: name, writable: true })),
})

const listed = {
  accounts: [account('a', ['main', 'team']), account('b', ['main'])],
  feeds: [{ id: 'ics:1', title: 'Holidays', host: 'example.com' }],
  mac: [{ id: 'mac:home', title: 'Home', account: 'iCloud', color: '#fff', writable: true }],
}

const macCalendar = (title: string, source: string): (typeof listed.mac)[number] => ({
  id: `mac:${title}`,
  title,
  account: source,
  color: '#fff',
  writable: false,
})

const shape = (order: string[]): string[] =>
  sidebarGroups(listed, order).map((group) => `${group.key}[${group.calendars.map((c) => c.id).join(',')}]`)

describe('sidebarGroups', () => {
  it('lists accounts, links and this Mac, and leaves out a group with nobody in it', () => {
    expect(shape([])).toEqual([
      'account:a[a/main,a/team]',
      'account:b[b/main]',
      'feeds[ics:1]',
      'mac-account:iCloud[mac:home]',
    ])
  })

  it('puts the calendars that macOS gives an account of their own, named like them, in one group', () => {
    const groups = sidebarGroups(
      {
        accounts: [],
        feeds: [],
        mac: [macCalendar('Home', 'iCloud'), macCalendar('On-call', 'On-call'), macCalendar('Holidays', 'Holidays')],
      },
      [],
    )
    expect(groups.map((group) => `${group.key}[${group.calendars.map((c) => c.id).join(',')}]`)).toEqual([
      'mac-account:iCloud[mac:Home]',
      'mac-alone[mac:On-call,mac:Holidays]',
    ])
  })

  it('puts what the user moved first, in their order, and keeps the rest as it was', () => {
    expect(shape(['a/team', 'mac-account:iCloud', 'account:b'])).toEqual([
      'mac-account:iCloud[mac:home]',
      'account:b[b/main]',
      'account:a[a/team,a/main]',
      'feeds[ics:1]',
    ])
  })
})

describe('moved', () => {
  it('moves a key to before or after another', () => {
    expect(moved(['a', 'b', 'c'], 'c', 'a', false)).toEqual(['c', 'a', 'b'])
    expect(moved(['a', 'b', 'c'], 'a', 'b', true)).toEqual(['b', 'a', 'c'])
  })
})
