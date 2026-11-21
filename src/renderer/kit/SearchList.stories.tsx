import type { Meta, StoryObj } from '@storybook/react-vite'
import { useState } from 'react'
import type { JSX } from 'react'

import { Dialog } from './Dialog'
import { SearchList } from './SearchList'

const meta = { title: 'Overlays/Search list', parameters: { layout: 'fullscreen' } } satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

const nothing = (): undefined => undefined

const COMMANDS = [
  { id: 'today', label: 'Go to today', hint: 'T' },
  { id: 'week', label: 'Week view', hint: 'W' },
  { id: 'month', label: 'Month view', hint: 'M' },
  { id: 'new', label: 'New event' },
  { id: 'settings', label: 'Settings…', hint: '⌘,' },
  { id: 'long', label: 'Show the calendar of a-person-with-a-very-long-mail-address@somewhere-far-away.example' },
]

function CommandMenu({ first }: { first: string }): JSX.Element {
  const [query, setQuery] = useState(first)
  const results = COMMANDS.filter((command) => command.label.toLowerCase().includes(query.toLowerCase()))
  return (
    <Dialog title="Command menu" hideTitle width="command" place="top" className="gap-2" onClose={nothing}>
      <SearchList
        placeholder="Go to a date, find a person, or search for a command"
        inputLabel="Command"
        listLabel="Commands"
        query={query}
        onQuery={setQuery}
        results={results}
        keyOf={(command) => command.id}
        onPick={nothing}
        empty={(typed) => (
          <>
            <strong className="block font-medium text-(--mc-text)">Nothing matches “{typed}”.</strong>
            Try a date such as “next friday”, a view, or a person’s mail address.
          </>
        )}
      >
        {(command) => (
          <>
            <span className="min-w-0 flex-1 truncate">{command.label}</span>
            {command.hint !== undefined && <span className="text-(--mc-text-2)">{command.hint}</span>}
          </>
        )}
      </SearchList>
    </Dialog>
  )
}

export const CommandMenuWithResults: Story = { render: (): JSX.Element => <CommandMenu first="" /> }
export const NothingFound: Story = { render: (): JSX.Element => <CommandMenu first="standpu" /> }
