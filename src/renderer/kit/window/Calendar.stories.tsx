import type { Meta, StoryObj } from '@storybook/react-vite'
import type { JSX, ReactNode } from 'react'
import { expect, waitFor } from 'storybook/test'

import { stopClock } from '../../../../.storybook/look'
import type { CalendarEvent } from '../../../shared/types'
import * as DATA from './story-data'
import { CalendarPanel } from './story-window'

/** The calendar grid by itself, in the cases the design mockup draws, on Friday 20 November 2026 at 11:18. */
const meta = {
  title: 'Window/Calendar',
  parameters: { layout: 'padded' },
  beforeEach: (): (() => void) => stopClock(DATA.MOCKUP_NOW),
} satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

/** Notes under the calendar's columns, each under its own. */
function Notes({ columns, children }: { columns: number; children: ReactNode }): JSX.Element {
  return (
    <div
      className="grid gap-x-5 gap-y-3 border-t border-(--mc-line) px-5 pt-2.5 pb-3.5 text-xs text-(--mc-text-2) [&_b]:font-semibold [&_b]:text-(--mc-text)"
      style={{ gridTemplateColumns: `repeat(${String(columns)}, minmax(0, 1fr))` }}
    >
      {children}
    </div>
  )
}

const time = (event: CalendarEvent): string =>
  new Date(event.start).toLocaleString('en-GB', { weekday: 'short', hour: '2-digit', minute: '2-digit' })

/**
 * Events over each other, a case a day: past and free events among others, events that start together,
 * one that starts under the title of another, and one event on three calendars.
 */
export const AtTheSameTime: Story = {
  render: (): JSX.Element => (
    <CalendarPanel
      setup={{
        events: DATA.STACKS,
        colors: DATA.COLORS,
        view: 'timeGridDays',
        date: new Date(2026, 10, 20),
        settings: { dayCount: 4 },
      }}
      height={400}
    >
      <Notes columns={4}>
        {DATA.STACK_CASES.map(({ name, note }) => (
          <p key={name}>
            <b>{name}.</b> {note}
          </p>
        ))}
      </Notes>
    </CalendarPanel>
  ),
}

/** One event of each kind MyCal draws, and under the calendar what tells each from the others. */
export const EveryKind: Story = {
  render: (): JSX.Element => (
    <CalendarPanel
      setup={{
        events: DATA.KINDS.map(({ event }) => event),
        colors: DATA.KIND_COLORS,
        view: 'timeGridDays',
        date: new Date(2026, 10, 19),
        settings: { dayCount: 6, showDeclined: true },
      }}
      height={560}
    >
      <Notes columns={4}>
        {DATA.KINDS.map(({ name, note, event }) => (
          <p key={name}>
            <b>{name}.</b> {event.title}, {time(event)}. {note}
          </p>
        ))}
      </Notes>
    </CalendarPanel>
  ),
}

/** Calendar colors that are hard to read, a day each: the hue stays, the text has one lightness per theme. */
export const HardColors: Story = {
  render: (): JSX.Element => (
    <CalendarPanel
      setup={{
        events: DATA.HARD_EVENTS,
        colors: DATA.HARD_SOURCES,
        view: 'timeGridDays',
        date: new Date(2026, 10, 23),
        settings: { dayCount: 6 },
      }}
      height={330}
    >
      <Notes columns={6}>
        {DATA.HARD_COLORS.map(({ color, name }) => (
          <p key={color}>
            <b>{name}</b> {color}
          </p>
        ))}
      </Notes>
    </CalendarPanel>
  ),
}

/** Events of a day or more, and where Lena works, from Monday to Friday. */
export const AllDayRow: Story = {
  render: (): JSX.Element => (
    <CalendarPanel
      setup={{
        events: DATA.ALL_DAY,
        colors: DATA.COLORS,
        view: 'timeGridDays',
        date: new Date(2026, 10, 16),
        settings: { dayCount: 5 },
      }}
      height={190}
    />
  ),
}

/**
 * November: a timed event is a line with a dot, an event over several days is one bar, and a day with too
 * much says how many more it has. Declined events are shown, as Settings can ask.
 */
export const Month: Story = {
  render: (): JSX.Element => (
    <CalendarPanel
      setup={{
        events: DATA.MONTH,
        colors: DATA.COLORS,
        view: 'dayGridMonth',
        date: new Date(2026, 10, 1),
        settings: { showDeclined: true },
      }}
      topBar
      height={640}
    />
  ),
}

/** Twelve small months, a dot under a day for each calendar with something on it, three at most. */
export const Year: Story = {
  parameters: { layout: 'fullscreen' },
  play: async ({ canvas }) =>
    waitFor(async () => expect(canvas.getByRole('table', { name: 'December' })).toBeVisible()),
  render: (): JSX.Element => (
    <CalendarPanel
      setup={{ events: DATA.YEAR, colors: DATA.COLORS, view: 'multiMonthYear', date: new Date(2026, 0, 1) }}
      topBar
      height="calc(100dvh - var(--topbar-height))"
    />
  ),
}

/** Two time zone columns, the time outside working hours, and the line for now over an event. */
export const TightPlaces: Story = {
  render: (): JSX.Element => (
    <CalendarPanel
      setup={{
        events: DATA.TIGHT,
        colors: DATA.COLORS,
        view: 'timeGridDays',
        date: new Date(2026, 10, 16),
        settings: {
          dayCount: 5,
          slotHeight: 18,
          zoneColumns: [
            { zone: 'America/Los_Angeles', label: 'SF' },
            { zone: 'local', label: 'AMS' },
          ],
        },
      }}
      height={540}
    >
      <Notes columns={3}>
        <p>
          <b>Time zones.</b> The second column is paler, so the eye lands on your own time first.
        </p>
        <p>
          <b>Outside working hours.</b> A fine hatch on the sidebar&apos;s ground: clear in both themes, and it does not
          look like an event.
        </p>
        <p>
          <b>Now.</b> The line is drawn over events, with a dot at the day&apos;s left edge.
        </p>
      </Notes>
    </CalendarPanel>
  ),
}
