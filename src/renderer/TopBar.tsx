import { useAtomValue } from '@effect/atom-react'
import type { Atom } from 'effect/reactivity'
import { memo, type JSX } from 'react'

import { TopBar as TopBarView } from './kit/window/TopBar'
import type { ShownDates, TopBarProps as ViewProps } from './kit/window/TopBar'
import type { SettingsStore } from './settings'

export type { ShownDates } from './kit/window/TopBar'

export interface TopBarProps extends Pick<
  ViewProps,
  'onToday' | 'onPrevious' | 'onNext' | 'onView' | 'onCommandMenu' | 'onNewEvent'
> {
  dates: Atom.Atom<ShownDates | null>
  settings: SettingsStore
  narrow: boolean
}

/** The top bar with what the atoms hold. */
export const TopBar = memo(function TopBar({ dates, settings, narrow, ...on }: TopBarProps): JSX.Element {
  const { showWeekNumbers, shortcuts, dayCount } = useAtomValue(settings.state)
  return (
    <TopBarView
      shown={useAtomValue(dates)}
      showWeekNumbers={showWeekNumbers}
      shortcuts={shortcuts}
      dayCount={dayCount}
      narrow={narrow}
      {...on}
    />
  )
})
