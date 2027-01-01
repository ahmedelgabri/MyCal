import type { Meta, StoryObj } from '@storybook/react-vite'
import { Effect } from 'effect'
import type { ComponentProps, JSX } from 'react'
import { expect, userEvent, waitFor, within } from 'storybook/test'

import { stopClock } from '../../../../.storybook/look'
import type { CalendarEvent } from '../../../shared/types'
import { addDays, DAY_MS } from '../../dates'
import { UpdateReadyPage } from '../../design/UpdateReady'
import { SecondaryDatesContext, type SecondaryDates } from '../../secondary-dates'
import type { Settings } from '../../settings'
import { withSteps } from '../overlay-story'
import * as MOCKUP from './story-data'
import { StoryWindow } from './story-window'

/** On Friday 20 November 2026 at 11:18, the moment of the design mockup. */
const meta = {
  title: 'Window/Whole window',
  parameters: { layout: 'fullscreen' },
  beforeEach: (): (() => void) => stopClock(MOCKUP.MOCKUP_NOW),
} satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

/** Calendars with colors that are hard to draw on: a yellow, and one nearly black. */
const COLORS: Record<string, string> = {
  'google:lena/work': '#3b78e7',
  'google:lena/team': '#1e8e5a',
  'google:lena/sun': '#f6bf26',
  'icloud:lena/home': '#e0523d',
  'icloud:lena/ink': '#1f1f1f',
}

const LISTED = {
  accounts: [
    {
      id: 'google:lena',
      provider: 'google' as const,
      email: 'lena@studio.example',
      calendars: [
        { id: 'google:lena/work', title: 'Work', writable: true, primary: true },
        { id: 'google:lena/team', title: 'Team offsites', writable: true },
        { id: 'google:lena/sun', title: 'Yellow', writable: true },
      ],
    },
    {
      id: 'icloud:lena',
      provider: 'icloud' as const,
      email: 'lena@example.test',
      calendars: [
        { id: 'icloud:lena/home', title: 'Home', color: '#e0523d', writable: true, canInvite: true },
        { id: 'icloud:lena/ink', title: 'Nearly black', color: '#1f1f1f', writable: true },
      ],
    },
  ],
  feeds: [],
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
    timed('lunch', 'icloud:lena/home', 'Lunch', 0, [12, 0], [13, 0], { busy: false }),
    timed('review', 'google:lena/work', 'Design review', 1, [10, 0], [11, 30]),
    timed('vendor', 'google:lena/team', 'Vendor call', 1, [10, 30], [11, 15]),
    timed('one', 'icloud:lena/home', 'One to one', 1, [10, 45], [12, 0]),
    timed('quick', 'google:lena/work', 'Quick sync', 1, [14, 0], [14, 15]),
    timed('away', 'google:lena/work', 'Out of office', 2, [9, 0], [12, 0], { kind: 'outOfOffice' }),
    timed('invite', 'google:lena/work', 'Planning, not answered yet', 2, [13, 0], [14, 0], {
      response: 'pending',
      editable: false,
      guestsCanModify: true,
      url: 'https://calendar.google.com/calendar/event?eid=sample',
    }),
    timed('maybe', 'google:lena/work', 'Maybe: reading group', 3, [11, 0], [12, 0], { response: 'maybe' }),
    timed('no', 'google:lena/work', 'Declined: all hands', 3, [15, 0], [16, 0], { response: 'declined' }),
    timed('sun', 'google:lena/sun', 'On a yellow calendar', 3, [13, 0], [14, 0]),
    timed('focus', 'google:lena/work', 'Focus time', 4, [9, 0], [11, 0], { kind: 'focusTime' }),
    timed('ink', 'icloud:lena/ink', 'On a nearly black calendar', 4, [13, 0], [14, 0]),
    timed(
      'long',
      'google:lena/team',
      'A title that is far too long for the room an event of one hour has in a week',
      4,
      [16, 0],
      [17, 0],
    ),
    days('fair', 'google:lena/team', 'Trade fair', 0, 3),
    days('holiday', 'icloud:lena/home', 'Holiday', 3, 1),
    days('home', 'google:lena/work', 'Home', 1, 1, { workingLocation: 'home' }),
    days('office', 'google:lena/work', 'Studio', 2, 1, { workingLocation: 'office' }),
  ]
}

/**
 * The whole window with the real calendar grid and a week that has one of every kind of event: at the
 * same time, short, all day, free, not answered, maybe, declined, out of office, focus time, a working
 * location, a long title, and calendars in colors that are hard to draw on. The views, the arrows, the
 * mini month and the calendar list work. Drag Planning to see why only Google can move it.
 * Account setup and imports are separate snapshots. Edits are local and reset on reload. Use the toolbar to see it in each theme, light and dark.
 */
export const KitchenSink: Story = {
  ...withSteps((root) =>
    Effect.tryPromise(async () => {
      const canvas = within(root)
      await userEvent.click(await canvas.findByRole('button', { name: 'Collapse all-day events' }))
      await userEvent.click(await canvas.findByRole('button', { name: 'Expand all-day events' }))
    }),
  ),
  render: (): JSX.Element => <StoryWindow setup={{ events: week(), colors: COLORS }} listed={LISTED} />,
}

export const CreateEvent: Story = {
  ...KitchenSink,
  ...withSteps((root) =>
    Effect.tryPromise(async () => {
      const canvas = within(root)
      await userEvent.click(canvas.getByRole('button', { name: 'New event' }))
      const form = within(await canvas.findByRole('dialog', { name: 'New event' }))
      await waitFor(async () => expect(form.getByRole('combobox', { name: 'Add a guest' })).toBeVisible())
      await expect(form.getByRole('switch', { name: 'Google Meet' })).toBeVisible()
      await userEvent.type(form.getByRole('textbox', { name: 'Title' }), 'Lunch with Jo')
      await userEvent.type(form.getByRole('combobox', { name: 'Add a guest' }), 'joa{Enter}')
      await userEvent.click(form.getByRole('button', { name: 'Save' }))
      await userEvent.click(await canvas.findByRole('button', { name: 'Don’t send' }))
      await userEvent.click(await canvas.findByText('Lunch with Jo'))
      await waitFor(async () => expect(canvas.getByRole('button', { name: '1 guest' })).toBeVisible())
    }),
  ),
}

const [MONDAY_STANDUP, , WEDNESDAY_STANDUP] = MOCKUP.WEEK
/** The week from Monday's standup on, with the hour before it at the top. */
const MOCKUP_WEEK = {
  events: MOCKUP.WEEK,
  colors: MOCKUP.COLORS,
  show: MONDAY_STANDUP,
  settings: { mutedCalendars: [MOCKUP.HOLIDAYS] },
}

/** Lena's window of the design mockup, with the holidays unticked. */
function MockupWindow(props: Partial<ComponentProps<typeof StoryWindow>>): JSX.Element {
  return <StoryWindow setup={MOCKUP_WEEK} listed={MOCKUP.LISTED} hidden={[MOCKUP.HOLIDAYS]} {...props} />
}

/** The window of the design mockup: Lena's week, on Friday at 11:18, with the details of an event open. */
export const EventOpen: Story = {
  render: (): JSX.Element => <MockupWindow open={MOCKUP.LAUNCH} size={{ height: 740 }} />,
}

export const UpdateReady: Story = {
  render: UpdateReadyPage,
  ...withSteps((root) =>
    Effect.tryPromise(async () => {
      const page = within(root)
      await userEvent.click(await page.findByRole('button', { name: 'Dismiss update' }))
      await userEvent.click(page.getByRole('menuitem', { name: /Restart to Update/u }))
      await expect(page.getByText(/Restart selected/u)).toBeVisible()
      await userEvent.click(page.getByRole('button', { name: 'Reset preview' }))
    }),
  ),
}

/** Select another event, or open Block on… to try a privacy preview without writing to a calendar. */
export const Agenda: Story = {
  beforeEach: (): (() => void) => stopClock(MOCKUP.UP_NEXT_NOW),
  render: (): JSX.Element => (
    <MockupWindow
      now={MOCKUP.UP_NEXT_NOW}
      setup={{ ...MOCKUP_WEEK, settings: { sidebarMode: 'agenda' } }}
      open={MOCKUP.LAUNCH}
    />
  ),
}

/** The sidebar is hidden: the mark and the sky move to the corner of the top bar. In Pebble the sky stays across the window. */
export const SidebarHidden: Story = {
  render: (): JSX.Element => <MockupWindow bare size={{ height: 600 }} />,
}

/** The sidebar at the right: the sky stays with it and the mark, and the window buttons sit in the top bar. */
export const SidebarRight: Story = {
  render: (): JSX.Element => <MockupWindow side="right" size={{ height: 600 }} />,
}

export const SidebarLeft: Story = {
  render: (): JSX.Element => <MockupWindow side="left" size={{ height: 600 }} />,
}

export const SidebarPeeking: Story = {
  render: (): JSX.Element => <MockupWindow bare peek size={{ height: 600 }} />,
}

const highlightedDays = (root: HTMLElement): number[] =>
  Array.from(root.querySelectorAll('.mini-day.is-in-range'), (day) => Number(day.textContent))

/** A Sunday start puts Saturday on the left and Friday on the right. */
export const SundayWeekStart: Story = {
  render: (): JSX.Element => <MockupWindow setup={{ ...MOCKUP_WEEK, settings: { weekStart: 0 } }} />,
  ...withSteps((root) =>
    Effect.tryPromise(async () => {
      await waitFor(async () => expect(highlightedDays(root)).toEqual([14, 15, 16, 17, 18, 19, 20]))
    }),
  ),
}

export const WorkWeek: Story = {
  render: (): JSX.Element => (
    <MockupWindow setup={{ ...MOCKUP_WEEK, settings: { showWeekends: false, use24Hour: false } }} />
  ),
}

export const CollapsedAllDay: Story = {
  render: (): JSX.Element => (
    <MockupWindow setup={{ events: MOCKUP.ALL_DAY, colors: MOCKUP.COLORS, settings: { allDayCollapsed: true } }} />
  ),
}

// The app gets these labels from Foundation. Use the same calendar and civil day in Chromium.
function labels(calendar: string, locale: string): SecondaryDates {
  const format = (options: Intl.DateTimeFormatOptions): ((time: number) => string) => {
    const formatter = new Intl.DateTimeFormat(locale, { calendar, timeZone: 'UTC', ...options })
    return (time) => formatter.format(time)
  }
  const day = format({ day: 'numeric' })
  const monthDay = format({ month: 'long', day: 'numeric' })
  const month = format({ month: 'long' })
  const year = format({ year: 'numeric' })
  const full = format({ year: 'numeric', month: 'long', day: 'numeric' })
  return (index) => {
    const date = index * DAY_MS
    const number = day(date)
    return {
      day: number === '1' || number === '١' ? monthDay(date) : number,
      dayNumber: number,
      monthDay: monthDay(date),
      month: month(date),
      year: year(date),
      full: full(date),
    }
  }
}

function secondaryWindow(
  secondaryCalendar: Settings['secondaryCalendar'],
  hijriLanguage: Settings['hijriLanguage'],
  view: 'timeGridDay' | 'timeGridWeek' | 'dayGridMonth' | 'multiMonthYear',
): Story {
  const lookup = labels(secondaryCalendar, hijriLanguage === 'ar' ? 'ar-u-nu-arab' : hijriLanguage)
  const year = view === 'multiMonthYear'
  return {
    render: (): JSX.Element => (
      <SecondaryDatesContext value={lookup}>
        <MockupWindow
          setup={{
            events: year ? MOCKUP.YEAR : view === 'dayGridMonth' ? MOCKUP.MONTH : MOCKUP.WEEK,
            colors: MOCKUP.COLORS,
            view,
            settings: { secondaryCalendar, hijriLanguage },
          }}
          size={{ height: year ? '100dvh' : 740 }}
        />
      </SecondaryDatesContext>
    ),
    ...withSteps((root) =>
      Effect.tryPromise(async () => {
        if (view === 'timeGridWeek') {
          await waitFor(async () => expect(highlightedDays(root)).toEqual([15, 16, 17, 18, 19, 20, 21]))
        }
        const expected = hijriLanguage === 'ar' ? /[٠-٩]/u : /[0-9]/u
        if (year) {
          await waitFor(async () => expect(root.querySelectorAll('.nt-day-number .secondary-date')).toHaveLength(365))
          await expect(root.querySelectorAll('.nt-month-title .secondary-date')).toHaveLength(12)
          const cell = root.querySelector('.nt-month [data-date="2026-11-11"]')
          const primary = cell?.querySelector('.nt-day-number span')
          const alternate = cell?.querySelector('.secondary-date')
          if (!cell || !primary || !alternate) throw new Error('Missing November date pair')
          if (secondaryCalendar === 'islamic-umalqura') await expect(alternate).toHaveTextContent(/^١$/u)
          const second = alternate.getBoundingClientRect()
          await expect(second.top).toBeGreaterThanOrEqual(primary.getBoundingClientRect().bottom)
          // Leave space for the dots and a gap before the next week.
          await expect(cell.getBoundingClientRect().bottom - second.bottom).toBeGreaterThanOrEqual(8)
        }
        await Promise.all(
          ['.title', '.mini', year ? '.nt-day-number' : '#calendar'].map(async (section) =>
            waitFor(async () => expect(root.querySelector(`${section} .secondary-date`)).toHaveTextContent(expected)),
          ),
        )
      }),
    ),
  }
}

export const HijriWeek = secondaryWindow('islamic-umalqura', 'ar', 'timeGridWeek')
export const HijriDay = secondaryWindow('islamic-civil', 'ar', 'timeGridDay')
export const HijriYear = secondaryWindow('islamic-umalqura', 'ar', 'multiMonthYear')
export const PersianYear = secondaryWindow('persian', 'en-GB', 'multiMonthYear')
export const HebrewMonth = secondaryWindow('hebrew', 'en-GB', 'dayGridMonth')
export const PersianMonth = secondaryWindow('persian', 'en-GB', 'dayGridMonth')
export const ChineseMonth = secondaryWindow('chinese', 'en-GB', 'dayGridMonth')

export const AgendaEmpty: Story = {
  render: (): JSX.Element => (
    <MockupWindow setup={{ events: [], colors: MOCKUP.COLORS, settings: { sidebarMode: 'agenda' } }} />
  ),
}

/**
 * For a window too narrow for the sidebar, under 720 points: make the page that narrow. The sidebar hides
 * by itself, the month is short, the week number goes, and the view switch is one list that also holds Today.
 */
export const Narrow: Story = {
  render: (): JSX.Element => (
    <MockupWindow
      setup={{ ...MOCKUP_WEEK, view: 'timeGridDays', settings: { dayCount: 3 }, show: WEDNESDAY_STANDUP }}
    />
  ),
}
