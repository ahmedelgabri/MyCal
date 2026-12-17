import { useAtomSet, useAtomValue } from '@effect/atom-react'
import { Data, Deferred, Effect, FiberHandle } from 'effect'
import { Atom } from 'effect/reactivity'
import { useEffect, useRef, useState } from 'react'
import type { ComponentProps, CSSProperties, JSX, ReactNode, RefObject } from 'react'

import { useStoryLook } from '../../../../.storybook/look'
import type { CalendarEvent } from '../../../shared/types'
import { CalendarView, occurrenceSelector } from '../../calendar-view'
import type { CalendarHandle, ViewName } from '../../calendar-view'
import {
  listenToScrolls,
  nextFrame,
  observeChanges,
  observeSizes,
  observer,
  useLayoutScoped,
  run,
  useScoped,
  narrowWindow,
} from '../../dom-effects'
import { fieldsOf } from '../../editing'
import { DEFAULT_SETTINGS } from '../../settings'
import type { Settings } from '../../settings'
import { sidebarGroups } from '../../sidebar-order'
import { cn } from '../cn'
import { EventDetails } from '../EventDetails'
import type { PopoverAction } from '../EventDetails'
import { BlockForm } from '../forms/SmallForms'
import { Still } from '../Stage'
import { Agenda, SidebarMode } from './Agenda'
import { useStoryListProps } from './calendar-list-story'
import { AddAccount, CalendarList, PersonSearch } from './CalendarList'
import { MiniMonth } from './MiniMonth'
import { useSidebarLayout } from './Sidebar'
import { Sky } from './Sky'
import { SyncLine } from './SyncLine'
import { TopBar } from './TopBar'
import type { ShownDates } from './TopBar'

type Listed = Parameters<typeof sidebarGroups>[0]

const nothing = (): undefined => undefined

class NoFirstReport extends Data.TaggedError('NoFirstReport')<{ message: string }> {}

/** How long a story waits for its calendar to report the dates it shows, before it fails. */
const FIRST_REPORT_MS = 5000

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

type GridOptions = ComponentProps<typeof CalendarView>['options']

/** The website runs the same window as the stories, with local actions instead of a provider. */
export interface WindowControls extends Pick<
  GridOptions,
  'onEventClick' | 'onSelect' | 'onEventMove' | 'onUserScroll'
> {
  handle: RefObject<CalendarHandle | null>
  onPreview: (event: CalendarEvent) => void
  onBlock: (event: CalendarEvent) => void
  onNewEvent: (day: Date) => void
}

interface StoryCalendar {
  controls?: WindowControls
  loading: boolean
  handle: RefObject<CalendarHandle | null>
  shown: ShownDates | null
  settings: Settings
  /** The calendar, to place where the story wants it. */
  view: JSX.Element
}

/** The event whose details are open in a story window, and how a scroll of its calendar closes them, as in the app. */
interface OpenEvent {
  event: Atom.Atom<CalendarEvent | null>
  show: (event: CalendarEvent) => void
  close: () => void
}

/** The real calendar grid over a story's own events, steered by the story. */
function useStoryCalendar(
  setup: CalendarSetup,
  hidden: readonly string[],
  { active = true, open, controls }: { active?: boolean; open?: OpenEvent; controls?: WindowControls },
): StoryCalendar {
  const local = useRef<CalendarHandle>(null)
  const handle = controls?.handle ?? local
  const [ready, setReady] = useState(false)
  const events = useRef(setup.events)
  useEffect(() => {
    if (events.current === setup.events) return
    events.current = setup.events
    handle.current?.reload()
  }, [setup.events, handle])
  const [shown, setShown] = useState<ShownDates | null>(null)
  const [settings] = useState(() => ({ ...DEFAULT_SETTINGS, ...setup.settings }))
  // The calendar asks these when it draws, not when this component does.
  const visible = useRef(hidden)
  visible.current = hidden
  // The calendar's first report of the dates it shows: then it has drawn.
  const [drawn] = useState(() => Deferred.makeUnsafe<ShownDates>())
  const [failed, setFailed] = useState<Error | null>(null)
  // The calendar needs its first layout before it can scroll to the sample event or date.
  const [start] = useState(() => setup)
  useScoped(() => {
    if (!active) return Effect.void
    const { date, show } = start
    return Deferred.await(drawn).pipe(
      Effect.timeoutOrElse({
        duration: FIRST_REPORT_MS,
        orElse: () =>
          Effect.fail(
            new NoFirstReport({ message: `The calendar did not report its dates within ${FIRST_REPORT_MS} ms` }),
          ),
      }),
      Effect.andThen(nextFrame),
      Effect.andThen(
        Effect.suspend(() => {
          if (show !== undefined) return handle.current?.showEvent(show) ?? Effect.void
          if (date !== undefined) handle.current?.gotoDate(date)
          return Effect.void
        }),
      ),
      Effect.andThen(nextFrame),
      Effect.andThen(Effect.sync(() => setReady(true))),
      Effect.catch((error) =>
        Effect.sync(() => {
          setFailed(error)
        }),
      ),
    )
  }, [active, drawn, start])
  // Made once, as the app makes them: the calendar draws again whenever its options change.
  const [options] = useState(() => {
    const order = Object.keys(setup.colors)
    const made: GridOptions = {
      initialView: setup.view,
      rememberAxisWidth: !controls,
      loadEvents: () => Effect.succeed({ events: events.current, errors: [] }),
      colorOf: (id) => setup.colors[id] ?? '#7b8494',
      orderOf: (id) => order.indexOf(id),
      isVisible: (id) => !visible.current.includes(id),
      settings: () => settings,
      openEvent: open?.event ?? Atom.make(null),
      onEventClick: controls?.onEventClick ?? open?.show ?? nothing,
      onGuestDrag: nothing,
      onEventContextMenu: nothing,
      onEmptyContextMenu: nothing,
      handlers: controls
        ? null
        : { toggleAllDay: nothing, addZone: () => Effect.void, zoneMenu: () => Effect.void, moveZone: nothing },
      onEventMove: controls?.onEventMove ?? nothing,
      onSelect: controls?.onSelect ?? nothing,
      onLoaded: nothing,
      onUserScroll: () => {
        controls?.onUserScroll()
        open?.close()
      },
      onDatesChange: (dates) => {
        setShown(dates)
        Effect.runSync(Deferred.succeed(drawn, dates))
      },
    }
    return made
  })
  // Thrown while drawing, so the story shows it.
  if (failed) throw failed
  const view = <CalendarView handle={handle} options={options} />
  return { handle, shown, settings, view, controls, loading: controls !== undefined && !ready }
}

function Bar({ calendar, narrow = false }: { calendar: StoryCalendar; narrow?: boolean }): JSX.Element {
  const { handle, shown, settings, controls } = calendar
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
      onNewEvent={() => controls?.onNewEvent(shown?.current ?? new Date())}
      preview={Boolean(controls)}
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
  children,
}: {
  setup: CalendarSetup
  topBar?: boolean
  height: number | string
  /** Under the calendar, inside the card, such as notes on its columns. */
  children?: ReactNode
}): JSX.Element {
  // The mockup stacks many grids. Keep their space and notes, but draw each grid only when approaching it.
  const panel = useRef<HTMLDivElement>(null)
  const [active, setActive] = useState(false)
  useLayoutScoped(() => {
    const box = panel.current
    if (!box || active) return Effect.void
    if (!box.closest('[data-section]')) return Effect.sync(() => setActive(true))
    return observer(() => {
      const watch = new IntersectionObserver(
        ([entry]) => {
          if (entry?.isIntersecting === true) setActive(true)
        },
        { rootMargin: '400px' },
      )
      watch.observe(box)
      return watch
    })
  }, [active])
  const calendar = useStoryCalendar(setup, [], { active })
  return (
    <div className="app is-sidebar-hidden" style={{ height: 'auto' }}>
      <main className="main">
        {topBar && (
          <header className="topbar">
            <Bar calendar={calendar} />
          </header>
        )}
        <div ref={panel} className="flex flex-col" style={{ height }}>
          {active && calendar.view}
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

/** FullCalendar can replace the event element while drawing the story's initial week. */
function useDrawnBox(root: RefObject<HTMLElement | null>, event: CalendarEvent): Drawn | null {
  const [box, setBox] = useState<Drawn | null>(null)
  useScoped(
    () =>
      Effect.gen(function* () {
        const element = root.current
        const calendar = element?.querySelector<HTMLElement>('#calendar')
        if (!element || !calendar) return
        const selector = occurrenceSelector(event)
        const measuring = yield* FiberHandle.make()
        // After the frame in which the overlaps are laid out, and again when the grid scrolls to an hour.
        const measure = FiberHandle.run(
          measuring,
          nextFrame.pipe(
            Effect.andThen(
              Effect.sync(() => {
                const drawn = element.querySelector(selector)
                if (!drawn) return
                const at = drawn.getBoundingClientRect()
                const from = element.getBoundingClientRect()
                setBox({
                  box: new DOMRect(at.left - from.left, at.top - from.top, at.width, at.height),
                  width: from.width,
                })
              }),
            ),
          ),
        )
        const update = Effect.asVoid(measure)
        yield* listenToScrolls(() => calendar, { scroll: () => update })
        yield* observeChanges(calendar, { childList: true, subtree: true }, update)
        yield* observeSizes([calendar], update)
      }),
    [root, event],
  )
  return box
}

/** The buttons of an event's details, which do nothing in a story. */
export const DETAILS_ACTIONS: PopoverAction[] = [
  { id: 'edit', label: 'Edit', run: nothing },
  { id: 'delete', label: 'Delete', run: nothing },
  { id: 'block', label: 'Block on…', run: nothing },
]

const DETAILS_GAP_PX = 6
const DETAILS_WIDTH_PX = 320

/** The details of `event` beside it, as when it was clicked, the calendars named as the sidebar names them. */
function OpenDetails({
  root,
  event,
  listed,
  colors,
  close,
  block,
}: {
  close: () => void
  block: PopoverAction
  root: RefObject<HTMLElement | null>
  event: CalendarEvent
  listed: Listed
  colors: Record<string, string>
}): JSX.Element | null {
  const drawn = useDrawnBox(root, event)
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
          actions: () => DETAILS_ACTIONS.map((a) => (a.id === 'block' ? block : a)),
          onReply: nothing,
          copy: () => Effect.void,
        }}
        onClose={close}
      />
    </Still>
  )
}

function StoryAccounts({ preview }: { preview: boolean }): JSX.Element {
  return preview ? (
    <p className="px-1 text-xs text-(--mc-text-2)">Sample calendars only. Accounts are disabled in this demo.</p>
  ) : (
    <>
      <PersonSearch suggestions={[]} onQuery={nothing} onLookUpPerson={nothing} />
      <AddAccount onAdd={nothing} />
    </>
  )
}

function StoryStatus({ preview }: { preview: boolean }): JSX.Element {
  return preview ? (
    <span className="sync-status">Demo · Reload to reset</span>
  ) : (
    <SyncLine
      status={{ state: 'ok', lastSuccess: new Date(new Date().setHours(10, 42)).getTime(), message: '' }}
      refreshing={false}
      use24Hour
      onRetry={nothing}
    />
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
  banner,
  side,
  size,
  open,
  controls,
}: {
  controls?: WindowControls
  setup: CalendarSetup
  /** The calendars in the sidebar. */
  listed: Listed
  /** Calendars that start unticked. */
  hidden?: string[]
  bare?: boolean
  banner?: ReactNode
  /** A side for the sidebar other than the toolbar's. */
  side?: 'left' | 'right'
  /** The window's size; the whole page by default. */
  size?: CSSProperties
  open?: CalendarEvent
}): JSX.Element {
  const look = useStoryLook()
  const narrow = useAtomValue(narrowWindow)
  const [shownHidden, setHidden] = useState(hidden)
  const [openEvent] = useState(() => Atom.make<CalendarEvent | null>(open ?? null))
  const shownOpen = useAtomValue(openEvent)
  const setOpen = useAtomSet(openEvent)
  const calendar = useStoryCalendar(setup, shownHidden, {
    open: {
      event: openEvent,
      show: setOpen,
      close: () => {
        setOpen(null)
      },
    },
    controls,
  })
  const [month, setMonth] = useState<Date | null>(null)
  const [order, setOrder] = useState<string[]>([])
  const listProps = useStoryListProps()
  const root = useRef<HTMLDivElement>(null)
  const [sidebarHidden, setSidebarHidden] = useState(bare)
  const right = (side ?? look.sidebar) === 'right'
  const noSidebar = sidebarHidden || narrow
  const sidebar = useSidebarLayout({
    hidden: noSidebar,
    right,
    narrow,
    shortcuts: {},
    onToggle: () => setSidebarHidden(!sidebarHidden),
  })
  const sky = look.sky && <Sky hour={look.hour} />
  const { shown, handle, settings } = calendar
  const [sidebarMode, setMode] = useState(settings.sidebarMode)
  const [blocking, setBlocking] = useState<CalendarEvent | null>(null)
  const blockAction = (event: CalendarEvent): PopoverAction => ({
    id: 'block',
    label: 'Block on…',
    run: () => {
      setOpen(null)
      if (controls) controls.onBlock(event)
      else setBlocking(event)
    },
  })
  const colorOf = (id: string): string => setup.colors[id] ?? '#7b8494'
  const isVisible = (id: string): boolean => !shownHidden.includes(id)
  return (
    <div
      ref={root}
      className={cn('app', right && 'is-sidebar-right', noSidebar && 'is-sidebar-hidden')}
      style={size}
      data-loading={calendar.loading ? '' : undefined}
    >
      {sky}
      <aside className="sidebar" inert={sidebar.offscreen}>
        {sidebar.header}
        <section className="mini" aria-label="Month overview">
          <MiniMonth
            month={month ?? shown?.current ?? new Date()}
            highlighted={shown && { start: shown.start, end: shown.end }}
            weekStart={settings.weekStart}
            showWeekNumbers={settings.showWeekNumbers}
            onMonth={setMonth}
            keyboardGrid={Boolean(controls)}
            onPick={(date) => {
              setMonth(null)
              handle.current?.gotoDate(date)
            }}
          />
        </section>
        <SidebarMode mode={sidebarMode} onChange={setMode} />
        {sidebarMode === 'calendars' && (
          <>
            <div className="sidebar-fixed">
              <StoryAccounts preview={Boolean(controls)} />
            </div>
            <div className="sidebar-scroll">
              <CalendarList
                {...listProps}
                groups={sidebarGroups(listed, order)}
                errors={[]}
                mac={{ access: 'granted', calendars: listed.mac }}
                isVisible={isVisible}
                colorOf={colorOf}
                onToggle={(id) => {
                  setHidden((now) => (now.includes(id) ? now.filter((other) => other !== id) : [...now, id]))
                  // After the list is drawn again, so the calendar reads the new one.
                  run(
                    nextFrame.pipe(
                      Effect.andThen(
                        Effect.sync(() => {
                          handle.current?.redraw()
                        }),
                      ),
                    ),
                  )
                }}
                onReorder={setOrder}
              />
            </div>
          </>
        )}
        <Agenda
          bar={sidebar.upNextTarget}
          events={setup.events}
          now={new Date()}
          settings={{ ...settings, sidebarMode }}
          sources={{ isVisible, colorOf, orderOf: (id) => Object.keys(setup.colors).indexOf(id) }}
          onOpen={controls?.onEventClick ?? ((event) => setOpen(event))}
          onPreview={controls?.onPreview}
          blockAction={(event) => (controls && event.blockOf ? undefined : blockAction(event))}
        />
        <StoryStatus preview={Boolean(controls)} />
      </aside>
      <div className="main">
        <header className="topbar">
          {noSidebar && sky}
          {sidebar.toolbarStart}
          <Bar calendar={calendar} narrow={narrow} />
          {sidebar.toolbarEnd}
        </header>
        {sidebar.upNextBar}
        {banner}
        {calendar.view}
      </div>
      {shownOpen && (
        <OpenDetails
          root={root}
          event={shownOpen}
          listed={listed}
          colors={setup.colors}
          block={blockAction(shownOpen)}
          close={() => setOpen(null)}
        />
      )}
      {blocking && (
        <BlockForm
          fields={fieldsOf(blocking)}
          use24Hour={settings.use24Hour}
          calendars={[...listed.accounts.flatMap((account) => account.calendars), ...listed.mac]
            .filter((c) => c.writable && c.id !== blocking.sourceId)
            .map((c) => ({ sourceId: c.id, title: c.title, color: colorOf(c.id) }))}
          blocked={new Map()}
          close={() => setBlocking(null)}
        />
      )}
    </div>
  )
}
