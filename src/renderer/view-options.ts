import type { CalendarOptions } from 'fullcalendar'

import { formatHour, timeZoneLabel } from './dates'
import { ICONS, svgIcon } from './icons'
import { MAX_ZONE_COLUMNS, zoneOf, type Settings } from './settings'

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
/** What the time grid's own controls do; main.ts supplies these. */
export interface ViewHandlers {
  toggleAllDay: () => void
  addZone: (anchor: DOMRect) => Promise<void>
  /** Rename or remove a zone column. */
  zoneMenu: (index: number) => Promise<void>
  moveZone: (from: number, to: number) => void
}

/**
 * The corner above the hour labels: each zone column's name above its labels, then a + to add a zone.
 * Names can be dragged onto each other to reorder the columns, and clicked to rename or remove them.
 */
function zoneHeader(settings: Settings, handlers: ViewHandlers): HTMLElement {
  const now = new Date()
  const box = document.createElement('div')
  box.className = 'nt-zone-names'
  box.append(
    ...settings.zoneColumns.map((column, i) => {
      const zone = zoneOf(column)
      const name = document.createElement('button')
      name.type = 'button'
      name.className = 'nt-zone-name'
      name.draggable = true
      name.title = `${zone.replaceAll('_', ' ')}. Drag to reorder, click to rename or remove.`
      name.textContent = column.label || timeZoneLabel(zone, now)
      name.addEventListener('click', () => {
        void handlers.zoneMenu(i)
      })
      name.addEventListener('dragstart', (e) => {
        e.dataTransfer?.setData('application/x-mycal-zone', String(i))
      })
      name.addEventListener('dragover', (e) => {
        e.preventDefault()
      })
      name.addEventListener('drop', (e) => {
        e.preventDefault()
        const from = Number(e.dataTransfer?.getData('application/x-mycal-zone'))
        if (Number.isInteger(from) && from !== i) handlers.moveZone(from, i)
      })
      return name
    }),
  )
  if (settings.zoneColumns.length < MAX_ZONE_COLUMNS) {
    const add = document.createElement('button')
    add.type = 'button'
    add.className = 'nt-zone-add'
    add.textContent = '+'
    add.setAttribute('aria-label', 'Add time zone')
    add.addEventListener('click', () => {
      void handlers.addZone(add.getBoundingClientRect())
    })
    // First, at the left edge, so the names stay right-aligned over their columns like the hour labels.
    box.prepend(add)
  }
  return box
}

/**
 * The FullCalendar options that come from Settings. The content functions are new on every call, which
 * makes FullCalendar draw those parts again after a change.
 */
export function settingsOptions(settings: Settings, handlers: ViewHandlers): CalendarOptions {
  const { use24Hour, zoneColumns } = settings
  const zones = zoneColumns.map((column) => zoneOf(column))
  return {
    slotMinHeight: settings.slotHeight,
    firstDay: settings.weekStart,
    weekends: settings.showWeekends,
    views: {
      // The time grid's week number corner holds the time zone names; the week goes in the title instead.
      // dayMaxEvents would win over dayMaxEventRows, so the all-day row turns it off.
      timeGrid: {
        dayHeaderAlign: 'center',
        weekNumbers: true,
        dayMaxEvents: false,
        dayMaxEventRows: settings.allDayCollapsed ? 1 : false,
      },
      dayGrid: { dayHeaderAlign: 'center', weekNumbers: settings.showWeekNumbers },
    },
    businessHours: settings.shadeWorkingHours
      ? { daysOfWeek: WEEKDAYS, startTime: settings.workStart, endTime: settings.workEnd }
      : false,

    weekNumberHeaderContent: () => ({ domNodes: [zoneHeader(settings, handlers)] }),
    // FullCalendar hides the corner from screen readers, since it normally holds only a week number;
    // the zone names and + are controls, so they must stay reachable.
    weekNumberHeaderDidMount: ({ el }) => {
      for (const hidden of el.querySelectorAll('[aria-hidden="true"]')) hidden.removeAttribute('aria-hidden')
    },

    // Each zone column gets its own hour labels, in the order shown in the corner.
    slotHeaderContent: ({ date, isMinor }) => {
      if (isMinor) return ''
      return { domNodes: zones.map((zone) => element('nt-zone-time', formatHour(date, use24Hour, undefined, zone))) }
    },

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
      toggle.addEventListener('click', handlers.toggleAllDay)
      return { domNodes: [toggle] }
    },
  }
}
