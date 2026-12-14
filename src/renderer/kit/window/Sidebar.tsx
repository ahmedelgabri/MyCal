import { useState, type JSX } from 'react'

import type { Settings } from '../../settings'
import { displayKey, resolveShortcuts } from '../../shortcut-keys'
import { Logo } from './Logo'

function SidebarToggle({
  shortcuts,
  onToggle,
}: {
  shortcuts: Settings['shortcuts']
  onToggle: () => void
}): JSX.Element {
  const key = resolveShortcuts(shortcuts).toggleSidebar
  return (
    <button
      type="button"
      className="icon sidebar-toggle"
      id="sidebar-toggle"
      title={key === '' ? 'Toggle sidebar' : `Toggle sidebar (${displayKey(key)})`}
      aria-label="Toggle sidebar"
      onClick={onToggle}
    >
      <svg viewBox="0 0 16 16">
        <path d="M2.5 3.5h11v9h-11zM10 3.5v9" />
      </svg>
    </button>
  )
}

/** Peeking brings the toggle back into reach, but leaves Up next in place so the grid doesn't jump. */
export function useSidebarLayout({
  hidden,
  right,
  narrow,
  peeking = false,
  shortcuts,
  onToggle,
}: {
  hidden: boolean
  right: boolean
  narrow: boolean
  peeking?: boolean
  shortcuts: Settings['shortcuts']
  onToggle: () => void
}): {
  offscreen: boolean
  header: JSX.Element
  toolbarStart: JSX.Element
  toolbarEnd: JSX.Element | null
  upNextTarget: HTMLDivElement | null
  upNextBar: JSX.Element
} {
  const [bar, setBar] = useState<HTMLDivElement | null>(null)
  const offscreen = hidden && !peeking
  const toggle = narrow ? null : <SidebarToggle shortcuts={shortcuts} onToggle={onToggle} />
  const restore = <div className="topbar-slot w-9 shrink-0 overflow-clip empty:w-0">{offscreen && toggle}</div>
  return {
    offscreen,
    header: (
      <div className="sidebar-drag">
        <Logo />
        {!offscreen && toggle}
      </div>
    ),
    toolbarStart: (
      <>
        {!right && restore}
        <div className="topbar-slot w-[30px] shrink-0 overflow-clip empty:w-0">{hidden && <Logo markOnly />}</div>
      </>
    ),
    toolbarEnd: right ? restore : null,
    upNextTarget: hidden ? bar : null,
    upNextBar: (
      <div
        className="up-next-bar @container h-[calc(var(--mc-control-h-s)+0.75rem+1px)] shrink-0 overflow-clip bg-(--mc-selected) empty:h-0"
        ref={setBar}
      />
    ),
  }
}
