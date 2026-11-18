import { meetingLink } from '../shared/meeting'
import { isMacSource } from '../shared/sources'
import type { CalendarChoice, CalendarEvent } from '../shared/types'
import { promptText } from './Dialogs'
import type { EventActions } from './event-actions'
import { showMenu } from './Menu'
import { calendarMenu, emptyTimeMenu, eventMenu, workingLocationMenu } from './menu-items'

interface Deps {
  actions: EventActions
  writableCalendars: () => CalendarChoice[]
  isVisible: (sourceId: string) => boolean
  toggleVisible: (sourceId: string) => void
  showOnly: (sourceId: string) => void
  changeColor: (sourceId: string, anchor: DOMRect) => void
  isMuted: (sourceId: string) => boolean
  toggleMuted: (sourceId: string) => void
}

/** Shows the right-click menus as native macOS menus and runs the chosen item. */
export function createContextMenus(deps: Deps): {
  forEvent: (event: CalendarEvent) => Promise<void>
  forCalendar: (sourceId: string, anchor: DOMRect) => Promise<void>
  forEmptyTime: (start: Date, allDay: boolean) => Promise<void>
  forWorkingLocation: (event: CalendarEvent) => Promise<void>
} {
  return {
    async forEvent(event) {
      const { actions } = deps
      const canDuplicate = deps.writableCalendars().some((c) => c.sourceId === event.sourceId)
      const items = eventMenu(event, {
        moveTargets: actions.moveTargets(event),
        blockTargets: actions.blockTargets(event),
        canDuplicate,
      })
      const choice = await showMenu(items)
      const link = meetingLink(event)
      if (choice === 'join' && link) window.open(link.url)
      else if (choice === 'edit') await actions.edit(event)
      else if (choice === 'duplicate') await actions.duplicate(event)
      else if (choice?.startsWith('move:') === true) await actions.moveTo(event, choice.slice('move:'.length))
      else if (choice === 'block') await actions.block(event)
      else if (choice === 'remove-block') await actions.removeBlock(event)
      else if (choice === 'copy-link' && event.url !== undefined) await window.calendar.copyText(event.url)
      else if (choice === 'delete') await actions.remove(event)
    },

    async forWorkingLocation(event) {
      const current = event.workingLocation ?? 'other'
      const choice = await showMenu(workingLocationMenu(current))
      if (choice === 'home') await deps.actions.setWorkingLocation(event, { kind: 'home' })
      if (choice === 'remove') await deps.actions.setWorkingLocation(event, null)
      if (choice !== 'office' && choice !== 'other') return
      const kind = choice
      const label = await promptText(
        kind === 'office' ? 'Which office?' : 'Where are you working?',
        'Location name',
        current === kind ? event.title : '',
      )
      if (label !== null) await deps.actions.setWorkingLocation(event, { kind, label })
    },

    async forEmptyTime(start, allDay) {
      if ((await showMenu(emptyTimeMenu())) !== 'new') return
      const end = allDay
        ? new Date(start.getFullYear(), start.getMonth(), start.getDate() + 1)
        : new Date(start.getTime() + 60 * 60 * 1000)
      await deps.actions.create(start, end, allDay)
    },

    async forCalendar(sourceId, anchor) {
      const items = calendarMenu({
        visible: deps.isVisible(sourceId),
        writable: deps.writableCalendars().some((c) => c.sourceId === sourceId),
        isDefault: deps.actions.defaultCalendar() === sourceId,
        // macOS shows the alerts of the calendars on this Mac itself.
        ...(isMacSource(sourceId) ? {} : { muted: deps.isMuted(sourceId) }),
      })
      const choice = await showMenu(items)
      if (choice === 'only') deps.showOnly(sourceId)
      else if (choice === 'toggle') deps.toggleVisible(sourceId)
      else if (choice === 'color') deps.changeColor(sourceId, anchor)
      else if (choice === 'mute') deps.toggleMuted(sourceId)
      else if (choice === 'default') deps.actions.setDefaultCalendar(sourceId)
    },
  }
}
