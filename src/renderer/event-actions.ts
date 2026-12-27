import { Effect } from 'effect'

import { canMoveBetween, isICloudSource, isMacSource } from '../shared/sources'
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
import { calendar, type RequestFailed } from './calendar-api'
import { askDeleteScope, askEmailGuests, askScope, openBlockDialog, openEditor, promptText } from './Dialogs'
import { fieldsOf, movedFields, repeatChange } from './editing'
import type { Waiting } from './pending-delete'
import { readSetting, writeSetting } from './storage'
import { answer, confirmed, settled, type Cancelled } from './user-action'

interface Deps {
  use24Hour: () => boolean
  autoGoogleMeet: () => boolean
  writableCalendars: () => CalendarChoice[]
  /** Fetch events again so new IDs and series changes show up. */
  reload: () => void
  /** Runs a change with the events on screen held as they are until it ends. */
  hold: <A, E>(change: Effect.Effect<A, E>) => Effect.Effect<A, E>
  toast: (message: string) => void
  closePopover: () => void
  /** Takes the event from the screen and sends its delete after a moment, unless the user takes it back. */
  deleteLater: (waiting: Waiting) => void
}

export interface EventActions {
  /** After a drag or resize. The grid already shows the new time; it takes it back when this answers false. */
  move: (event: CalendarEvent, fields: EventFields) => Effect.Effect<boolean>
  edit: (event: CalendarEvent) => Effect.Effect<void>
  remove: (event: CalendarEvent) => Effect.Effect<void>
  /** Calendars an event can be blocked on: every writable one except its own. */
  blockTargets: (event: CalendarEvent) => CalendarChoice[]
  /** Opens the block dialog, then adds, changes and removes the event's blocks as it says. */
  block: (event: CalendarEvent) => Effect.Effect<void>
  removeBlock: (event: CalendarEvent) => Effect.Effect<void>
  create: (start: Date, end: Date, allDay: boolean) => Effect.Effect<void>
  /** A copy on the same calendar, created at once. */
  duplicate: (event: CalendarEvent) => Effect.Effect<void>
  moveTargets: (event: CalendarEvent) => CalendarChoice[]
  moveTo: (event: CalendarEvent, targetSourceId: string) => Effect.Effect<void>
  /** Changes one day's working location, such as Home to an office; null removes it for that day. */
  setWorkingLocation: (event: CalendarEvent, change: WorkingLocationChange | null) => Effect.Effect<void>
  /**
   * Answers an invitation; for a recurring event, after asking whether for this one or all of them. With
   * `askNote`, asks for a note to the organizer too. Cancelling either sends nothing.
   */
  respond: (event: CalendarEvent, reply: InviteReply, askNote?: boolean) => Effect.Effect<void>
  /** The calendar new events go to first. */
  defaultCalendar: () => string | null
  setDefaultCalendar: (sourceId: string) => void
}

const DEFAULT_CALENDAR_KEY = 'default-calendar'

const scopeFor = (event: CalendarEvent, kind: 'change' | 'reply'): Effect.Effect<EditScope, Cancelled> =>
  event.recurring ? answer(askScope(kind)) : Effect.succeed('this')

/** Recurring events ask "this or all"; single events ask for a plain confirmation. */
const deleteScope = (event: CalendarEvent): Effect.Effect<EditScope, Cancelled> =>
  event.recurring && event.deleteScope === undefined
    ? answer(askDeleteScope(event.title))
    : confirmed(
        event.deleteScope === 'all' ? `Delete the whole series “${event.title}”?` : `Delete “${event.title}”?`,
        'Delete',
      ).pipe(Effect.as(event.deleteScope ?? 'this'))

const hasGuests = (fields?: EventFields): boolean => (fields?.guests?.length ?? 0) > 0

/**
 * The fields with the user's answer to "email the guests?", asked when the event has guests before or
 * after the change. macOS sends its own invitations for the calendars on this Mac.
 */
const withGuestEmail = (
  sourceId: string,
  fields: EventFields,
  previous?: EventFields,
  meeting = false,
): Effect.Effect<EventFields, Cancelled> =>
  isMacSource(sourceId) || !(meeting || hasGuests(fields) || hasGuests(previous))
    ? Effect.succeed(fields)
    : answer(askEmailGuests(previous ? 'change' : 'invite', isICloudSource(sourceId))).pipe(
        Effect.map((send) => (isICloudSource(sourceId) || !send ? { ...fields, notifyGuests: send } : fields)),
      )

const update = (event: CalendarEvent, fields: EventFields, scope: EditScope): Effect.Effect<string[], RequestFailed> =>
  calendar.updateEvent({
    sourceId: event.sourceId,
    id: event.id,
    revision: event.revision,
    previous: fieldsOf(event),
    fields,
    scope,
  })

function failedTo(change: BlockChange): string {
  if (change.from === null) return 'Could not block on'
  if (change.to === null) return 'Could not remove the block on'
  return 'Could not change the block on'
}

/**
 * Makes one calendar's change, and answers what failed, naming the calendar. A new mode is a new block:
 * it is made before the old one goes, so the time stays blocked if it fails.
 */
const changeBlock = (event: CalendarEvent, change: BlockChange, calendars: CalendarChoice[]): Effect.Effect<string[]> =>
  Effect.gen(function* () {
    const old = event.blocks?.find((block) => block.sourceId === change.sourceId)
    const { to } = change
    if (to !== null)
      yield* calendar.blockEvent({ sourceId: event.sourceId, id: event.id }, fieldsOf(event), change.sourceId, to)
    if (old) {
      yield* calendar.removeBlock({ sourceId: old.sourceId, id: old.id }, event.start, {
        sourceId: event.sourceId,
        id: event.id,
        ...(event.uid === undefined ? {} : { uid: event.uid }),
      })
    }
    return []
  }).pipe(
    Effect.catchTag('RequestFailed', (error) => {
      const name = calendars.find((choice) => choice.sourceId === change.sourceId)?.title ?? change.sourceId
      return Effect.succeed([`${failedTo(change)} ${name}: ${error.message}`])
    }),
  )

export function createEventActions(deps: Deps): EventActions {
  const closePopover = Effect.sync(deps.closePopover)

  /** Sends a change, then shows the warnings it answers and loads the events again. */
  const send = (task: Effect.Effect<unknown, RequestFailed>): Effect.Effect<void, RequestFailed> =>
    deps.hold(task).pipe(
      Effect.flatMap((result) =>
        Effect.sync(() => {
          // Updates and deletes answer warnings about blocks that could not follow.
          if (Array.isArray(result) && result.length > 0) deps.toast(result.join('\n'))
          deps.reload()
        }),
      ),
    )

  const settle = settled(deps.toast)

  /** The event's own calendar plus those it can move to. Recurring events and blocks stay where they are. */
  function moveDestinations(event: CalendarEvent): CalendarChoice[] {
    if (event.recurring || event.blockOf || (isICloudSource(event.sourceId) && event.movable !== true)) return []
    return deps
      .writableCalendars()
      .filter(
        (choice) =>
          choice.sourceId === event.sourceId ||
          (canMoveBetween(event.sourceId, choice.sourceId) &&
            (!isICloudSource(event.sourceId) || choice.canMove === true)),
      )
  }

  function blockTargets(event: CalendarEvent): CalendarChoice[] {
    return deps.writableCalendars().filter((choice) => choice.sourceId !== event.sourceId)
  }

  return {
    move: (event, fields) =>
      Effect.gen(function* () {
        const scope = yield* scopeFor(event, 'change')
        const asked = yield* withGuestEmail(event.sourceId, fields, fieldsOf(event), event.scheduling)
        yield* send(update(event, asked, scope))
        return true
      }).pipe(Effect.catch((error) => settle(Effect.fail(error)).pipe(Effect.as(false)))),

    edit: (event) =>
      settle(
        Effect.gen(function* () {
          yield* closePopover
          const destinations = isICloudSource(event.sourceId) ? [] : moveDestinations(event)
          // The rule lives on the series, not on the occurrence MyCal holds. Unread, it is left as it is.
          const repeat: CurrentRepeat = event.recurring
            ? yield* calendar
                .repeatOf({ sourceId: event.sourceId, id: event.id }, event.start)
                .pipe(Effect.orElseSucceed((): CurrentRepeat => 'other'))
            : null
          const result = yield* answer(
            openEditor({
              title: 'Edit event',
              fields: fieldsOf(event),
              sourceId: event.sourceId,
              repeat,
              canInvite:
                event.scheduling === true && event.editable
                  ? true
                  : deps.writableCalendars().find((choice) => choice.sourceId === event.sourceId)?.canInvite,
              ...(destinations.length > 1 ? { calendars: destinations } : {}),
            }),
          )
          const change = repeatChange(result.fields, repeat)
          // A new rule is a change to the whole series, so there is nothing to ask.
          const scope = change.series ? 'all' : yield* scopeFor(event, 'change')
          const asked = yield* withGuestEmail(event.sourceId, change.fields, fieldsOf(event), event.scheduling)
          // After the update the event starts at the new time; EventKit finds the occurrence by it.
          const moved = calendar.moveEvent(
            { sourceId: event.sourceId, id: event.id },
            result.fields.start,
            result.sourceId,
          )
          yield* send(
            update(event, asked, scope).pipe(
              Effect.tap(() => (result.sourceId === event.sourceId ? Effect.void : moved)),
            ),
          )
        }),
      ),

    remove: (event) =>
      settle(
        Effect.gen(function* () {
          yield* closePopover
          const scope = yield* deleteScope(event)
          // Only the organizer emails the guests; deleting an invitation takes it off the user's calendar only.
          const tell =
            !isMacSource(event.sourceId) &&
            (event.scheduling === true ||
              ((event.editable || event.blockOrganizer === true) && hasGuests(fieldsOf(event))))
              ? yield* answer(askEmailGuests('delete', isICloudSource(event.sourceId)))
              : false
          deps.deleteLater({
            event,
            scope,
            send: settle(
              send(calendar.deleteEvent(event.sourceId, event.id, event.start, scope, tell, event.revision, event.uid)),
            ),
          })
        }),
      ),

    blockTargets,

    moveTargets: (event) => moveDestinations(event).filter((choice) => choice.sourceId !== event.sourceId),

    moveTo: (event, targetSourceId) =>
      settle(
        closePopover.pipe(
          Effect.andThen(
            send(
              calendar.moveEvent(
                { sourceId: event.sourceId, id: event.id, revision: event.revision },
                event.start,
                targetSourceId,
              ),
            ),
          ),
        ),
      ),

    setWorkingLocation: (event, change) =>
      settle(send(calendar.setWorkingLocation({ sourceId: event.sourceId, id: event.id }, change))),

    respond: (event, reply, askNote = false) =>
      settle(
        Effect.gen(function* () {
          const scope = yield* scopeFor(event, 'reply')
          const note = askNote
            ? yield* answer(promptText('Reply with a note', 'Note to the organizer', '', true))
            : undefined
          yield* closePopover
          yield* send(
            calendar.respond({ sourceId: event.sourceId, id: event.id, revision: event.revision }, reply, scope, note),
          )
        }),
      ),

    duplicate: (event) =>
      settle(
        Effect.gen(function* () {
          yield* closePopover
          const fields = fieldsOf(event)
          const copy = yield* withGuestEmail(
            event.sourceId,
            isICloudSource(event.sourceId) ? { ...fields, guests: undefined } : fields,
          )
          yield* send(calendar.createEvent(event.sourceId, copy))
        }),
      ),

    defaultCalendar: () => readSetting(DEFAULT_CALENDAR_KEY),
    setDefaultCalendar: (sourceId) => {
      writeSetting(DEFAULT_CALENDAR_KEY, sourceId)
    },

    block: (event) =>
      settle(
        Effect.gen(function* () {
          yield* closePopover
          const calendars = blockTargets(event)
          const blocked = new Map((event.blocks ?? []).map((block) => [block.sourceId, block.mode]))
          const changes = yield* answer(openBlockDialog(fieldsOf(event), calendars, blocked, deps.use24Hour()))
          // Each calendar on its own: one that fails does not stop the others.
          yield* send(
            Effect.forEach(changes, (change) => changeBlock(event, change, calendars), {
              concurrency: 'unbounded',
            }).pipe(Effect.map((warnings) => warnings.flat())),
          )
        }),
      ),

    removeBlock: (event) =>
      settle(
        closePopover.pipe(
          Effect.andThen(
            send(
              calendar.removeBlock(
                { sourceId: event.sourceId, id: event.id },
                event.start,
                event.blockOf && {
                  ...event.blockOf,
                  ...(event.tag?.['uidh'] === undefined ? {} : { uidh: event.tag['uidh'] }),
                },
              ),
            ),
          ),
        ),
      ),

    create: (start, end, allDay) =>
      settle(
        Effect.gen(function* () {
          const calendars = deps.writableCalendars()
          const [first] = calendars
          if (!first) {
            deps.toast('Connect a calendar you can write to first.')
            return
          }
          const preferred = readSetting(DEFAULT_CALENDAR_KEY)
          const sourceId = calendars.find((choice) => choice.sourceId === preferred)?.sourceId ?? first.sourceId
          const blank: EventFields = { title: '', start: '', end: '', allDay, busy: true }
          const result = yield* answer(
            openEditor({
              title: 'New event',
              fields: movedFields(blank, start, end, allDay),
              calendars,
              sourceId,
              creating: true,
              autoGoogleMeet: deps.autoGoogleMeet(),
            }),
          )
          writeSetting(DEFAULT_CALENDAR_KEY, result.sourceId)
          const asked = yield* withGuestEmail(result.sourceId, repeatChange(result.fields, null).fields)
          yield* send(calendar.createEvent(result.sourceId, asked))
        }),
      ),
  }
}
