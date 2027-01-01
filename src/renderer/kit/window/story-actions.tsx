import { Effect } from 'effect'
import { constVoid } from 'effect/Function'
import { useMemo, useState, type JSX, type MouseEvent } from 'react'

import { isICloudSource, PROVIDER_LABELS } from '../../../shared/sources'
import type { CalendarChoice, CalendarEvent, EventFields } from '../../../shared/types'
import { createContextMenus } from '../../context-menus'
import { confirmAction, openBlockDialog, openColorPicker, promptText } from '../../Dialogs'
import { useLatestRun, useNewest, useRun } from '../../dom-effects'
import { fieldsOf, movedFields } from '../../editing'
import { moveDestinations, withGuestEmail, type EventActions } from '../../event-actions'
import { detailActions } from '../../menu-items'
import { openPopup } from '../../popup'
import { DEFAULT_SETTINGS } from '../../settings'
import type { sidebarGroups } from '../../sidebar-order'
import type { DetailsOptions, PopoverAction } from '../EventDetails'
import type { EditorResult } from '../forms/EventForm'
import { StoryEditor } from '../forms/story-editor'
import { GUEST_DRAG_MESSAGE, Toast } from '../Notice'
import { toggled, useStoryListProps } from './calendar-list-story'
import { changeBlocks, editedEvent, savedEvent, withBlocks } from './story-events'
import type { CalendarSetup, WindowControls } from './story-window'

/** Only the sample calendar changes. The UI must never send an invitation or write to an account. */
function useStoryEvents(
  initial: CalendarEvent[],
  calendars: CalendarChoice[],
  use24Hour: boolean,
): {
  events: CalendarEvent[]
  actions: EventActions
} {
  const [originals, setOriginals] = useState(initial)
  const [preferred, setPreferred] = useState(calendars[0]?.sourceId ?? null)
  const events = useMemo(() => originals.flatMap(withBlocks), [originals])
  const update = (event: CalendarEvent): void => {
    setOriginals((items) => [...items.filter((item) => item.id !== event.id), event])
  }
  const drop = (event: CalendarEvent): void => setOriginals((items) => items.filter((item) => item.id !== event.id))
  const edit = (fields: EventFields, original?: CalendarEvent): Effect.Effect<void> =>
    Effect.gen(function* () {
      const sourceId = original?.sourceId ?? preferred
      if (sourceId === null) return
      const destinations = original && !isICloudSource(sourceId) ? moveDestinations(original, calendars) : []
      const result = yield* openPopup<EditorResult>((close) => (
        <StoryEditor
          options={{
            title: original ? 'Edit event' : 'New event',
            fields,
            sourceId,
            creating: !original,
            autoGoogleMeet: DEFAULT_SETTINGS.autoGoogleMeet,
            calendars: original ? (destinations.length > 1 ? destinations : undefined) : calendars,
            canInvite: calendars.find((choice) => choice.sourceId === sourceId)?.canInvite,
            repeat: original?.recurring === true ? 'other' : null,
          }}
          close={close}
        />
      ))
      if (!result) return
      const changed = yield* withGuestEmail(
        result.sourceId,
        result.fields,
        original ? fields : undefined,
        original?.scheduling,
      )
      if (!original) setPreferred(result.sourceId)
      update(editedEvent(result.sourceId, changed, original))
    }).pipe(Effect.catch(() => Effect.void))
  const blockTargets = (event: CalendarEvent): CalendarChoice[] =>
    calendars.filter((c) => c.sourceId !== event.sourceId)
  const actions: EventActions = {
    defaultCalendar: () => preferred,
    setDefaultCalendar: setPreferred,
    create: (start, end, allDay) =>
      edit(movedFields({ title: '', start: '', end: '', allDay, busy: true }, start, end, allDay)),
    edit: (event) => edit(fieldsOf(event), event),
    move: (event, fields) =>
      Effect.sync(() => {
        update(savedEvent(event.sourceId, fields, event))
        return true
      }),
    moveTargets: (event) => moveDestinations(event, calendars).filter((choice) => choice.sourceId !== event.sourceId),
    moveTo: (event, sourceId) => Effect.sync(() => update({ ...event, sourceId })),
    duplicate: (event) => Effect.sync(() => update(savedEvent(event.sourceId, fieldsOf(event)))),
    remove: (event) =>
      Effect.gen(function* () {
        if (yield* confirmAction(`Delete “${event.title}”?`, 'Delete')) drop(event)
      }),
    blockTargets,
    block: (event) =>
      Effect.gen(function* () {
        const blocked = new Map(event.blocks?.map((b) => [b.sourceId, b.mode]))
        const changes = yield* openBlockDialog(fieldsOf(event), blockTargets(event), blocked, use24Hour)
        if (changes) update(changeBlocks(event, changes))
      }),
    removeBlock: (event) =>
      Effect.sync(() => {
        setOriginals((items) =>
          items.map((item) =>
            item.id === event.blockOf?.id
              ? { ...item, blocks: item.blocks?.filter((b) => b.sourceId !== event.sourceId) }
              : item,
          ),
        )
      }),
    respond: (event, response, askNote) =>
      Effect.gen(function* () {
        if (askNote === true && (yield* promptText('Reply with a note', 'Note to the organizer', '', true)) === null)
          return
        update({
          ...event,
          response,
          guests: event.guests?.map((guest) => (guest.self === true ? { ...guest, response } : guest)),
        })
      }),
    setWorkingLocation: (event, change) =>
      Effect.sync(() => {
        if (change) update({ ...event, workingLocation: change.kind, title: change.label ?? 'Home' })
        else drop(event)
      }),
  }
  return { events, actions }
}

interface StoryActions {
  setup: CalendarSetup
  list: ReturnType<typeof useStoryListProps>
  hidden: string[]
  toggle: (id: string) => void
  guestDrag: () => void
  toast: JSX.Element | null
  calendarMenu: (event: MouseEvent) => void
  block: (event: CalendarEvent) => PopoverAction | undefined
  details: DetailsOptions['actions']
  reply: DetailsOptions['onReply']
  show: (event: CalendarEvent) => void
  select: WindowControls['onSelect']
  move: WindowControls['onEventMove']
  newEvent: WindowControls['onNewEvent']
  eventMenu: (event: CalendarEvent) => void
  emptyMenu: (start: Date, allDay: boolean) => void
}

export function useStoryActions(
  setup: CalendarSetup,
  listed: Parameters<typeof sidebarGroups>[0],
  initiallyHidden: string[],
  order: string[],
  setOpen: (event: CalendarEvent | null) => void,
  controls?: WindowControls,
): StoryActions {
  const run = useRun()
  const hideMessage = useLatestRun()
  const [refused, setRefused] = useState(false)
  const [hidden, setHidden] = useState(initiallyHidden)
  const [excluded, setExcluded] = useState<string[]>([])
  const [colors, setColors] = useState(setup.colors)
  const list = useStoryListProps(listed, order, setup.settings?.mutedCalendars ?? [])
  const calendars = listed.accounts.flatMap((account) =>
    account.calendars
      .filter((c) => c.writable)
      .map((c) => ({
        sourceId: c.id,
        title: c.title,
        color: colors[c.id] ?? '#7b8494',
        account: { id: account.id, name: account.email, from: PROVIDER_LABELS[account.provider] },
        specialTypes: c.primary,
        canInvite: c.canInvite,
        canMove: c.canMove,
        canAddMeet: c.canAddMeet,
      })),
  )
  const { events, actions } = useStoryEvents(
    setup.events,
    calendars,
    setup.settings?.use24Hour ?? DEFAULT_SETTINGS.use24Hour,
  )
  const toggle = (id: string): void => setHidden((ids) => toggled(ids, id))
  const changeColor = (id: string, anchor: DOMRect): void =>
    run(
      openColorPicker(anchor, colors[id] ?? '#7b8494').pipe(
        Effect.map((color) => {
          if (color !== null) setColors((current) => ({ ...current, [id]: color }))
        }),
      ),
    )
  const menus = createContextMenus({
    actions,
    writableCalendars: () => calendars,
    isVisible: (id) => !hidden.includes(id),
    toggleVisible: toggle,
    showOnly: (id) => setHidden(Object.keys(colors).filter((other) => other !== id)),
    changeColor,
    rename: constVoid,
    isMuted: (id) => list.props.mutedCalendars.includes(id),
    toggleMuted: list.props.onToggleMuted,
    isInMenuBar: (id) => !excluded.includes(id),
    toggleInMenuBar: (id) => setExcluded((ids) => toggled(ids, id)),
    deleteKey: () => '⌫',
  })
  const start = (task: Effect.Effect<unknown>): void => {
    setOpen(null)
    run(task)
  }
  const block = (event: CalendarEvent): PopoverAction | undefined => {
    if (event.blockOf || event.pending === true || actions.blockTargets(event).length === 0) return undefined
    return {
      id: 'block',
      label: 'Block on…',
      run: () => (controls ? controls.onBlock(event) : start(actions.block(event))),
    }
  }
  return {
    setup: controls ? setup : { ...setup, events, colors },
    list: controls ? list : { ...list, props: { ...list.props, onColor: changeColor } },
    hidden,
    toggle,
    block,
    toast: refused ? <Toast>{GUEST_DRAG_MESSAGE}</Toast> : null,
    guestDrag: () => {
      setRefused(true)
      hideMessage(Effect.sleep('6 seconds').pipe(Effect.map(() => setRefused(false))))
    },
    calendarMenu: (e) => {
      const row = e.target instanceof Element ? e.target.closest<HTMLElement>('[data-source-id]') : null
      const id = row?.dataset['sourceId']
      if (!row || id === undefined || controls) return
      e.preventDefault()
      start(menus.forCalendar(id, row.getBoundingClientRect()))
    },
    details: (event) =>
      detailActions(event, {
        edit: () => start(actions.edit(event)),
        remove: () => start(actions.remove(event)),
        unblock: () => start(actions.removeBlock(event)),
        block: block(event)?.run,
      }),
    reply: (event, response, askNote) => start(actions.respond(event, response, askNote)),
    show: useNewest((event) => {
      if (event.workingLocation) start(menus.forWorkingLocation(event))
      else setOpen(event)
    }),
    newEvent: () => {
      const now = new Date()
      const first = new Date(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours() + 1)
      start(actions.create(first, new Date(first.getTime() + 60 * 60 * 1000), false))
    },
    select: useNewest((first, end, allDay) => start(actions.create(first, end, allDay))),
    move: actions.move,
    eventMenu: useNewest((event) => start(menus.forEvent(event))),
    emptyMenu: useNewest((first, allDay) => start(menus.forEmptyTime(first, allDay))),
  }
}
