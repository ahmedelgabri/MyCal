import { useAtomValue } from '@effect/atom-react'
import { useState } from 'react'
import type { JSX } from 'react'

import { useContactSuggestions } from './contact-suggestions'
import { CalendarList, PersonSearch as PersonSearchView } from './kit/window/CalendarList'
import type { CalendarListProps } from './kit/window/CalendarList'
import { sidebarGroups } from './sidebar-order'
import { accountsAnswer, feedsAnswer, macCalendarsAnswer, NO_MAC_CALENDARS, type Sources } from './sources'

export { AddAccount } from './kit/window/CalendarList'

export type CalendarSourcesProps = Omit<
  CalendarListProps,
  'isVisible' | 'colorOf' | 'onToggle' | 'isCollapsed' | 'onCollapse'
> & { sources: Sources; onDismissWriteIssue: (key: number) => void }

/** The field that shows another person's calendar. It stays above the scrolling lists. */
export function PersonSearch({ onLookUpPerson }: Pick<CalendarSourcesProps, 'onLookUpPerson'>): JSX.Element | null {
  const accounts = useAtomValue(accountsAnswer)?.accounts ?? []
  const [query, setQuery] = useState('')
  const suggestions = useContactSuggestions(query)
  // A person's calendar is read through an account, so without one there is nobody to look up.
  if (!accounts.some((account) => account.provider === 'google')) return null
  return <PersonSearchView suggestions={suggestions} onQuery={setQuery} onLookUpPerson={onLookUpPerson} />
}

/** The sidebar's calendar lists with what the accounts, this Mac and the links give. */
export function CalendarSources({ sources, onDismissWriteIssue, ...on }: CalendarSourcesProps): JSX.Element {
  const accounts = useAtomValue(accountsAnswer)
  const mac = useAtomValue(macCalendarsAnswer) ?? NO_MAC_CALENDARS
  const feeds = useAtomValue(feedsAnswer) ?? []
  // Listing calendars and loading events fail independently; show both so neither hides the other.
  const errors = [...(accounts?.errors ?? []), ...useAtomValue(sources.eventErrors)]
  // Subscribing here draws the rows again when a calendar is shown or hidden.
  useAtomValue(sources.hidden)
  const order = useAtomValue(sources.order)
  const collapsed = useAtomValue(sources.collapsed)
  return (
    <>
      {errors
        .filter(({ readWarning }) => readWarning === true)
        .map(({ sourceId, message }) => (
          <p key={sourceId} role="status" className="mx-2 text-xs">
            {message}
          </p>
        ))}
      {errors.flatMap(({ message, writeIssue }) =>
        writeIssue === undefined
          ? []
          : [
              <div key={writeIssue} className="mx-2 my-1 rounded border border-(--mc-line) p-2 text-xs">
                <p role="status" className="wrap-anywhere">
                  {message}
                </p>
                <button type="button" className="mt-1 underline" onClick={() => onDismissWriteIssue(writeIssue)}>
                  Dismiss
                </button>
              </div>,
            ],
      )}
      <CalendarList
        {...on}
        groups={sidebarGroups({ accounts: accounts?.accounts ?? [], feeds, mac: mac.calendars }, order)}
        errors={errors.filter(({ writeIssue, readWarning }) => writeIssue === undefined && readWarning !== true)}
        mac={mac}
        isVisible={sources.isVisible}
        colorOf={sources.colorOf}
        onToggle={sources.toggle}
        isCollapsed={(key) => collapsed.has(key)}
        onCollapse={sources.toggleCollapsed}
        onReorder={sources.reorder}
      />
    </>
  )
}
