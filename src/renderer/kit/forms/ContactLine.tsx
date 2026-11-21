import type { JSX } from 'react'

import type { Contact } from '../../../shared/types'
import { Avatar } from '../Avatars'

/** The text with the part that was typed in bold, so the eye finds why this person is listed. */
function Marked({ text, typed }: { text: string; typed: string }): JSX.Element {
  const at = typed === '' ? -1 : text.toLowerCase().indexOf(typed.toLowerCase())
  if (at < 0) return <>{text}</>
  return (
    <>
      {text.slice(0, at)}
      <b className="font-bold">{text.slice(at, at + typed.length)}</b>
      {text.slice(at + typed.length)}
    </>
  )
}

/** A person in a list of suggestions: their initials, the name, and the address under it. */
export function ContactLine({ contact, typed = '' }: { contact: Contact; typed?: string }): JSX.Element {
  return (
    <>
      <Avatar person={contact} />
      <span className="grid min-w-0 flex-1">
        <span className="truncate">
          <Marked text={contact.name ?? contact.email} typed={typed.trim()} />
        </span>
        {contact.name !== undefined && <small className="truncate text-xs text-(--mc-text-2)">{contact.email}</small>}
      </span>
    </>
  )
}
