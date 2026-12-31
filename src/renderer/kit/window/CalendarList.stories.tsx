import type { Meta, StoryObj } from '@storybook/react-vite'
import { useState } from 'react'
import type { JSX } from 'react'

import type { SourceError } from '../../../shared/types'
import { sidebarGroups } from '../../sidebar-order'
import { toggled, useStoryListProps } from './calendar-list-story'
import { AddAccount, CalendarList, PersonSearch } from './CalendarList'

const meta = { title: 'Window/Calendar list', parameters: { layout: 'fullscreen' } } satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

const nothing = (): undefined => undefined

const COLORS: Record<string, string> = {
  'google:lena/work': '#3b78e7',
  'google:lena/offsites': '#1e8e5a',
  'ics:holidays': '#d99a1c',
  'icloud:lena/home': '#e0523d',
  'icloud:lena/family': '#8a5cd6',
}

const LISTED = {
  accounts: [
    {
      id: 'google:lena',
      provider: 'google' as const,
      email: 'lena@studio.example',
      calendars: [
        { id: 'google:lena/work', title: 'Work', writable: true },
        {
          id: 'google:lena/offsites',
          title: 'Team offsites with a name that is too long for the sidebar',
          writable: true,
        },
      ],
    },
    {
      id: 'icloud:lena',
      provider: 'icloud' as const,
      email: 'lena@example.test',
      calendars: [
        { id: 'icloud:lena/home', title: 'Home', writable: true },
        { id: 'icloud:lena/family', title: 'Family', writable: true },
      ],
    },
  ],
  feeds: [{ id: 'ics:holidays', title: 'Holidays', host: 'calendar.example' }],
}

function Sidebar({ errors = [] }: { errors?: SourceError[] }): JSX.Element {
  const [hidden, setHidden] = useState<string[]>(['icloud:lena/family'])
  const [order, setOrder] = useState<string[]>([])
  const listProps = useStoryListProps(['ics:holidays'])
  return (
    <aside className="sidebar" style={{ width: 248, height: '100vh', paddingTop: 12 }}>
      <div className="sidebar-fixed">
        <PersonSearch suggestions={[]} onQuery={nothing} onLookUpPerson={nothing} />
        <AddAccount onAdd={nothing} />
      </div>
      <div className="sidebar-scroll">
        <CalendarList
          {...listProps}
          groups={sidebarGroups(LISTED, order)}
          errors={errors}
          isVisible={(id) => !hidden.includes(id)}
          colorOf={(id) => COLORS[id] ?? '#7b8494'}
          onToggle={(id) => {
            setHidden((now) => toggled(now, id))
          }}
          onReorder={setOrder}
        />
      </div>
    </aside>
  )
}

/** Click a calendar to show or hide it, or its bell to mute or unmute it. Drag a group, or a calendar inside its group, to order them. */
export const Calendars: Story = {
  render: (): JSX.Element => <Sidebar />,
}

export const AccountThatFailed: Story = {
  render: (): JSX.Element => (
    <Sidebar errors={[{ sourceId: 'google:lena', message: 'Google did not answer. MyCal shows what it has.' }]} />
  ),
}
