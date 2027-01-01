import { useState } from 'react'

import type { AccountCalendar } from '../../../shared/types'
import { sidebarGroups, type SidebarGroup } from '../../sidebar-order'
import type { CalendarListProps, PersonSearch } from './CalendarList'

const CONTACTS = [
  { name: 'Joanna Meyer', email: 'joanna@studio.example' },
  { name: 'Jonas Sørensen', email: 'jonas@studio.example' },
  { name: 'Lena Kovač', email: 'lena@client.example' },
]

export function person(title: string, saved: boolean): AccountCalendar {
  return { id: `person:${title}`, title, writable: false, person: { saved } }
}

const nothing = (): undefined => undefined

/** The list without `id` if it has it, and with it if not. */
export const toggled = (ids: readonly string[], id: string): string[] =>
  ids.includes(id) ? ids.filter((other) => other !== id) : [...ids, id]

/**
 * The calendar list's props that stories share: a group's calendars fold away and come back, and the
 * actions that would leave the list do nothing.
 */
export function useStoryListProps(
  listed: Parameters<typeof sidebarGroups>[0],
  order: string[],
  initialMuted: readonly string[],
  initialPeople: AccountCalendar[] = [],
): {
  groups: SidebarGroup[]
  search: Parameters<typeof PersonSearch>[0] | null
  props: Omit<CalendarListProps, 'isVisible' | 'colorOf' | 'onToggle'>
} {
  const [query, setQuery] = useState('')
  const [people, setPeople] = useState(initialPeople)
  const google = listed.accounts.find((account) => account.provider === 'google')
  const accounts = listed.accounts.map((account) =>
    account === google ? { ...account, calendars: [...account.calendars, ...people] } : account,
  )
  const onLookUpPerson = (address: string): void => {
    const found = person(address, true)
    setPeople((now) => [...now.filter((p) => p.id !== found.id), found])
  }
  const suggestions = CONTACTS.filter(({ name, email }) =>
    `${name} ${email}`.toLowerCase().includes(query.trim().toLowerCase()),
  )
  const [mutedCalendars, setMuted] = useState(initialMuted)
  const [collapsed, setCollapsed] = useState<string[]>([])
  return {
    groups: sidebarGroups({ ...listed, accounts }, order),
    search: google ? { suggestions, onQuery: setQuery, onLookUpPerson } : null,
    props: {
      mutedCalendars,
      onToggleMuted: (id) => setMuted((now) => toggled(now, id)),
      isCollapsed: (key) => collapsed.includes(key),
      onCollapse: (key) => {
        setCollapsed((now) => toggled(now, key))
      },
      onReconnect: nothing,
      onRemoveAccount: nothing,
      onAdd: nothing,
      onRemoveFeed: nothing,
      onLookUpPerson,
      onRemovePerson: (id) => setPeople((now) => now.filter((p) => p.id !== id)),
      onSavePerson: (id) => setPeople((now) => now.map((p) => (p.id === id ? { ...p, person: { saved: true } } : p))),
      onColor: nothing,
      onImport: nothing,
    },
  }
}
