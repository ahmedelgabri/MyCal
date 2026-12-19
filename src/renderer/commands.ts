import { ranked } from '../shared/search'
import type { Contact } from '../shared/types'
import { parseDate } from './go-to-date'

export interface Command {
  id: string
  label: string
  /** Shown at the end of the line: the key that does the same, what the command acts on, or a setting's value. */
  hint?: string
  run: () => void
  /** A setting, or an action of Settings: listed under Settings, and only once something is typed. */
  setting?: boolean
  /** More words that find it, such as the group it is in. */
  keywords?: string
  /** The values to pick from in a second step; picking the command itself then runs nothing. */
  values?: CommandValue[]
}

/** One value of a setting, in the command menu's second step. */
interface CommandValue {
  id: string
  label: string
  /** The value the setting has now. */
  current: boolean
  run: () => void
}

export interface CommandContext {
  now: Date
  /** Whether this Mac writes dates day first, as in 18/11. */
  dayFirst: boolean
  dayCount: number
  /** Whether another person's calendar can be shown: that needs a Google account. */
  people: boolean
  /** The key for an action, as shown to the user; empty when it has none. */
  keyFor: (
    action: 'today' | 'dayView' | 'weekView' | 'monthView' | 'yearView' | 'settings' | 'toggleSidebar' | 'refresh',
  ) => string
  goTo: (date: Date) => void
  showView: (view: 'timeGridDay' | 'timeGridDays' | 'timeGridWeek' | 'dayGridMonth' | 'multiMonthYear') => void
  newEvent: () => void
  openSettings: () => void
  toggleSidebar: () => void
  refresh: () => void
  importFile: () => void
  /** Shows another person's calendar until MyCal quits. */
  showPerson: (address: string) => void
}

const DATE_FORMAT: Intl.DateTimeFormatOptions = { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }

const withHint = (hint: string): { hint?: string } => (hint === '' ? {} : { hint })

/** Everything the menu can do, in the order it lists them when nothing is typed. */
function allCommands(context: CommandContext): Command[] {
  const { keyFor } = context
  return [
    { id: 'today', label: 'Go to today', ...withHint(keyFor('today')), run: () => context.goTo(context.now) },
    { id: 'new', label: 'New event', run: context.newEvent },
    { id: 'day', label: 'Day view', ...withHint(keyFor('dayView')), run: () => context.showView('timeGridDay') },
    {
      id: 'days',
      label: `${context.dayCount} days view`,
      hint: String(context.dayCount),
      run: () => context.showView('timeGridDays'),
    },
    { id: 'week', label: 'Week view', ...withHint(keyFor('weekView')), run: () => context.showView('timeGridWeek') },
    { id: 'month', label: 'Month view', ...withHint(keyFor('monthView')), run: () => context.showView('dayGridMonth') },
    { id: 'year', label: 'Year view', ...withHint(keyFor('yearView')), run: () => context.showView('multiMonthYear') },
    { id: 'settings', label: 'Settings', ...withHint(keyFor('settings')), run: context.openSettings },
    {
      id: 'sidebar',
      label: 'Hide or show the sidebar',
      ...withHint(keyFor('toggleSidebar')),
      run: context.toggleSidebar,
    },
    { id: 'refresh', label: 'Refresh', ...withHint(keyFor('refresh')), run: context.refresh },
    { id: 'import', label: 'Import events from a file', run: context.importFile },
  ]
}

const showPerson = (context: CommandContext, address: string, name?: string): Command => ({
  id: `person:${address}`,
  label: `Show the calendar of ${name ?? address}`,
  hint: name === undefined ? 'Person' : address,
  run: () => context.showPerson(address),
})

const matching = (query: string, commands: Command[]): Command[] =>
  ranked(
    query,
    commands,
    (command) => command.label,
    (command) => command.keywords ?? '',
  )

/** Keep commands before settings and people, but give a typed date or mail address the first line. */
export function commandsFor(
  query: string,
  context: CommandContext,
  people: Contact[] = [],
  settings: Command[] = [],
): Command[] {
  const matches = [
    ...matching(query, allCommands(context)),
    ...(query.trim() === '' ? [] : matching(query, settings)),
    ...(context.people ? people.map((person) => showPerson(context, person.email, person.name)) : []),
  ]
  const address = query.trim()
  // A mail address by itself: whose calendar it is, is the only thing it can ask for.
  if (context.people && /^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(address)) {
    const typed = showPerson(context, address)
    return [typed, ...matches.filter((command) => command.id !== typed.id)]
  }
  const date = parseDate(query, context.now, context.dayFirst)
  if (!date) return matches
  const goTo: Command = {
    id: 'go-to-date',
    label: `Go to ${date.toLocaleDateString(undefined, DATE_FORMAT)}`,
    hint: 'Date',
    run: () => context.goTo(date),
  }
  return [goTo, ...matches]
}
