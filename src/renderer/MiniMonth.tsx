import { createStore, useSelector, type Store } from '@tanstack/react-store'
import type { JSX } from 'react'

import { startOfDay } from './dates'
import { MiniMonth as MiniMonthView } from './kit/window/MiniMonth'
import type { SettingsStore } from './settings'

/** What the mini month shows: its month, and the main view's range to highlight, if any. */
export interface MiniMonthState {
  shown: Store<Date>
  range: Store<{ start: Date; end: Date } | null>
  /** Highlights the main view's range, if any, and follows it to its month. */
  show: (current: Date, visible: { start: Date; end: Date } | null) => void
}

export function createMiniMonthState(): MiniMonthState {
  const shown = createStore(new Date())
  const range = createStore<{ start: Date; end: Date } | null>(null)
  return {
    shown,
    range,
    show(current, visible) {
      range.setState(() => visible && { start: startOfDay(visible.start), end: visible.end })
      shown.setState(() => current)
    },
  }
}

/** The mini month with what the stores hold. */
export function MiniMonth({
  state: { shown, range },
  settings,
  onPick,
}: {
  state: MiniMonthState
  settings: SettingsStore
  onPick: (date: Date) => void
}): JSX.Element {
  const { weekStart, showWeekNumbers } = useSelector(settings.state)
  return (
    <MiniMonthView
      month={useSelector(shown)}
      highlighted={useSelector(range)}
      weekStart={weekStart}
      showWeekNumbers={showWeekNumbers}
      onMonth={(month) => {
        shown.setState(() => month)
      }}
      onPick={onPick}
    />
  )
}
