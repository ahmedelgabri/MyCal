import type { Meta, StoryObj } from '@storybook/react-vite'
import type { JSX } from 'react'

import { Avatars } from './Avatars'
import { Badge } from './Badge'
import { People, Pin } from './icons'
import { InfoLine } from './InfoLine'

const meta = { title: 'Primitives/Small parts' } satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

const GUESTS = [
  { email: 'alicia@analog.example', name: 'Alicia Pérez' },
  { email: 'lena@studio.example', name: 'Lena Kovač' },
  { email: 'jonas@studio.example' },
  { email: 'mira@home.example', name: 'Mira' },
]

export const Badges: Story = {
  render: (): JSX.Element => (
    <span className="flex gap-1.5">
      <Badge>Free</Badge>
      <Badge>Not answered</Badge>
      <Badge>Read-only</Badge>
    </span>
  ),
}

/** The first three; the same person has the same color every time. */
export const Faces: Story = { render: (): JSX.Element => <Avatars people={GUESTS} /> }

export const Facts: Story = {
  render: (): JSX.Element => (
    <div className="grid w-72 gap-2 text-(length:--mc-control-text)">
      <InfoLine icon={<Pin />}>
        <span className="block truncate text-(--mc-text)">Room 4, second floor, at the end of a long corridor</span>
      </InfoLine>
      <InfoLine icon={<People />}>
        <span className="flex items-center gap-2 text-(--mc-text)">
          <Avatars people={GUESTS} />4 guests, 2 said yes
        </span>
      </InfoLine>
    </div>
  ),
}
