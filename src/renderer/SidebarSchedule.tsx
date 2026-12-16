import { useAtomValue } from '@effect/atom-react'
import { Effect } from 'effect'
import type { Atom } from 'effect/reactivity'
import { useState, type ComponentProps, type JSX } from 'react'

import type { CalendarEvent } from '../shared/types'
import type { CalendarView } from './calendar-view'
import { startOfDay } from './dates'
import { clock, useScoped } from './dom-effects'
import { Agenda } from './kit/window/Agenda'
import { addDays } from './panning'
import type { Settings } from './settings'
import { accountsAnswer, feedsAnswer, macCalendarsAnswer, type Sources } from './sources'

const minute = clock(60_000)

export const needsSchedule = (settings: Settings): boolean => settings.sidebarMode === 'agenda' || settings.showUpNext

export interface ScheduleProps extends Pick<ComponentProps<typeof Agenda>, 'onOpen' | 'blockAction'> {
  loadedRange: Atom.Atom<{ events: CalendarEvent[]; start: Date; end: Date } | null>
}

/** Reuse the grid's last successful load. Only a grid away from today needs another read. */
export function SidebarSchedule({
  settings,
  loadedRange,
  loadEvents,
  sources,
  ...actions
}: ScheduleProps & {
  settings: Settings
  bar: HTMLElement | null
  loadEvents: ComponentProps<typeof CalendarView>['options']['loadEvents']
  sources: Sources
}): JSX.Element | null {
  const now = useAtomValue(minute)
  const range = useAtomValue(loadedRange)
  useAtomValue(sources.hidden)
  useAtomValue(sources.order)
  useAtomValue(accountsAnswer)
  useAtomValue(feedsAnswer)
  useAtomValue(macCalendarsAnswer)
  const start = startOfDay(now).toISOString()
  const end = addDays(now, 1).toISOString()
  const hasRange = range !== null
  const covered = hasRange && range.start.toISOString() <= start && range.end.toISOString() >= end
  const [extra, setExtra] = useState<{ day: string; events: CalendarEvent[] | null } | null>(null)
  useScoped(() => {
    if (!hasRange || covered) return Effect.void
    return loadEvents(start, end).pipe(
      Effect.match({
        onFailure: () => setExtra({ day: start, events: null }),
        onSuccess: ({ events }) => setExtra({ day: start, events }),
      }),
    )
  }, [hasRange, covered, start, end, loadEvents])
  const events = covered ? range.events : extra?.day === start ? extra.events : undefined
  if (!events)
    return settings.sidebarMode === 'agenda' ? (
      <p className="sidebar-scroll text-(--mc-text-2)">
        {events === null ? 'Could not load today’s events.' : 'Loading today’s events…'}
      </p>
    ) : null
  return <Agenda {...actions} now={now} events={events} settings={settings} sources={sources} />
}
