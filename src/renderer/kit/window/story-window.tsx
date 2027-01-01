import { useAtomSet, useAtomValue } from '@effect/atom-react'
import { Data, Deferred, Effect, FiberHandle } from 'effect'
import { Atom } from 'effect/reactivity'
import { useEffect, useRef, useState } from 'react'
import type { ComponentProps, CSSProperties, JSX, ReactNode, RefObject } from 'react'

import { useStoryLook } from '../../../../.storybook/look'
import type { CalendarEvent } from '../../../shared/types'
import type { CalendarLook } from '../../calendar-events'
import { CalendarView, occurrenceSelector } from '../../calendar-view'
import type { CalendarHandle, ViewName } from '../../calendar-view'
import {
  listenToScrolls,
  nextFrame,
  observeChanges,
  observeSizes,
  observer,
  useLayoutScoped,
  useNewest,
  useScoped,
  narrowWindow,
} from '../../dom-effects'
import { MonthOverview } from '../../MiniMonth'
import { secondaryTitle, useSecondaryDates } from '../../secondary-dates'
import { DEFAULT_SETTINGS, isHijri } from '../../settings'
import type { Settings } from '../../settings'
import type { sidebarGroups } from '../../sidebar-order'
import { zoneHandlers } from '../../zone-actions'
import { cn } from '../cn'
import { EventDetails } from '../EventDetails'
import type { DetailsOptions, PopoverAction } from '../EventDetails'
import { Still } from '../Stage'
import { Agenda, SidebarMode } from './Agenda'
import { AddAccount, CalendarList, PersonSearch } from './CalendarList'
import { useSidebarLayout } from './Sidebar'
import { Sky } from './Sky'
import { useStoryActions } from './story-actions'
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
  newEvent?: WindowControls['onNewEvent'] | undefined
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
  sample: ReturnType<typeof useStoryActions>
  close: () => void
}

const NONE_HIDDEN: readonly string[] = []

const lookOf = (colors: Record<string, string>, hidden: readonly string[]): CalendarLook => {
  const order = Object.keys(colors)
  return {
    colorOf: (id) => colors[id] ?? '#7b8494',
    orderOf: (id) => order.indexOf(id),
    isVisible: (id) => !hidden.includes(id),
  }
}

function gridActions(
  controls?: WindowControls,
  sample?: OpenEvent['sample'],
): Pick<
  GridOptions,
  'onEventClick' | 'onGuestDrag' | 'onEventContextMenu' | 'onEmptyContextMenu' | 'onEventMove' | 'onSelect'
> {
  const local = controls ? null : sample
  return {
    onEventClick: controls?.onEventClick ?? local?.show ?? nothing,
    onGuestDrag: local?.guestDrag ?? nothing,
    onEventContextMenu: local?.eventMenu ?? nothing,
    onEmptyContextMenu: local?.emptyMenu ?? nothing,
    onEventMove: controls?.onEventMove ?? local?.move ?? (() => Effect.succeed(false)),
    onSelect: controls?.onSelect ?? local?.select ?? nothing,
  }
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
  const [preferences] = useState(() => Atom.make<Settings>({ ...DEFAULT_SETTINGS, ...setup.settings }))
  const settings = useAtomValue(preferences)
  const update = useAtomSet(preferences)
  const get = useNewest(() => settings)
  const [look] = useState(() => Atom.make(lookOf(setup.colors, hidden)))
  const setLook = useAtomSet(look)
  useEffect(() => {
    setLook(lookOf(setup.colors, hidden))
  }, [setLook, setup.colors, hidden])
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
    const made: GridOptions = {
      initialView: setup.view,
      loadEvents: () => Effect.succeed({ events: events.current, errors: [] }),
      look,
      settings: preferences,
      openEvent: open?.event ?? Atom.make(null),
      ...gridActions(controls, open?.sample),
      handlers: controls
        ? null
        : {
            toggleAllDay: () => update((current) => ({ ...current, allDayCollapsed: !current.allDayCollapsed })),
            ...zoneHandlers({ get, update: (patch) => update((current) => ({ ...current, ...patch })) }),
          },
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
  return {
    handle,
    shown,
    settings,
    view,
    controls,
    newEvent: controls?.onNewEvent ?? open?.sample.newEvent,
    loading: controls !== undefined && !ready,
  }
}

function Bar({ calendar, narrow = false }: { calendar: StoryCalendar; narrow?: boolean }): JSX.Element {
  const { handle, shown, settings, controls } = calendar
  const secondary = useSecondaryDates(settings, shown?.current)
  return (
    <TopBar
      shown={shown}
      secondary={secondaryTitle(shown, secondary)}
      showWeekNumbers={settings.showWeekNumbers}
      shortcuts={{}}
      dayCount={settings.dayCount}
      narrow={narrow}
      onToday={() => handle.current?.today()}
      onPrevious={() => handle.current?.prev()}
      onNext={() => handle.current?.next()}
      onView={(view) => handle.current?.changeView(view)}
      onNewEvent={() => calendar.newEvent?.(shown?.current ?? new Date())}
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
  const calendar = useStoryCalendar(setup, NONE_HIDDEN, { active })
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

/** Where an event is drawn. Its element comes with the story's events, and moves when they change. */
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

const DETAILS_GAP_PX = 6
const DETAILS_WIDTH_PX = 320

/** The details of `event` beside it, as when it was clicked, the calendars named as the sidebar names them. */
function OpenDetails({
  root,
  event,
  listed,
  colors,
  close,
  actions,
  onReply,
  use24Hour,
}: {
  close: () => void
  actions: PopoverAction[]
  onReply: DetailsOptions['onReply']
  use24Hour: boolean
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
  const calendars = listed.accounts.flatMap((account) =>
    account.calendars.map((calendar) => ({ id: calendar.id, calendar: calendar.title, account: account.email })),
  )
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
          use24Hour: () => use24Hour,
          actions: () => actions,
          onReply,
          copy: () => Effect.void,
        }}
        onClose={close}
      />
    </Still>
  )
}

function StoryAccounts({
  preview,
  search,
}: {
  preview: boolean
  search: ComponentProps<typeof PersonSearch> | null
}): JSX.Element {
  return preview ? (
    <p className="px-1 text-xs text-(--mc-text-2)">Sample calendars only. Accounts are disabled in this demo.</p>
  ) : (
    <>
      {search && <PersonSearch {...search} />}
      <AddAccount onAdd={nothing} />
    </>
  )
}

function StoryStatus({ preview, use24Hour }: { preview: boolean; use24Hour: boolean }): JSX.Element {
  return preview ? (
    <span className="sync-status">Demo · Reload to reset</span>
  ) : (
    <SyncLine
      status={{ state: 'ok', lastSuccess: new Date(new Date().setHours(10, 42)).getTime(), message: '' }}
      refreshing={false}
      use24Hour={use24Hour}
      onRetry={nothing}
    />
  )
}

function useWindowLayout(
  bare: boolean,
  peek: boolean,
  narrow: boolean,
  side: 'left' | 'right',
  reveal: boolean,
): {
  sidebar: ReturnType<typeof useSidebarLayout>
  noSidebar: boolean
  className: string
  edge: JSX.Element | null
  leave: () => void
} {
  const [sidebarHidden, setSidebarHidden] = useState(bare)
  const right = side === 'right'
  const noSidebar = sidebarHidden || narrow
  const [atEdge, setAtEdge] = useState(peek)
  const peeking = noSidebar && atEdge
  const sidebar = useSidebarLayout({
    hidden: noSidebar,
    peeking,
    right,
    narrow,
    shortcuts: {},
    onToggle: () => {
      setAtEdge(false)
      setSidebarHidden(!sidebarHidden)
    },
  })
  const edge =
    noSidebar && reveal && !peeking ? (
      <div className={cn('sidebar-edge', right && 'is-right')} onPointerEnter={() => setAtEdge(true)} />
    ) : null
  const className = cn(
    'app',
    right && 'is-sidebar-right',
    noSidebar && 'is-sidebar-hidden',
    peeking && 'is-sidebar-peeking',
  )
  return { sidebar, noSidebar, className, edge, leave: () => setAtEdge(false) }
}

/**
 * A whole window with the real calendar grid, as the app draws it. The sky, its hour and the side of the
 * sidebar come from the toolbar. With `bare` the sidebar is hidden, as it hides by itself in a page too
 * narrow for it; `open` shows that event's details beside it.
 */
export function StoryWindow({
  setup: initial,
  listed,
  hidden = [],
  bare = false,
  peek = false,
  now = new Date(),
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
  peek?: boolean
  now?: Date
  banner?: ReactNode
  /** A side for the sidebar other than the toolbar's. */
  side?: 'left' | 'right'
  /** The window's size; the whole page by default. */
  size?: CSSProperties
  open?: CalendarEvent
}): JSX.Element {
  const look = useStoryLook()
  const narrow = useAtomValue(narrowWindow)
  const [order, setOrder] = useState<string[]>([])
  const [openEvent] = useState(() => Atom.make<CalendarEvent | null>(open ?? null))
  const shownOpen = useAtomValue(openEvent)
  const setOpen = useAtomSet(openEvent)
  const sample = useStoryActions(initial, listed, hidden, order, setOpen, controls)
  const { setup, list } = sample
  const calendar = useStoryCalendar(setup, sample.hidden, {
    open: {
      event: openEvent,
      sample,
      close: () => {
        setOpen(null)
      },
    },
    controls,
  })
  const [month, setMonth] = useState<Date | null>(null)
  const root = useRef<HTMLDivElement>(null)
  const { sidebar, noSidebar, className, edge, leave } = useWindowLayout(
    bare,
    peek,
    narrow,
    side ?? look.sidebar,
    !controls && calendar.settings.revealSidebarAtEdge,
  )
  const sky = look.sky && <Sky hour={look.hour} />
  const { shown, handle, settings } = calendar
  const [sidebarMode, setMode] = useState(settings.sidebarMode)
  const { colorOf, isVisible, orderOf } = lookOf(setup.colors, sample.hidden)
  return (
    <div
      ref={root}
      className={className}
      data-hijri-language={isHijri(settings) ? settings.hijriLanguage : undefined}
      style={size}
      data-loading={calendar.loading ? '' : undefined}
    >
      {sky}
      {edge}
      <aside className="sidebar" inert={sidebar.offscreen} onPointerLeave={leave} onContextMenu={sample.calendarMenu}>
        {sidebar.header}
        <section className="mini" aria-label="Month overview">
          <MonthOverview
            settings={settings}
            month={month ?? shown?.current ?? new Date()}
            highlighted={shown && { start: shown.start, end: shown.end }}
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
              <StoryAccounts preview={Boolean(controls)} search={list.search} />
            </div>
            <div className="sidebar-scroll">
              <CalendarList
                {...list.props}
                groups={list.groups}
                errors={[]}
                isVisible={isVisible}
                colorOf={colorOf}
                onToggle={sample.toggle}
                onReorder={setOrder}
              />
            </div>
          </>
        )}
        <Agenda
          bar={sidebar.upNextTarget}
          events={setup.events}
          now={now}
          settings={{ ...settings, sidebarMode }}
          sources={{ isVisible, colorOf, orderOf }}
          onOpen={controls?.onEventClick ?? ((event) => setOpen(event))}
          onPreview={controls?.onPreview}
          blockAction={sample.block}
        />
        <StoryStatus preview={Boolean(controls)} use24Hour={settings.use24Hour} />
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
      {sample.toast}
      {shownOpen && (
        <OpenDetails
          root={root}
          event={shownOpen}
          listed={listed}
          colors={setup.colors}
          use24Hour={settings.use24Hour}
          actions={sample.details(shownOpen)}
          onReply={sample.reply}
          close={() => setOpen(null)}
        />
      )}
    </div>
  )
}
