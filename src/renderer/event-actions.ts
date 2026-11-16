import type { CalendarEvent, EditScope, EventFields } from '../shared/types'
import { askScope, confirmDelete, openBlockDialog, openEditor, type CalendarChoice } from './dialogs'
import { canEditDescription, fieldsOf, movedFields } from './editing'

interface Deps {
  writableCalendars(): CalendarChoice[]
  /** Fetch events again so new IDs and series changes show up. */
  reload(): void
  toast(message: string): void
  closePopover(): void
}

const DEFAULT_CALENDAR_KEY = 'default-calendar'

/** Electron wraps errors from the main process; people only need the original message. */
const errorText = (err: unknown): string =>
  String((err as Error)?.message ?? err).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

const scopeFor = async (event: CalendarEvent, kind: 'change' | 'delete'): Promise<EditScope | null> =>
  event.recurring ? askScope(kind) : 'this'

export function createEventActions(deps: Deps) {
  async function run(task: () => Promise<unknown>, onFail?: () => void): Promise<void> {
    try {
      const result = await task()
      // Updates and deletes return warnings about blocks that could not follow.
      if (Array.isArray(result) && result.length > 0) deps.toast(result.join('\n'))
      deps.reload()
    } catch (err) {
      onFail?.()
      deps.toast(errorText(err))
    }
  }

  /** Calendars an event can be blocked on: every writable one except its own and those it is already on. */
  const blockTargets = (event: CalendarEvent): CalendarChoice[] => {
    const taken = new Set([event.sourceId, ...(event.blocks ?? []).map((b) => b.sourceId)])
    return deps.writableCalendars().filter((c) => !taken.has(c.sourceId))
  }

  const update = (event: CalendarEvent, fields: EventFields, scope: EditScope) =>
    window.calendar.updateEvent({ sourceId: event.sourceId, id: event.id, previous: fieldsOf(event), fields, scope })

  return {
    /** After a drag or resize. The grid already shows the new time; `revert` undoes it. */
    async move(event: CalendarEvent, fields: EventFields, revert: () => void): Promise<void> {
      const scope = await scopeFor(event, 'change')
      if (!scope) return revert()
      await run(() => update(event, fields, scope), revert)
    },

    async edit(event: CalendarEvent): Promise<void> {
      deps.closePopover()
      const result = await openEditor({
        title: 'Edit event',
        fields: fieldsOf(event),
        sourceId: event.sourceId,
        canEditDescription,
      })
      if (!result) return
      const scope = await scopeFor(event, 'change')
      if (!scope) return
      await run(() => update(event, result.fields, scope))
    },

    async remove(event: CalendarEvent): Promise<void> {
      deps.closePopover()
      const scope = event.recurring ? await askScope('delete') : (await confirmDelete(event.title)) ? 'this' : null
      if (!scope) return
      await run(() => window.calendar.deleteEvent(event.sourceId, event.id, event.start, scope))
    },

    blockTargets,

    async block(event: CalendarEvent): Promise<void> {
      deps.closePopover()
      const choice = await openBlockDialog(event.title, blockTargets(event))
      if (!choice) return
      await run(() =>
        window.calendar.blockEvent(
          { sourceId: event.sourceId, id: event.id },
          fieldsOf(event),
          choice.sourceId,
          choice.mode,
        ),
      )
    },

    async removeBlock(event: CalendarEvent): Promise<void> {
      deps.closePopover()
      await run(() => window.calendar.removeBlock({ sourceId: event.sourceId, id: event.id }, event.start))
    },

    async create(start: Date, end: Date, allDay: boolean): Promise<void> {
      const calendars = deps.writableCalendars()
      if (calendars.length === 0) {
        deps.toast('Connect a calendar you can write to first.')
        return
      }
      let preferred: string | null = null
      try {
        preferred = localStorage.getItem(DEFAULT_CALENDAR_KEY)
      } catch {
        // No remembered calendar; the first one is used.
      }
      const sourceId = calendars.find((c) => c.sourceId === preferred)?.sourceId ?? calendars[0]!.sourceId
      const blank: EventFields = { title: '', start: '', end: '', allDay, busy: true }

      const result = await openEditor({
        title: 'New event',
        fields: movedFields(blank, start, end, allDay),
        calendars,
        sourceId,
        canEditDescription,
      })
      if (!result) return
      try {
        localStorage.setItem(DEFAULT_CALENDAR_KEY, result.sourceId)
      } catch {
        // Remembering the calendar is only a convenience.
      }
      await run(() => window.calendar.createEvent(result.sourceId, result.fields))
    },
  }
}
