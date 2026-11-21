import type { Meta, StoryObj } from '@storybook/react-vite'
import { useState } from 'react'
import type { JSX } from 'react'

import { Choices, Segmented } from './Choices'

const meta = { title: 'Primitives/Choices' } satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

function BlockMode(): JSX.Element {
  const [mode, setMode] = useState('busy')
  return (
    <Choices
      label="What the block shows"
      value={mode}
      onChange={setMode}
      options={[
        { value: 'busy', label: 'Busy', hint: 'Shows only "Busy" and the time' },
        { value: 'details', label: 'Copy details', hint: 'Shows the title, location and description' },
      ]}
    />
  )
}

function View(): JSX.Element {
  const [view, setView] = useState('week')
  return (
    <Segmented
      label="View"
      value={view}
      onChange={setView}
      options={[
        { value: 'day', label: 'Day' },
        { value: 'week', label: 'Week' },
        { value: 'month', label: 'Month' },
        { value: 'year', label: 'Year' },
      ]}
    />
  )
}

export const WithASentenceEach: Story = { render: (): JSX.Element => <BlockMode /> }
export const AllInView: Story = { render: (): JSX.Element => <View /> }
