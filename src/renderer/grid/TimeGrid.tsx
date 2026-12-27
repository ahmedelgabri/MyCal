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
  type UIEvent,
} from 'react'
import { flushSync } from 'react-dom'

import { durationMs, formatWeekday } from '../dates'
import { LOCAL_ZONE, type Settings } from '../settings'
import { visibleColumns, type PanViewName } from '../views'
import { layOutDay, SLOT_MINUTES, STEP_MINUTES } from './day-layout'
import { columnOf, dateOf, DAY_MINUTES, dayAt, dayOf, dayText, isWeekendDay, weekOf } from './days'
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
/** The height of the row of day names, with the lines under it and under the all-day row. */
const NAMES_ROW = 46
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
  /** The day a view opens on: a week view shows a whole week, from the week start in Settings. */
  const firstDay = (date: Date): number => (view === 'timeGridWeek' ? weekOf(dayOf(date), weekStart) : dayOf(date))

  const scroller = useRef<HTMLDivElement>(null)
  const corner = useRef<HTMLDivElement>(null)
  const head = useRef<HTMLDivElement>(null)
  const dayRow = useRef<HTMLDivElement>(null)

  const [around, setAround] = useState(() => firstDay(opens))
  const start = columnOf(around, weekends) - REACH
  /** The column at the left edge. */
  const [first, setFirst] = useState(() => columnOf(firstDay(opens), weekends))
  // Where the grid is. The scroll position and the sizes are the browser's; these say what they mean.
  const [at] = useState(() => ({
    day: firstDay(opens),
    /** How far, in pixels, a pan has moved past that day's left edge. */
    offset: 0,
    left: -1,
    column: 0,
    axis: 0,
    slot: slotHeight,
    /** Whether the hours have been scrolled to the one the grid opens at. */
    opened: false,
    panning: false,
    reported: '',
  }))

  // The days around the ones in view are drawn a moment later, when that does not hold up a step.
  const near = useDeferredValue(first)
  const ahead = Math.max(visible, LEAST_AHEAD)
  const isFar = Math.abs(first - near) > ahead
  const from = isFar ? first : Math.min(near - ahead, first)
  const to = isFar ? first + visible + 1 : Math.max(near + visible + ahead, first + visible + 1)
  const columns = Array.from({ length: to - from }, (_column, i) => from + i)

  const [groupByDay] = useState(() => createGroups(({ firstDay: day, endDay }) => ({ from: day, to: endDay })))
  const timedOn = useMemo(() => groupByDay(items.filter((item) => !item.allDay).toSorted(inOrder)), [groupByDay, items])
  const allDay = useMemo(() => {
    const bars = items
      .filter(isAllDay)
      .toSorted(inOrder)
      .map((item): Bar<DrawnEvent> => {
        const range = { from: columnOf(item.firstDay, weekends), to: columnOf(item.endDay, weekends) }
        return { item, ...range, height: BAR }
      })
      .filter((bar) => bar.to > bar.from)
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
    dayRow.current?.style.setProperty('--mc-all-day-height', `${height}px`)
    scroller.current?.style.setProperty('--head', `${NAMES_ROW + height}px`)
  }

  /** Reads the sizes, and puts the day at the left edge there again. */
  const place = (always = false): void => {
    const el = scroller.current
    if (!el || !corner.current || el.clientWidth === 0) return
    at.axis = corner.current.getBoundingClientRect().width
    at.column = partOf(el.clientWidth - at.axis, visible)
    el.style.setProperty('--col', `${at.column}px`)
    el.style.setProperty('--axis', `${at.axis}px`)
    // WebKit can draw the grid before its styles are there, and until then nothing scrolls.
    if (!at.opened) {
      el.scrollTop = (OPENS_AT_MINUTES / SLOT_MINUTES) * at.slot
      at.opened = el.scrollTop > 0
    }
    const column = columnOf(at.day, weekends)
    const index = column - start
    setFirst(column)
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
    for (const lane of lanes()) for (const running of lane.getAnimations()) running.cancel()
  }

  /**
   * The days travel in the direction of time. The new days are in place already, with the days before
   * drawn beside them: the grid starts that far to the side and moves home. With animations off the
   * time for a move is zero, and the days are replaced in place.
   */
  const slide = (distance: number): void => {
    if (!scroller.current) return
    const tokens = getComputedStyle(scroller.current)
    const duration = durationMs(tokens.getPropertyValue('--mc-d-move')) * Number(tokens.getPropertyValue('--mc-k'))
    if (!(duration > 0)) return
    const easing = tokens.getPropertyValue('--mc-e-move').trim()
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
      place(true)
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
    place()
  }, [view, opens, visible, weekends, around])
  useLayoutEffect(fitAllDay, [allDay, first, visible])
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
    setFirst(column)
    tell(column, false)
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
    >
      <div className="nt-canvas" role="presentation">
        <SnapPoints count={2 * REACH + visible} />
        <div className="nt-head" role="rowgroup" ref={head}>
          <div className="nt-row nt-day-header-row" role="row">
            <div className="nt-axis nt-corner" role="columnheader" aria-label="Time zones" ref={corner}>
              <ZoneNames zoneColumns={zoneColumns} day={zoneDay} handlers={handlers} narrow={narrow} />
            </div>
            <div className="nt-days" role="presentation">
              {columns.map((column) => (
                <DayHead key={column} {...cell(column)} />
              ))}
            </div>
          </div>
          <div className="nt-row nt-day-row" role="row" aria-label="All day" ref={dayRow}>
            <div className="nt-axis nt-all-day-header" role="rowheader">
              <AllDayToggle collapsed={allDayCollapsed} handlers={handlers} />
            </div>
            <div className="nt-days" role="presentation">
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
            <div className="nt-days" role="presentation">
              {columns.map((column) => {
                const props = cell(column)
                const { day } = props
                const isDrawn =
                  draft !== null && !draft.when.allDay && day >= draft.when.firstDay && day < draft.when.endDay
                return (
                  <DayColumn
                    key={column}
                    {...props}
                    items={timedOn(day)}
                    draft={isDrawn ? draft : null}
                    originKey={
                      timedOn(day).some((item) => item.key === draft?.item?.key) ? draft?.item?.key : undefined
                    }
                    // An event can still go on from yesterday; on every other day all are over, or none.
                    now={day > today ? -Infinity : day < today - 1 ? Infinity : now.getTime()}
                    slotHeight={slotHeight}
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

const DayHead = memo(function DayHead({ index, day, isToday }: ColumnProps): JSX.Element {
  const date = dateOf(day)
  return (
    <div
      className="nt-column nt-day-header"
      role="columnheader"
      data-date={dayText(day)}
      aria-label={date.toLocaleDateString(undefined, { dateStyle: 'long' })}
      style={cssVars({ '--i': index })}
    >
      <div className="dh-weekday">{formatWeekday(date, 'short')}</div>
      <div className={`dh-date${isToday ? ' is-today' : ''}`} data-day-number aria-current={currentDate(isToday)}>
        {date.getDate()}
      </div>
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

function AllDayBar({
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
}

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

function More({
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
}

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
  workHours,
  use24Hour,
}: ColumnProps & {
  items: readonly DrawnEvent[]
  draft: Draft | null
  originKey: string | undefined
  now: number
  slotHeight: Settings['slotHeight']
  workHours: WorkHours | null
  use24Hour: boolean
}): JSX.Element {
  const pieces = items.map((item) => pieceOf({ item, when: item }, day))
  if (draft) pieces.push(pieceOf(draft, day))
  const placed = layOutDay(pieces, slotHeight)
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
