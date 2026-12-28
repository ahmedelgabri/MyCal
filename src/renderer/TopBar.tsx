import { useAtomValue } from '@effect/atom-react'
import type { Atom } from 'effect/reactivity'
import { memo, type JSX } from 'react'

import { TopBar as TopBarView } from './kit/window/TopBar'
import type { ShownDates, TopBarProps as ViewProps } from './kit/window/TopBar'
import { secondaryTitle, useSecondaryDates } from './secondary-dates'
import type { SettingsStore } from './settings'

export type { ShownDates } from './kit/window/TopBar'

export interface TopBarProps extends Pick<ViewProps, 'onToday' | 'onPrevious' | 'onNext' | 'onView' | 'onNewEvent'> {
  dates: Atom.Atom<ShownDates | null>
  settings: SettingsStore
  narrow: boolean
}

/** The top bar with what the atoms hold. */
export const TopBar = memo(function TopBar({ dates, settings, narrow, ...on }: TopBarProps): JSX.Element {
  const all = useAtomValue(settings.state)
  const { showWeekNumbers, shortcuts, dayCount } = all
  const shown = useAtomValue(dates)
  const secondary = useSecondaryDates(all, shown?.type === 'multiMonthYear' ? undefined : shown?.current)
  return (
    <TopBarView
      shown={shown}
      secondary={secondaryTitle(shown, secondary)}
      showWeekNumbers={showWeekNumbers}
      shortcuts={shortcuts}
      dayCount={dayCount}
      narrow={narrow}
      {...on}
    />
  )
})
