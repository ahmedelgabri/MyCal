import { useState, type JSX } from 'react'

import { commandsFor, type Command, type CommandContext } from './commands'
import { Dialog, DialogContent, DialogTitle } from './components/ui/dialog'
import { useContactSuggestions } from './contact-suggestions'
import { openPopup } from './popup'
import { SearchList } from './SearchList'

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
      open
      onOpenChange={(open) => {
        if (!open) close(null)
      }}
    >
      <DialogContent className="gap-2 sm:max-w-lg" showCloseButton={false}>
        <DialogTitle className="sr-only">Command menu</DialogTitle>
        <SearchList
          placeholder="Go to a date, find a person, or search for a command"
          inputLabel="Command"
          listLabel="Commands"
          query={query}
          onQuery={setQuery}
          results={commandsFor(query, context, people)}
          keyOf={(command) => command.id}
          onPick={close}
        >
          {(command) => (
            <>
              <span className="min-w-0 flex-1 truncate">{command.label}</span>
              {command.hint !== undefined && <span className="text-muted-foreground">{command.hint}</span>}
            </>
          )}
        </SearchList>
      </DialogContent>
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
