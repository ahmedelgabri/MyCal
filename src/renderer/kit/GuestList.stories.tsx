import type { Meta, StoryObj } from '@storybook/react-vite'
import type { JSX } from 'react'

import type { Guest } from '../../shared/types'
import { AnswerMark, GuestList } from './GuestList'

const meta = { title: 'Primitives/Guest list' } satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

const GUESTS: Guest[] = [
  { email: 'chris.r@studio.example', response: 'accepted', organizer: true },
  { email: 'olga@studio.example', name: 'Olga Kosyreva', response: 'accepted' },
  { email: 'lena@studio.example', name: 'Lena Fischer', response: 'accepted', self: true },
  { email: 'dan@studio.example', response: 'pending' },
  { email: 'andrew@studio.example', response: 'accepted' },
  { email: 'mira@studio.example', name: 'Mira Johansson', response: 'maybe' },
  { email: 'aleksandr@studio.example', response: 'declined' },
  { email: 'moran@studio.example', response: 'pending' },
  { email: 'oussama@studio.example', response: 'declined' },
  { email: 'anton@studio.example', name: 'Anton Novak', response: 'declined' },
]

/** Closed: how many guests, and how many gave each answer. Click it to see who. */
export const TenGuests: Story = {
  render: (): JSX.Element => (
    <div className="w-80 text-(length:--mc-control-text)">
      <GuestList guests={GUESTS} />
    </div>
  ),
}

/** With one guest who said yes, the line has one mark. */
export const OneGuest: Story = {
  render: (): JSX.Element => (
    <div className="w-80 text-(length:--mc-control-text)">
      <GuestList guests={GUESTS.slice(1, 2)} />
    </div>
  ),
}

/** The four answers as marks: yes, maybe, no answer, no. */
export const Marks: Story = {
  render: (): JSX.Element => (
    <span className="flex gap-2">
      <AnswerMark response="accepted" />
      <AnswerMark response="maybe" />
      <AnswerMark response="pending" />
      <AnswerMark response="declined" />
    </span>
  ),
}
