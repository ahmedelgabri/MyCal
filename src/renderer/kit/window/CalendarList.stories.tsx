import type { Meta, StoryObj } from '@storybook/react-vite'
import { useState } from 'react'
import type { JSX } from 'react'

import type { MacCalendars, SourceError } from '../../../shared/types'
import { sidebarGroups } from '../../sidebar-order'
import { AddAccount, CalendarList, PersonSearch } from './CalendarList'

const meta = { title: 'Window/Calendar list', parameters: { layout: 'fullscreen' } } satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

const nothing = (): undefined => undefined

const COLORS: Record<string, string> = {
  'google:lena/work': '#3b78e7',
  'google:lena/offsites': '#1e8e5a',
  'ics:holidays': '#d99a1c',
  'mac:home': '#e0523d',
  'mac:family': '#8a5cd6',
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
  ],
  feeds: [{ id: 'ics:holidays', title: 'Holidays', host: 'calendar.example' }],
  mac: [
    { id: 'mac:home', title: 'Home', account: 'iCloud', color: '#e0523d', writable: true },
    { id: 'mac:family', title: 'Family', account: 'iCloud', color: '#8a5cd6', writable: true },
  ],
}

function Sidebar({ errors = [], mac }: { errors?: SourceError[]; mac: MacCalendars }): JSX.Element {
  const [hidden, setHidden] = useState<string[]>(['mac:family'])
  const [collapsed, setCollapsed] = useState<string[]>([])
  const [order, setOrder] = useState<string[]>([])
  return (
    <aside className="sidebar" style={{ width: 248, height: '100vh', paddingTop: 12 }}>
      <div className="sidebar-fixed">
        <PersonSearch suggestions={[]} onQuery={nothing} onLookUpPerson={nothing} />
        <AddAccount onAdd={nothing} />
      </div>
      <div className="sidebar-scroll">
        <CalendarList
          groups={sidebarGroups({ ...LISTED, mac: mac.calendars }, order)}
          errors={errors}
          mac={mac}
          isVisible={(id) => !hidden.includes(id)}
          isCollapsed={(key) => collapsed.includes(key)}
          onCollapse={(key) => {
            setCollapsed((now) => (now.includes(key) ? now.filter((k) => k !== key) : [...now, key]))
          }}
          colorOf={(id) => COLORS[id] ?? '#7b8494'}
          onToggle={(id) => {
            setHidden((now) => (now.includes(id) ? now.filter((other) => other !== id) : [...now, id]))
          }}
          onReorder={setOrder}
          onAddAccount={nothing}
          onRemoveAccount={nothing}
          onAdd={nothing}
          onRemoveFeed={nothing}
          onLookUpPerson={nothing}
          onRemovePerson={nothing}
          onSavePerson={nothing}
          onColor={nothing}
          onImport={nothing}
          onRequestMacAccess={nothing}
          onOpenMacSettings={nothing}
        />
      </div>
    </aside>
  )
}

/** Click a calendar to show or hide it. Drag a group, or a calendar inside its group, to order them. */
export const Calendars: Story = {
  render: (): JSX.Element => <Sidebar mac={{ access: 'granted', calendars: LISTED.mac }} />,
}

export const AccountThatFailed: Story = {
  render: (): JSX.Element => (
    <Sidebar
      mac={{ access: 'granted', calendars: LISTED.mac }}
      errors={[{ sourceId: 'google:lena', message: 'Google did not answer. MyCal shows what it has.' }]}
    />
  ),
}

/** Before macOS was asked: the sidebar offers to connect the calendars on this Mac. */
export const MacNotAskedYet: Story = {
  render: (): JSX.Element => <Sidebar mac={{ access: 'notDetermined', calendars: [] }} />,
}

export const MacRefused: Story = {
  render: (): JSX.Element => <Sidebar mac={{ access: 'denied', calendars: [] }} />,
}
