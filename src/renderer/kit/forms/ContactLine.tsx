import type { JSX } from 'react'

import type { Contact } from '../../../shared/types'

/** A person in a list of suggestions: the name, then the address. */
export function ContactLine({ contact }: { contact: Contact }): JSX.Element {
  return (
    <>
      {contact.name !== undefined && <span className="font-medium">{contact.name}</span>}
      <span className="min-w-0 flex-1 truncate text-(--mc-text-2)">{contact.email}</span>
    </>
  )
}
