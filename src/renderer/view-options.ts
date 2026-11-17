import type { CalendarOptions } from 'fullcalendar'

import { formatHour, timeZoneLabel } from './dates'
import { ICONS, svgIcon } from './icons'
import { zoneOf, type Settings } from './settings'

export const element = (className: string, text: string): HTMLElement => {
  const el = document.createElement('div')
  el.className = className
  el.textContent = text
  return el
}

const WEEKDAYS = [1, 2, 3, 4, 5]

/**
 * The FullCalendar options that come from Settings. The label functions are new on every call, which
 * makes FullCalendar draw the labels again after a change.
 */
export function settingsOptions(settings: Settings, onToggleAllDay: () => void): CalendarOptions {
  const { use24Hour, zoneColumns } = settings
  const zones = zoneColumns.map((column) => zoneOf(column))
  return {
    slotMinHeight: settings.slotHeight,
    firstDay: settings.weekStart,
    weekends: settings.showWeekends,
    weekNumbers: settings.showWeekNumbers,
    views: {
      // dayMaxEvents would win over dayMaxEventRows, so the all-day row turns it off.
      timeGrid: {
        dayHeaderAlign: 'center',
        dayMaxEvents: false,
        dayMaxEventRows: settings.allDayCollapsed ? 1 : false,
      },
      dayGrid: { dayHeaderAlign: 'center' },
    },
    businessHours: settings.shadeWorkingHours
      ? { daysOfWeek: WEEKDAYS, startTime: settings.workStart, endTime: settings.workEnd }
      : false,

    // Each zone column gets its own hour labels, in the order set in Settings.
    slotHeaderContent: ({ date, isMinor }) => {
      if (isMinor) return ''
      return { domNodes: zones.map((zone) => element('nt-zone-time', formatHour(date, use24Hour, undefined, zone))) }
    },

    // The all-day row's header holds the collapse chevron and, with several zones, their names above the columns.
    allDayHeaderContent: () => {
      const toggle = document.createElement('button')
      toggle.type = 'button'
      toggle.className = `nt-all-day-toggle${settings.allDayCollapsed ? ' is-collapsed' : ''}`
      toggle.setAttribute(
        'aria-label',
        settings.allDayCollapsed ? 'Show all all-day events' : 'Collapse all-day events',
      )
      toggle.setAttribute('aria-expanded', String(!settings.allDayCollapsed))
      toggle.append(svgIcon(ICONS.chevron))
      toggle.addEventListener('click', onToggleAllDay)
      if (zoneColumns.length < 2) return { domNodes: [toggle] }
      const now = new Date()
      const names = document.createElement('div')
      names.className = 'nt-zone-names'
      names.append(
        ...zoneColumns.map((column, i) => element('nt-zone-name', column.label || timeZoneLabel(zones[i] ?? '', now))),
      )
      return { domNodes: [toggle, names] }
    },
  }
}
