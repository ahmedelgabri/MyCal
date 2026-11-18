import { useEffect, useState, type JSX } from 'react'

import type { Contact } from '../shared/types'

/**
 * People whose name or mail address has the text, from the contacts MyCal may read. Empty while guest
 * suggestions are off in Settings.
 */
export function useContactSuggestions(text: string): Contact[] {
  const [suggestions, setSuggestions] = useState<Contact[]>([])
  useEffect(() => {
    let current = true
    const search = async (): Promise<void> => {
      const found = await window.calendar.searchContacts(text)
      // An answer for text that was typed over since is dropped.
      if (current) setSuggestions(found)
    }
    void search()
    return (): void => {
      current = false
    }
  }, [text])
  return suggestions
}

/** A suggested person in a list: the name, when there is one, and the address. */
export function ContactLine({ contact }: { contact: Contact }): JSX.Element {
  return (
    <>
      {contact.name !== undefined && <span className="font-medium">{contact.name}</span>}
      <span className="min-w-0 flex-1 truncate text-muted-foreground">{contact.email}</span>
    </>
  )
}
