import { QueryClientProvider, type QueryClient } from '@tanstack/react-query'
import { useSelector, type ReadonlyStore, type Store } from '@tanstack/react-store'
import { useEffect, type ComponentProps, type JSX, useLayoutEffect, useState } from 'react'

import type { AccountWithCalendars, SyncStatus } from '../shared/types'
import { drawDockIcon, ICONS } from './app-icon'
import { CalendarView } from './calendar-view'
import { AddAccount, CalendarSources, PersonSearch, type CalendarSourcesProps } from './CalendarSources'
import { Toast, ToastButton } from './kit/Notice'
import { Logo } from './kit/window/Logo'
import { Sky } from './kit/window/Sky'
import { useMenuPointer } from './Menu'
import { MiniMonth, type MiniMonthState } from './MiniMonth'
import { Popups } from './popup'
import type { Settings, SettingsStore } from './settings'
import { useShortcuts, type ShortcutDeps } from './shortcuts'
import { SignedOutBanner } from './SignedOutBanner'
import { sunTimes } from './sun'
import { SyncStatusLine } from './SyncStatusLine'
import { TopBar, type TopBarProps } from './TopBar'
import { UpdateBanner } from './UpdateBanner'

export interface ToastState {
  message: string
  visible: boolean
  /** What the message offers, such as "Undo". */
  action?: { label: string; run: () => void }
}

interface Props {
  queryClient: QueryClient
  settings: SettingsStore
  /** A hidden sidebar that is showing because the pointer reached the window's edge. */
  sidebarPeeking: Store<boolean>
  toast: Pick<ReadonlyStore<ToastState>, 'get' | 'subscribe'>
  miniMonth: MiniMonthState
  onPickDate: (date: Date) => void
  /** A right-click on a calendar row in the sidebar. */
  onCalendarMenu: (sourceId: string, anchor: DOMRect) => void
  sources: CalendarSourcesProps
  /** Whether the accounts can be reached, for the line at the bottom of the sidebar. */
  sync: Pick<ReadonlyStore<SyncStatus>, 'get' | 'subscribe'>
  /** True while a refresh the user asked for runs. */
  refreshing: Pick<ReadonlyStore<boolean>, 'get' | 'subscribe'>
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
  connection: { onOffline: () => void; onOnline: () => void; onMinuteInView: () => void }
}

const MINUTE_MS = 60_000

/** Follows the Mac's connection, and looks for changes made elsewhere about once a minute. */
function useConnection({ onOffline, onOnline, onMinuteInView }: Props['connection']): void {
  useEffect(() => {
    const stopped = new AbortController()
    window.addEventListener('offline', onOffline, { signal: stopped.signal })
    window.addEventListener('online', onOnline, { signal: stopped.signal })
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') onMinuteInView()
    }, MINUTE_MS)
    return (): void => {
      stopped.abort()
      clearInterval(timer)
    }
  }, [onOffline, onOnline, onMinuteInView])
}

/** A sidebar that came back at the window's edge goes as soon as the pointer is anywhere outside it. */
function useSidebarPeek(peeking: Store<boolean>): void {
  useEffect(() => {
    const stopped = new AbortController()
    document.addEventListener(
      'mousemove',
      (e) => {
        if (!peeking.get()) return
        const target = e.target instanceof Element ? e.target : null
        // The color picker opens from a sidebar row, so the sidebar stays while it is in use.
        if (!target?.closest('.sidebar, .sidebar-edge, [data-color-picker]')) peeking.setState(() => false)
      },
      { signal: stopped.signal },
    )
    return (): void => {
      stopped.abort()
    }
  }, [peeking])
}

/**
 * MyCal's window: the sidebar with the mini month and calendar lists, the top bar, and the calendar.
 */
/** An .ics file dropped anywhere on the window is imported. Other files and plain drags are left alone. */
function useFileDrop(onFile: (name: string, text: string) => void): void {
  useEffect(() => {
    const stopped = new AbortController()
    const { signal } = stopped
    const hasFiles = (e: DragEvent): boolean => e.dataTransfer?.types.includes('Files') === true
    // Without this the window would not take the drop, and the file would open in place of MyCal.
    window.addEventListener(
      'dragover',
      (e) => {
        if (hasFiles(e)) e.preventDefault()
      },
      { signal },
    )
    window.addEventListener(
      'drop',
      (e) => {
        if (!hasFiles(e)) return
        e.preventDefault()
        const file = [...(e.dataTransfer?.files ?? [])].find((dropped) => dropped.name.toLowerCase().endsWith('.ics'))
        if (file) void file.text().then((text) => onFile(file.name, text))
      },
      { signal },
    )
    return (): void => {
      stopped.abort()
    }
  }, [onFile])
}

/**
 * Puts the theme and the motion settings on the page, where themes.css and motion.css look for them.
 * "classic" is what tokens.css holds, and "as macOS says" is what motion.css does by itself: neither
 * needs a mark.
 */
function useLook({ theme, animations, animationFeel }: Settings): void {
  // Before the first paint, so the window does not show in one theme and change to another.
  useLayoutEffect(() => {
    const marks = document.documentElement.dataset
    if (theme === 'classic') delete marks['theme']
    else marks['theme'] = theme
    if (animations === 'system') delete marks['motion']
    else marks['motion'] = animations
    marks['feel'] = animationFeel
  }, [theme, animations, animationFeel])
}

const SKY_STEP_MS = 5 * 60 * 1000

/** The hour of the day now, with the minutes as a fraction. It moves on every few minutes, as the sky does. */
function useHour(): number {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const timer = setInterval(() => {
      setNow(new Date())
    }, SKY_STEP_MS)
    return (): void => {
      clearInterval(timer)
    }
  }, [])
  return now.getHours() + now.getMinutes() / 60
}

const DARK = '(prefers-color-scheme: dark)'
/** The Dock draws an icon at up to 128 points, on a screen with two pixels to the point and more. */
const DOCK_PX = 512

/**
 * Draws the icon of the theme, or the one picked in Settings, and gives it to the Dock: for a light or a
 * dark Mac, again when either changes. A Mac app's own icon cannot differ by theme, so MyCal draws it
 * while it runs.
 */
function useDockIcon({ theme, appIcon }: Settings): void {
  const [dark, setDark] = useState(() => window.matchMedia(DARK).matches)
  useEffect(() => {
    const query = window.matchMedia(DARK)
    const follow = (): void => {
      setDark(query.matches)
    }
    query.addEventListener('change', follow)
    return (): void => {
      query.removeEventListener('change', follow)
    }
  }, [])
  const picked = appIcon === 'theme' ? theme : appIcon
  useEffect(() => {
    const canvas = document.createElement('canvas')
    canvas.width = DOCK_PX
    canvas.height = DOCK_PX
    const pen = canvas.getContext('2d')
    if (!pen) return
    drawDockIcon(pen, DOCK_PX, ICONS[picked][dark ? 'dark' : 'light'])
    void window.calendar.setDockIcon(canvas.toDataURL('image/png'))
  }, [picked, dark])
}

/** Under this width the window has no room for the sidebar beside the calendar. */
const NARROW = '(max-width: 720px)'

function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(() => window.matchMedia(NARROW).matches)
  useEffect(() => {
    const query = window.matchMedia(NARROW)
    const follow = (): void => {
      setNarrow(query.matches)
    }
    query.addEventListener('change', follow)
    return (): void => {
      query.removeEventListener('change', follow)
    }
  }, [])
  return narrow
}

export function App(props: Props): JSX.Element {
  const { settings, sidebarPeeking } = props
  const all = useSelector(settings.state)
  const { sidebarSide, revealSidebarAtEdge, use24Hour } = all
  const narrow = useNarrow()
  // A narrow window hides the sidebar by itself; the setting stays as the user left it.
  const sidebarHidden = all.sidebarHidden || narrow
  useLook(all)
  useDockIcon(all)
  const hour = useHour()
  // The real sunrise and sunset of today, when the user asked for them and macOS gave the place.
  const sun =
    all.realSun && all.sunPlace ? sunTimes(new Date(), all.sunPlace.latitude, all.sunPlace.longitude) : undefined
  const peeking = useSelector(sidebarPeeking)
  const right = sidebarSide === 'right'
  const classes = [
    'app',
    right && 'is-sidebar-right',
    sidebarHidden && 'is-sidebar-hidden',
    sidebarHidden && peeking && 'is-sidebar-peeking',
  ].filter(Boolean)
  const toast = useSelector(props.toast)
  useShortcuts(props.shortcuts)
  useConnection(props.connection)
  useSidebarPeek(sidebarPeeking)
  useMenuPointer()
  useFileDrop(props.onDropFile)
  const { EventPopover } = props

  return (
    <QueryClientProvider client={props.queryClient}>
      <div className={classes.join(' ')} id="app">
        {all.sky && <Sky hour={hour} sun={sun} />}
        <aside
          className="sidebar"
          onContextMenu={(e) => {
            const row = e.target instanceof Element ? e.target.closest<HTMLElement>('[data-source-id]') : null
            const sourceId = row?.dataset['sourceId']
            if (!row || sourceId === undefined) return
            e.preventDefault()
            props.onCalendarMenu(sourceId, row.getBoundingClientRect())
          }}
        >
          <div className="sidebar-drag">
            <Logo />
          </div>
          <section className="mini" id="mini" aria-label="Month overview">
            <MiniMonth state={props.miniMonth} settings={settings} onPick={props.onPickDate} />
          </section>
          {/* These stay in place while the calendar lists under them scroll. */}
          <div className="sidebar-fixed">
            <PersonSearch onLookUpPerson={props.sources.onLookUpPerson} />
            <AddAccount onAdd={props.sources.onAdd} />
          </div>
          <div className="sidebar-scroll" id="calendar-sources">
            <CalendarSources {...props.sources} />
          </div>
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
            {sidebarHidden && all.sky && <Sky hour={hour} sun={sun} />}
            {sidebarHidden && <Logo markOnly />}
            <TopBar {...props.topBar} settings={settings} narrow={narrow} />
          </header>
          <UpdateBanner settings={settings} />
          <SignedOutBanner onSignIn={props.onSignInAgain} />
          <CalendarView {...props.calendar} />
        </main>
      </div>
      {sidebarHidden && revealSidebarAtEdge && (
        <div
          className={`sidebar-edge${right ? ' is-right' : ''}`}
          id="sidebar-edge"
          onMouseEnter={() => {
            sidebarPeeking.setState(() => true)
          }}
        />
      )}
      <EventPopover />
      <Popups />
      <Toast
        id="toast"
        visible={toast.visible}
        action={toast.action && <ToastButton onClick={toast.action.run}>{toast.action.label}</ToastButton>}
      >
        {toast.message}
      </Toast>
    </QueryClientProvider>
  )
}
