import { useAtom, useAtomValue } from '@effect/atom-react'
import type { Atom } from 'effect/reactivity'
import { memo, type JSX } from 'react'

import { startOfDay } from './dates'
import { MiniMonth as MiniMonthView } from './kit/window/MiniMonth'
import { keptAtom, registry } from './registry'
import type { SettingsStore } from './settings'

/** What the mini month shows: its month, and the main view's range to highlight, if any. */
export interface MiniMonthState {
  shown: Atom.Writable<Date>
  range: Atom.Atom<{ start: Date; end: Date } | null>
  /** Highlights the main view's range, if any, and follows it to its month. */
  show: (current: Date, visible: { start: Date; end: Date } | null) => void
}

export function createMiniMonthState(): MiniMonthState {
  const shown = keptAtom(new Date())
  const range = keptAtom<{ start: Date; end: Date } | null>(null)
  return {
    shown,
    range,
    show(current, visible) {
      registry.set(range, visible && { start: startOfDay(visible.start), end: visible.end })
      registry.set(shown, current)
    },
  }
}

/** The mini month with what the atoms hold. */
export const MiniMonth = memo(function MiniMonth({
  state: { shown, range },
  settings,
  onPick,
}: {
  state: MiniMonthState
  settings: SettingsStore
  onPick: (date: Date) => void
}): JSX.Element {
  const { weekStart, showWeekNumbers } = useAtomValue(settings.state)
  const [month, setMonth] = useAtom(shown)
  return (
    <MiniMonthView
      month={month}
      highlighted={useAtomValue(range)}
      weekStart={weekStart}
      showWeekNumbers={showWeekNumbers}
      onMonth={setMonth}
      onPick={onPick}
    />
  )
})
