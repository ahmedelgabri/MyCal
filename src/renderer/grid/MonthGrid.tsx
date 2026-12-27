import { useAtomValue } from '@effect/atom-react'
import { Effect } from 'effect'
import {
  memo,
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

import { formatWeekday, isoWeek } from '../dates'
import { observeSizes, useLatestRun, useLayoutScoped } from '../dom-effects'
import { dateOf, dayOf, dayText, isWeekendDay, WEEK, weekOf } from './days'
import { createGroups, inOrder, type Draft, type DrawnEvent } from './drawn'
import { DayBar, DayLine, isLine } from './EventCard'
import { BAR, cssVars, isTopCopy, partOf, REST_MS, type EventGridProps, type ShowMore } from './grid'
import { minuteClock } from './HourAxis'
import { fitRow, type PlacedBar } from './row-fit'
import { MoreButton } from './TimeGrid'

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

/** The month most of the six rows from `top` belong to: the month of the day in their middle. */
const monthOf = (top: number): Date => {
  const middle = dateOf(top + (ROWS * WEEK) / 2)
  return new Date(middle.getFullYear(), middle.getMonth(), 1)
}

/**
 * The month view: weeks that scroll up and down without end, six at a time. Only the weeks near the ones in
 * view are drawn; the others are empty rows of the same height.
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
  const startRest = useLatestRun()

  const [groupByWeek] = useState(() =>
    // Weeks of any week start: an event is with each week that has one of its days.
    createGroups(({ firstDay, endDay }) => ({
      from: Math.floor((firstDay - firstStart) / WEEK),
      to: Math.floor((endDay - 1 - firstStart) / WEEK) + 1,
    })),
  )
  const inWeek = useMemo(() => groupByWeek(items.filter(isTopCopy).toSorted(inOrder)), [groupByWeek, items])

  const place = (always = false): void => {
    const el = scroller.current
    if (!el || el.clientHeight === 0) return
    at.row = partOf(el.clientHeight, ROWS)
    el.style.setProperty('--row', `${at.row}px`)
    setRoom(Math.floor(at.row - AROUND_EVENTS))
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
      place(true)
    })
  }

  const rest = (): void => {
    const index = (at.day - start) / WEEK
    if (index >= EDGE && index <= 2 * REACH - EDGE) return
    flushSync(() => {
      setAround(at.day)
    })
  }

  const live = useRef({ place, rest })
  useLayoutEffect(() => {
    live.current = { place, rest }
  })
  useLayoutEffect(() => {
    place()
  }, [around])
  useLayoutScoped(
    () =>
      observeSizes(
        [scroller.current].filter((el) => el !== null),
        Effect.sync(() => live.current.place()),
      ),
    [],
  )

  useImperativeHandle(ref, () => ({
    goTo,
    step: (direction) => {
      const month = monthOf(at.day)
      goTo(new Date(month.getFullYear(), month.getMonth() + direction, 1))
    },
    shown: () => monthOf(at.day),
    hit: (x, y) => {
      const el = scroller.current
      const cells = el?.querySelectorAll('.nt-month-cell')
      const [firstCell] = cells ?? []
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
    startRest(
      Effect.andThen(
        Effect.sleep(REST_MS),
        Effect.sync(() => live.current.rest()),
      ),
    )
    setTop(at.day)
    tell(false)
  }

  const now = useAtomValue(minuteClock)
  const today = dayOf(now)
  const first = (top - start) / WEEK
  return (
    <div className="nt-month-grid" role="table" aria-label="Weeks">
      {/* A style rule, so a scroll to another month does not draw the days again. */}
      <style>
        {`#calendar .nt-month-cell:not([data-date^="${dayText(dayOf(monthOf(top))).slice(0, 7)}"]) .nt-day-number { color: var(--text-3); }`}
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
        {Array.from({ length: 2 * REACH + ROWS }, (_week, i) => {
          const week = start + i * WEEK
          if (i < first - AHEAD || i > first + ROWS + AHEAD) return <div className="nt-week" key={week} />
          const isDrawn = draft !== null && draft.when.firstDay < week + WEEK && draft.when.endDay > week
          const events = inWeek((week - firstStart) / WEEK)
          return (
            <WeekRow
              key={week}
              week={week}
              weekends={weekends}
              showNumber={showWeekNumbers}
              items={events}
              draft={isDrawn ? draft : null}
              originKey={events.some((item) => item.key === draft?.item?.key) ? draft?.item?.key : undefined}
              room={room}
              today={today >= week && today < week + WEEK ? today : null}
              now={week > today ? -Infinity : week + WEEK < today ? Infinity : now.getTime()}
              use24Hour={use24Hour}
              onMore={onMore}
            />
          )
        })}
      </div>
    </div>
  )
}

const weekDays = (week: number, weekends: boolean): number[] =>
  Array.from({ length: WEEK }, (_day, i) => week + i).filter((day) => weekends || !isWeekendDay(day))

/** One week. Memo keeps the weeks that did not change out of a scroll and of a change to another week. */
const WeekRow = memo(function WeekRow({
  week,
  weekends,
  showNumber,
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
  /** The columns of the days from `firstDay` to before `endDay`, as far as this week has them. */
  const columnsOf = ({ firstDay, endDay }: { firstDay: number; endDay: number }): { from: number; to: number } => ({
    from: days.filter((day) => day < firstDay).length,
    to: days.filter((day) => day < endDay).length,
  })
  const fitted = fitRow(
    items
      .map((item) => ({ item, ...columnsOf(item), height: isLine(item) ? LINE : BAR }))
      .filter((bar) => bar.to > bar.from),
    { height: room, more: MORE },
  )
  const startingIn = Map.groupBy(fitted.bars, (bar) => bar.from)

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
    const { from, to } = columnsOf(when)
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

  return (
    <div className="nt-week" role="row" aria-label={`Week ${isoWeek(dateOf(days[0] ?? week))}`}>
      {showNumber && <div className="nt-week-number">{isoWeek(dateOf(days[0] ?? week))}</div>}
      {days.map((day, column) => {
        const date = dateOf(day)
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
              <div className="nt-day-number">
                {date.getDate() === 1
                  ? date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
                  : date.getDate()}
              </div>
            </div>
            <div className="nt-day-events">
              {startingIn.get(column)?.map(bar)}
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
