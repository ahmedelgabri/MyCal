import { QueryClientProvider, type QueryClient } from '@tanstack/react-query'
import { useSelector, type ReadonlyStore, type Store } from '@tanstack/react-store'
import type { JSX } from 'react'

import type { AccountWithCalendars, SyncStatus } from '../shared/types'
import { CalendarSources, PersonSearch, type CalendarSourcesProps } from './CalendarSources'
import { Logo } from './Logo'
import { MiniMonth, type MiniMonthState } from './MiniMonth'
import type { SettingsStore } from './settings'
import { SignedOutBanner } from './SignedOutBanner'
import { SyncStatusLine } from './SyncStatusLine'
import { TopBar, type TopBarProps } from './TopBar'

export interface Toast {
  message: string
  visible: boolean
}

interface Props {
  queryClient: QueryClient
  settings: SettingsStore
  /** A hidden sidebar that is showing because the pointer reached the window's edge. */
  sidebarPeeking: Store<boolean>
  toast: Pick<ReadonlyStore<Toast>, 'get' | 'subscribe'>
  miniMonth: MiniMonthState
  onPickDate: (date: Date) => void
  /** A right-click on a calendar row in the sidebar. */
  onCalendarMenu: (sourceId: string, anchor: DOMRect) => void
  sources: CalendarSourcesProps
  /** Whether the accounts can be reached, for the line at the bottom of the sidebar. */
  sync: Pick<ReadonlyStore<SyncStatus>, 'get' | 'subscribe'>
  onRetrySync: () => void
  /** Signs in again to an account MyCal is signed out of. */
  onSignInAgain: (account: AccountWithCalendars) => void
  topBar: Omit<TopBarProps, 'settings'>
}

/**
 * MyCal's window: the sidebar with the mini month and calendar lists, the top bar, and the element
 * FullCalendar draws the grid into. FullCalendar manages that element's contents itself.
 */
export function App(props: Props): JSX.Element {
  const { settings, sidebarPeeking } = props
  const { sidebarSide, sidebarHidden, revealSidebarAtEdge, use24Hour } = useSelector(settings.state)
  const peeking = useSelector(sidebarPeeking)
  const right = sidebarSide === 'right'
  const classes = [
    'app',
    right && 'is-sidebar-right',
    sidebarHidden && 'is-sidebar-hidden',
    sidebarHidden && peeking && 'is-sidebar-peeking',
  ].filter(Boolean)
  const toast = useSelector(props.toast)

  return (
    <QueryClientProvider client={props.queryClient}>
      <div className={classes.join(' ')} id="app">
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
          <PersonSearch onLookUpPerson={props.sources.onLookUpPerson} />
          <div className="sidebar-scroll" id="calendar-sources">
            <CalendarSources {...props.sources} />
          </div>
          <SyncStatusLine status={props.sync} use24Hour={use24Hour} onRetry={props.onRetrySync} />
        </aside>
        <main className="main">
          <header className="topbar" id="topbar">
            <TopBar {...props.topBar} settings={settings} />
          </header>
          <SignedOutBanner onSignIn={props.onSignInAgain} />
          <div className="calendar" id="calendar" />
        </main>
      </div>
      {/* The strip at the window's edge that brings a hidden sidebar back. */}
      {sidebarHidden && revealSidebarAtEdge && (
        <div
          className={`sidebar-edge${right ? ' is-right' : ''}`}
          id="sidebar-edge"
          onMouseEnter={() => {
            sidebarPeeking.setState(() => true)
          }}
        />
      )}
      <div className={`toast${toast.visible ? ' is-visible' : ''}`} id="toast" role="status" aria-live="polite">
        {toast.message}
      </div>
    </QueryClientProvider>
  )
}
