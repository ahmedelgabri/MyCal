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

/** What "week" finds: the commands, then settings under their own group, each with its value. */
const WEEK: PaletteItem[] = [
  { icon: 'calendar', id: 'week', label: 'Week view', group: 'Commands', keys: 'W' },
  { icon: 'gear', id: 'weekStart', label: 'Week starts on', group: 'Settings', note: 'Monday' },
  { icon: 'gear', id: 'showWeekends', label: 'Show weekends', group: 'Settings', note: 'On' },
  { icon: 'gear', id: 'showWeekNumbers', label: 'Show week numbers', group: 'Settings', note: 'Off' },
  { icon: 'gear', id: 'shortcut', label: 'Shortcut for Week view', group: 'Settings', note: 'W · In Settings' },
]

export const Settings: Story = { render: (): JSX.Element => <SettingValues /> }

const WEEK_STARTS: PaletteItem[] = [
  { id: 'saturday', label: 'Saturday', group: 'Week starts on' },
  { id: 'sunday', label: 'Sunday', group: 'Week starts on' },
  { id: 'monday', label: 'Monday', group: 'Week starts on', checked: true },
]

function SettingValues({ open = false }: { open?: boolean }): JSX.Element {
  const [values, setValues] = useState(open)
  const [query, setQuery] = useState(open ? '' : 'week')
  const [first, setFirst] = useState('Monday')
  const [weekends, setWeekends] = useState(true)
  const [numbers, setNumbers] = useState(false)
  const back = (): void => {
    setValues(false)
    setQuery('week')
  }
  const notes: Record<string, string> = {
    weekStart: first,
    showWeekends: weekends ? 'On' : 'Off',
    showWeekNumbers: numbers ? 'On' : 'Off',
  }
  const items = values
    ? WEEK_STARTS.map((item) => ({ ...item, checked: item.label === first }))
    : WEEK.map((item) => ({ ...item, note: notes[item.id] ?? item.note }))
  return (
    <CommandPalette
      query={query}
      onQuery={setQuery}
      items={items.filter((item) => item.label.toLowerCase().includes(query.toLowerCase()))}
      onPick={(item) => {
        if (values) {
          setFirst(item.label)
          back()
          return
        }
        if (item.id === 'weekStart') {
          setValues(true)
          setQuery('')
        }
        if (item.id === 'showWeekends') setWeekends(!weekends)
        if (item.id === 'showWeekNumbers') setNumbers(!numbers)
      }}
      onClose={nothing}
      step={values ? 'Week starts on' : undefined}
      onBack={back}
    />
  )
}

/** A setting with values, picked: its values, the one it has now ticked and marked. */
export const SettingValuesStep: Story = {
  name: 'A setting’s values',
  render: (): JSX.Element => <SettingValues open />,
}
