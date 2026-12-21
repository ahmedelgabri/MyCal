import { useAtomValue } from '@effect/atom-react'
import { Effect } from 'effect'
import { useState, type JSX } from 'react'

import { ranked } from '../shared/search'
import type { CalendarEvent } from '../shared/types'
import { commandsFor, type Command, type CommandContext } from './commands'
import { formatEventTime } from './dates'
import { occurrenceKey } from './event-copies'
import { CommandPalette } from './kit/CommandPalette'
import type { PaletteItem } from './kit/CommandPalette'
import { openPopup } from './popup'
import { localZone, type SettingsStore } from './settings'
import { useSettingCommands, type AccountActions } from './SettingsDialog'
import { useEventSuggestions, usePeopleSuggestions } from './suggestions'

type Item = PaletteItem & { command: Command }

interface MenuContext extends CommandContext {
  colorOf: (sourceId: string) => string
  showEvent: (event: CalendarEvent) => void
}

function eventItem(event: CalendarEvent, context: MenuContext, use24Hour: boolean): Item {
  const id = `event:${occurrenceKey(event)}`
  const label = event.title || '(no title)'
  return {
    id,
    label,
    group: 'Events',
    color: context.colorOf(event.sourceId),
    note: formatEventTime(event, { use24Hour }),
    command: { id, label, run: () => context.showEvent(event) },
  }
}

const ICONS: Record<string, PaletteItem['icon']> = {
  new: 'plus',
  import: 'plus',
  settings: 'gear',
  sidebar: 'gear',
  refresh: 'refresh',
}

/** A command as the palette lists it: under its group, with its icon, and its keys or what it acts on. */
function itemOf(command: Command): Item {
  const item = { id: command.id, label: command.label, command }
  if (command.setting === true) return { ...item, group: 'Settings', icon: 'gear', note: command.hint }
  if (command.id === 'go-to-date') return { ...item, group: 'Go to', icon: 'calendar' }
  if (command.id.startsWith('person:')) return { ...item, group: 'People', icon: 'person', note: command.hint }
  // What is left moves the calendar or changes its view, unless it is named above.
  return { ...item, group: 'Commands', icon: ICONS[command.id] ?? 'calendar', keys: command.hint }
}

/** What Settings works with, for the settings the menu finds. */
export interface MenuSettings {
  store: SettingsStore
  accountActions: AccountActions
}

/** The values of the setting picked in the first step that match what is typed. */
function valuesOf(step: Command, query: string): Item[] {
  return ranked(query, step.values ?? [], (value) => value.label).map((value) => ({
    id: value.id,
    label: value.label,
    group: step.label,
    checked: value.current,
    command: { id: `${step.id}:${value.id}`, label: value.label, run: value.run },
  }))
}

function CommandMenu({
  context,
  settings,
  close,
}: {
  context: MenuContext
  settings: MenuSettings
  close: (command: Command | null) => void
}): JSX.Element {
  useAtomValue(localZone)
  const [query, setQuery] = useState('')
  // The setting whose values are listed, and what was typed to find it, for the way back.
  const [step, setStep] = useState<{ command: Command; typed: string } | null>(null)
  const search = step === null ? query : ''
  const people = usePeopleSuggestions(context.people ? search : '')
  const events = useEventSuggestions(search, context.now)
  const { use24Hour } = settings.store.get()
  const settingCommands = useSettingCommands(settings.store, settings.accountActions)
  return (
    <CommandPalette
      query={query}
      onQuery={setQuery}
      items={
        step === null
          ? [
              ...commandsFor(query, context, people, settingCommands).map(itemOf),
              ...(events ?? []).map((event) => eventItem(event, context, use24Hour)),
            ]
          : valuesOf(step.command, query)
      }
      step={step?.command.label}
      people={context.people}
      pending={events === undefined || people === undefined}
      placeholder={
        context.people
          ? 'Search events, commands, settings, people, or dates'
          : 'Search events, commands, settings, or dates'
      }
      onBack={() => {
        setQuery(step?.typed ?? '')
        setStep(null)
      }}
      onPick={(item) => {
        if (item.command.values === undefined) close(item.command)
        else {
          setStep({ command: item.command, typed: query })
          setQuery('')
        }
      }}
      onClose={() => {
        close(null)
      }}
    />
  )
}

let isOpen = false

/** Opens the menu and runs the command the user picks, after the menu has closed. */
export const openCommandMenu = (context: MenuContext, settings: MenuSettings): Effect.Effect<void> =>
  Effect.suspend(() => {
    if (isOpen) return Effect.void
    isOpen = true
    return openPopup<Command>((close) => <CommandMenu context={context} settings={settings} close={close} />).pipe(
      Effect.flatMap((picked) =>
        Effect.sync(() => {
          isOpen = false
          picked?.run()
        }),
      ),
    )
  })
