import { useAtomValue } from '@effect/atom-react'
import type { Effect } from 'effect'
import { memo, type JSX } from 'react'

import { formatHour, formatTime, timeZoneLabel } from '../dates'
import { clock, run } from '../dom-effects'
import { Icon, ICONS } from '../icons'
import { LOCAL_ZONE, MAX_ZONE_COLUMNS, zoneOf, type Settings, type ZoneColumn } from '../settings'
import { dayOf, timeAt } from './days'
import { minutesOf } from './drawn'

const ZONE_DRAG_TYPE = 'application/x-mycal-zone'
const HOURS = Array.from({ length: 24 }, (_hour, hour) => hour)

/** What the time grid's own controls do; the app supplies these. */
export interface ViewHandlers {
  toggleAllDay: () => void
  addZone: (anchor: DOMRect) => Effect.Effect<void>
  /** Rename or remove a zone column. */
  zoneMenu: (index: number) => Effect.Effect<void>
  moveZone: (from: number, to: number) => void
}

/** The present time, for what the grids draw of it. */
export const minuteClock = clock(30_000)

/** The zone columns on screen, each with its place in Settings. A narrow window shows only this Mac's hours. */
function shownZones(zoneColumns: readonly ZoneColumn[], narrow: boolean): { column: ZoneColumn; index: number }[] {
  return zoneColumns
    .map((column, index) => ({ column, index }))
    .filter(({ column }) => !narrow || column.zone === LOCAL_ZONE)
}

/**
 * The corner above the hour labels: each zone column's name above its labels, then a + to add a zone.
 * Names can be dragged onto each other to reorder the columns, and clicked to rename or remove them.
 */
export function ZoneNames({
  zoneColumns,
  handlers,
  narrow,
}: {
  zoneColumns: readonly ZoneColumn[]
  /** None in a preview, which has no controls. */
  handlers: ViewHandlers | null
  narrow: boolean
}): JSX.Element {
  const now = new Date()
  const zones = shownZones(zoneColumns, narrow)
  const nameOf = (column: ZoneColumn): string => column.label || timeZoneLabel(zoneOf(column), now)
  if (!handlers) return <span className="nt-zone-names">{zones.map(({ column }) => nameOf(column)).join(' ')}</span>
  return (
    <div className="nt-zone-names">
      {/* First, at the left edge, so the names stay right-aligned over their columns like the hour labels. */}
      {!narrow && zoneColumns.length < MAX_ZONE_COLUMNS && (
        <button
          type="button"
          className="nt-zone-add"
          aria-label="Add time zone"
          onClick={(e) => {
            run(handlers.addZone(e.currentTarget.getBoundingClientRect()))
          }}
        >
          +
        </button>
      )}
      {zones.map(({ column, index: i }) => (
        <button
          type="button"
          className="nt-zone-name"
          key={column.zone}
          draggable
          title={`${zoneOf(column).replaceAll('_', ' ')}. Drag to reorder, click to rename or remove.`}
          onClick={() => {
            run(handlers.zoneMenu(i))
          }}
          onDragStart={(e) => {
            e.dataTransfer.setData(ZONE_DRAG_TYPE, String(i))
          }}
          onDragOver={(e) => {
            e.preventDefault()
          }}
          onDrop={(e) => {
            e.preventDefault()
            const from = Number(e.dataTransfer.getData(ZONE_DRAG_TYPE))
            if (Number.isInteger(from) && from !== i) handlers.moveZone(from, i)
          }}
        >
          {nameOf(column)}
        </button>
      ))}
    </div>
  )
}

/** The chevron that collapses the all-day row. */
export function AllDayToggle({
  collapsed,
  handlers,
}: {
  collapsed: boolean
  handlers: ViewHandlers | null
}): JSX.Element {
  if (!handlers) return <span>All day</span>
  return (
    <button
      type="button"
      className={`nt-all-day-toggle${collapsed ? ' is-collapsed' : ''}`}
      aria-label={collapsed ? 'Expand all-day events' : 'Collapse all-day events'}
      aria-expanded={!collapsed}
      onClick={handlers.toggleAllDay}
    >
      <Icon path={ICONS.chevron} />
    </button>
  )
}

/** The hour labels: one column for each zone, in the order of the names in the corner. */
export const HourLabels = memo(function HourLabels({
  zoneColumns,
  narrow,
  use24Hour,
}: Pick<Settings, 'zoneColumns' | 'use24Hour'> & { narrow: boolean }): JSX.Element {
  const today = dayOf(new Date())
  const zones = shownZones(zoneColumns, narrow)
  return (
    <>
      {HOURS.map((hour) => (
        <div className="nt-slot-label" key={hour}>
          {zones.map(({ column }) => (
            <div className={`nt-zone-time${column.zone === LOCAL_ZONE ? '' : ' is-other-zone'}`} key={column.zone}>
              {formatHour(timeAt(today, hour * 60), use24Hour, undefined, zoneOf(column))}
            </div>
          ))}
        </div>
      ))}
    </>
  )
})

const topOf = (now: Date): { '--minutes': number } => ({ '--minutes': minutesOf(now) })

/** The line of the present time, across every day. */
export function NowLine(): JSX.Element {
  return <div className="nt-now-line" style={topOf(useAtomValue(minuteClock)) as React.CSSProperties} />
}

/** The exact time, among the hour labels at the line's height. */
export function NowLabel({ use24Hour }: { use24Hour: boolean }): JSX.Element {
  const now = useAtomValue(minuteClock)
  return (
    <div className="nt-now-head" style={topOf(now) as React.CSSProperties}>
      <span className="nt-now-time">{formatTime(now, use24Hour)}</span>
    </div>
  )
}
