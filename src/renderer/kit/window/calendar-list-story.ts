import { useState } from 'react'

import type { CalendarListProps } from './CalendarList'

const nothing = (): undefined => undefined

/** The list without `id` if it has it, and with it if not. */
export const toggled = (ids: readonly string[], id: string): string[] =>
  ids.includes(id) ? ids.filter((other) => other !== id) : [...ids, id]

/**
 * The calendar list's props that stories share: a group's calendars fold away and come back, and the
 * actions that would leave the list do nothing.
 */
export function useStoryListProps(
  initialMuted: readonly string[] = [],
): Omit<CalendarListProps, 'isVisible' | 'colorOf' | 'onToggle'> {
  const [mutedCalendars, setMuted] = useState(initialMuted)
  const [collapsed, setCollapsed] = useState<string[]>([])
  return {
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
    onLookUpPerson: nothing,
    onRemovePerson: nothing,
    onSavePerson: nothing,
    onColor: nothing,
    onImport: nothing,
    onRequestMacAccess: nothing,
    onOpenMacSettings: nothing,
  }
}
