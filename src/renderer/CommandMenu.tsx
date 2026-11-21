import { useState, type JSX } from 'react'

import { commandsFor, type Command, type CommandContext } from './commands'
import { useContactSuggestions } from './contact-suggestions'
import { Dialog } from './kit/Dialog'
import { SearchList } from './kit/SearchList'
import { openPopup } from './popup'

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
    <Dialog
      title="Command menu"
      hideTitle
      width="command"
      place="top"
      className="gap-2"
      onClose={() => {
        close(null)
      }}
    >
      <SearchList
        placeholder="Go to a date, find a person, or search for a command"
        inputLabel="Command"
        listLabel="Commands"
        query={query}
        onQuery={setQuery}
        results={commandsFor(query, context, people)}
        keyOf={(command) => command.id}
        onPick={close}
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

let isOpen = false

/** Opens the menu and runs the command the user picks, after the menu has closed. */
export async function openCommandMenu(context: CommandContext): Promise<void> {
  if (isOpen) return
  isOpen = true
  const picked = await openPopup<Command>((close) => <CommandMenu context={context} close={close} />)
  isOpen = false
  picked?.run()
}
