import { useSelector, type ReadonlyStore } from '@tanstack/react-store'
import type { JSX } from 'react'

import { TopBar as TopBarView } from './kit/window/TopBar'
import type { ShownDates, TopBarProps as ViewProps } from './kit/window/TopBar'
import type { SettingsStore } from './settings'

export type { ShownDates } from './kit/window/TopBar'

export interface TopBarProps extends Pick<
  ViewProps,
  'onToday' | 'onPrevious' | 'onNext' | 'onView' | 'onToggleSidebar'
> {
  dates: Pick<ReadonlyStore<ShownDates | null>, 'get' | 'subscribe'>
  settings: SettingsStore
  narrow: boolean
}

/** The top bar with what the stores hold. */
export function TopBar({ dates, settings, narrow, ...on }: TopBarProps): JSX.Element {
  const { showWeekNumbers, shortcuts, dayCount } = useSelector(settings.state)
  return (
    <TopBarView
      shown={useSelector(dates)}
      showWeekNumbers={showWeekNumbers}
      shortcuts={shortcuts}
      dayCount={dayCount}
      narrow={narrow}
      {...on}
    />
  )
}
