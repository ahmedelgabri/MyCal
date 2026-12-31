import type { Meta, StoryObj } from '@storybook/react-vite'
import { useState } from 'react'
import type { JSX } from 'react'

import { Avatars } from './Avatars'
import { Badge } from './Badge'
import { CalendarCheck, CalendarGroup } from './CalendarCheck'
import { People, Pin } from './icons'
import { InfoLine } from './InfoLine'

const meta = { title: 'Primitives/Small parts' } satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

const GUESTS = [
  { email: 'maya@client.example', name: 'Maya Okafor' },
  { email: 'lena@studio.example', name: 'Lena Kovač' },
  { email: 'jonas@studio.example' },
  { email: 'mo@home.example', name: 'Mo' },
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
          <Avatars people={GUESTS} />4 people
        </span>
      </InfoLine>
    </div>
  ),
}

function Checks(): JSX.Element {
  const [on, setOn] = useState(new Set(['home']))
  const calendars = [
    { id: 'home', name: 'Home', color: '#e0523d' },
    { id: 'family', name: 'Family', color: '#8e5bd0' },
  ]
  return (
    <div className="grid w-64 text-(length:--mc-control-text)">
      <CalendarGroup name="lena@example.test" detail="iCloud">
        {calendars.map((calendar) => (
          <label key={calendar.id} className="flex items-center gap-[9px] px-1.5 py-[5px]">
            <CalendarCheck
              checked={on.has(calendar.id)}
              color={calendar.color}
              onChange={() => {
                setOn(
                  (now) =>
                    new Set(now.has(calendar.id) ? [...now].filter((id) => id !== calendar.id) : [...now, calendar.id]),
                )
              }}
            />
            {calendar.name}
          </label>
        ))}
      </CalendarGroup>
    </div>
  )
}

/** Calendars of one account, each with a check in its own color. */
export const CalendarChecks: Story = { render: (): JSX.Element => <Checks /> }
