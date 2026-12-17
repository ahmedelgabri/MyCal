import type { Meta, StoryObj } from '@storybook/react-vite'
import type { JSX } from 'react'

import { TextArea, TextField } from './Field'

const meta = {
  title: 'Primitives/Field',
  component: TextField,
  parameters: { a11y: { test: 'error' } },
  args: { 'aria-label': 'Location', placeholder: 'Add location' },
  decorators: [(Story): JSX.Element => <div className="w-80">{Story()}</div>],
} satisfies Meta<typeof TextField>
export default meta
type Story = StoryObj<typeof meta>

export const Empty: Story = {}
export const Filled: Story = { args: { defaultValue: 'Room 4, second floor' } }
export const Wrong: Story = { args: { defaultValue: 'jonas@studio', 'aria-invalid': true } }
export const Disabled: Story = { args: { defaultValue: 'Room 4, second floor', disabled: true } }

/** No text may run out of a field: a long value scrolls inside it. */
export const LongValue: Story = {
  args: {
    defaultValue: 'https://meet.example/a-very-long-link-that-does-not-fit-in-the-field-and-must-stay-inside-it',
  },
}

export const Area: Story = {
  render: (): JSX.Element => <TextArea aria-label="Description" placeholder="Add description" />,
}
