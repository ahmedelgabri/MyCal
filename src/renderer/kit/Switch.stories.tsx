import type { Meta, StoryObj } from '@storybook/react-vite'
import type { JSX } from 'react'

import { Checkbox } from './Checkbox'
import { Switch } from './Switch'

const meta = {
  title: 'Primitives/Switch and checkbox',
  component: Switch,
  parameters: { a11y: { test: 'error' } },
} satisfies Meta<typeof Switch>
export default meta
type Story = StoryObj<typeof meta>

export const Off: Story = { args: { 'aria-label': 'All day' } }
export const On: Story = { args: { 'aria-label': 'All day', defaultChecked: true } }
export const Disabled: Story = { args: { 'aria-label': 'All day', defaultChecked: true, disabled: true } }

export const WithLabels: Story = {
  render: (): JSX.Element => (
    <div className="grid gap-3 text-(length:--mc-control-text)">
      <label className="flex items-center gap-2">
        <Switch defaultChecked /> All day
      </label>
      <label className="flex items-center gap-2">
        <Checkbox defaultChecked /> Team offsites
      </label>
      <label className="flex items-center gap-2">
        <Checkbox /> Holidays
      </label>
    </div>
  ),
}
