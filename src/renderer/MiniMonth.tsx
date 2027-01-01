import { useAtom, useAtomValue } from '@effect/atom-react'
import type { Atom } from 'effect/reactivity'
import { memo, useState, type JSX } from 'react'

import { addDays, startOfDay, startOfWeek } from './dates'
import { dayOf, WEEK } from './grid/days'
import { MiniMonth as MiniMonthView } from './kit/window/MiniMonth'
import { keptAtom, registry } from './registry'
import { useSecondaryDates } from './secondary-dates'
import type { Settings, SettingsStore } from './settings'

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
  const all = useAtomValue(settings.state)
  const [month, setMonth] = useAtom(shown)
  const highlighted = useAtomValue(range)
  return <MonthOverview settings={all} month={month} highlighted={highlighted} onMonth={setMonth} onPick={onPick} />
})

export function MonthOverview({
  settings: all,
  month,
  highlighted,
  onMonth,
  onPick,
  keyboardGrid = false,
}: {
  settings: Settings
  month: Date
  highlighted: { start: Date; end: Date } | null
  onMonth: (month: Date) => void
  onPick: (date: Date) => void
  keyboardGrid?: boolean
}): JSX.Element {
  const { weekStart, showWeekNumbers } = all
  // The main grid reports the start of the week, not the day clicked within it.
  const [picked, setPicked] = useState(() => startOfDay(new Date()))
  const visible = highlighted
    ? picked >= highlighted.start && picked < highlighted.end
    : picked.getFullYear() === month.getFullYear() && picked.getMonth() === month.getMonth()
  const date = visible ? picked : month
  const enabled = all.secondaryCalendar !== 'none'
  const fullWeek = highlighted !== null && dayOf(highlighted.end) - dayOf(highlighted.start) === WEEK
  const start = startOfWeek(date, weekStart)
  const secondary = useSecondaryDates(all, date)(dayOf(date))
  const pick = (day: Date): void => {
    setPicked(day)
    onPick(day)
  }
  return (
    <MiniMonthView
      month={enabled ? date : month}
      secondary={secondary}
      highlighted={enabled && !fullWeek ? { start, end: addDays(start, WEEK) } : highlighted}
      weekStart={weekStart}
      showWeekNumbers={showWeekNumbers}
      onMonth={onMonth}
      keyboardGrid={keyboardGrid}
      onPick={enabled ? pick : onPick}
    />
  )
}
