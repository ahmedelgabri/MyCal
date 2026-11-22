import { Data, Effect } from 'effect'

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
  /** Runs a change with the events on screen held as they are until it ends. */
  hold: <A, E>(change: Effect.Effect<A, E>) => Effect.Effect<A, E>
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

/** The user closed a dialog: the action stops there, and nothing is sent. */
class Cancelled extends Data.TaggedError('Cancelled') {}

/** The main process could not make a change; `message` is what the user reads. */
class RequestFailed extends Data.TaggedError('RequestFailed')<{ message: string }> {}

/** A dialog's answer; closing it, which answers null, cancels the action. */
const answer = <A>(dialog: () => Promise<A | null>): Effect.Effect<A, Cancelled> =>
  Effect.promise(dialog).pipe(
    Effect.flatMap((value) => (value === null ? Effect.fail(new Cancelled()) : Effect.succeed(value))),
  )

const confirmed = (question: string, action: string): Effect.Effect<void, Cancelled> =>
  Effect.promise(async () => confirmAction(question, action)).pipe(
    Effect.filterOrFail(
      (yes) => yes,
      () => new Cancelled(),
    ),
    Effect.asVoid,
  )

const request = <A>(send: () => Promise<A>): Effect.Effect<A, RequestFailed> =>
  Effect.tryPromise({ try: send, catch: (error) => new RequestFailed({ message: errorText(error) }) })

const scopeFor = (event: CalendarEvent, kind: 'change' | 'delete' | 'reply'): Effect.Effect<EditScope, Cancelled> =>
  event.recurring ? answer(async () => askScope(kind)) : Effect.succeed('this')

/** Recurring events ask "this or all"; single events ask for a plain confirmation. */
const deleteScope = (event: CalendarEvent): Effect.Effect<EditScope, Cancelled> =>
  event.recurring ? scopeFor(event, 'delete') : confirmed(`Delete “${event.title}”?`, 'Delete').pipe(Effect.as('this'))

const hasGuests = (fields?: EventFields): boolean => (fields?.guests?.length ?? 0) > 0

/**
 * The fields with the user's answer to "email the guests?", asked when the event has guests before or
 * after the change. macOS sends its own invitations for the calendars on this Mac.
 */
const withGuestEmail = (
  sourceId: string,
  fields: EventFields,
  previous?: EventFields,
): Effect.Effect<EventFields, Cancelled> =>
  isMacSource(sourceId) || !(hasGuests(fields) || hasGuests(previous))
    ? Effect.succeed(fields)
    : answer(async () => askEmailGuests(previous ? 'change' : 'invite')).pipe(
        Effect.map((send) => (send ? fields : { ...fields, notifyGuests: false })),
      )

const update = (event: CalendarEvent, fields: EventFields, scope: EditScope): Effect.Effect<string[], RequestFailed> =>
  request(async () =>
    window.calendar.updateEvent({
      sourceId: event.sourceId,
      id: event.id,
      previous: fieldsOf(event),
      fields,
      scope,
    }),
  )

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
      yield* request(async () =>
        window.calendar.blockEvent({ sourceId: event.sourceId, id: event.id }, fieldsOf(event), change.sourceId, to),
      )
    if (old)
      yield* request(async () => window.calendar.removeBlock({ sourceId: old.sourceId, id: old.id }, event.start))
    return []
  }).pipe(
    Effect.catchTag('RequestFailed', (error) => {
      const label = calendars.find((choice) => choice.sourceId === change.sourceId)?.label ?? change.sourceId
      const [name] = label.split(' · ')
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

  /** An action to its end: a cancel stops it quietly, and a failure is shown in the toast. */
  const settle = (action: Effect.Effect<void, Cancelled | RequestFailed>): Effect.Effect<void> =>
    action.pipe(
      Effect.catchTags({
        Cancelled: () => Effect.void,
        RequestFailed: (error) => Effect.sync(() => deps.toast(error.message)),
      }),
    )
  const perform = async (action: Effect.Effect<void, Cancelled | RequestFailed>): Promise<void> =>
    Effect.runPromise(settle(action))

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
    move: async (event, fields, revert) =>
      perform(
        Effect.gen(function* () {
          const scope = yield* scopeFor(event, 'change')
          const asked = yield* withGuestEmail(event.sourceId, fields, fieldsOf(event))
          yield* send(update(event, asked, scope))
        }).pipe(Effect.tapError(() => Effect.sync(revert))),
      ),

    edit: async (event) =>
      perform(
        Effect.gen(function* () {
          yield* closePopover
          const destinations = moveDestinations(event)
          // The rule lives on the series, not on the occurrence MyCal holds. Unread, it is left as it is.
          const repeat: CurrentRepeat = event.recurring
            ? yield* request(async () =>
                window.calendar.repeatOf({ sourceId: event.sourceId, id: event.id }, event.start),
              ).pipe(Effect.orElseSucceed((): CurrentRepeat => 'other'))
            : null
          const result = yield* answer(async () =>
            openEditor({
              title: 'Edit event',
              fields: fieldsOf(event),
              sourceId: event.sourceId,
              repeat,
              ...(destinations.length > 1 ? { calendars: destinations } : {}),
            }),
          )
          const change = repeatChange(result.fields, repeat)
          // A new rule is a change to the whole series, so there is nothing to ask.
          const scope = change.series ? 'all' : yield* scopeFor(event, 'change')
          const asked = yield* withGuestEmail(event.sourceId, change.fields, fieldsOf(event))
          // After the update the event starts at the new time; EventKit finds the occurrence by it.
          const moved = request(async () =>
            window.calendar.moveEvent({ sourceId: event.sourceId, id: event.id }, result.fields.start, result.sourceId),
          )
          yield* send(
            update(event, asked, scope).pipe(
              Effect.tap(() => (result.sourceId === event.sourceId ? Effect.void : moved)),
            ),
          )
        }),
      ),

    remove: async (event) =>
      perform(
        Effect.gen(function* () {
          yield* closePopover
          const scope = yield* deleteScope(event)
          // Only the organizer emails the guests; deleting an invitation takes it off the user's calendar only.
          const tell =
            event.editable && !isMacSource(event.sourceId) && hasGuests(fieldsOf(event))
              ? yield* answer(async () => askEmailGuests('delete'))
              : false
          deps.deleteLater({
            event,
            scope,
            send: settle(
              send(
                request(async () => window.calendar.deleteEvent(event.sourceId, event.id, event.start, scope, tell)),
              ),
            ),
          })
        }),
      ),

    blockTargets,

    moveTargets: (event) => moveDestinations(event).filter((choice) => choice.sourceId !== event.sourceId),

    moveTo: async (event, targetSourceId) =>
      perform(
        closePopover.pipe(
          Effect.andThen(
            send(
              request(async () =>
                window.calendar.moveEvent({ sourceId: event.sourceId, id: event.id }, event.start, targetSourceId),
              ),
            ),
          ),
        ),
      ),

    setWorkingLocation: async (event, change) =>
      perform(
        send(
          request(async () => window.calendar.setWorkingLocation({ sourceId: event.sourceId, id: event.id }, change)),
        ),
      ),

    respond: async (event, reply, askNote = false) =>
      perform(
        Effect.gen(function* () {
          const scope = yield* scopeFor(event, 'reply')
          const note = askNote
            ? yield* answer(async () => promptText('Reply with a note', 'Note to the organizer', '', true))
            : undefined
          yield* closePopover
          yield* send(
            request(async () =>
              window.calendar.respond({ sourceId: event.sourceId, id: event.id }, reply, scope, note),
            ),
          )
        }),
      ),

    duplicate: async (event) =>
      perform(
        Effect.gen(function* () {
          yield* closePopover
          const copy = yield* withGuestEmail(event.sourceId, fieldsOf(event))
          yield* send(request(async () => window.calendar.createEvent(event.sourceId, copy)))
        }),
      ),

    defaultCalendar: () => readSetting(DEFAULT_CALENDAR_KEY),
    setDefaultCalendar: (sourceId) => {
      writeSetting(DEFAULT_CALENDAR_KEY, sourceId)
    },

    block: async (event) =>
      perform(
        Effect.gen(function* () {
          yield* closePopover
          const calendars = blockTargets(event)
          const blocked = new Map((event.blocks ?? []).map((block) => [block.sourceId, block.mode]))
          const changes = yield* answer(async () => openBlockDialog(event.title, calendars, blocked))
          // Each calendar on its own: one that fails does not stop the others.
          yield* send(
            Effect.forEach(changes, (change) => changeBlock(event, change, calendars), {
              concurrency: 'unbounded',
            }).pipe(Effect.map((warnings) => warnings.flat())),
          )
        }),
      ),

    removeBlock: async (event) =>
      perform(
        closePopover.pipe(
          Effect.andThen(
            send(
              request(async () => window.calendar.removeBlock({ sourceId: event.sourceId, id: event.id }, event.start)),
            ),
          ),
        ),
      ),

    create: async (start, end, allDay) =>
      perform(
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
          const result = yield* answer(async () =>
            openEditor({
              title: 'New event',
              fields: movedFields(blank, start, end, allDay),
              calendars,
              sourceId,
              creating: true,
            }),
          )
          writeSetting(DEFAULT_CALENDAR_KEY, result.sourceId)
          const asked = yield* withGuestEmail(result.sourceId, repeatChange(result.fields, null).fields)
          yield* send(request(async () => window.calendar.createEvent(result.sourceId, asked)))
        }),
      ),
  }
}
