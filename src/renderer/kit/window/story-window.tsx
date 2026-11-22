import { useAtomValue } from '@effect/atom-react'
import { cn } from 'cn'
import { useEffect, useRef, useState } from 'react'
import type { ComponentProps, CSSProperties, JSX, ReactNode, RefObject } from 'react'

import { useStoryLook } from '../../../../.storybook/look'
import type { CalendarEvent } from '../../../shared/types'
import { CalendarView } from '../../calendar-view'
import type { CalendarHandle, ViewName } from '../../calendar-view'
import { narrowWindow } from '../../narrow-window'
import { DEFAULT_SETTINGS } from '../../settings'
import type { Settings } from '../../settings'
import { sidebarGroups } from '../../sidebar-order'
import { EventDetails } from '../EventDetails'
import { Still } from '../Stage'
import { useStoryListProps } from './calendar-list-story'
import { AddAccount, CalendarList, PersonSearch } from './CalendarList'
import { Logo } from './Logo'
import { MiniMonth } from './MiniMonth'
import { Sky } from './Sky'
import { SyncLine } from './SyncLine'
import { TopBar } from './TopBar'
import type { ShownDates } from './TopBar'

type Listed = Parameters<typeof sidebarGroups>[0]

const nothing = (): undefined => undefined
const later = async (): Promise<void> => undefined

/** What a story's calendar shows: its events, the colors of their calendars, and where it starts. */
export interface CalendarSetup {
  events: CalendarEvent[]
  colors: Record<string, string>
  settings?: Partial<Settings>
  /** The view to start in; the week by default. */
  view?: ViewName
  /** A day to start on; today by default. */
  date?: Date
  /** An event to bring into view, with the hour before it at the top, as a click on its notification does. */
  show?: CalendarEvent
}

interface StoryCalendar {
  handle: RefObject<CalendarHandle | null>
  shown: ShownDates | null
  settings: Settings
  /** The calendar, to place where the story wants it. */
  view: JSX.Element
}

/** The real calendar grid over a story's own events, steered by the story. */
function useStoryCalendar(setup: CalendarSetup, hidden: readonly string[]): StoryCalendar {
  const handle = useRef<CalendarHandle>(null)
  const [shown, setShown] = useState<ShownDates | null>(null)
  const [settings] = useState(() => ({ ...DEFAULT_SETTINGS, ...setup.settings }))
  // The calendar asks these when it draws, not when this component does.
  const visible = useRef(hidden)
  visible.current = hidden
  const drawn = shown !== null
  // Once the calendar has drawn, it is sent to the story's view and day, as the app sends it to the last view.
  const [start] = useState(() => setup)
  useEffect(() => {
    if (!drawn) return
    const { view, date, show } = start
    // Outside React's own drawing, as a click would come; the day after the new view is laid out, since
    // the year view finds a year by where its January is drawn.
    requestAnimationFrame(() => {
      if (view !== undefined) handle.current?.changeView(view)
      requestAnimationFrame(() => {
        if (show !== undefined) void handle.current?.showEvent(show)
        else if (date !== undefined) handle.current?.gotoDate(date)
      })
    })
  }, [drawn, start])
  // Made once, as the app makes them: the calendar draws again whenever its options change.
  const [options] = useState(() => {
    const order = Object.keys(setup.colors)
    const made: ComponentProps<typeof CalendarView>['options'] = {
      loadEvents: async () => ({ events: setup.events, errors: [] }),
      colorOf: (id) => setup.colors[id] ?? '#7b8494',
      orderOf: (id) => order.indexOf(id),
      isVisible: (id) => !visible.current.includes(id),
      settings: () => settings,
      onEventClick: nothing,
      onGuestDrag: nothing,
      onEventContextMenu: nothing,
      onEmptyContextMenu: nothing,
      handlers: { toggleAllDay: nothing, addZone: later, zoneMenu: later, moveZone: nothing },
      onEventMove: nothing,
      onSelect: nothing,
      onErrors: nothing,
      onDatesChange: setShown,
    }
    return made
  })
  const view = <CalendarView handle={handle} options={options} />
  return { handle, shown, settings, view }
}

function Bar({ calendar, narrow = false }: { calendar: StoryCalendar; narrow?: boolean }): JSX.Element {
  const { handle, shown, settings } = calendar
  return (
    <TopBar
      shown={shown}
      showWeekNumbers={settings.showWeekNumbers}
      shortcuts={{}}
      dayCount={settings.dayCount}
      narrow={narrow}
      onToday={() => handle.current?.today()}
      onPrevious={() => handle.current?.prev()}
      onNext={() => handle.current?.next()}
      onView={(view) => handle.current?.changeView(view)}
      onToggleSidebar={nothing}
    />
  )
}

/**
 * The calendar on its own, in the window's card with no sidebar: for a story about the grid. With
 * `topBar` the line above it is there too.
 */
export function CalendarPanel({
  setup,
  topBar = false,
  height,
  width,
  children,
}: {
  setup: CalendarSetup
  topBar?: boolean
  height: number
  /** Narrower than the page, as for a year view of four months across. */
  width?: number
  /** Under the calendar, inside the card, such as notes on its columns. */
  children?: ReactNode
}): JSX.Element {
  const calendar = useStoryCalendar(setup, [])
  return (
    <div className="app is-sidebar-hidden" style={{ height: 'auto', width }}>
      <main className="main">
        {topBar && (
          <header className="topbar">
            <Bar calendar={calendar} />
          </header>
        )}
        <div className="flex flex-col" style={{ height }}>
          {calendar.view}
        </div>
        {children}
      </main>
    </div>
  )
}

interface Drawn {
  box: DOMRect
  /** The width of the element it is drawn in. */
  width: number
}

/** Where an event is drawn inside `root`, once the calendar has drawn it, found by its title. */
function useDrawnBox(root: RefObject<HTMLElement | null>, title: string | undefined): Drawn | null {
  const [box, setBox] = useState<Drawn | null>(null)
  useEffect(() => {
    const element = root.current
    let drawn: Element | undefined
    let frame = 0
    // After the frame in which the overlaps are laid out, and again when the grid scrolls to an hour.
    const measure = (): void => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        if (element === null || drawn === undefined) return
        const at = drawn.getBoundingClientRect()
        const from = element.getBoundingClientRect()
        setBox({ box: new DOMRect(at.left - from.left, at.top - from.top, at.width, at.height), width: from.width })
      })
    }
    const find = (): void => {
      drawn =
        title === undefined
          ? undefined
          : [...(element?.querySelectorAll('.nt-event') ?? [])].find((event) => event.textContent.includes(title))
      if (drawn === undefined) return
      watch.disconnect()
      measure()
    }
    const watch = new MutationObserver(find)
    if (element !== null) watch.observe(element, { childList: true, subtree: true })
    element?.addEventListener('scroll', measure, { capture: true, passive: true })
    find()
    return (): void => {
      watch.disconnect()
      element?.removeEventListener('scroll', measure, { capture: true })
      cancelAnimationFrame(frame)
    }
  }, [root, title])
  return box
}

/** The buttons of an event's details, which do nothing in a story. */
export const DETAILS_ACTIONS = [
  { label: 'Edit', run: later },
  { label: 'Delete', run: later },
  { label: 'Block on…', run: later },
]

const DETAILS_GAP_PX = 6
const DETAILS_WIDTH_PX = 320

/** The details of `event` beside it, as when it was clicked, the calendars named as the sidebar names them. */
function OpenDetails({
  root,
  event,
  listed,
  colors,
}: {
  root: RefObject<HTMLElement | null>
  event: CalendarEvent
  listed: Listed
  colors: Record<string, string>
}): JSX.Element | null {
  const drawn = useDrawnBox(root, event.title)
  if (drawn === null) return null
  const { box, width } = drawn
  // At the event's right, or at its left where the window ends first, as a popover does.
  const fits = box.right + DETAILS_GAP_PX + DETAILS_WIDTH_PX <= width
  const place = fits ? { left: box.right + DETAILS_GAP_PX } : { right: width - box.left + DETAILS_GAP_PX }
  const calendars = [
    ...listed.accounts.flatMap((account) =>
      account.calendars.map((calendar) => ({ id: calendar.id, calendar: calendar.title, account: account.email })),
    ),
    ...listed.mac.map((calendar) => ({ id: calendar.id, calendar: calendar.title, account: calendar.account })),
  ]
  return (
    <Still className="absolute z-30" style={{ ...place, top: box.top }}>
      <EventDetails
        event={event}
        anchor={box}
        options={{
          describeSource: (id) => ({
            calendar: calendars.find((c) => c.id === id)?.calendar ?? '',
            account: calendars.find((c) => c.id === id)?.account ?? '',
            color: colors[id] ?? '#7b8494',
          }),
          use24Hour: () => true,
          actions: () => DETAILS_ACTIONS,
          onReply: nothing,
        }}
        onClose={nothing}
      />
    </Still>
  )
}

/**
 * A whole window with the real calendar grid, as the app draws it. The sky, its hour and the side of the
 * sidebar come from the toolbar. With `bare` the sidebar is hidden, as it hides by itself in a page too
 * narrow for it; `open` shows that event's details beside it.
 */
export function StoryWindow({
  setup,
  listed,
  hidden = [],
  bare = false,
  side,
  size,
  open,
}: {
  setup: CalendarSetup
  /** The calendars in the sidebar. */
  listed: Listed
  /** Calendars that start unticked. */
  hidden?: string[]
  bare?: boolean
  /** A side for the sidebar other than the toolbar's. */
  side?: 'left' | 'right'
  /** The window's size; the whole page by default. */
  size?: CSSProperties
  open?: CalendarEvent
}): JSX.Element {
  const look = useStoryLook()
  const narrow = useAtomValue(narrowWindow)
  const [shownHidden, setHidden] = useState(hidden)
  const calendar = useStoryCalendar(setup, shownHidden)
  const [month, setMonth] = useState<Date | null>(null)
  const [order, setOrder] = useState<string[]>([])
  const listProps = useStoryListProps()
  const root = useRef<HTMLDivElement>(null)
  const noSidebar = bare || narrow
  const sky = look.sky && <Sky hour={look.hour} />
  const { shown, handle, settings } = calendar
  return (
    <div
      ref={root}
      className={cn('app', (side ?? look.sidebar) === 'right' && 'is-sidebar-right', noSidebar && 'is-sidebar-hidden')}
      style={size}
    >
      {sky}
      <aside className="sidebar">
        <div className="sidebar-drag">
          <Logo />
        </div>
        <section className="mini" aria-label="Month overview">
          <MiniMonth
            month={month ?? shown?.current ?? new Date()}
            highlighted={shown && { start: shown.start, end: shown.end }}
            weekStart={settings.weekStart}
            showWeekNumbers={settings.showWeekNumbers}
            onMonth={setMonth}
            onPick={(date) => handle.current?.gotoDate(date)}
          />
        </section>
        <div className="sidebar-fixed">
          <PersonSearch suggestions={[]} onQuery={nothing} onLookUpPerson={nothing} />
          <AddAccount onAdd={nothing} />
        </div>
        <div className="sidebar-scroll">
          <CalendarList
            {...listProps}
            groups={sidebarGroups(listed, order)}
            errors={[]}
            mac={{ access: 'granted', calendars: listed.mac }}
            isVisible={(id) => !shownHidden.includes(id)}
            colorOf={(id) => setup.colors[id] ?? '#7b8494'}
            onToggle={(id) => {
              setHidden((now) => (now.includes(id) ? now.filter((other) => other !== id) : [...now, id]))
              // After the list is drawn again, so the calendar reads the new one.
              requestAnimationFrame(() => handle.current?.redraw())
            }}
            onReorder={setOrder}
          />
        </div>
        <SyncLine
          status={{ state: 'ok', lastSuccess: new Date(new Date().setHours(10, 42)).getTime(), message: '' }}
          refreshing={false}
          use24Hour
          onRetry={nothing}
        />
      </aside>
      <main className="main">
        <header className="topbar">
          {noSidebar && sky}
          {noSidebar && <Logo markOnly />}
          <Bar calendar={calendar} narrow={narrow} />
        </header>
        {calendar.view}
      </main>
      {open && <OpenDetails root={root} event={open} listed={listed} colors={setup.colors} />}
    </div>
  )
}
