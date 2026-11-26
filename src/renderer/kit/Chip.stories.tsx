import type { Meta, StoryObj } from '@storybook/react-vite'
import type { JSX } from 'react'

import { Avatar } from './Avatars'
import { Chip, Key } from './Chip'

const meta = { title: 'Primitives/Chip and key' } satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

const nothing = (): undefined => undefined

export const Guests: Story = {
  render: (): JSX.Element => (
    <div className="flex w-72 flex-wrap gap-1.5">
      <Chip
        name="maya@client.example"
        lead={<Avatar person={{ email: 'maya@client.example' }} small />}
        onRemove={nothing}
      >
        maya@client.example
      </Chip>
      <Chip onRemove={nothing}>jonas@studio.example</Chip>
      <Chip>a-guest-with-a-very-long-mail-address-that-is-cut@somewhere-far.example</Chip>
    </div>
  ),
}

export const Keys: Story = {
  render: (): JSX.Element => (
    <span className="flex gap-1">
      <Key>⌘</Key>
      <Key>K</Key>
    </span>
  ),
}
