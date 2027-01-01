import type { Meta, StoryObj } from '@storybook/react-vite'
import { Effect } from 'effect'
import { useState } from 'react'
import type { JSX } from 'react'
import { expect, userEvent, within } from 'storybook/test'

import type { SourceError } from '../../../shared/types'
import { click, withSteps, type Steps } from '../overlay-story'
import { person, toggled, useStoryListProps } from './calendar-list-story'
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

function Sidebar({
  errors = [],
  people = false,
  noGoogle = false,
  reconnect = false,
  failedFeed = false,
}: {
  errors?: SourceError[]
  people?: boolean
  noGoogle?: boolean
  reconnect?: boolean
  failedFeed?: boolean
}): JSX.Element {
  const [hidden, setHidden] = useState<string[]>(['icloud:lena/family'])
  const [order, setOrder] = useState<string[]>([])
  const accounts = LISTED.accounts
    .filter((a) => !noGoogle || a.provider !== 'google')
    .map((a) => (reconnect && a.provider === 'icloud' ? { ...a, needsSignIn: true as const } : a))
  const feeds = LISTED.feeds.map((feed) => (failedFeed ? { ...feed, error: 'The last read failed.' } : feed))
  const list = useStoryListProps(
    { accounts, feeds },
    order,
    ['ics:holidays'],
    people ? [person('maya@studio.example', false), person('mo@studio.example', true)] : [],
  )
  return (
    <aside className="sidebar" style={{ width: 248, height: 'min(100vh, 560px)', paddingTop: 12 }}>
      <div className="sidebar-fixed">
        {list.search && <PersonSearch {...list.search} />}
        <AddAccount onAdd={nothing} />
      </div>
      <div className="sidebar-scroll">
        <CalendarList
          {...list.props}
          groups={list.groups}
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

export const People: Story = {
  render: (): JSX.Element => <Sidebar people />,
}

export const SuggestedPeople: Story = {
  render: (): JSX.Element => <Sidebar people />,
  ...withSteps((root) =>
    Effect.tryPromise(async () => {
      const canvas = within(root)
      const field = canvas.getByRole('combobox', { name: "Person's mail address" })
      await userEvent.type(field, 'jo')
      await expect(canvas.getAllByRole('option')).toHaveLength(2)
      await userEvent.keyboard('{Enter}')
      await expect(canvas.getByRole('button', { name: 'Remove joanna@studio.example' })).toBeVisible()
      await userEvent.type(field, 'jo')
    }),
  ),
}

const warningLayout: Steps = (root) =>
  Effect.gen(function* () {
    const rows = root.querySelectorAll('.account-header:has(.account-warning)')
    yield* Effect.tryPromise(async () => {
      await root.ownerDocument.fonts.ready
      await expect(rows.length).toBeGreaterThan(0)
    })
    yield* Effect.forEach(rows, (row) =>
      Effect.tryPromise(async () => {
        const email = row.querySelector('.account-email')
        if (email && !row.matches(':hover')) await expect(email.scrollWidth).toBeLessThanOrEqual(email.clientWidth)
        const warning = row.querySelector('.account-warning')?.getBoundingClientRect()
        const provider = row.querySelector('.account-provider')?.getBoundingClientRect()
        if (!warning || !provider) throw new Error('Missing warning or provider')
        await expect(warning.left - provider.right).toBeGreaterThanOrEqual(4)
        await expect(row.getBoundingClientRect().right - warning.right).toBeLessThanOrEqual(4)
      }),
    )
  })

export const ICloudWarning: Story = {
  ...withSteps(warningLayout),
  render: (): JSX.Element => (
    <Sidebar noGoogle failedFeed errors={[{ sourceId: 'icloud:lena', message: 'A calendar could not be read.' }]} />
  ),
}

export const Reconnect: Story = {
  render: (): JSX.Element => <Sidebar noGoogle reconnect />,
}

export const AccountThatFailed: Story = {
  ...withSteps((root) =>
    Effect.gen(function* () {
      yield* warningLayout(root)
      const toggle = '.account-header:has(.account-warning) .account-collapse'
      yield* click(root, toggle)
      yield* Effect.tryPromise(async () => {
        const button = await within(root).findByRole('button', { name: 'Show the calendars of lena@studio.example' })
        const warning = within(root).getByRole('button', { name: 'Reconnect lena@studio.example' })
        await expect(button.getBoundingClientRect().right).toBeLessThanOrEqual(warning.getBoundingClientRect().left)
      })
      yield* click(root, toggle)
    }),
  ),
  render: (): JSX.Element => (
    <Sidebar errors={[{ sourceId: 'google:lena', message: 'Google did not answer. MyCal shows what it has.' }]} />
  ),
}
