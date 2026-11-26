import { Effect } from 'effect'

import { meetingLink } from '../shared/meeting'
import { isFeedSource } from '../shared/sources'
import type { CalendarChoice, CalendarEvent, InviteReply } from '../shared/types'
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
  /** Asks for a new name for a calendar from a link. */
  rename: (sourceId: string) => void
  isMuted: (sourceId: string) => boolean
  toggleMuted: (sourceId: string) => void
  isInMenuBar: (sourceId: string) => boolean
  toggleInMenuBar: (sourceId: string) => void
  /** The key that deletes the open event, as macOS writes it. */
  deleteKey: () => string
}

export function createContextMenus(deps: Deps): {
  forEvent: (event: CalendarEvent) => Effect.Effect<void>
  forCalendar: (sourceId: string, anchor: DOMRect) => Effect.Effect<void>
  forEmptyTime: (start: Date, allDay: boolean) => Effect.Effect<void>
  forWorkingLocation: (event: CalendarEvent) => Effect.Effect<void>
} {
  return {
    forEvent: (event) =>
      Effect.gen(function* () {
        const { actions } = deps
        const canDuplicate = deps.writableCalendars().some((c) => c.sourceId === event.sourceId)
        const items = eventMenu(event, {
          moveTargets: actions.moveTargets(event),
          blockTargets: actions.blockTargets(event),
          canDuplicate,
          deleteKey: deps.deleteKey(),
        })
        const choice = yield* showMenu(items)
        const link = meetingLink(event)
        if (choice === 'join' && link) window.open(link.url)
        else if (choice === 'edit') yield* actions.edit(event)
        else if (choice === 'duplicate') yield* actions.duplicate(event)
        else if (choice?.startsWith('move:') === true) yield* actions.moveTo(event, choice.slice('move:'.length))
        else if (choice === 'block') yield* actions.block(event)
        else if (choice === 'remove-block') yield* actions.removeBlock(event)
        else if (choice?.startsWith('reply:') === true)
          yield* actions.respond(event, choice.slice('reply:'.length) as InviteReply)
        else if (choice === 'delete') yield* actions.remove(event)
      }),

    forWorkingLocation: (event) =>
      Effect.gen(function* () {
        const current = event.workingLocation ?? 'other'
        const choice = yield* showMenu(workingLocationMenu(current))
        if (choice === 'home') yield* deps.actions.setWorkingLocation(event, { kind: 'home' })
        if (choice === 'remove') yield* deps.actions.setWorkingLocation(event, null)
        if (choice !== 'office' && choice !== 'other') return
        const kind = choice
        const label = yield* promptText(
          kind === 'office' ? 'Which office?' : 'Where are you working?',
          'Location name',
          current === kind ? event.title : '',
        )
        if (label !== null) yield* deps.actions.setWorkingLocation(event, { kind, label })
      }),

    forEmptyTime: (start, allDay) =>
      Effect.gen(function* () {
        if ((yield* showMenu(emptyTimeMenu())) !== 'new') return
        const end = allDay
          ? new Date(start.getFullYear(), start.getMonth(), start.getDate() + 1)
          : new Date(start.getTime() + 60 * 60 * 1000)
        yield* deps.actions.create(start, end, allDay)
      }),

    forCalendar: (sourceId, anchor) =>
      Effect.gen(function* () {
        const items = calendarMenu({
          visible: deps.isVisible(sourceId),
          writable: deps.writableCalendars().some((c) => c.sourceId === sourceId),
          isDefault: deps.actions.defaultCalendar() === sourceId,
          muted: deps.isMuted(sourceId),
          inMenuBar: deps.isInMenuBar(sourceId),
          canRename: isFeedSource(sourceId),
        })
        const choice = yield* showMenu(items)
        if (choice === 'only') deps.showOnly(sourceId)
        else if (choice === 'toggle') deps.toggleVisible(sourceId)
        else if (choice === 'rename') deps.rename(sourceId)
        else if (choice === 'color') deps.changeColor(sourceId, anchor)
        else if (choice === 'mute') deps.toggleMuted(sourceId)
        else if (choice === 'menu-bar') deps.toggleInMenuBar(sourceId)
        else if (choice === 'default') deps.actions.setDefaultCalendar(sourceId)
      }),
  }
}
