import type { Meta, StoryObj } from '@storybook/react-vite'
import { useState } from 'react'
import type { JSX } from 'react'

import { Logo } from './Logo'
import { MiniMonth } from './MiniMonth'
import { Sky } from './Sky'
import { SyncLine } from './SyncLine'
import { TopBar } from './TopBar'
import type { ShownDates } from './TopBar'

const meta = { title: 'Window', parameters: { layout: 'fullscreen' } } satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

const nothing = (): undefined => undefined
const ON = {
  onToday: nothing,
  onPrevious: nothing,
  onNext: nothing,
  onView: nothing,
  onCommandMenu: nothing,
  onNewEvent: nothing,
}

const WEEK: ShownDates = {
  type: 'timeGridWeek',
  start: new Date(2026, 10, 16),
  end: new Date(2026, 10, 23),
  current: new Date(2026, 10, 16),
}

function Bar({
  shown,
  showWeekNumbers = true,
  narrow = false,
}: {
  shown: ShownDates | null
  showWeekNumbers?: boolean
  narrow?: boolean
}): JSX.Element {
  return (
    <header className="topbar" style={narrow ? { width: 540 } : undefined}>
      <TopBar shown={shown} showWeekNumbers={showWeekNumbers} shortcuts={{}} dayCount={4} narrow={narrow} {...ON} />
    </header>
  )
}

export const TopBarInAWeek: Story = { render: (): JSX.Element => <Bar shown={WEEK} /> }
export const TopBarInAYear: Story = {
  render: (): JSX.Element => <Bar shown={{ ...WEEK, type: 'multiMonthYear' }} />,
}
/** In a narrow window: the month in short, and no week. */
export const TopBarInANarrowWindow: Story = { render: (): JSX.Element => <Bar shown={WEEK} narrow /> }
/** Before the calendar has drawn, the title is empty and no view is chosen. */
export const TopBarAtStart: Story = { render: (): JSX.Element => <Bar shown={null} /> }

const AT = new Date(2026, 10, 24, 10, 42).getTime()

export const SyncLines: Story = {
  render: (): JSX.Element => (
    <div className="sidebar" style={{ width: 248, height: 'auto', gap: 4, padding: 12 }}>
      <SyncLine status={{ state: 'ok', lastSuccess: AT, message: '' }} refreshing={false} use24Hour onRetry={nothing} />
      <SyncLine status={{ state: 'ok', lastSuccess: AT, message: '' }} refreshing use24Hour onRetry={nothing} />
      <SyncLine
        status={{ state: 'ok', lastSuccess: AT, message: '', blocks: 2 }}
        refreshing={false}
        use24Hour
        onRetry={nothing}
      />
      <SyncLine
        status={{ state: 'offline', lastSuccess: AT, message: 'No connection' }}
        refreshing={false}
        use24Hour
        onRetry={nothing}
      />
      <SyncLine
        status={{ state: 'error', lastSuccess: null, message: 'Google did not answer' }}
        refreshing={false}
        use24Hour
        onRetry={nothing}
      />
    </div>
  ),
}

export const Mark: Story = {
  render: (): JSX.Element => (
    <div className="p-4">
      <Logo />
    </div>
  ),
}

function Month({ showWeekNumbers }: { showWeekNumbers: boolean }): JSX.Element {
  const [month, setMonth] = useState(new Date(2026, 10, 1))
  return (
    <div className="sidebar" style={{ width: 248, height: 'auto', padding: 12 }}>
      <section className="mini" aria-label="Month overview">
        <MiniMonth
          month={month}
          highlighted={{ start: new Date(2026, 10, 23), end: new Date(2026, 10, 30) }}
          weekStart={1}
          showWeekNumbers={showWeekNumbers}
          onMonth={setMonth}
          onPick={nothing}
        />
      </section>
    </div>
  )
}

/** The arrows work. The week in view is marked; today is too, in its own month. */
export const MiniMonthWithWeeks: Story = { render: (): JSX.Element => <Month showWeekNumbers /> }
export const MiniMonthPlain: Story = { render: (): JSX.Element => <Month showWeekNumbers={false} /> }

/** The sky at five hours of a day: night, dawn, midday, late afternoon and dusk. */
export const SkyThroughTheDay: Story = {
  render: (): JSX.Element => (
    <div className="flex flex-wrap gap-3 p-4">
      {[2, 6.5, 13, 17, 19.5].map((hour) => (
        <div key={hour} className="app" style={{ display: 'block', width: 248, height: 150 }}>
          <Sky hour={hour} />
          <aside className="sidebar" style={{ height: '100%', border: 0 }}>
            <div className="sidebar-drag">
              <Logo />
            </div>
          </aside>
        </div>
      ))}
    </div>
  ),
}
