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

type Span = 'month' | 'year'
class Block extends Data.Class<{ kind: SecondaryCalendar; language: HijriLanguage; first: number; span: Span }> {}

export type SecondaryDates = (day: number) => SecondaryDate | undefined
export const SecondaryDatesContext = createContext<SecondaryDates | undefined>(undefined)
const empty = (): undefined => undefined

// The native helper returns 128 days. Share one block around a month, or three contiguous
// blocks from January 1 for the year grid and its title.
const BLOCK_DAYS = 128
const dates = Atom.family((block: Block | null) =>
  Atom.make(
    block === null
      ? Effect.succeed(empty)
      : Effect.forEach(block.span === 'year' ? [0, 1, 2] : [0], (index) =>
          reported(askMain(calendar.secondaryDates(block.kind, block.language, block.first + index * BLOCK_DAYS))),
        ).pipe(
          Effect.map((blocks): SecondaryDates => {
            const labels = blocks.flat()
            return (day) => labels[day - block.first]
          }),
        ),
  ),
)

export function useSecondaryDates(
  { secondaryCalendar, hijriLanguage }: Settings,
  month: Date | undefined,
  span: Span = 'month',
): SecondaryDates {
  const provided = useContext(SecondaryDatesContext)
  const block =
    provided || secondaryCalendar === 'none' || !month
      ? null
      : new Block({
          kind: secondaryCalendar,
          language: hijriLanguage,
          span,
          first:
            span === 'year'
              ? dayOf(new Date(month.getFullYear(), 0, 1))
              : dayOf(new Date(month.getFullYear(), month.getMonth(), 1)) - 48,
        })
  const result = useAtomValue(dates(block))
  return provided ?? Option.getOrElse(AsyncResult.value(result), () => empty)
}

export function useSecondaryTitle(settings: Settings, shown: ShownDates | null): string | undefined {
  const lookup = useSecondaryDates(settings, shown?.current, shown?.type === 'multiMonthYear' ? 'year' : 'month')
  if (!shown) return undefined
  const { current, start, end, type } = shown
  const month = type === 'dayGridMonth'
  const from = lookup(dayOf(month ? new Date(current.getFullYear(), current.getMonth(), 1) : start))
  const to = lookup(dayOf(month ? new Date(current.getFullYear(), current.getMonth() + 1, 1) : end) - 1)
  if (!from || !to) return undefined
  if (type === 'multiMonthYear') return from.year === to.year ? from.year : `${from.year} – ${to.year}`
  const last = `${to.month} ${to.year}`
  if (from.year !== to.year) return `${from.month} ${from.year} – ${last}`
  return from.month === to.month ? last : `${from.month} – ${last}`
}
