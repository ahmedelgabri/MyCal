import type { CalendarChoice } from '../shared/types'
import { drawable } from './colors'
import type { ListOption } from './kit/list-option'

/**
 * Calendars as a list shows them: the calendar's name with its color, under its account. The calendars
 * of one account stand together, the accounts in the order they first come.
 */
export function calendarOptions(calendars: CalendarChoice[]): ListOption<string>[] {
  const accounts = [...new Set(calendars.map((calendar) => calendar.account?.id))]
  return calendars
    .toSorted((a, b) => accounts.indexOf(a.account?.id) - accounts.indexOf(b.account?.id))
    .map(({ sourceId, title, color, account }) => ({
      value: sourceId,
      label: title,
      color: drawable(color),
      ...(account && { hint: account.name, group: { id: account.id, name: account.name, detail: account.from } }),
    }))
}
