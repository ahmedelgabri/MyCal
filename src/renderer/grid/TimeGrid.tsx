import { useAtomValue } from '@effect/atom-react'
import {
  memo,
  useDeferredValue,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type JSX,
  type UIEvent,
} from 'react'
import { flushSync } from 'react-dom'

import type { SecondaryDate } from '../../shared/types'
import { durationMs, formatLongDate, formatWeekday } from '../dates'
import { useSecondaryDates } from '../secondary-dates'
import { LOCAL_ZONE, type Settings } from '../settings'
import { visibleColumns, type PanViewName } from '../views'
import { layOutDay, SLOT_MINUTES, STEP_MINUTES } from './day-layout'
import { columnOf, dateOf, DAY_MINUTES, dayAt, dayOf, dayText, isWeekendDay, WEEK, weekOf } from './days'
import { createGroups, inOrder, pieceOf, type Draft, type DrawnEvent } from './drawn'
import { DayBar, TimedEvent } from './EventCard'
import { BAR, cssVars, isTopCopy, partOf, type EventGridProps, type ShowMore } from './grid'
import { AllDayToggle, HourLabels, minuteClock, NowLabel, NowLine, ZoneNames, type ViewHandlers } from './HourAxis'
import { fitRow, type Bar, type PlacedBar } from './row-fit'
import { useRest, useSizes } from './use-scroller'

/** How many columns there are to each side of the day the grid was made around. */
const REACH = 366
/** With fewer columns than this left on a side, the grid is made around the day in view, once it is at rest. */
const EDGE = 100
/** The fewest columns drawn to each side of the ones in view. */
const LEAST_AHEAD = 3
/** The room above midnight for the top half of its label. */
const TOP_ROOM = 7
/** Half an hour early, so the 8 AM label is not cut by the all-day row. */
const OPENS_AT_MINUTES = 7.5 * 60
/** How many bars a day shows before the rest go behind “N more”. */
const MOST_BARS = 10
/** The least height of the all-day row: its chevron needs it. */
const LEAST_ROW = 40

interface Props extends EventGridProps {
  view: PanViewName
  handlers: ViewHandlers | null
  narrow: boolean
}

/** When the working day starts and ends, in minutes from midnight. The hours outside it are shaded. */
interface WorkHours {
  start: number
  end: number
}

const minutesOfTime = (time: string): number => {
  const [hours = 0, minutes = 0] = time.split(':').map(Number)
  return hours * 60 + minutes
}

const isAllDay = (item: DrawnEvent): boolean => item.allDay && isTopCopy(item)

/**
 * The day and week views: days as columns of hours that pan sideways without end. One scroller holds all of
 * it, and the browser keeps the day names, the all-day row and the hour labels at its edges, so nothing has
 * to be moved along while it scrolls. Only the days near the ones in view are drawn.
 */
export function TimeGrid({
  ref,
  view,
  opens,
  settings,
  handlers,
  narrow,
  items,
  draft,
  report,
  onMore,
}: Props): JSX.Element {
  const { showWeekends: weekends, dayCount, slotHeight, use24Hour, allDayCollapsed, zoneColumns, weekStart } = settings
  const visible = visibleColumns(view, weekends, dayCount)
  // Shift the week boundary, not the result, so the leading day opens in its own visible week.
  const firstWeekday = weekends ? (weekStart + WEEK - 1) % WEEK : weekStart
  const firstDay = (date: Date): number => (view === 'timeGridWeek' ? weekOf(dayOf(date), firstWeekday) : dayOf(date))

  const scroller = useRef<HTMLDivElement>(null)
  const corner = useRef<HTMLDivElement>(null)
  const head = useRef<HTMLDivElement>(null)
  const dayRow = useRef<HTMLDivElement>(null)
  const hoursDays = useRef<HTMLDivElement>(null)

  const [around, setAround] = useState(() => firstDay(opens))
  const start = columnOf(around, weekends) - REACH
  /** The column at the left edge. */
  const [first, setFirst] = useState(() => columnOf(firstDay(opens), weekends))
  const secondary = useSecondaryDates(settings, dateOf(dayAt(first, weekends)))
  /** Quantized column width for narrow-card layout without per-card CSS size containers. */
  const [colWidth, setColWidth] = useState(0)
  // Where the grid is. The scroll position and the sizes are the browser's; these say what they mean.
  const [at] = useState(() => ({
    day: firstDay(opens),
    /** How far, in pixels, a pan has moved past that day's left edge. */
    offset: 0,
    left: -1,
    first: columnOf(firstDay(opens), weekends),
    column: 0,
    axis: 0,
    allDayHeight: -1,
    slot: slotHeight,
    /** Whether the hours have been scrolled to the one the grid opens at. */
    opened: false,
    panning: false,
    sliding: false,
    slideTokensReady: false,
    slideDuration: 0,
    slideEasing: '',
    reported: '',
  }))

  // The days around the ones in view are drawn a moment later, when that does not hold up a step.
  const near = useDeferredValue(first)
  const ahead = Math.max(visible, LEAST_AHEAD)
  const isFar = Math.abs(first - near) > ahead
  const from = isFar ? first : Math.min(near - ahead, first)
  const to = isFar ? first + visible + 1 : Math.max(near + visible + ahead, first + visible + 1)
  const columns = Array.from({ length: to - from }, (_column, i) => from + i)

  const [groupByDay] = useState(() =>
    createGroups(({ firstDay: day, endDay }) => ({ from: day, to: endDay }), {
      filter: (item) => !item.allDay,
      compare: inOrder,
    }),
  )
  const timedOn = useMemo(() => groupByDay(items), [groupByDay, items])
  const allDay = useMemo(() => {
    const allDayItems: DrawnEvent[] = []
    for (const item of items) {
      if (isAllDay(item)) allDayItems.push(item)
    }
    if (allDayItems.length > 1) allDayItems.sort(inOrder)
    const bars: Bar<DrawnEvent>[] = []
    for (const item of allDayItems) {
      const barFrom = columnOf(item.firstDay, weekends)
      const barTo = columnOf(item.endDay, weekends)
      if (barTo > barFrom) bars.push({ item, from: barFrom, to: barTo, height: BAR })
    }
    return fitRow(bars, allDayCollapsed ? { height: BAR, more: BAR } : { height: MOST_BARS * BAR, more: 0 })
  }, [items, weekends, allDayCollapsed])
  const workHours = useMemo(
    () =>
      settings.shadeWorkingHours
        ? { start: minutesOfTime(settings.workStart), end: minutesOfTime(settings.workEnd) }
        : null,
    [settings.shadeWorkingHours, settings.workStart, settings.workEnd],
  )

  /**
   * Makes the all-day row as tall as the days in view need, with one more line: for “N more”, or empty
   * to click in. It keeps its height during a pan: a row that changed would move the hours under the pointer.
   */
  const fitAllDay = (): void => {
    if (at.panning) return
    const last = first + visible + (at.offset > 1 ? 1 : 0)
    let need = 0
    for (let column = first; column < last; column += 1) need = Math.max(need, allDay.filled.get(column) ?? 0)
    const height = Math.max(need + BAR, LEAST_ROW)
    if (height === at.allDayHeight) return
    at.allDayHeight = height
    dayRow.current?.style.setProperty('--mc-all-day-height', `${height}px`)
  }

  /** Syncs `--head` on demand before keyboard focus scrolls a timed event into view. */
  const syncHead = (): void => {
    if (head.current) hoursDays.current?.style.setProperty('--head', `${head.current.offsetHeight}px`)
  }

  /** Reads the sizes, and puts the day at the left edge there again. */
  const place = (always = false, measure = true): void => {
    const el = scroller.current
    if (!el || !corner.current) return
    if (measure || at.column === 0) {
      if (el.clientWidth === 0) return
      const nextAxis = corner.current.getBoundingClientRect().width
      const nextCol = partOf(el.clientWidth - nextAxis, visible)
      if (nextCol !== at.column) {
        at.column = nextCol
        el.style.setProperty('--col', `${nextCol}px`)
        setColWidth(nextCol)
      }
      if (nextAxis !== at.axis) {
        at.axis = nextAxis
        el.style.setProperty('--axis', `${nextAxis}px`)
      }
    }
    // WebKit can draw the grid before its styles are there, and until then nothing scrolls.
    if (!at.opened) {
      el.scrollTop = (OPENS_AT_MINUTES / SLOT_MINUTES) * at.slot
      at.opened = el.scrollTop > 0
    }
    const column = columnOf(at.day, weekends)
    const index = column - start
    if (column !== at.first) {
      at.first = column
      setFirst(column)
    }
    if (index < EDGE || index > 2 * REACH - EDGE) {
      // The effect below places the day once the grid is made around it.
      setAround(at.day)
      return
    }
    el.scrollLeft = index * at.column + at.offset
    at.left = el.scrollLeft
    tell(column, always)
  }

  const tell = (column: number, always: boolean): void => {
    const key = `${view}|${column}|${visible}|${weekends}`
    if (key === at.reported && !always) return
    at.reported = key
    report(dayAt(column, weekends), dayAt(column + visible - 1, weekends) + 1, dateOf(dayAt(column, weekends)))
  }

  /** What moves sideways in a step: the day names, the all-day row and the hours. */
  const lanes = (): Element[] => [...(scroller.current?.querySelectorAll('.nt-days') ?? [])]

  const stopSlide = (): void => {
    if (!at.sliding) return
    at.sliding = false
    for (const lane of lanes()) for (const running of lane.getAnimations()) running.cancel()
  }

  const readMotionTokens = (): void => {
    if (settings.animations === 'off' || !scroller.current) {
      at.slideDuration = 0
      at.slideTokensReady = true
      return
    }
    const tokens = getComputedStyle(scroller.current)
    at.slideDuration = durationMs(tokens.getPropertyValue('--mc-d-move')) * Number(tokens.getPropertyValue('--mc-k'))
    at.slideEasing = tokens.getPropertyValue('--mc-e-move').trim()
    at.slideTokensReady = true
  }

  /**
   * The days travel in the direction of time. The new days are in place already, with the days before
   * drawn beside them: the grid starts that far to the side and moves home. With animations off the
   * time for a move is zero, and the days are replaced in place.
   */
  const slide = (distance: number): void => {
    if (settings.animations === 'off' || !scroller.current) return
    if (!at.slideTokensReady) readMotionTokens()
    const duration = at.slideDuration
    if (!(duration > 0)) return
    at.sliding = true
    const easing = at.slideEasing
    for (const lane of lanes()) {
      lane.animate([{ transform: `translateX(${distance}px)` }, { transform: 'none' }], { duration, easing })
    }
  }

  const show = (day: number, offset = 0): void => {
    stopSlide()
    at.day = day
    at.offset = offset
    at.panning = false
    flushSync(() => {
      place(true, false)
    })
  }

  /** The pan is over: the all-day row fits the days it stopped at, and there are days to pan to again. */
  const rest = (): void => {
    at.panning = false
    fitAllDay()
    const index = first - start
    if (index < EDGE || index > 2 * REACH - EDGE) {
      flushSync(() => {
        setAround(at.day)
      })
    }
  }

  const scrolled = useRest(rest)

  // The first run finds the day already at the place it was made around.
  useLayoutEffect(() => {
    at.day = firstDay(opens)
    at.offset = 0
    at.panning = false
    // Only a change of view opens the grid anew; a change of Settings keeps the days in view.
  }, [view, opens])
  useLayoutEffect(() => {
    // Keep the middle of the visible week when the leading days disappear or return.
    if (view === 'timeGridWeek') {
      at.day = weekOf(at.day + Math.floor(WEEK / 2), firstWeekday)
      at.offset = 0
    }
  }, [weekends])
  useLayoutEffect(() => {
    place()
  }, [view, opens, visible, weekends, around])
  useLayoutEffect(fitAllDay, [allDay, first, visible])
  // Invalidate cached motion tokens synchronously, then read them after App's useLook updates documentElement.
  useLayoutEffect(() => {
    at.slideTokensReady = false
  }, [at, settings.theme, settings.animations, settings.animationFeel])
  useEffect(() => {
    readMotionTokens()
  }, [at, settings.theme, settings.animations, settings.animationFeel])
  // The hour at the top stays there when the hours grow or shrink.
  useLayoutEffect(() => {
    if (scroller.current && at.slot !== slotHeight) scroller.current.scrollTop *= slotHeight / at.slot
    at.slot = slotHeight
  }, [at, slotHeight])
  useSizes([scroller, corner], place)

  useImperativeHandle(ref, () => ({
    goTo: (date) => show(firstDay(date)),
    step: (direction) => {
      stopSlide()
      show(dayAt(columnOf(at.day, weekends) + direction * visible, weekends))
      slide(direction * visible * at.column)
    },
    shown: () => dateOf(at.day),
    scrollToTime: (minutes) => {
      if (scroller.current) scroller.current.scrollTop = (minutes / SLOT_MINUTES) * slotHeight
    },
    hit: (x, y) => {
      const el = scroller.current
      if (!el || !head.current) return null
      const box = el.getBoundingClientRect()
      const across = Math.min(Math.max(x - box.left, at.axis), box.width - 1) - at.axis + el.scrollLeft
      const day = dayAt(start + Math.floor(across / at.column), weekends)
      const down = Math.min(y - box.top, box.height - 1) - head.current.offsetHeight
      if (down < 0) return { day, minutes: null }
      const minutes = ((down + el.scrollTop - TOP_ROOM) / slotHeight) * SLOT_MINUTES
      const step = Math.floor(minutes / STEP_MINUTES) * STEP_MINUTES
      return { day, minutes: Math.min(Math.max(step, 0), DAY_MINUTES - STEP_MINUTES) }
    },
    scroller: () => {
      const el = scroller.current
      if (!el || !head.current) return null
      const box = el.getBoundingClientRect()
      const top = head.current.offsetHeight
      return { el, area: new DOMRect(box.x + at.axis, box.y + top, box.width - at.axis, box.height - top) }
    },
  }))

  const onScroll = (e: UIEvent<HTMLDivElement>): void => {
    const left = e.currentTarget.scrollLeft
    // The hours scrolled, or `place` put the grid here.
    if (left === at.left || at.column === 0) return
    at.left = left
    const column = start + Math.round(left / at.column)
    at.offset = left - (column - start) * at.column
    at.day = dayAt(column, weekends)
    at.panning = true
    scrolled()
    if (column !== at.first) {
      at.first = column
      setFirst(column)
      tell(column, false)
    }
  }

  const now = useAtomValue(minuteClock)
  const today = dayOf(now)
  const cell = (column: number): ColumnProps => ({
    column,
    index: column - start,
    day: dayAt(column, weekends),
    isToday: dayAt(column, weekends) === today,
  })
  // Only the times of other zones differ from day to day, so without one the hours stay as they are in a pan.
  const zoneDay = zoneColumns.some(({ zone }) => zone !== LOCAL_ZONE) ? dayAt(first, weekends) : today
  const barDraft = draft?.when.allDay === true ? draft : null
  const bars = allDay.bars.filter((bar) => bar.to > from && bar.from < to)

  return (
    // The rows and the cells are a table's to a screen reader; no HTML table can scroll like this.
    <div
      className="nt-time-grid"
      ref={scroller}
      role="table"
      aria-label="Days"
      data-pan-x=""
      data-pan-y=""
      style={cssVars({ '--slot': `${slotHeight}px`, '--columns': 2 * REACH + visible })}
      onScroll={onScroll}
      onKeyDownCapture={syncHead}
    >
      <div className="nt-canvas" role="presentation">
        <SnapPoints count={2 * REACH + visible} />
        <div className="nt-head" role="rowgroup" ref={head}>
          <div
            className={`nt-row nt-day-header-row${settings.secondaryCalendar === 'none' ? '' : ' has-secondary'}`}
            role="row"
          >
            <div className="nt-axis nt-corner" role="columnheader" aria-label="Time zones" ref={corner}>
              <ZoneNames zoneColumns={zoneColumns} day={zoneDay} handlers={handlers} narrow={narrow} />
            </div>
            <div className="nt-days" role="presentation" ref={hoursDays}>
              {columns.map((column) => (
                <DayHead
                  key={column}
                  {...cell(column)}
                  secondary={secondary(dayAt(column, weekends))}
                  single={view === 'timeGridDay'}
                />
              ))}
            </div>
          </div>
          <div className="nt-row nt-day-row" role="row" aria-label="All day" ref={dayRow}>
            <div className="nt-axis nt-all-day-header" role="rowheader">
              <AllDayToggle collapsed={allDayCollapsed} handlers={handlers} />
            </div>
            <div className="nt-days" role="presentation" ref={hoursDays}>
              {columns.map((column) => (
                <DayCell key={column} {...cell(column)} />
              ))}
              {bars.map((bar) => (
                <AllDayBar
                  key={`${bar.item.key}|${bar.from}`}
                  bar={bar}
                  start={start}
                  weekends={weekends}
                  over={bar.item.endDay <= today}
                  origin={draft?.item?.key === bar.item.key}
                  use24Hour={use24Hour}
                />
              ))}
              {columns.map((column) => {
                const hidden = allDay.hidden.get(column)
                return (
                  hidden && (
                    <More
                      key={column}
                      {...cell(column)}
                      top={allDay.filled.get(column) ?? 0}
                      hidden={hidden.length}
                      items={items}
                      onMore={onMore}
                    />
                  )
                )
              })}
              {barDraft && (
                <DraftBar
                  draft={barDraft}
                  filled={allDay.filled}
                  start={start}
                  weekends={weekends}
                  use24Hour={use24Hour}
                />
              )}
            </div>
          </div>
        </div>
        <div className="nt-body" role="rowgroup">
          <div className="nt-row nt-hours" role="row" aria-label="Timed">
            <div className="nt-axis nt-hour-labels" role="rowheader" aria-label="Hours">
              <HourLabels zoneColumns={zoneColumns} day={zoneDay} narrow={narrow} use24Hour={use24Hour} />
              <NowLabel use24Hour={use24Hour} />
            </div>
            <div className="nt-days" role="presentation" ref={hoursDays}>
              {columns.map((column) => {
                const props = cell(column)
                const { day } = props
                const dayItems = timedOn(day)
                const isDrawn =
                  draft !== null && !draft.when.allDay && day >= draft.when.firstDay && day < draft.when.endDay
                const draftKey = draft?.item?.key
                return (
                  <DayColumn
                    key={column}
                    {...props}
                    items={dayItems}
                    draft={isDrawn ? draft : null}
                    originKey={
                      draftKey !== undefined && dayItems.some((item) => item.key === draftKey) ? draftKey : undefined
                    }
                    // An event can still go on from yesterday; on every other day all are over, or none.
                    now={day > today ? -Infinity : day < today - 1 ? Infinity : now.getTime()}
                    slotHeight={slotHeight}
                    colWidth={colWidth}
                    workHours={workHours}
                    use24Hour={use24Hour}
                  />
                )
              })}
              <NowLine />
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

interface ColumnProps {
  column: number
  /** Its place among the grid's columns. */
  index: number
  day: number
  isToday: boolean
}

/**
 * Where a sideways scroll can come to rest: at each day, also at those not drawn yet. The browser picks the
 * place as soon as the fingers let go, before it reaches the days there.
 */
const SnapPoints = memo(function SnapPoints({ count }: { count: number }): JSX.Element {
  return (
    <div className="nt-snaps" role="presentation">
      {Array.from({ length: count }, (_day, i) => (
        <div key={i} className="nt-snap" role="presentation" style={cssVars({ '--i': i })} />
      ))}
    </div>
  )
})

const currentDate = (isToday: boolean): 'date' | undefined => (isToday ? 'date' : undefined)

const DayHead = memo(function DayHead({
  index,
  day,
  isToday,
  secondary,
  single,
}: ColumnProps & { secondary: SecondaryDate | undefined; single: boolean }): JSX.Element {
  const date = dateOf(day)
  return (
    <div
      className="nt-column nt-day-header"
      role="columnheader"
      data-date={dayText(day)}
      aria-label={secondary ? `${formatLongDate(date)}, ${secondary.full}` : formatLongDate(date)}
      style={cssVars({ '--i': index })}
    >
      <div className="dh-weekday">{formatWeekday(date, 'short')}</div>
      <div className={`dh-date${isToday ? ' is-today' : ''}`} data-day-number aria-current={currentDate(isToday)}>
        {date.getDate()}
      </div>
      {secondary && <bdi className="secondary-date">{single ? secondary.full : secondary.day}</bdi>}
    </div>
  )
})

const DayCell = memo(function DayCell({ index, day, isToday }: ColumnProps): JSX.Element {
  return (
    <div
      className="nt-column"
      role="cell"
      data-date={dayText(day)}
      aria-current={currentDate(isToday)}
      style={cssVars({ '--i': index })}
    />
  )
})

const span = (from: number, to: number, top: number): React.CSSProperties =>
  cssVars({ '--i': from, '--n': to - from, '--top': `${top}px` })

const AllDayBar = memo(function AllDayBar({
  bar: { item, from, to, top },
  start,
  weekends,
  ...props
}: {
  bar: PlacedBar<DrawnEvent>
  start: number
  weekends: boolean
  over: boolean
  origin: boolean
  use24Hour: boolean
}): JSX.Element {
  return (
    <DayBar
      {...props}
      item={item}
      when={item}
      isStart={from === columnOf(item.firstDay, weekends)}
      isEnd={to === columnOf(item.endDay, weekends)}
      marksCuts
      className="nt-spanning"
      style={span(from - start, to - start, top)}
    />
  )
})

/** What the pointer draws in the all-day row: under the bars of its days, so none of them moves. */
function DraftBar({
  draft: { kind, item, when },
  filled,
  start,
  weekends,
  use24Hour,
}: {
  draft: Draft
  filled: ReadonlyMap<number, number>
  start: number
  weekends: boolean
  use24Hour: boolean
}): JSX.Element | null {
  const from = columnOf(when.firstDay, weekends)
  const to = columnOf(when.endDay, weekends)
  if (to <= from) return null
  let top = 0
  for (let column = from; column < to; column += 1) top = Math.max(top, filled.get(column) ?? 0)
  return (
    <DayBar
      item={item}
      when={when}
      draft={kind}
      over={false}
      origin={false}
      use24Hour={use24Hour}
      isStart
      isEnd
      className="nt-spanning"
      style={span(from - start, to - start, top)}
    />
  )
}

const More = memo(function More({
  index,
  day,
  top,
  hidden,
  items,
  onMore,
}: ColumnProps & { top: number; hidden: number; items: readonly DrawnEvent[]; onMore: ShowMore }): JSX.Element {
  return (
    <MoreButton
      hidden={hidden}
      className="nt-spanning"
      style={span(index, index + 1, top)}
      onClick={(anchor) =>
        onMore(
          day,
          items.filter((item) => isAllDay(item) && item.firstDay <= day && item.endDay > day),
          anchor,
        )
      }
    />
  )
})

/** The button for the events a day has no room for. */
export function MoreButton({
  hidden,
  className,
  style,
  onClick,
}: {
  hidden: number
  className: string
  style: React.CSSProperties
  onClick: (anchor: DOMRect) => void
}): JSX.Element {
  return (
    <button
      type="button"
      className={`nt-more ${className}`}
      style={style}
      title={`Show ${hidden} more event${hidden === 1 ? '' : 's'}`}
      aria-haspopup="dialog"
      onClick={(e) => onClick(e.currentTarget.getBoundingClientRect())}
    >
      {hidden} more
    </button>
  )
}

const minutesAsPx = (minutes: number): string => `calc(${minutes / SLOT_MINUTES} * var(--slot))`

/** One day of hours. Memo keeps the days that did not change out of a pan and of a change to another day. */
const DayColumn = memo(function DayColumn({
  index,
  day,
  isToday,
  items,
  draft,
  originKey,
  now,
  slotHeight,
  colWidth,
  workHours,
  use24Hour,
}: ColumnProps & {
  items: readonly DrawnEvent[]
  draft: Draft | null
  originKey: string | undefined
  now: number
  slotHeight: Settings['slotHeight']
  colWidth: number
  workHours: WorkHours | null
  use24Hour: boolean
}): JSX.Element {
  const pieces: ReturnType<typeof pieceOf>[] = []
  for (const item of items) pieces.push(pieceOf({ item, when: item }, day))
  if (draft) pieces.push(pieceOf(draft, day))
  const placed = layOutDay(pieces, slotHeight, colWidth)
  return (
    <div
      className={`nt-column${draft ? ' has-draft' : ''}`}
      role="cell"
      data-date={dayText(day)}
      aria-current={currentDate(isToday)}
      style={cssVars({ '--i': index })}
    >
      {workHours && isWeekendDay(day) && <div className="nt-off-hours" style={{ insetBlock: 0 }} />}
      {workHours && !isWeekendDay(day) && (
        <>
          <div className="nt-off-hours" style={{ top: 0, height: minutesAsPx(workHours.start) }} />
          <div className="nt-off-hours" style={{ top: minutesAsPx(workHours.end), bottom: 0 }} />
        </>
      )}
      {draft?.kind === 'new' &&
        placed.map(({ piece, style, height }) =>
          piece.draft ? <div key="highlight" className="nt-highlight" style={{ top: style.top, height }} /> : null,
        )}
      <div className="nt-lane">
        {placed.map((card) => {
          const { item, when, draft: kind } = card.piece
          return (
            <TimedEvent
              key={kind ? 'draft' : item?.key}
              placed={card}
              over={when.end.getTime() <= now}
              origin={!kind && item?.key === originKey}
              use24Hour={use24Hour}
            />
          )
        })}
      </div>
    </div>
  )
})
