import type { Meta, StoryObj } from '@storybook/react-vite'
import { useState, type JSX } from 'react'

import { CalendarNotice } from './CalendarNotice'

const meta = { title: 'Window/Calendar notice', component: CalendarNotice } satisfies Meta<typeof CalendarNotice>
export default meta
type Story = StoryObj<typeof meta>

export const ReadWarning: Story = {
  args: { message: 'MyCal could not read two iCloud events. Some events may be out of date or missing.' },
}

export const WriteConflict: Story = {
  args: { message: 'The change to “Dentist” was not saved: the iCloud event changed.' },
  render: ({ message }): JSX.Element => {
    const [shown, setShown] = useState(true)
    return <>{shown && <CalendarNotice message={message} onDismiss={() => setShown(false)} />}</>
  },
}
