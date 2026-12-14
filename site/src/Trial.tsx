import { useAtomValue } from '@effect/atom-react'
import { Effect } from 'effect'
import { useMemo, useRef, useState, type JSX } from 'react'

import type { CalendarHandle } from '../../src/renderer/calendar-view'
import { commandsFor } from '../../src/renderer/commands'
import { formatEventTime } from '../../src/renderer/dates'
import { narrowWindow, observeChanges, observer, run, useScoped } from '../../src/renderer/dom-effects'
import { fieldsOf, movedFields } from '../../src/renderer/editing'
import { isDayFirst } from '../../src/renderer/go-to-date'
import { CommandPalette } from '../../src/renderer/kit/CommandPalette'
import { Dialog } from '../../src/renderer/kit/Dialog'
import { EventDetails, type PopoverAction } from '../../src/renderer/kit/EventDetails'
import { EventForm } from '../../src/renderer/kit/forms/EventForm'
import { Question } from '../../src/renderer/kit/forms/FormDialog'
import { BlockForm } from '../../src/renderer/kit/forms/SmallForms'
import {
  COLORS,
  HOLIDAYS,
  LAUNCH,
  LISTED,
  MOCKUP_NOW,
  THREE_WEEKS,
  WEEK,
} from '../../src/renderer/kit/window/story-data'
import { StoryWindow, type WindowControls } from '../../src/renderer/kit/window/story-window'
import type { CalendarEvent, EventFields } from '../../src/shared/types'
import { changeBlocks, savedEvent, withBlocks } from './trial-events'

const calendars = [...LISTED.accounts.flatMap((account) => account.calendars), ...LISTED.mac]
  .filter((calendar) => calendar.writable)
  .map(({ id, title }) => ({ sourceId: id, title, color: COLORS[id] ?? '#7b8494' }))

const DAYS = 3
const nothing = (): undefined => undefined

type Panel =
  | { kind: 'details'; event: CalendarEvent; anchor: DOMRect }
  | { kind: 'meeting' | 'block' | 'delete'; event: CalendarEvent }
  | { kind: 'edit'; fields: EventFields; event?: CalendarEvent }
  | { kind: 'commands' | 'closed' }

function Commands({
  calendar,
  newEvent,
  close,
}: {
  calendar: CalendarHandle
  newEvent: () => void
  close: () => void
}): JSX.Element {
  const [query, setQuery] = useState('')
  const commands = commandsFor(query, {
    now: MOCKUP_NOW,
    dayFirst: isDayFirst(),
    dayCount: DAYS,
    people: false,
    keyFor: () => '',
    goTo: calendar.gotoDate,
    showView: calendar.changeView,
    newEvent,
    openSettings: nothing,
    toggleSidebar: nothing,
    refresh: nothing,
    importFile: nothing,
    showPerson: nothing,
  }).filter((command) => command.run !== nothing)
  return (
    <CommandPalette
      query={query}
      onQuery={setQuery}
      people={false}
      items={commands.map((command) => ({ ...command, group: command.id === 'go-to-date' ? 'Go to' : 'Commands' }))}
      onPick={(command) => {
        close()
        command.run()
      }}
      onClose={close}
    />
  )
}

export function Trial(): JSX.Element {
  const narrow = useAtomValue(narrowWindow)
  const root = useRef<HTMLDivElement>(null)
  useScoped(
    () =>
      Effect.gen(function* () {
        const demo = root.current
        if (!demo) return
        // FullCalendar pre-renders adjacent weeks. Tabbing to them pans the calendar away from the visitor's week.
        const visible = yield* observer(
          () =>
            new IntersectionObserver(
              (entries) => {
                for (const { target, intersectionRatio } of entries) {
                  if (target instanceof HTMLElement) target.tabIndex = intersectionRatio >= 0.01 ? 0 : -1
                }
              },
              { root: demo, threshold: 0.01 },
            ),
        )
        const prepare = Effect.sync(() => {
          for (const event of demo.querySelectorAll('#calendar .nt-event')) visible.observe(event)
          // Focus the table headers, not their anonymous scroll wrappers, to preserve the table structure.
          const headers = '[data-pan-x] [role="rowgroup"], [data-pan-y] [role="rowheader"]'
          for (const header of demo.querySelectorAll<HTMLElement>(headers)) header.tabIndex = 0
        })
        yield* prepare
        yield* observeChanges(demo, { childList: true, subtree: true }, prepare)
      }),
    [],
  )
  const handle = useRef<CalendarHandle>(null)
  const [originals, setOriginals] = useState(() =>
    THREE_WEEKS.map((event) => (event === LAUNCH ? { ...event, location: 'Studio conference room' } : event)),
  )
  const events = useMemo(() => originals.flatMap(withBlocks), [originals])
  const [panel, setPanel] = useState<Panel>({ kind: 'closed' })
  const close = (): void => setPanel({ kind: 'closed' })
  const { kind } = panel
  const update = (event: CalendarEvent): void => {
    setOriginals((items) => [...items.filter((item) => item.id !== event.id), event])
  }
  const create = (start: Date, end: Date | null, allDay: boolean): void => {
    const fields = movedFields({ title: '', start: '', end: '', allDay, busy: true }, start, end, allDay)
    setPanel({ kind: 'edit', fields })
  }
  const controls: WindowControls = {
    handle,
    onEventClick: (event, anchor) => setPanel({ kind: 'details', event, anchor }),
    onUserScroll: () => setPanel((current) => (current.kind === 'details' ? { kind: 'closed' } : current)),
    onEventMove: (event, fields) => update(savedEvent(event.sourceId, fields, event)),
    onSelect: create,
    onPreview: (event) => setPanel({ kind: 'meeting', event }),
    onBlock: (event) => setPanel({ kind: 'block', event }),
    onCommandMenu: () => setPanel({ kind: 'commands' }),
    onNewEvent: (day) => create(new Date(day.getFullYear(), day.getMonth(), day.getDate(), 11), null, false),
  }
  const actions = (event: CalendarEvent): PopoverAction[] => {
    if (event.blockOf) {
      const original = originals.find((item) => item.id === event.blockOf?.id)
      return original ? [{ id: 'block', label: 'Manage block…', run: () => controls.onBlock(original) }] : []
    }
    return [
      { id: 'edit', label: 'Edit', run: () => setPanel({ kind: 'edit', event, fields: fieldsOf(event) }) },
      { id: 'delete', label: 'Delete', run: () => setPanel({ kind: 'delete', event }) },
      { id: 'block', label: 'Block on…', run: () => controls.onBlock(event) },
    ]
  }
  return (
    <div
      ref={root}
      onKeyDown={(e) => {
        if (kind === 'closed' && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
          e.preventDefault()
          controls.onCommandMenu()
        }
      }}
    >
      <StoryWindow
        key={String(narrow)}
        setup={{
          events,
          colors: COLORS,
          show: narrow ? LAUNCH : WEEK[0],
          view: narrow ? 'timeGridDays' : 'timeGridWeek',
          settings: { dayCount: DAYS },
        }}
        listed={LISTED}
        hidden={[HOLIDAYS]}
        side="right"
        size={{ height: narrow ? 490 : 780 }}
        controls={controls}
      />
      {kind === 'commands' && handle.current && (
        <Commands calendar={handle.current} newEvent={() => controls.onNewEvent(MOCKUP_NOW)} close={close} />
      )}
      {kind === 'meeting' && (
        <Dialog title="Meeting preview" closeButton onClose={close}>
          <div>
            <strong>{panel.event.title}</strong>
            <p>{formatEventTime(panel.event, { use24Hour: true })}</p>
          </div>
          <p>In MyCal, Join opens the meeting link. This demo stays here and never starts a call.</p>
        </Dialog>
      )}
      {kind === 'details' && (
        <EventDetails
          event={panel.event}
          anchor={panel.anchor}
          onClose={close}
          options={{
            describeSource: (id) => ({
              calendar: calendars.find((calendar) => calendar.sourceId === id)?.title ?? '',
              account: '',
              color: COLORS[id] ?? '#7b8494',
            }),
            use24Hour: () => true,
            actions,
            onPreview: () => controls.onPreview(panel.event),
            onReply: (event, response) => {
              update({
                ...event,
                response,
                guests: event.guests?.map((guest) => (guest.self === true ? { ...guest, response } : guest)),
              })
              close()
            },
            copy: () => Effect.void,
          }}
        />
      )}
      {kind === 'edit' && (
        <EventForm
          options={{
            title: panel.event ? 'Edit event' : 'New event',
            fields: panel.fields,
            sourceId: panel.event?.sourceId ?? LAUNCH.sourceId,
            calendars: panel.event ? undefined : calendars,
            localOnly: true,
          }}
          guestSuggestions={[]}
          close={(result) => {
            close()
            if (!result) return
            const event = savedEvent(result.sourceId, result.fields, panel.event)
            update(event)
            if (handle.current) run(handle.current.showEvent(event))
          }}
        />
      )}
      {kind === 'block' && (
        <BlockForm
          fields={fieldsOf(panel.event)}
          use24Hour
          calendars={calendars.filter((calendar) => calendar.sourceId !== panel.event.sourceId)}
          blocked={new Map(panel.event.blocks?.map((block) => [block.sourceId, block.mode]))}
          close={(changes) => {
            if (changes) update(changeBlocks(panel.event, changes))
            close()
          }}
        />
      )}
      {kind === 'delete' && (
        <Question
          title={`Delete “${panel.event.title}”?`}
          description="This also removes its blocks from the sample calendars."
          answers={[{ label: 'Delete', value: true }]}
          onAnswer={(confirmed) => {
            if (confirmed === true) setOriginals((items) => items.filter((item) => item.id !== panel.event.id))
            close()
          }}
        />
      )}
    </div>
  )
}
