import type { Meta, StoryObj } from '@storybook/react-vite'
import { useRef, useState } from 'react'
import type { JSX } from 'react'

import type { CalendarEvent } from '../../../shared/types'
import { CalendarView } from '../../calendar-view'
import type { CalendarHandle } from '../../calendar-view'
import { addDays } from '../../panning'
import { DEFAULT_SETTINGS } from '../../settings'
import { sidebarGroups } from '../../sidebar-order'
import { AddAccount, CalendarList, PersonSearch } from './CalendarList'
import { Logo } from './Logo'
import { MiniMonth } from './MiniMonth'
import { Sky } from './Sky'
import { SyncLine } from './SyncLine'
import { TopBar } from './TopBar'
import type { ShownDates } from './TopBar'

const meta = { title: 'Window/Whole window', parameters: { layout: 'fullscreen' } } satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

const nothing = (): undefined => undefined
const later = async (): Promise<void> => undefined

/** Calendars with colors that are hard to draw on: a yellow, and one nearly black. */
const COLORS: Record<string, string> = {
  'google:lena/work': '#3b78e7',
  'google:lena/team': '#1e8e5a',
  'google:lena/sun': '#f6bf26',
  'mac:home': '#e0523d',
  'mac:ink': '#1f1f1f',
}

const LISTED = {
  accounts: [
    {
      id: 'google:lena',
      provider: 'google' as const,
      email: 'lena@studio.example',
      calendars: [
        { id: 'google:lena/work', title: 'Work', writable: true },
        { id: 'google:lena/team', title: 'Team offsites', writable: true },
        { id: 'google:lena/sun', title: 'Yellow', writable: true },
      ],
    },
  ],
  feeds: [],
  mac: [
    { id: 'mac:home', title: 'Home', account: 'iCloud', color: '#e0523d', writable: true },
    { id: 'mac:ink', title: 'Nearly black', account: 'iCloud', color: '#1f1f1f', writable: true },
  ],
}

const monday = (): Date => {
  const now = new Date()
  return addDays(new Date(now.getFullYear(), now.getMonth(), now.getDate()), -((now.getDay() + 6) % 7))
}

const dayText = (date: Date): string =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`

/** A week with one of every kind of event, on the days of this week so some are past and one may be now. */
function week(): CalendarEvent[] {
  const start = monday()
  const at = (day: number, hour: number, minute = 0): string => {
    const date = addDays(start, day)
    date.setHours(hour, minute)
    return date.toISOString()
  }
  const base = { allDay: false, busy: true, recurring: false, editable: true }
  const timed = (
    id: string,
    sourceId: string,
    title: string,
    day: number,
    from: [number, number],
    to: [number, number],
    more: Partial<CalendarEvent> = {},
  ): CalendarEvent => ({ ...base, id, sourceId, title, start: at(day, ...from), end: at(day, ...to), ...more })
  const days = (
    id: string,
    sourceId: string,
    title: string,
    day: number,
    length: number,
    more: Partial<CalendarEvent> = {},
  ): CalendarEvent => ({
    ...base,
    id,
    sourceId,
    title,
    allDay: true,
    start: dayText(addDays(start, day)),
    end: dayText(addDays(start, day + length)),
    ...more,
  })
  return [
    timed('standup', 'google:lena/work', 'Standup', 0, [9, 30], [10, 0], { recurring: true }),
    timed('lunch', 'mac:home', 'Lunch', 0, [12, 0], [13, 0], { busy: false }),
    timed('review', 'google:lena/work', 'Design review', 1, [10, 0], [11, 30]),
    timed('vendor', 'google:lena/team', 'Vendor call', 1, [10, 30], [11, 15]),
    timed('one', 'mac:home', 'One to one', 1, [10, 45], [12, 0]),
    timed('quick', 'google:lena/work', 'Quick sync', 1, [14, 0], [14, 15]),
    timed('away', 'google:lena/work', 'Out of office', 2, [9, 0], [12, 0], { kind: 'outOfOffice' }),
    timed('invite', 'google:lena/work', 'Planning, not answered yet', 2, [13, 0], [14, 0], { response: 'pending' }),
    timed('maybe', 'google:lena/work', 'Maybe: reading group', 3, [11, 0], [12, 0], { response: 'maybe' }),
    timed('no', 'google:lena/work', 'Declined: all hands', 3, [15, 0], [16, 0], { response: 'declined' }),
    timed('sun', 'google:lena/sun', 'On a yellow calendar', 3, [13, 0], [14, 0]),
    timed('focus', 'google:lena/work', 'Focus time', 4, [9, 0], [11, 0], { kind: 'focusTime' }),
    timed('ink', 'mac:ink', 'On a nearly black calendar', 4, [13, 0], [14, 0]),
    timed(
      'long',
      'google:lena/team',
      'A title that is far too long for the room an event of one hour has in a week',
      4,
      [16, 0],
      [17, 0],
    ),
    days('fair', 'google:lena/team', 'Trade fair', 0, 3),
    days('holiday', 'mac:home', 'Holiday', 3, 1),
    days('home', 'google:lena/work', 'Home', 1, 1, { workingLocation: 'home' }),
    days('office', 'google:lena/work', 'Studio', 2, 1, { workingLocation: 'office' }),
  ]
}

function Window({ bare = false }: { bare?: boolean }): JSX.Element {
  const calendar = useRef<CalendarHandle>(null)
  const [shown, setShown] = useState<ShownDates | null>(null)
  const [month, setMonth] = useState(new Date())
  const [hidden, setHidden] = useState<string[]>([])
  const [collapsed, setCollapsed] = useState<string[]>([])
  const [order, setOrder] = useState<string[]>([])
  const [events] = useState(week)
  // The calendar asks these when it draws, not when this component does.
  const state = useRef({ hidden })
  state.current = { hidden }
  return (
    <div className={bare ? 'app is-sidebar-hidden' : 'app'} id="app">
      <Sky hour={13} />
      <aside className="sidebar">
        <div className="sidebar-drag">
          <Logo />
        </div>
        <section className="mini" aria-label="Month overview">
          <MiniMonth
            month={month}
            highlighted={shown && { start: shown.start, end: shown.end }}
            weekStart={1}
            showWeekNumbers
            onMonth={setMonth}
            onPick={(date) => calendar.current?.gotoDate(date)}
          />
        </section>
        <div className="sidebar-fixed">
          <PersonSearch suggestions={[]} onQuery={nothing} onLookUpPerson={nothing} />
          <AddAccount onAdd={nothing} />
        </div>
        <div className="sidebar-scroll">
          <CalendarList
            groups={sidebarGroups(LISTED, order)}
            errors={[]}
            mac={{ access: 'granted', calendars: LISTED.mac }}
            isVisible={(id) => !hidden.includes(id)}
            isCollapsed={(key) => collapsed.includes(key)}
            onCollapse={(key) => {
              setCollapsed((now) => (now.includes(key) ? now.filter((k) => k !== key) : [...now, key]))
            }}
            colorOf={(id) => COLORS[id] ?? '#7b8494'}
            onToggle={(id) => {
              const next = hidden.includes(id) ? hidden.filter((other) => other !== id) : [...hidden, id]
              state.current = { hidden: next }
              setHidden(next)
              calendar.current?.redraw()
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
        <SyncLine
          status={{ state: 'ok', lastSuccess: Date.now(), message: '' }}
          refreshing={false}
          use24Hour
          onRetry={nothing}
        />
      </aside>
      <main className="main">
        <header className="topbar">
          {bare && <Sky hour={13} />}
          {bare && <Logo markOnly />}
          <TopBar
            shown={shown}
            showWeekNumbers
            shortcuts={{}}
            dayCount={DEFAULT_SETTINGS.dayCount}
            onToday={() => calendar.current?.today()}
            onPrevious={() => calendar.current?.prev()}
            onNext={() => calendar.current?.next()}
            onView={(view) => calendar.current?.changeView(view)}
            onToggleSidebar={nothing}
          />
        </header>
        <CalendarView
          handle={calendar}
          options={{
            loadEvents: async () => ({ events, errors: [] }),
            colorOf: (id) => COLORS[id] ?? '#7b8494',
            orderOf: (id) => Object.keys(COLORS).indexOf(id),
            isVisible: (id) => !state.current.hidden.includes(id),
            settings: () => DEFAULT_SETTINGS,
            onEventClick: nothing,
            onGuestDrag: nothing,
            onEventContextMenu: nothing,
            onEmptyContextMenu: nothing,
            handlers: { toggleAllDay: nothing, addZone: later, zoneMenu: later, moveZone: nothing },
            onEventMove: nothing,
            onSelect: nothing,
            onErrors: nothing,
            onDatesChange: (dates) => {
              setShown(dates)
              setMonth(dates.current)
            },
          }}
        />
      </main>
    </div>
  )
}

/**
 * The whole window with the real calendar grid and a week that has one of every kind of event: at the
 * same time, short, all day, free, not answered, maybe, declined, out of office, focus time, a working
 * location, a long title, and calendars in colors that are hard to draw on. The views, the arrows, the
 * mini month and the calendar list work. Use the toolbar to see it in each theme, light and dark.
 */
export const KitchenSink: Story = { render: (): JSX.Element => <Window /> }

/** The sidebar is hidden: the mark and the sky move to the corner of the top bar. In Pebble the sky stays across the window. */
export const SidebarHidden: Story = { render: (): JSX.Element => <Window bare /> }
