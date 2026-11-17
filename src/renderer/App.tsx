import type { ReadonlySignal, Signal } from '@preact/signals'
import { QueryClientProvider, type QueryClient } from '@tanstack/preact-query'
import type { JSX } from 'preact'

import { CalendarSources, type CalendarSourcesProps } from './CalendarSources'
import { MiniMonth, type MiniMonthState } from './MiniMonth'
import type { SettingsStore } from './settings'
import { TopBar, type TopBarProps } from './TopBar'

export interface Toast {
  message: string
  visible: boolean
}

interface Props {
  queryClient: QueryClient
  settings: SettingsStore
  /** A hidden sidebar that is showing because the pointer reached the window's edge. */
  sidebarPeeking: Signal<boolean>
  toast: ReadonlySignal<Toast>
  miniMonth: MiniMonthState
  onPickDate: (date: Date) => void
  /** A right-click on a calendar row in the sidebar. */
  onCalendarMenu: (sourceId: string, anchor: DOMRect) => void
  sources: CalendarSourcesProps
  topBar: Omit<TopBarProps, 'settings'>
}

/**
 * MyCal's window: the sidebar with the mini month and calendar lists, the top bar, and the element
 * FullCalendar draws the grid into. FullCalendar manages that element's contents itself.
 */
export function App(props: Props): JSX.Element {
  const { settings, sidebarPeeking } = props
  const { sidebarSide, sidebarHidden, revealSidebarAtEdge } = settings.state.value
  const right = sidebarSide === 'right'
  const classes = [
    'app',
    right && 'is-sidebar-right',
    sidebarHidden && 'is-sidebar-hidden',
    sidebarHidden && sidebarPeeking.value && 'is-sidebar-peeking',
  ].filter(Boolean)
  const toast = props.toast.value

  return (
    <QueryClientProvider client={props.queryClient}>
      <div class={classes.join(' ')} id="app">
        <aside
          class="sidebar"
          onContextMenu={(e) => {
            const row = e.target instanceof Element ? e.target.closest<HTMLElement>('[data-source-id]') : null
            const sourceId = row?.dataset['sourceId']
            if (!row || sourceId === undefined) return
            e.preventDefault()
            props.onCalendarMenu(sourceId, row.getBoundingClientRect())
          }}
        >
          <div class="sidebar-drag" />
          <section class="mini" id="mini" aria-label="Month overview">
            <MiniMonth state={props.miniMonth} settings={settings} onPick={props.onPickDate} />
          </section>
          <div class="sidebar-scroll" id="calendar-sources">
            <CalendarSources {...props.sources} />
          </div>
        </aside>
        <main class="main">
          <header class="topbar" id="topbar">
            <TopBar {...props.topBar} settings={settings} />
          </header>
          <div class="calendar" id="calendar" />
        </main>
      </div>
      {/* The strip at the window's edge that brings a hidden sidebar back. */}
      {sidebarHidden && revealSidebarAtEdge && (
        <div
          class={`sidebar-edge${right ? ' is-right' : ''}`}
          id="sidebar-edge"
          onMouseEnter={() => {
            sidebarPeeking.value = true
          }}
        />
      )}
      <div class={`toast${toast.visible ? ' is-visible' : ''}`} id="toast" role="status" aria-live="polite">
        {toast.message}
      </div>
    </QueryClientProvider>
  )
}
