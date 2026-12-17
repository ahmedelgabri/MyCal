import type { Meta, StoryObj } from '@storybook/react-vite'
import { useState } from 'react'
import type { JSX } from 'react'

import { List } from './List'
import type { ListOption } from './list-option'

const meta = { title: 'Primitives/List', parameters: { a11y: { test: 'error' } } } satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

const REPEATS: ListOption<string>[] = [
  'Does not repeat',
  'Every day',
  'Every week',
  'Every month',
  'Every year',
  'Custom…',
].map((label) => ({ value: label, label }))

const LENA = { id: 'google:lena', name: 'lena@studio.example', detail: 'Google' }
const MAC_ICLOUD = { id: 'mac:iCloud', name: 'iCloud', detail: 'This Mac' }

const CALENDARS: ListOption<string>[] = [
  { value: 'work', label: 'Work', color: '#3b78e7', group: LENA },
  { value: 'offsites', label: 'Team offsites', color: '#1e8e5a', group: LENA },
  { value: 'home', label: 'Home', color: '#e0523d', group: MAC_ICLOUD },
  {
    value: 'long',
    label: 'A calendar with a name so long that it cannot fit in the field or in the list',
    color: '#8a5cd6',
    group: MAC_ICLOUD,
  },
]

function Demo({ options, first, label }: { options: ListOption<string>[]; first: string; label: string }): JSX.Element {
  const [value, setValue] = useState(first)
  return (
    <div className="w-72">
      <List label={label} value={value} options={options} onChange={setValue} className="w-full" />
    </div>
  )
}

export const Plain: Story = {
  render: (): JSX.Element => <Demo label="Repeat" options={REPEATS} first="Does not repeat" />,
}
export const CalendarsByAccount: Story = {
  render: (): JSX.Element => <Demo label="Calendar" options={CALENDARS} first="work" />,
}
/** No text may run out: the long name is cut in the field, and the list is never wider than the window. */
export const LongName: Story = {
  render: (): JSX.Element => <Demo label="Calendar" options={CALENDARS} first="long" />,
}
