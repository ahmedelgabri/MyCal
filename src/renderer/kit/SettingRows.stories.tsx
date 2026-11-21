import type { Meta, StoryObj } from '@storybook/react-vite'
import { useState, type JSX } from 'react'

import { Button } from './Button'
import { Segmented } from './Choices'
import { SettingGroup, SettingRow } from './SettingRows'
import { Switch } from './Switch'

const meta = { title: 'Primitives/Setting rows' } satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

function Rows(): JSX.Element {
  const [on, setOn] = useState(true)
  const [format, setFormat] = useState('24')
  return (
    <div className="w-[36rem]">
      <SettingGroup title="Week and time" lead="These apply to every view.">
        <SettingRow name="Time format">
          <Segmented
            label="Time format"
            value={format}
            onChange={setFormat}
            options={[
              { label: '13:00', value: '24' },
              { label: '1:00 PM', value: '12' },
            ]}
          />
        </SettingRow>
        <SettingRow name="Show declined events" hint="Dashed and struck through." asLabel>
          <Switch checked={on} onCheckedChange={setOn} />
        </SettingRow>
        <SettingRow name="Nothing showed?" hint="macOS may not allow MyCal to send notifications yet.">
          <Button size="s">Send a test</Button>
        </SettingRow>
      </SettingGroup>
    </div>
  )
}

/** A group of settings: each row has its name, what it does, and its control. */
export const Group: Story = { render: (): JSX.Element => <Rows /> }
