import type { CalendarOptions } from '@fullcalendar/react'
import type { Effect } from 'effect'
import type { JSX } from 'react'

import { formatHour, timeZoneLabel } from './dates'
import { run } from './dom-effects'
import { Icon, ICONS } from './icons'
import { LOCAL_ZONE, MAX_ZONE_COLUMNS, zoneOf, type Settings, type ZoneColumn } from './settings'

const WEEKDAYS = [1, 2, 3, 4, 5]
const ZONE_DRAG_TYPE = 'application/x-mycal-zone'

/** What the time grid's own controls do; the app supplies these. */
export interface ViewHandlers {
  toggleAllDay: () => void
  addZone: (anchor: DOMRect) => Effect.Effect<void>
  /** Rename or remove a zone column. */
  zoneMenu: (index: number) => Effect.Effect<void>
  moveZone: (from: number, to: number) => void
}

/** The zone columns on screen, each with its place in Settings. A narrow window shows only this Mac's hours. */
function shownZones(zoneColumns: readonly ZoneColumn[], narrow: boolean): { column: ZoneColumn; index: number }[] {
  return zoneColumns
    .map((column, index) => ({ column, index }))
    .filter(({ column }) => !narrow || column.zone === LOCAL_ZONE)
}

interface ZoneHeaderProps {
  settings: Settings
  handlers: ViewHandlers
  narrow: boolean
}

/**
 * The corner above the hour labels: each zone column's name above its labels, then a + to add a zone.
 * Names can be dragged onto each other to reorder the columns, and clicked to rename or remove them.
 */
function ZoneHeader({ settings, handlers, narrow }: ZoneHeaderProps): JSX.Element {
  const now = new Date()
  return (
    <div className="nt-zone-names">
      {/* First, at the left edge, so the names stay right-aligned over their columns like the hour labels. */}
      {!narrow && settings.zoneColumns.length < MAX_ZONE_COLUMNS && (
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
      {shownZones(settings.zoneColumns, narrow).map(({ column, index: i }) => {
        const zone = zoneOf(column)
        return (
          <button
            type="button"
            className="nt-zone-name"
            key={column.zone}
            draggable
            title={`${zone.replaceAll('_', ' ')}. Drag to reorder, click to rename or remove.`}
            onClick={() => {
              run(handlers.zoneMenu(i))
            }}
            onDragStart={(e) => {
              e.dataTransfer?.setData(ZONE_DRAG_TYPE, String(i))
            }}
            onDragOver={(e) => {
              e.preventDefault()
            }}
            onDrop={(e) => {
              e.preventDefault()
              const from = Number(e.dataTransfer?.getData(ZONE_DRAG_TYPE))
              if (Number.isInteger(from) && from !== i) handlers.moveZone(from, i)
            }}
          >
            {column.label || timeZoneLabel(zone, now)}
          </button>
        )
      })}
    </div>
  )
}

let cachedSettings:
  | { settings: Settings; handlers: ViewHandlers | null; narrow: boolean; options: CalendarOptions }
  | undefined

/**
 * The FullCalendar options that come from Settings. The content functions stay identical when settings,
 * handlers and narrow did not change (such as on a grid width resize), and are recreated when they do so
 * FullCalendar redraws those parts.
 */
export function settingsOptions(settings: Settings, handlers: ViewHandlers | null, narrow: boolean): CalendarOptions {
  if (
    cachedSettings &&
    cachedSettings.settings === settings &&
    cachedSettings.handlers === handlers &&
    cachedSettings.narrow === narrow
  ) {
    return cachedSettings.options
  }
  const { use24Hour, zoneColumns } = settings
  const columns = shownZones(zoneColumns, narrow).map(({ column }) => column)
  const options: CalendarOptions = {
    slotMinHeight: settings.slotHeight,
    firstDay: settings.weekStart,
    weekends: settings.showWeekends,
    views: {
      // The time grid's week number corner holds the time zone names; the week goes in the title instead.
      timeGrid: {
        dayHeaderAlign: 'center',
        weekNumbers: true,
        // Only the collapsed row counts the more link against its limit.
        dayMaxEvents: settings.allDayCollapsed ? false : 10,
        dayMaxEventRows: settings.allDayCollapsed ? 1 : false,
      },
      dayGrid: { dayHeaderAlign: 'center', weekNumbers: settings.showWeekNumbers },
    },
    businessHours: settings.shadeWorkingHours
      ? { daysOfWeek: WEEKDAYS, startTime: settings.workStart, endTime: settings.workEnd }
      : false,

    weekNumberHeaderContent: () =>
      handlers ? (
        <ZoneHeader settings={settings} handlers={handlers} narrow={narrow} />
      ) : (
        <span className="nt-zone-names">
          {columns.map((column) => column.label || timeZoneLabel(zoneOf(column), new Date())).join(' ')}
        </span>
      ),
    // FullCalendar hides the corner from screen readers, since it normally holds only a week number;
    // the zone names and + are controls, so they must stay reachable.
    weekNumberHeaderDidMount: ({ el }) => {
      for (const hidden of el.querySelectorAll('[aria-hidden="true"]')) hidden.removeAttribute('aria-hidden')
    },

    // Each zone column gets its own hour labels, in the order shown in the corner.
    slotHeaderContent: ({ date, isMinor }) => {
      if (isMinor) return ''
      // A fragment, not an array: FullCalendar reads a plain array as its own object-content format.
      return (
        <>
          {columns.map((column) => (
            <div className={`nt-zone-time${column.zone === LOCAL_ZONE ? '' : ' is-other-zone'}`} key={column.zone}>
              {formatHour(date, use24Hour, undefined, zoneOf(column))}
            </div>
          ))}
        </>
      )
    },

    allDayHeaderContent: () =>
      handlers ? (
        <button
          type="button"
          className={`nt-all-day-toggle${settings.allDayCollapsed ? ' is-collapsed' : ''}`}
          aria-label={settings.allDayCollapsed ? 'Expand all-day events' : 'Collapse all-day events'}
          aria-expanded={!settings.allDayCollapsed}
          onClick={handlers.toggleAllDay}
        >
          <Icon path={ICONS.chevron} />
        </button>
      ) : (
        <span>All day</span>
      ),
  }
  cachedSettings = { settings, handlers, narrow, options }
  return options
}
