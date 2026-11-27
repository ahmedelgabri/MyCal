import { Effect } from 'effect'
import { useState, type JSX } from 'react'

import { commandsFor, type Command, type CommandContext } from './commands'
import { CommandPalette } from './kit/CommandPalette'
import type { PaletteItem } from './kit/CommandPalette'
import { openPopup } from './popup'
import type { SettingsStore } from './settings'
import { useSettingCommands, type AccountActions } from './SettingsDialog'
import { usePeopleSuggestions } from './suggestions'

type Item = PaletteItem & { command: Command }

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
  const words = query.toLowerCase().split(/\s+/u).filter(Boolean)
  return (step.values ?? [])
    .filter((value) => words.every((word) => value.label.toLowerCase().includes(word)))
    .map((value) => ({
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
  context: CommandContext
  settings: MenuSettings
  close: (command: Command | null) => void
}): JSX.Element {
  const [query, setQuery] = useState('')
  // The setting whose values are listed, and what was typed to find it, for the way back.
  const [step, setStep] = useState<{ command: Command; typed: string } | null>(null)
  const people = usePeopleSuggestions(step === null ? query : '')
  const settingCommands = useSettingCommands(settings.store, settings.accountActions)
  return (
    <CommandPalette
      query={query}
      onQuery={setQuery}
      items={
        step === null ? commandsFor(query, context, people, settingCommands).map(itemOf) : valuesOf(step.command, query)
      }
      step={step?.command.label}
      people={context.people}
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
export const openCommandMenu = (context: CommandContext, settings: MenuSettings): Effect.Effect<void> =>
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
