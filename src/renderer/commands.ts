import { parseDate } from './go-to-date'

/** One line of the command menu. */
export interface Command {
  id: string
  label: string
  /** Shown at the end of the line: the key that does the same, or what the command acts on. */
  hint?: string
  run: () => void
}

export interface CommandContext {
  now: Date
  /** Whether this Mac writes dates day first, as in 18/11. */
  dayFirst: boolean
  /** How many days the days view shows. */
  dayCount: number
  calendars: { sourceId: string; label: string; visible: boolean }[]
  /** The key for an action, as shown to the user; empty when it has none. */
  keyFor: (action: 'today' | 'dayView' | 'weekView' | 'monthView' | 'yearView' | 'settings' | 'toggleSidebar') => string
  goTo: (date: Date) => void
  showView: (view: 'timeGridDay' | 'timeGridDays' | 'timeGridWeek' | 'dayGridMonth' | 'multiMonthYear') => void
  newEvent: () => void
  openSettings: () => void
  toggleSidebar: () => void
  toggleCalendar: (sourceId: string) => void
  showOnlyCalendar: (sourceId: string) => void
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
    ...context.calendars.flatMap(({ sourceId, label, visible }) => [
      {
        id: `only:${sourceId}`,
        label: `Show only ${label}`,
        hint: 'Calendar',
        run: () => context.showOnlyCalendar(sourceId),
      },
      {
        id: `toggle:${sourceId}`,
        label: `${visible ? 'Hide' : 'Show'} ${label}`,
        hint: 'Calendar',
        run: () => context.toggleCalendar(sourceId),
      },
    ]),
  ]
}

/**
 * The commands that match what is typed: every word must be in the command's name. Text that reads as a
 * date, such as "tomorrow", "18 nov" or "week 47", gives "Go to" that date first.
 */
export function commandsFor(query: string, context: CommandContext): Command[] {
  const words = query.toLowerCase().split(/\s+/u).filter(Boolean)
  const matching = allCommands(context).filter((command) =>
    words.every((word) => command.label.toLowerCase().includes(word)),
  )
  const address = query.trim()
  // A mail address by itself: whose calendar it is, is the only thing it can ask for.
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(address)) {
    const show: Command = {
      id: 'show-person',
      label: `Show the calendar of ${address}`,
      hint: 'Person',
      run: () => context.showPerson(address),
    }
    return [show, ...matching]
  }
  const date = parseDate(query, context.now, context.dayFirst)
  if (!date) return matching
  const goTo: Command = {
    id: 'go-to-date',
    label: `Go to ${date.toLocaleDateString(undefined, DATE_FORMAT)}`,
    hint: 'Date',
    run: () => context.goTo(date),
  }
  return [goTo, ...matching]
}
