import { useState, type JSX } from 'react'

import { EventForm, type EditorOptions, type EditorResult } from './EventForm'
import type { Close } from './FormDialog'

export const PEOPLE = [
  { email: 'jonas@studio.example', name: 'Jonas Sørensen' },
  { email: 'joanna.meyer@client.example', name: 'Joanna Meyer' },
  { email: 'mo@home.example', name: 'Mo Johansson' },
]

export function StoryEditor({ options, close }: { options: EditorOptions; close: Close<EditorResult> }): JSX.Element {
  const [guest, setGuest] = useState('')
  const [location, setLocation] = useState('')
  const rooms = [
    { name: 'Studio B', email: 'studio-b@studio.example', free: false },
    { name: 'Sunroom', email: 'sunroom@studio.example', free: true },
  ]
  return (
    <EventForm
      options={options}
      onGuestQuery={setGuest}
      guestSuggestions={PEOPLE.filter((person) =>
        `${person.name} ${person.email}`.toLowerCase().includes(guest.toLowerCase()),
      )}
      onLocationQuery={(query) => setLocation(query?.text.toLowerCase() ?? '')}
      locationSuggestions={
        location === ''
          ? []
          : [
              ...('studio b'.includes(location) ? [{ name: 'Studio B', from: 'past' as const }] : []),
              ...('studio museum'.includes(location)
                ? [{ name: 'Studio Museum', address: '144 W 125th St, New York', from: 'maps' as const }]
                : []),
              ...rooms.filter((room) => room.name.toLowerCase().includes(location)),
            ]
      }
      close={close}
    />
  )
}
