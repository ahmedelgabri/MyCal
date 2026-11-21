import { useQuery } from '@tanstack/react-query'
import { useSelector } from '@tanstack/react-store'
import { useState } from 'react'
import type { JSX } from 'react'

import { useContactSuggestions } from './contact-suggestions'
import { CalendarList, PersonSearch as PersonSearchView } from './kit/window/CalendarList'
import type { CalendarListProps } from './kit/window/CalendarList'
import { sidebarGroups } from './sidebar-order'
import { accountsQuery, feedsQuery, macCalendarsQuery, NO_MAC_CALENDARS, type Sources } from './sources'

export { AddAccount } from './kit/window/CalendarList'

export type CalendarSourcesProps = Omit<
  CalendarListProps,
  'isVisible' | 'colorOf' | 'onToggle' | 'isCollapsed' | 'onCollapse'
> & { sources: Sources }

/** The field that shows another person's calendar. It stays above the scrolling lists. */
export function PersonSearch({ onLookUpPerson }: Pick<CalendarSourcesProps, 'onLookUpPerson'>): JSX.Element | null {
  const accounts = useQuery(accountsQuery).data?.accounts ?? []
  const [query, setQuery] = useState('')
  const suggestions = useContactSuggestions(query)
  // A person's calendar is read through an account, so without one there is nobody to look up.
  if (accounts.length === 0) return null
  return <PersonSearchView suggestions={suggestions} onQuery={setQuery} onLookUpPerson={onLookUpPerson} />
}

/** The sidebar's calendar lists with what the accounts, this Mac and the links give. */
export function CalendarSources({ sources, ...on }: CalendarSourcesProps): JSX.Element {
  const accounts = useQuery(accountsQuery).data
  const mac = useQuery(macCalendarsQuery).data ?? NO_MAC_CALENDARS
  const feeds = useQuery(feedsQuery).data ?? []
  // Listing calendars and loading events fail independently; show both so neither hides the other.
  const errors = [...(accounts?.errors ?? []), ...useSelector(sources.eventErrors)]
  // Subscribing here draws the rows again when a calendar is shown or hidden.
  useSelector(sources.hidden)
  const order = useSelector(sources.order)
  const collapsed = useSelector(sources.collapsed)
  return (
    <CalendarList
      {...on}
      groups={sidebarGroups({ accounts: accounts?.accounts ?? [], feeds, mac: mac.calendars }, order)}
      errors={errors}
      mac={mac}
      isVisible={sources.isVisible}
      colorOf={sources.colorOf}
      onToggle={sources.toggle}
      isCollapsed={(key) => collapsed.has(key)}
      onCollapse={sources.toggleCollapsed}
      onReorder={sources.reorder}
    />
  )
}
