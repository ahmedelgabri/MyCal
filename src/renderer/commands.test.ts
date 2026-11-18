import { describe, expect, it, vi } from 'vitest'

import { commandsFor, type CommandContext } from './commands'

function context(): CommandContext {
  return {
    now: new Date(2026, 10, 18, 15),
    dayFirst: true,
    dayCount: 4,
    calendars: [
      { sourceId: 'a/work', label: 'Work · me@example.com', visible: true },
      { sourceId: 'a/team', label: 'Team · me@example.com', visible: false },
    ],
    keyFor: (action) => (action === 'weekView' ? 'W' : ''),
    goTo: vi.fn<(date: Date) => void>(),
    showView: vi.fn<CommandContext['showView']>(),
    newEvent: vi.fn<() => void>(),
    openSettings: vi.fn<() => void>(),
    toggleSidebar: vi.fn<() => void>(),
    toggleCalendar: vi.fn<(sourceId: string) => void>(),
    showOnlyCalendar: vi.fn<(sourceId: string) => void>(),
    showPerson: vi.fn<(address: string) => void>(),
  }
}

const labels = (query: string): string[] => commandsFor(query, context()).map((command) => command.label)

describe('commandsFor', () => {
  it('narrows to the commands that have every typed word, whatever the order', () => {
    expect(labels('view week')).toEqual(['Week view'])
    expect(labels('team')).toEqual(['Show only Team · me@example.com', 'Show Team · me@example.com'])
    expect(labels('hide work')).toEqual(['Hide Work · me@example.com'])
    expect(labels('nothing like this')).toEqual([])
    expect(labels('').slice(0, 2)).toEqual(['Go to today', 'New event'])
  })

  it('offers to go to a typed date first, and goes there', () => {
    const using = context()
    const [first] = commandsFor('3 march', using)
    expect(first?.label).toBe(
      `Go to ${new Date(2027, 2, 3).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}`,
    )
    first?.run()
    expect(using.goTo).toHaveBeenCalledWith(new Date(2027, 2, 3))
  })

  it('offers to show the calendar of a typed mail address', () => {
    const using = context()
    const [first] = commandsFor(' ada@example.com ', using)
    expect(first?.label).toBe('Show the calendar of ada@example.com')
    first?.run()
    expect(using.showPerson).toHaveBeenCalledWith('ada@example.com')
  })

  it('shows the key that does the same, where there is one', () => {
    const week = commandsFor('week view', context())[0]
    expect(week?.hint).toBe('W')
    expect(commandsFor('month view', context())[0]).not.toHaveProperty('hint')
  })
})
