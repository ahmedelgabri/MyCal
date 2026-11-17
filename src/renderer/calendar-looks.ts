import { joinClassNames, type CalendarOptions } from '@fullcalendar/react'
import formaTheme from '@fullcalendar/react/themes/forma'
import type { ReactElement } from 'react'

import { EventCalendarViews as Breezy } from '@/components/calendar/breezy'
import { EventCalendarViews as Classic } from '@/components/calendar/classic'
import { EventCalendarViews as Forma } from '@/components/calendar/forma'
import { EventCalendarViews as Monarch } from '@/components/calendar/monarch'
import { EventCalendarViews as Pulse } from '@/components/calendar/pulse'

import type { CalendarLook } from './settings'

const FLAVORS = { monarch: Monarch, forma: Forma, breezy: Breezy, pulse: Pulse, classic: Classic }

type ClassOption = string | false | null | undefined | ((info: never) => unknown)
type Options = Record<string, unknown>

const classOf = (option: ClassOption, info: never): string => {
  const value = typeof option === 'function' ? option(info) : option
  return typeof value === 'string' ? value : ''
}

/**
 * MyCal's options on top of a flavor's. Where both set the classes of the same part, the part gets both,
 * as it does with a theme plugin; a plain spread would drop the flavor's.
 */
function withClasses(flavor: Options, ours: Options): Options {
  const merged: Options = { ...flavor, ...ours }
  for (const [name, own] of Object.entries(ours)) {
    const theirs = flavor[name]
    if (name.endsWith('Class') && theirs !== undefined) {
      merged[name] = (info: never): string =>
        joinClassNames(classOf(theirs as ClassOption, info), classOf(own as ClassOption, info))
    }
  }
  return merged
}

/** The options to draw the calendar with: `ours`, plus what the chosen look brings. */
export function lookOptions(look: CalendarLook, ours: CalendarOptions): CalendarOptions {
  if (look === 'mycal') return { ...ours, plugins: [...(ours.plugins ?? []), formaTheme] }
  // A flavor is a component that only wraps FullCalendar with its options, and it has no way to add
  // classes to ours. Calling it gives those options, so MyCal can draw FullCalendar with both sets.
  const flavor = (FLAVORS[look]({ popoverCloseContent: () => '×' }) as ReactElement<CalendarOptions>).props
  const views: Options = { ...flavor.views }
  for (const [name, view] of Object.entries(ours.views ?? {})) {
    views[name] = withClasses((flavor.views?.[name] ?? {}) as Options, view as Options)
  }
  return { ...withClasses(flavor as Options, ours as Options), views } as CalendarOptions
}
