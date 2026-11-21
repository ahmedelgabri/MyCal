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
/** The same size and place as with results. */
export const NothingFound: Story = { render: (): JSX.Element => <Menu first="standpu" /> }
