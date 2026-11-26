import { Effect } from 'effect'
import { useState, type JSX } from 'react'

import { commandsFor, type Command, type CommandContext } from './commands'
import { CommandPalette } from './kit/CommandPalette'
import type { PaletteItem } from './kit/CommandPalette'
import { openPopup } from './popup'
import { useContactSuggestions } from './suggestions'

type Item = PaletteItem & { command: Command }

const ICONS: Record<string, PaletteItem['icon']> = {
  new: 'plus',
  import: 'plus',
  settings: 'gear',
  sidebar: 'gear',
  refresh: 'refresh',
}

/** A command as the palette lists it: under its group, with its icon, and its keys or what it acts on. */
function itemOf(command: Command): Item {
  const item = { id: command.id, label: command.label, command }
  if (command.id === 'go-to-date') return { ...item, group: 'Go to', icon: 'calendar' }
  if (command.id.startsWith('person:')) return { ...item, group: 'People', icon: 'person', note: command.hint }
  // What is left moves the calendar or changes its view, unless it is named above.
  return { ...item, group: 'Commands', icon: ICONS[command.id] ?? 'calendar', keys: command.hint }
}

function CommandMenu({
  context,
  close,
}: {
  context: CommandContext
  close: (command: Command | null) => void
}): JSX.Element {
  const [query, setQuery] = useState('')
  const people = useContactSuggestions(query)
  return (
    <CommandPalette
      query={query}
      onQuery={setQuery}
      items={commandsFor(query, context, people).map((command) => itemOf(command))}
      onPick={(item) => {
        close(item.command)
      }}
      onClose={() => {
        close(null)
      }}
    />
  )
}

let isOpen = false

/** Opens the menu and runs the command the user picks, after the menu has closed. */
export const openCommandMenu = (context: CommandContext): Effect.Effect<void> =>
  Effect.suspend(() => {
    if (isOpen) return Effect.void
    isOpen = true
    return openPopup<Command>((close) => <CommandMenu context={context} close={close} />).pipe(
      Effect.flatMap((picked) =>
        Effect.sync(() => {
          isOpen = false
          picked?.run()
        }),
      ),
    )
  })
