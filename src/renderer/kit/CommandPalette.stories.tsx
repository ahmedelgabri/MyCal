import type { Meta, StoryObj } from '@storybook/react-vite'
import { useState } from 'react'
import type { JSX } from 'react'

import { CommandPalette } from './CommandPalette'
import type { PaletteItem } from './CommandPalette'

const meta = { title: 'Overlays/Command menu', parameters: { layout: 'fullscreen' } } satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

const nothing = (): undefined => undefined

const ITEMS: PaletteItem[] = [
  { icon: 'calendar', id: 'date', label: 'Go to Friday, 27 November 2026', group: 'Go to' },
  { icon: 'calendar', id: 'today', label: 'Go to today', group: 'Commands', keys: 'T' },
  { icon: 'calendar', id: 'week', label: 'Week view', group: 'Commands', keys: 'W' },
  { icon: 'plus', id: 'new', label: 'New event', group: 'Commands' },
  { icon: 'gear', id: 'settings', label: 'Settings', group: 'Commands', keys: '⌘,' },
  {
    icon: 'person',
    id: 'person',
    label: 'Show the calendar of a person with a very long name that does not fit in the line',
    group: 'People',
    note: 'ada@example.com',
  },
]

function Menu({ first }: { first: string }): JSX.Element {
  const [query, setQuery] = useState(first)
  const words = query.toLowerCase().split(/\s+/u).filter(Boolean)
  return (
    <CommandPalette
      query={query}
      onQuery={setQuery}
      items={ITEMS.filter((item) => words.every((word) => item.label.toLowerCase().includes(word)))}
      onPick={nothing}
      onClose={nothing}
    />
  )
}

export const WithResults: Story = { render: (): JSX.Element => <Menu first="" /> }

/** What "next fri" could find: dates, an event, and the commands. */
const NEXT_FRIDAY: PaletteItem[] = [
  { icon: 'calendar', id: 'date', label: 'Go to Friday, 27 November 2026', group: 'Go to' },
  { icon: 'calendar', id: 'later', label: 'Go to Friday, 4 December 2026', group: 'Go to' },
  { color: '#1e8e5a', id: 'demo', label: 'Friday demo', group: 'Events', note: 'Fri 27 Nov, 16:00' },
  { icon: 'plus', id: 'new', label: 'New event', group: 'Commands' },
  { icon: 'refresh', id: 'refresh', label: 'Refresh', group: 'Commands', keys: '⌘R' },
]

function Found(): JSX.Element {
  const [query, setQuery] = useState('next fri')
  return <CommandPalette query={query} onQuery={setQuery} items={NEXT_FRIDAY} onPick={nothing} onClose={nothing} />
}

/** Results in every group: the first is the one Enter runs. */
export const NextFriday: Story = { render: (): JSX.Element => <Found /> }
/** The same size and place as with results. */
export const NothingFound: Story = { render: (): JSX.Element => <Menu first="standpu" /> }

/** What "week" finds: settings under their own group, each with its value, before the commands. */
const WEEK: PaletteItem[] = [
  { icon: 'gear', id: 'weekStart', label: 'Week starts on', group: 'Settings', note: 'Monday' },
  { icon: 'gear', id: 'showWeekends', label: 'Show weekends', group: 'Settings', note: 'On' },
  { icon: 'gear', id: 'showWeekNumbers', label: 'Show week numbers', group: 'Settings', note: 'Off' },
  { icon: 'gear', id: 'workStart', label: 'Working hours start', group: 'Settings', note: '09:00 · In Settings' },
  { icon: 'calendar', id: 'week', label: 'Week view', group: 'Commands', keys: 'W' },
]

function SettingsFound(): JSX.Element {
  const [query, setQuery] = useState('week')
  return <CommandPalette query={query} onQuery={setQuery} items={WEEK} onPick={nothing} onClose={nothing} />
}

export const Settings: Story = { render: (): JSX.Element => <SettingsFound /> }

const WEEK_STARTS: PaletteItem[] = [
  { id: 'saturday', label: 'Saturday', group: 'Week starts on' },
  { id: 'sunday', label: 'Sunday', group: 'Week starts on' },
  { id: 'monday', label: 'Monday', group: 'Week starts on', checked: true },
]

function SettingValues(): JSX.Element {
  const [query, setQuery] = useState('')
  return (
    <CommandPalette
      query={query}
      onQuery={setQuery}
      items={WEEK_STARTS}
      onPick={nothing}
      onClose={nothing}
      step="Week starts on"
      onBack={nothing}
    />
  )
}

/** A setting with values, picked: its values, the one it has now ticked and marked. */
export const SettingValuesStep: Story = { name: 'A setting’s values', render: (): JSX.Element => <SettingValues /> }
