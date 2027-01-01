import { useAtomValue } from '@effect/atom-react'
import { Data, Effect, Option } from 'effect'
import { AsyncResult, Atom } from 'effect/reactivity'
import { createContext, useContext } from 'react'

import type { HijriLanguage, SecondaryCalendar, SecondaryDate } from '../shared/types'
import { askMain } from './asked-list'
import { calendar } from './calendar-api'
import { reported } from './dom-effects'
import { dayOf } from './grid/days'
import type { ShownDates } from './kit/window/TopBar'
import type { Settings } from './settings'

class Block extends Data.Class<{ kind: SecondaryCalendar; language: HijriLanguage; first: number }> {}

export type SecondaryDates = (day: number) => SecondaryDate | undefined
export const SecondaryDatesContext = createContext<SecondaryDates | undefined>(undefined)
const empty = (): undefined => undefined

// One request shared by the grids, mini calendar and title. The 128 days include the weeks on either
// side of the month, so scrolling a few days does not need another trip to the main process.
const dates = Atom.family((block: Block | null) =>
  Atom.make(
    block === null
      ? Effect.succeed(empty)
      : reported(askMain(calendar.secondaryDates(block.kind, block.language, block.first))).pipe(
          Effect.map(
            (labels): SecondaryDates =>
              (day) =>
                labels[day - block.first],
          ),
        ),
  ),
)

export function useSecondaryDates(
  { secondaryCalendar, hijriLanguage }: Settings,
  month: Date | undefined,
): SecondaryDates {
  const provided = useContext(SecondaryDatesContext)
  const block =
    provided || secondaryCalendar === 'none' || !month
      ? null
      : new Block({
          kind: secondaryCalendar,
          language: hijriLanguage,
          first: dayOf(new Date(month.getFullYear(), month.getMonth(), 1)) - 48,
        })
  const result = useAtomValue(dates(block))
  return provided ?? Option.getOrElse(AsyncResult.value(result), () => empty)
}

export function secondaryTitle(shown: ShownDates | null, lookup: SecondaryDates): string | undefined {
  if (!shown || shown.type === 'multiMonthYear') return undefined
  const { current, start, end, type } = shown
  const month = type === 'dayGridMonth'
  const from = lookup(dayOf(month ? new Date(current.getFullYear(), current.getMonth(), 1) : start))
  const to = lookup(dayOf(month ? new Date(current.getFullYear(), current.getMonth() + 1, 1) : end) - 1)
  if (!from || !to) return undefined
  const last = `${to.month} ${to.year}`
  if (from.year !== to.year) return `${from.month} ${from.year} – ${last}`
  return from.month === to.month ? last : `${from.month} – ${last}`
}
