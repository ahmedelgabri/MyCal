import type { Meta, StoryObj } from '@storybook/react-vite'
import type { JSX } from 'react'

import { Button } from './Button'

const meta = { title: 'Primitives/Button', component: Button, args: { children: 'Save' } } satisfies Meta<typeof Button>
export default meta
type Story = StoryObj<typeof meta>

export const Primary: Story = { args: { look: 'primary' } }
export const Plain: Story = { args: { children: 'Cancel' } }
export const Quiet: Story = { args: { look: 'quiet', children: 'More options' } }
export const Danger: Story = { args: { look: 'danger', children: 'Delete' } }
export const Disabled: Story = { args: { look: 'primary', disabled: true } }

/** The end of a dialog: the action at the right, and what leaves the dialog before it. */
export const InARow: Story = {
  render: (): JSX.Element => (
    <div className="flex items-center gap-2">
      <Button look="quiet" size="icon" aria-label="Previous week">
        <svg viewBox="0 0 16 16" aria-hidden>
          <path d="M10 3.5 5.5 8l4.5 4.5" />
        </svg>
      </Button>
      <Button size="s">Today</Button>
      <Button>Cancel</Button>
      <Button look="primary">Save</Button>
    </div>
  ),
}
