import { canMoveBetween, isMacSource } from '../shared/sources'
import type {
  CalendarChoice,
  CalendarEvent,
  CurrentRepeat,
  EditScope,
  EventFields,
  InviteReply,
  WorkingLocationChange,
} from '../shared/types'
import type { BlockChange } from './block-changes'
import { askEmailGuests, askScope, confirmAction, openBlockDialog, openEditor, promptText } from './Dialogs'
import { fieldsOf, movedFields, repeatChange } from './editing'
import { errorText } from './errors'
import type { Waiting } from './pending-delete'
import { readSetting, writeSetting } from './storage'

interface Deps {
  writableCalendars: () => CalendarChoice[]
  /** Fetch events again so new IDs and series changes show up. */
  reload: () => void
  toast: (message: string) => void
  closePopover: () => void
  /** Takes the event from the screen and sends its delete after a moment, unless the user takes it back. */
  deleteLater: (waiting: Waiting) => void
}

export interface EventActions {
  /** After a drag or resize. The grid already shows the new time; `revert` undoes it. */
  move: (event: CalendarEvent, fields: EventFields, revert: () => void) => Promise<void>
  edit: (event: CalendarEvent) => Promise<void>
  remove: (event: CalendarEvent) => Promise<void>
  /** Calendars an event can be blocked on: every writable one except its own. */
  blockTargets: (event: CalendarEvent) => CalendarChoice[]
  /** Opens the block dialog, then adds, changes and removes the event's blocks as it says. */
  block: (event: CalendarEvent) => Promise<void>
  removeBlock: (event: CalendarEvent) => Promise<void>
  create: (start: Date, end: Date, allDay: boolean) => Promise<void>
  /** A copy on the same calendar, created at once. */
  duplicate: (event: CalendarEvent) => Promise<void>
  moveTargets: (event: CalendarEvent) => CalendarChoice[]
  moveTo: (event: CalendarEvent, targetSourceId: string) => Promise<void>
  /** Changes one day's working location, such as Home to an office; null removes it for that day. */
  setWorkingLocation: (event: CalendarEvent, change: WorkingLocationChange | null) => Promise<void>
  /**
   * Answers an invitation; for a recurring event, after asking whether for this one or all of them. With
   * `askNote`, asks for a note to the organizer too. Cancelling either sends nothing.
   */
  respond: (event: CalendarEvent, reply: InviteReply, askNote?: boolean) => Promise<void>
  /** The calendar new events go to first. */
  defaultCalendar: () => string | null
  setDefaultCalendar: (sourceId: string) => void
}

const DEFAULT_CALENDAR_KEY = 'default-calendar'

async function scopeFor(event: CalendarEvent, kind: 'change' | 'delete'): Promise<EditScope | null> {
  return event.recurring ? askScope(kind) : 'this'
}

/** Recurring events ask "this or all"; single events ask for a plain confirmation. */
async function deleteScope(event: CalendarEvent): Promise<EditScope | null> {
  if (event.recurring) return askScope('delete')
  return (await confirmAction(`Delete “${event.title}”?`, 'Delete')) ? 'this' : null
}

const hasGuests = (fields?: EventFields): boolean => (fields?.guests?.length ?? 0) > 0

/**
 * The fields with the user's answer to "email the guests?", asked when the event has guests before or
 * after the change. Null when the user cancels. macOS sends its own invitations for the calendars on this Mac.
 */
async function withGuestEmail(
  sourceId: string,
  fields: EventFields,
  previous?: EventFields,
): Promise<EventFields | null> {
  if (isMacSource(sourceId) || !(hasGuests(fields) || hasGuests(previous))) return fields
  const send = await askEmailGuests(previous ? 'change' : 'invite')
  if (send === null) return null
  return send ? fields : { ...fields, notifyGuests: false }
}

async function update(event: CalendarEvent, fields: EventFields, scope: EditScope): Promise<string[]> {
  return window.calendar.updateEvent({
    sourceId: event.sourceId,
    id: event.id,
    previous: fieldsOf(event),
    fields,
    scope,
  })
}

function failedTo(change: BlockChange): string {
  if (change.from === null) return 'Could not block on'
  if (change.to === null) return 'Could not remove the block on'
  return 'Could not change the block on'
}

/**
 * Makes one calendar's change and says what failed, naming the calendar. A new mode is a new block:
 * it is made before the old one goes, so the time stays blocked if it fails.
 */
async function changeBlock(event: CalendarEvent, change: BlockChange, calendars: CalendarChoice[]): Promise<string[]> {
  const old = event.blocks?.find((block) => block.sourceId === change.sourceId)
  try {
    if (change.to !== null)
      await window.calendar.blockEvent(
        { sourceId: event.sourceId, id: event.id },
        fieldsOf(event),
        change.sourceId,
        change.to,
      )
    if (old) await window.calendar.removeBlock({ sourceId: old.sourceId, id: old.id }, event.start)
    return []
  } catch (error) {
    const label = calendars.find((choice) => choice.sourceId === change.sourceId)?.label ?? change.sourceId
    const [name] = label.split(' · ')
    return [`${failedTo(change)} ${name}: ${errorText(error)}`]
  }
}

export function createEventActions(deps: Deps): EventActions {
  async function run(task: () => Promise<unknown>, onFail?: () => void): Promise<void> {
    try {
      const result = await task()
      // Updates and deletes return warnings about blocks that could not follow.
      if (Array.isArray(result) && result.length > 0) deps.toast(result.join('\n'))
      deps.reload()
    } catch (error) {
      onFail?.()
      deps.toast(errorText(error))
    }
  }

  /** The event's own calendar plus those it can move to. Recurring events and blocks stay where they are. */
  function moveDestinations(event: CalendarEvent): CalendarChoice[] {
    if (event.recurring || event.blockOf) return []
    return deps
      .writableCalendars()
      .filter((choice) => choice.sourceId === event.sourceId || canMoveBetween(event.sourceId, choice.sourceId))
  }

  function blockTargets(event: CalendarEvent): CalendarChoice[] {
    return deps.writableCalendars().filter((choice) => choice.sourceId !== event.sourceId)
  }

  return {
    async move(event, fields, revert) {
      const scope = await scopeFor(event, 'change')
      const asked = scope && (await withGuestEmail(event.sourceId, fields, fieldsOf(event)))
      if (scope === null || asked === null) {
        revert()
        return
      }
      await run(async () => update(event, asked, scope), revert)
    },

    async edit(event) {
      deps.closePopover()
      const destinations = moveDestinations(event)
      // The rule lives on the series, not on the occurrence MyCal holds. Unread, it is left as it is.
      const repeat: CurrentRepeat = event.recurring
        ? await window.calendar.repeatOf({ sourceId: event.sourceId, id: event.id }, event.start).catch(() => 'other')
        : null
      const result = await openEditor({
        title: 'Edit event',
        fields: fieldsOf(event),
        sourceId: event.sourceId,
        repeat,
        ...(destinations.length > 1 ? { calendars: destinations } : {}),
      })
      if (result === null) return
      const change = repeatChange(result.fields, repeat)
      // A new rule is a change to the whole series, so there is nothing to ask.
      const scope = change.series ? 'all' : await scopeFor(event, 'change')
      const asked = scope && (await withGuestEmail(event.sourceId, change.fields, fieldsOf(event)))
      if (scope === null || asked === null) return
      await run(async () => {
        const warnings = await update(event, asked, scope)
        if (result.sourceId !== event.sourceId) {
          // After the update the event starts at the new time; EventKit finds the occurrence by it.
          await window.calendar.moveEvent(
            { sourceId: event.sourceId, id: event.id },
            result.fields.start,
            result.sourceId,
          )
        }
        return warnings
      })
    },

    async remove(event) {
      deps.closePopover()
      const scope = await deleteScope(event)
      if (scope === null) return
      // Only the organizer emails the guests; deleting an invitation takes it off the user's calendar only.
      const tell =
        event.editable && !isMacSource(event.sourceId) && hasGuests(fieldsOf(event))
          ? await askEmailGuests('delete')
          : false
      if (tell === null) return
      deps.deleteLater({
        event,
        scope,
        send: async () =>
          run(async () => window.calendar.deleteEvent(event.sourceId, event.id, event.start, scope, tell)),
      })
    },

    blockTargets,

    moveTargets: (event) => moveDestinations(event).filter((choice) => choice.sourceId !== event.sourceId),

    async moveTo(event, targetSourceId) {
      deps.closePopover()
      await run(async () =>
        window.calendar.moveEvent({ sourceId: event.sourceId, id: event.id }, event.start, targetSourceId),
      )
    },

    async setWorkingLocation(event, change) {
      await run(async () => window.calendar.setWorkingLocation({ sourceId: event.sourceId, id: event.id }, change))
    },

    async respond(event, reply, askNote = false) {
      const scope = event.recurring ? await askScope('reply') : 'this'
      if (scope === null) return
      const note = askNote ? await promptText('Reply with a note', 'Note to the organizer', '', true) : undefined
      if (note === null) return
      deps.closePopover()
      await run(async () => window.calendar.respond({ sourceId: event.sourceId, id: event.id }, reply, scope, note))
    },

    async duplicate(event) {
      deps.closePopover()
      const copy = await withGuestEmail(event.sourceId, fieldsOf(event))
      if (copy === null) return
      await run(async () => window.calendar.createEvent(event.sourceId, copy))
    },

    defaultCalendar: () => readSetting(DEFAULT_CALENDAR_KEY),
    setDefaultCalendar: (sourceId) => {
      writeSetting(DEFAULT_CALENDAR_KEY, sourceId)
    },

    async block(event) {
      deps.closePopover()
      const calendars = blockTargets(event)
      const blocked = new Map((event.blocks ?? []).map((block) => [block.sourceId, block.mode]))
      const changes = await openBlockDialog(event.title, calendars, blocked)
      if (changes === null) return
      // Each calendar on its own: one that fails does not stop the others.
      await run(async () =>
        (await Promise.all(changes.map(async (change) => changeBlock(event, change, calendars)))).flat(),
      )
    },

    async removeBlock(event) {
      deps.closePopover()
      await run(async () => window.calendar.removeBlock({ sourceId: event.sourceId, id: event.id }, event.start))
    },

    async create(start, end, allDay) {
      const calendars = deps.writableCalendars()
      const [first] = calendars
      if (!first) {
        deps.toast('Connect a calendar you can write to first.')
        return
      }
      const preferred = readSetting(DEFAULT_CALENDAR_KEY)
      const sourceId = calendars.find((choice) => choice.sourceId === preferred)?.sourceId ?? first.sourceId
      const blank: EventFields = { title: '', start: '', end: '', allDay, busy: true }

      const result = await openEditor({
        title: 'New event',
        fields: movedFields(blank, start, end, allDay),
        calendars,
        sourceId,
        creating: true,
      })
      if (result === null) return
      writeSetting(DEFAULT_CALENDAR_KEY, result.sourceId)
      const asked = await withGuestEmail(result.sourceId, repeatChange(result.fields, null).fields)
      if (asked === null) return
      await run(async () => window.calendar.createEvent(result.sourceId, asked))
    },
  }
}
