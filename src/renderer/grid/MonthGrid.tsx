import { useAtomValue } from '@effect/atom-react'
import {
  memo,
  useDeferredValue,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type JSX,
  type ReactNode,
  type UIEvent,
} from 'react'
import { flushSync } from 'react-dom'

import { formatMonthDay, formatWeekday, isoWeek } from '../dates'
import { useSecondaryDates, type SecondaryDates } from '../secondary-dates'
import { dateOf, dayOf, dayText, isWeekendDay, WEEK, weekOf } from './days'
import { createGroups, inOrder, type Draft, type DrawnEvent } from './drawn'
import { DayBar, DayLine, isLine } from './EventCard'
import { BAR, cssVars, isTopCopy, partOf, type EventGridProps, type ShowMore } from './grid'
import { minuteClock } from './HourAxis'
import { fitRow, type Bar, type PlacedBar } from './row-fit'
import { MoreButton } from './TimeGrid'
import { useRest, useSizes } from './use-scroller'

/** How many weeks fill the grid. */
const ROWS = 6
/** How many weeks there are to each side of the one the grid was made around: two years. */
const REACH = 104
/** With fewer weeks than this left on a side, the grid is made around the week in view, once it is at rest. */
const EDGE = 26
/** The weeks drawn above and below the ones in view. */
const AHEAD = 6
/** The heights of what a day holds beside its bars: a line, the “N more”, and what is above and under them. */
const LINE = 21
const MORE = 25
const AROUND_EVENTS = 34
const TOTAL_ROWS = 2 * REACH + ROWS

/** The month most of the six rows from `top` belong to: the month of the day in their middle. */
const monthOf = (top: number): Date => {
  const middle = dateOf(top + (ROWS * WEEK) / 2)
  return new Date(middle.getFullYear(), middle.getMonth(), 1)
}

/**
 * The month view: weeks that scroll up and down without end, six at a time. Only the weeks near the ones in
 * view are drawn; the space above and below them is held by two spacers.
 */
export function MonthGrid({ ref, opens, settings, items, draft, report, onMore }: EventGridProps): JSX.Element {
  const { weekStart, showWeekends: weekends, showWeekNumbers, use24Hour } = settings
  const topWeek = (date: Date): number => weekOf(dayOf(new Date(date.getFullYear(), date.getMonth(), 1)), weekStart)

  const scroller = useRef<HTMLDivElement>(null)
  const [around, setAround] = useState(() => topWeek(opens))
  const start = around - REACH * WEEK
  // The weeks are counted from where the grid first began, which `start` moves away from by whole weeks.
  const [firstStart] = useState(start)
  /** The first day of the week at the top. */
  const [top, setTop] = useState(around)
  /** How much of a day's height its events may take. */
  const [room, setRoom] = useState(0)
  const [at] = useState(() => ({ day: around, offset: 0, scrollTop: -1, row: 0, reported: 0 }))

  const [groupByWeek] = useState(() =>
    // Weeks of any week start: an event is with each week that has one of its days.
    createGroups(
      ({ firstDay, endDay }) => ({
        from: Math.floor((firstDay - firstStart) / WEEK),
        to: Math.floor((endDay - 1 - firstStart) / WEEK) + 1,
      }),
      { filter: isTopCopy, compare: inOrder },
    ),
  )
  const inWeek = useMemo(() => groupByWeek(items), [groupByWeek, items])

  const place = (always = false, measure = true): void => {
    const el = scroller.current
    if (!el) return
    if (measure || at.row === 0) {
      // Before the CSS loads in WebKit, sizing the rows makes the grid snap to the first buffered week.
      if (at.row === 0 && getComputedStyle(el).overflowY === 'visible') return
      if (el.clientHeight === 0) return
      const nextRow = partOf(el.clientHeight, ROWS)
      if (nextRow !== at.row) {
        at.row = nextRow
        el.style.setProperty('--row', `${nextRow}px`)
        setRoom(Math.floor(nextRow - AROUND_EVENTS))
      }
    }
    setTop(at.day)
    const index = (at.day - start) / WEEK
    if (index < EDGE || index > 2 * REACH - EDGE) {
      setAround(at.day)
      return
    }
    el.scrollTop = index * at.row + at.offset
    at.scrollTop = el.scrollTop
    tell(always)
  }

  const tell = (always: boolean): void => {
    if (at.reported === at.day && !always) return
    at.reported = at.day
    report(at.day, at.day + ROWS * WEEK, monthOf(at.day))
  }

  const goTo = (date: Date): void => {
    at.day = topWeek(date)
    at.offset = 0
    flushSync(() => {
      place(true, false)
    })
  }

  const rest = (): void => {
    const index = (at.day - start) / WEEK
    if (index >= EDGE && index <= 2 * REACH - EDGE) return
    flushSync(() => {
      setAround(at.day)
    })
  }

  const scrolled = useRest(rest)
  useLayoutEffect(() => {
    place()
  }, [around])
  useSizes([scroller], place)

  useImperativeHandle(ref, () => ({
    goTo,
    step: (direction) => {
      const month = monthOf(at.day)
      goTo(new Date(month.getFullYear(), month.getMonth() + direction, 1))
    },
    shown: () => monthOf(at.day),
    hit: (x, y) => {
      const el = scroller.current
      const firstCell = el?.querySelector('.nt-month-cell')
      if (!el || !firstCell) return null
      const box = el.getBoundingClientRect()
      const cell = firstCell.getBoundingClientRect()
      const days = weekDays(at.day, weekends)
      const column = Math.min(Math.max(Math.floor((x - cell.left) / cell.width), 0), days.length - 1)
      const down = Math.min(Math.max(y - box.top, 0), box.height - 1) + el.scrollTop
      return { day: start + Math.floor(down / at.row) * WEEK + ((days[column] ?? at.day) - at.day), minutes: null }
    },
    scroller: () => scroller.current && { el: scroller.current, area: scroller.current.getBoundingClientRect() },
  }))

  const onScroll = (e: UIEvent<HTMLDivElement>): void => {
    const { scrollTop } = e.currentTarget
    if (scrollTop === at.scrollTop || at.row === 0) return
    at.scrollTop = scrollTop
    const index = Math.round(scrollTop / at.row)
    at.offset = scrollTop - index * at.row
    at.day = start + index * WEEK
    scrolled()
    setTop(at.day)
    tell(false)
  }

  const now = useAtomValue(minuteClock)
  const today = dayOf(now)
  const first = (top - start) / WEEK
  const near = useDeferredValue(first)
  const isFar = Math.abs(first - near) > AHEAD
  const renderFrom = Math.max(0, isFar ? first : Math.min(near - AHEAD, first))
  const renderTo = Math.min(TOTAL_ROWS, isFar ? first + ROWS + 1 : Math.max(near + ROWS + AHEAD + 1, first + ROWS + 1))
  const draftKey = draft?.item?.key
  const secondary = useSecondaryDates(settings, monthOf(top))
  const currentMonthPrefix = dayText(top + (ROWS * WEEK) / 2).slice(0, 7)

  const renderedWeeks: JSX.Element[] = []
  for (let i = renderFrom; i < renderTo; i += 1) {
    const week = start + i * WEEK
    const isDrawn = draft !== null && draft.when.firstDay < week + WEEK && draft.when.endDay > week
    const events = inWeek((week - firstStart) / WEEK)
    renderedWeeks.push(
      <WeekRow
        key={week}
        week={week}
        weekends={weekends}
        showNumber={showWeekNumbers}
        secondary={secondary}
        items={events}
        draft={isDrawn ? draft : null}
        originKey={draftKey !== undefined && events.some((item) => item.key === draftKey) ? draftKey : undefined}
        room={room}
        today={today >= week && today < week + WEEK ? today : null}
        now={week > today ? -Infinity : week + WEEK < today ? Infinity : now.getTime()}
        use24Hour={use24Hour}
        onMore={onMore}
      />,
    )
  }

  return (
    <div className="nt-month-grid" role="table" aria-label="Weeks">
      {/* A style rule, so a scroll to another month does not draw the days again. */}
      <style>
        {`#calendar .nt-month-cell:not([data-date^="${currentMonthPrefix}"]) .nt-day-number { color: var(--text-3); }`}
      </style>
      <div role="rowgroup">
        <div className={`nt-weekdays${showWeekNumbers ? ' has-numbers' : ''}`} role="row">
          {weekDays(start, weekends).map((day) => (
            <div className="dh-weekday" role="columnheader" key={day - start}>
              {formatWeekday(dateOf(day), 'short')}
            </div>
          ))}
        </div>
      </div>
      <div className="nt-weeks" role="rowgroup" ref={scroller} data-month-scroll="" onScroll={onScroll}>
        {renderFrom > 0 && <div style={{ height: `calc(${renderFrom} * var(--row, 0px))` }} aria-hidden />}
        {renderedWeeks}
        {renderTo < TOTAL_ROWS && (
          <div style={{ height: `calc(${TOTAL_ROWS - renderTo} * var(--row, 0px))` }} aria-hidden />
        )}
      </div>
    </div>
  )
}

const weekDays = (week: number, weekends: boolean): number[] => {
  if (weekends) return [week, week + 1, week + 2, week + 3, week + 4, week + 5, week + 6]
  const days: number[] = []
  for (let i = 0; i < WEEK; i += 1) {
    const day = week + i
    if (!isWeekendDay(day)) days.push(day)
  }
  return days
}

/** Counts how many days in `days` (sorted ascending) are strictly less than `target`. */
function countBefore(days: readonly number[], target: number): number {
  let count = 0
  for (const day of days) {
    if (day >= target) break
    count += 1
  }
  return count
}

/** One week. Memo keeps the weeks that did not change out of a scroll and of a change to another week. */
const WeekRow = memo(function WeekRow({
  week,
  weekends,
  showNumber,
  secondary,
  items,
  draft,
  originKey,
  room,
  today,
  now,
  use24Hour,
  onMore,
}: {
  week: number
  weekends: boolean
  showNumber: boolean
  secondary: SecondaryDates
  items: readonly DrawnEvent[]
  draft: Draft | null
  originKey: string | undefined
  room: number
  today: number | null
  now: number
  use24Hour: boolean
  onMore: ShowMore
}): JSX.Element {
  const days = weekDays(week, weekends)
  const dayCount = days.length
  const columnsOf = (firstDay: number, endDay: number): { from: number; to: number } =>
    weekends
      ? {
          from: firstDay <= week ? 0 : firstDay >= week + WEEK ? WEEK : firstDay - week,
          to: endDay <= week ? 0 : endDay >= week + WEEK ? WEEK : endDay - week,
        }
      : { from: countBefore(days, firstDay), to: countBefore(days, endDay) }

  const bars: Bar<DrawnEvent>[] = []
  for (const item of items) {
    const { from, to } = columnsOf(item.firstDay, item.endDay)
    if (to > from) bars.push({ item, from, to, height: isLine(item) ? LINE : BAR })
  }
  const fitted = fitRow(bars, { height: room, more: MORE })
  const startingIn: (PlacedBar<DrawnEvent>[] | undefined)[] = Array.from({ length: dayCount })
  for (const placed of fitted.bars) {
    let list = startingIn[placed.from]
    if (!list) {
      list = []
      startingIn[placed.from] = list
    }
    list.push(placed)
  }

  const bar = ({ item, from, to, top }: PlacedBar<DrawnEvent>): ReactNode => {
    const props = {
      item,
      when: item,
      over: item.end.getTime() <= now,
      origin: item.key === originKey,
      use24Hour,
      style: cssVars({ '--n': to - from, '--top': `${top}px` }),
    }
    if (isLine(item)) return <DayLine key={item.key} {...props} />
    return (
      <DayBar
        key={item.key}
        {...props}
        isStart={days[from] === item.firstDay}
        isEnd={(days[to - 1] ?? 0) + 1 >= item.endDay}
        marksCuts
      />
    )
  }

  const drawDraft = (column: number): ReactNode => {
    if (!draft) return null
    const { kind, item, when } = draft
    const { from, to } = columnsOf(when.firstDay, when.endDay)
    if (column !== from || to <= from) return null
    let top = 0
    for (let i = from; i < to; i += 1) top = Math.max(top, fitted.filled.get(i) ?? 0)
    const props = {
      item,
      when,
      draft: kind,
      over: false,
      origin: false,
      use24Hour,
      style: cssVars({ '--n': to - from, '--top': `${Math.max(Math.min(top, room - BAR), 0)}px` }),
    }
    if (isLine(when)) return <DayLine {...props} />
    return <DayBar {...props} isStart isEnd />
  }

  const weekNumber = isoWeek(dateOf(days[0] ?? week))
  return (
    <div className="nt-week" role="row" aria-label={`Week ${weekNumber}`}>
      {showNumber && <div className="nt-week-number">{weekNumber}</div>}
      {days.map((day, column) => {
        const date = dateOf(day)
        const alternate = secondary(day)
        const hidden = fitted.hidden.get(column)
        return (
          <div
            className={`nt-month-cell${day === today ? ' is-today' : ''}${isWeekendDay(day) ? ' is-weekend' : ''}`}
            role="cell"
            key={day}
            data-date={dayText(day)}
            aria-current={day === today ? 'date' : undefined}
          >
            <div className="nt-day-top">
              <div className="nt-day-number">{date.getDate() === 1 ? formatMonthDay(date) : date.getDate()}</div>
              {alternate && (
                <bdi className="secondary-date" title={alternate.full}>
                  {alternate.day}
                </bdi>
              )}
            </div>
            <div className="nt-day-events">
              {startingIn[column]?.map(bar)}
              {drawDraft(column)}
              {hidden && (
                <MoreButton
                  hidden={hidden.length}
                  className="nt-day-event"
                  style={cssVars({ '--top': `${fitted.filled.get(column) ?? 0}px` })}
                  onClick={(anchor) =>
                    onMore(
                      day,
                      items.filter((item) => item.firstDay <= day && item.endDay > day),
                      anchor,
                    )
                  }
                />
              )}
            </div>
          </div>
        )
      })}
    </div>
  )
})
