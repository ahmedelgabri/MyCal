import { useEffect, useState } from 'react'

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
