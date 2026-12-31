import { useAtom, useAtomValue } from '@effect/atom-react'
import { Effect } from 'effect'
import type { Atom } from 'effect/reactivity'
import { type ComponentProps, type JSX, useLayoutEffect, useRef } from 'react'

import type { AccountWithCalendars, SyncStatus } from '../shared/types'
import { drawDockIcon, ICONS } from './app-icon'
import { calendar } from './calendar-api'
import { CalendarView } from './calendar-view'
import { AddAccount, CalendarSources, PersonSearch, type CalendarSourcesProps } from './CalendarSources'
import { preloadDialogs } from './Dialogs'
import { listen, useScoped, mediaMatches, clock, narrowWindow, nextFrame, reported, whenIdle } from './dom-effects'
import { Toast, ToastButton } from './kit/Notice'
import { SidebarMode } from './kit/window/Agenda'
import { useSidebarLayout } from './kit/window/Sidebar'
import { Sky } from './kit/window/Sky'
import { useMenuPointer } from './menu-pointer'
import { MiniMonth, type MiniMonthState } from './MiniMonth'
import { Popups } from './popup'
import { registry } from './registry'
import { isHijri, localZone, type Settings, type SettingsStore } from './settings'
import { useShortcuts, type ShortcutDeps } from './shortcuts'
import { needsSchedule, SidebarSchedule, type ScheduleProps } from './SidebarSchedule'
import { SignedOutBanner } from './SignedOutBanner'
import { sunTimes } from './sky'
import { SyncStatusLine } from './SyncStatusLine'
import { loadThemeFonts } from './theme-fonts'
import { TopBar, type TopBarProps } from './TopBar'
import { UpdateBanner } from './UpdateBanner'

export interface ToastState {
  message: string
  visible: boolean
  /** What the message offers, such as "Undo". */
  action?: { label: string; run: () => void }
}

interface Props {
  settings: SettingsStore
  /** A hidden sidebar that is showing because the pointer reached the window's edge. */
  sidebarPeeking: Atom.Writable<boolean>
  onToggleSidebar: () => void
  toast: Atom.Atom<ToastState>
  miniMonth: MiniMonthState
  onPickDate: (date: Date) => void
  /** A right-click on a calendar row in the sidebar. */
  onCalendarMenu: (sourceId: string, anchor: DOMRect) => void
  schedule: ScheduleProps
  sources: Omit<CalendarSourcesProps, 'mutedCalendars'>
  /** Whether the accounts can be reached, for the line at the bottom of the sidebar. */
  sync: Atom.Atom<SyncStatus>
  /** True while a refresh the user asked for runs. */
  refreshing: Atom.Atom<boolean>
  onRetrySync: () => void
  /** An .ics file was dropped on the window. Must stay the same function. */
  onDropFile: (name: string, text: string) => void
  onSignInAgain: (account: AccountWithCalendars) => void
  topBar: Omit<TopBarProps, 'settings' | 'narrow'>
  calendar: ComponentProps<typeof CalendarView>
  shortcuts: ShortcutDeps
  /** Draws the details of the event that is open. */
  EventPopover: () => JSX.Element | null
  /** What to do when this Mac loses or gets its connection, and once a minute while MyCal is in view. */
  connection: { onOffline: () => void; onOnline: () => void; onMinuteInView: () => void; checkZone: () => void }
}

const MINUTE_MS = 60_000

/** Follows the Mac's connection, and looks for changes made elsewhere about once a minute. */
function useConnection({ onOffline, onOnline, onMinuteInView, checkZone }: Props['connection']): void {
  useScoped(
    () =>
      Effect.all(
        [
          listen(window, 'offline', () => Effect.sync(onOffline)),
          listen(window, 'online', () => Effect.sync(onOnline)),
          // Chromium updates Date and Intl but does not dispatch a time zone change event.
          listen(document, 'visibilitychange', () => Effect.sync(checkZone)),
          Effect.sleep(2000).pipe(Effect.andThen(Effect.sync(checkZone)), Effect.forever),
          Effect.sleep(MINUTE_MS).pipe(
            Effect.andThen(
              Effect.sync(onMinuteInView).pipe(Effect.when(Effect.sync(() => document.visibilityState === 'visible'))),
            ),
            Effect.forever,
          ),
        ],
        { concurrency: 'unbounded', discard: true },
      ),
    [onOffline, onOnline, onMinuteInView, checkZone],
  )
}

/** A sidebar that came back at the window's edge goes as soon as the pointer is anywhere outside it. */
function useSidebarPeek(peeking: Atom.Writable<boolean>, active: boolean): void {
  useScoped(
    () =>
      active
        ? listen(document, 'mousemove', (e) =>
            Effect.sync(() => {
              const target = e.target instanceof Element ? e.target : null
              // The color picker opens from a sidebar row, so the sidebar stays while it is in use.
              if (!target?.closest('.sidebar, .sidebar-edge, [data-color-picker]')) registry.set(peeking, false)
            }),
          )
        : Effect.void,
    [peeking, active],
  )
}

/**
 * MyCal's window: the sidebar with the mini month and calendar lists, the top bar, and the calendar.
 */
const hasFiles = (e: DragEvent): boolean => e.dataTransfer?.types.includes('Files') === true

/** An .ics file dropped anywhere on the window is imported. Other files and plain drags are left alone. */
function useFileDrop(onFile: (name: string, text: string) => void): void {
  useScoped(
    () =>
      Effect.gen(function* () {
        const scope = yield* Effect.scope
        // Without this the window would not take the drop, and the file would open in place of MyCal.
        yield* listen(window, 'dragover', (e) =>
          Effect.sync(() => {
            if (hasFiles(e)) e.preventDefault()
          }),
        )
        yield* listen(window, 'drop', (e) =>
          Effect.suspend(() => {
            if (!hasFiles(e)) return Effect.void
            e.preventDefault()
            const file = [...(e.dataTransfer?.files ?? [])].find((dropped) =>
              dropped.name.toLowerCase().endsWith('.ics'),
            )
            if (!file) return Effect.void
            // A handler runs at once, and reading the file waits, so the reading goes on in a fiber of its own.
            return Effect.tryPromise(async () => file.text()).pipe(
              Effect.andThen((text) => Effect.sync(() => onFile(file.name, text))),
              reported,
              Effect.forkIn(scope),
              Effect.asVoid,
            )
          }),
        )
      }),
    [onFile],
  )
}

/**
 * Puts the theme and the motion settings on the page, where themes.css and motion.css look for them.
 * Classic uses the default tokens and needs no theme mark.
 */
function useLook({ theme, animations, animationFeel }: Settings): void {
  // Before the first paint, so the window does not show in one theme and change to another.
  useLayoutEffect(() => {
    const marks = document.documentElement.dataset
    if (theme === 'classic') delete marks['theme']
    else marks['theme'] = theme
    marks['motion'] = animations
    marks['feel'] = animationFeel
  }, [theme, animations, animationFeel])
  useScoped(() => loadThemeFonts(theme), [theme])
}

const SKY_STEP_MS = 5 * 60 * 1000

/** The time now, which moves on every few minutes, as the sky does. */
const skyClock = clock(SKY_STEP_MS)

/** The sky driven by the 5-minute clock, isolated so ticks never re-render the rest of App. */
function LiveSky({ realSun, sunPlace }: Pick<Settings, 'realSun' | 'sunPlace'>): JSX.Element {
  const now = useAtomValue(skyClock)
  const hour = now.getHours() + now.getMinutes() / 60
  const sun = realSun && sunPlace ? sunTimes(now, sunPlace.latitude, sunPlace.longitude) : undefined
  return <Sky hour={hour} sun={sun} />
}

/** Isolated toast subscriber so showing or hiding a toast never re-renders the calendar tree. */
function AppToast({ toast }: { toast: Atom.Atom<ToastState> }): JSX.Element {
  const current = useAtomValue(toast)
  return (
    <Toast
      id="toast"
      visible={current.visible}
      action={current.action && <ToastButton onClick={current.action.run}>{current.action.label}</ToastButton>}
    >
      {current.message}
    </Toast>
  )
}

/** Whether macOS is in dark mode now. */
const macDark = mediaMatches('(prefers-color-scheme: dark)')
/** The Dock draws an icon at up to 128 points, on a screen with two pixels to the point and more. */
const DOCK_PX = 512

/**
 * Draws the icon of the theme, or the one picked in Settings, and gives it to the Dock: for a light or a
 * dark Mac, again when either changes. A Mac app's own icon cannot differ by theme, so MyCal draws it
 * while it runs.
 */
function useDockIcon({ theme, appIcon, appearance }: Settings): void {
  const dark = useAtomValue(macDark)
  const picked = appIcon === 'theme' ? theme : appIcon
  const initialDark = useRef(dark)
  const drawn = useRef(false)
  useScoped(() => {
    // Main already shows the classic icon for the system appearance at launch; skip canvas + PNG work until theme or dark mode changes.
    if (!drawn.current && picked === 'classic' && appearance === 'system' && dark === initialDark.current) {
      return Effect.void
    }
    drawn.current = true
    // Defer 512x512 canvas PNG encoding until after first paint; the main process already shows the Dock icon.
    return nextFrame.pipe(
      Effect.andThen(Effect.sleep(0)),
      Effect.andThen(
        Effect.sync(() => {
          const canvas = document.createElement('canvas')
          canvas.width = DOCK_PX
          canvas.height = DOCK_PX
          // Software 2D context avoids allocating a Metal GPU backing surface for a one-shot icon export.
          const pen = canvas.getContext('2d', { willReadFrequently: true })
          if (!pen) return null
          drawDockIcon(pen, DOCK_PX, ICONS[picked][dark ? 'dark' : 'light'])
          const png = canvas.toDataURL('image/png')
          canvas.width = 0
          canvas.height = 0
          return png
        }),
      ),
      Effect.flatMap((png) => (png === null ? Effect.void : reported(calendar.setDockIcon(png)).pipe(Effect.ignore))),
    )
  }, [picked, dark, appearance])
}

export function App(props: Props): JSX.Element {
  const { settings, sidebarPeeking } = props
  const zone = useAtomValue(localZone)
  const all = useAtomValue(settings.state)
  const { sidebarSide, revealSidebarAtEdge, use24Hour } = all
  const narrow = useAtomValue(narrowWindow)
  // A narrow window hides the sidebar by itself; the setting stays as the user left it.
  const sidebarHidden = all.sidebarHidden || narrow
  useLook(all)
  useDockIcon(all)
  useScoped(
    () =>
      reported(
        Effect.gen(function* () {
          yield* whenIdle
          // Chromium spends a frame initializing the first native date field, even on a detached input.
          document.createElement('input').type = 'date'
          yield* preloadDialogs
        }),
      ),
    [],
  )
  const [peeking, setPeeking] = useAtom(sidebarPeeking)
  const right = sidebarSide === 'right'
  const classes = [
    'app',
    right && 'is-sidebar-right',
    sidebarHidden && 'is-sidebar-hidden',
    sidebarHidden && peeking && 'is-sidebar-peeking',
  ].filter(Boolean)
  useShortcuts(props.shortcuts)
  useConnection(props.connection)
  useSidebarPeek(sidebarPeeking, sidebarHidden && peeking)
  useMenuPointer()
  useFileDrop(props.onDropFile)
  const { EventPopover } = props
  const sidebar = useSidebarLayout({
    hidden: sidebarHidden,
    right,
    narrow,
    peeking,
    shortcuts: all.shortcuts,
    onToggle: props.onToggleSidebar,
  })

  return (
    <>
      <div className={classes.join(' ')} id="app" data-hijri-language={isHijri(all) ? all.hijriLanguage : undefined}>
        {all.sky && <LiveSky realSun={all.realSun} sunPlace={all.sunPlace} />}
        <aside
          className="sidebar"
          inert={sidebar.offscreen}
          onContextMenu={(e) => {
            const row = e.target instanceof Element ? e.target.closest<HTMLElement>('[data-source-id]') : null
            const sourceId = row?.dataset['sourceId']
            if (!row || sourceId === undefined) return
            e.preventDefault()
            props.onCalendarMenu(sourceId, row.getBoundingClientRect())
          }}
        >
          {sidebar.header}
          <section className="mini" id="mini" aria-label="Month overview">
            <MiniMonth state={props.miniMonth} settings={settings} onPick={props.onPickDate} />
          </section>
          <SidebarMode mode={all.sidebarMode} onChange={(sidebarMode) => settings.update({ sidebarMode })} />
          {all.sidebarMode === 'calendars' && (
            <>
              <div className="sidebar-fixed">
                <PersonSearch onLookUpPerson={props.sources.onLookUpPerson} />
                <AddAccount onAdd={props.sources.onAdd} />
              </div>
              <div className="sidebar-scroll" id="calendar-sources">
                <CalendarSources {...props.sources} mutedCalendars={all.mutedCalendars} />
              </div>
            </>
          )}
          {needsSchedule(all) && (
            <SidebarSchedule
              {...props.schedule}
              bar={sidebar.upNextTarget}
              settings={all}
              loadEvents={props.calendar.options.loadEvents}
              sources={props.sources.sources}
            />
          )}
          <SyncStatusLine
            status={props.sync}
            refreshing={props.refreshing}
            use24Hour={use24Hour}
            onRetry={props.onRetrySync}
          />
        </aside>
        <main className="main">
          <header className="topbar" id="topbar">
            {/* With no sidebar, the sky and the mark move to the corner of the top bar, by the window buttons. */}
            {sidebarHidden && all.sky && <LiveSky realSun={all.realSun} sunPlace={all.sunPlace} />}
            {sidebar.toolbarStart}
            <TopBar {...props.topBar} settings={settings} narrow={narrow} />
            {sidebar.toolbarEnd}
          </header>
          {sidebar.upNextBar}
          <UpdateBanner />
          <SignedOutBanner onSignIn={props.onSignInAgain} />
          {/* In another time zone each day has another midnight, and each event another place. */}
          <CalendarView key={zone} {...props.calendar} />
        </main>
      </div>
      {sidebarHidden && revealSidebarAtEdge && (
        <div
          className={`sidebar-edge${right ? ' is-right' : ''}`}
          id="sidebar-edge"
          onMouseEnter={() => {
            setPeeking(true)
          }}
        />
      )}
      <EventPopover />
      <Popups />
      <AppToast toast={props.toast} />
    </>
  )
}
