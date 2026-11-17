import { useSelector } from '@tanstack/react-store'
import { useLayoutEffect, useState, type JSX, type ReactNode } from 'react'

import {
  Button,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
} from './components/ui'
import { openPopup } from './popup'
import { CALENDAR_LOOKS, COLOR_THEMES, UI_STYLES, type Settings, type SettingsStore } from './settings'
import { displayKey, keyFromEvent, resolveShortcuts, SHORTCUTS, type ShortcutAction } from './shortcut-keys'

const NOTHING_TO_CLEAN_UP = (): void => {
  // An effect with nothing to undo.
}

type BooleanSetting = { [K in keyof Settings]: Settings[K] extends boolean ? K : never }[keyof Settings]

interface StoreProps {
  store: SettingsStore
}

/** "mycal" is MyCal's own choice in a list; the others are shadcn or FullCalendar names. */
const optionLabel = (value: string): string =>
  value === 'mycal' ? 'MyCal' : `${value.charAt(0).toUpperCase()}${value.slice(1)}`

const ROW = 'flex min-h-8 items-center justify-between gap-4'

function Section({ title, children }: { title: string; children: ReactNode }): JSX.Element {
  return (
    <section className="flex flex-col gap-1.5">
      <h3 className="mt-2 text-xs font-medium tracking-wide text-muted-foreground uppercase">{title}</h3>
      {children}
    </section>
  )
}

function Toggle({ store, name, label }: StoreProps & { name: BooleanSetting; label: string }): JSX.Element {
  const settings = useSelector(store.state)
  return (
    <label className={ROW}>
      <span>{label}</span>
      <Switch
        name={name}
        checked={settings[name]}
        onCheckedChange={(checked) => {
          store.update({ [name]: checked })
        }}
      />
    </label>
  )
}

function Choice<K extends keyof Settings>({
  store,
  name,
  label,
  choices,
}: StoreProps & { name: K; label: string; choices: { label: string; value: Settings[K] }[] }): JSX.Element {
  const settings = useSelector(store.state)
  // The list works with text values; a setting can be a number or a boolean, so each choice goes by its place.
  const items = choices.map((choice, i) => ({ label: choice.label, value: String(i) }))
  return (
    <div className={ROW}>
      <span>{label}</span>
      <Select
        name={name}
        items={items}
        value={String(choices.findIndex((c) => c.value === settings[name]))}
        onValueChange={(index) => {
          const picked = choices[Number(index)]
          if (picked) store.update({ [name]: picked.value })
        }}
      >
        <SelectTrigger aria-label={label}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {items.map((item) => (
            <SelectItem key={item.value} value={item.value}>
              {item.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}

function TimeInput({ store, name, label }: StoreProps & { name: 'workStart' | 'workEnd'; label: string }): JSX.Element {
  const settings = useSelector(store.state)
  return (
    <Input
      type="time"
      className="w-auto"
      name={name}
      aria-label={label}
      value={settings[name]}
      onChange={(e) => {
        if (e.currentTarget.value !== '') store.update({ [name]: e.currentTarget.value })
      }}
    />
  )
}

// November 1, 2026 is a Sunday, so day i of that week has getDay() === i.
const WEEKDAYS = Array.from({ length: 7 }, (_day, i) => ({
  label: new Date(2026, 10, 1 + i).toLocaleDateString(undefined, { weekday: 'long' }),
  value: i,
}))

/**
 * One row per action with its key. Click a key, then press the new one; Escape cancels. A key already in
 * use moves to the new action, and the action that had it is left without one.
 */
function Shortcuts({ store }: StoreProps): JSX.Element {
  const settings = useSelector(store.state)
  const [recording, setRecording] = useState<ShortcutAction | null>(null)
  const keys = resolveShortcuts(settings.shortcuts)

  // A layout effect listens as soon as the button says "Press keys…"; a plain effect waits for the next frame.
  useLayoutEffect(() => {
    if (recording === null) return NOTHING_TO_CLEAN_UP
    const record = (e: KeyboardEvent): void => {
      e.preventDefault()
      e.stopPropagation()
      if (e.key === 'Escape') {
        setRecording(null)
        return
      }
      const pressed = keyFromEvent(e)
      if (pressed === null) return
      const next: Partial<Record<ShortcutAction, string>> = { ...store.get().shortcuts, [recording]: pressed }
      for (const other of SHORTCUTS) {
        if (other.action !== recording && keys[other.action] === pressed) next[other.action] = ''
      }
      store.update({ shortcuts: next })
      setRecording(null)
    }
    window.addEventListener('keydown', record, true)
    return (): void => {
      window.removeEventListener('keydown', record, true)
    }
  }, [recording, keys, store])

  return (
    <Section title="Keyboard shortcuts">
      {SHORTCUTS.map(({ action, label }) => (
        <div className={ROW} key={action}>
          <span>{label}</span>
          <Button
            variant={recording === action ? 'default' : 'outline'}
            size="sm"
            className="min-w-16"
            aria-label={`Shortcut for ${label}`}
            onClick={() => {
              setRecording(action)
            }}
          >
            {recording === action ? 'Press keys…' : keys[action] === '' ? 'None' : displayKey(keys[action])}
          </Button>
        </div>
      ))}
      <Button
        variant="outline"
        size="sm"
        className="self-start"
        onClick={() => {
          store.update({ shortcuts: {} })
        }}
      >
        Restore default shortcuts
      </Button>
    </Section>
  )
}

/** Changes apply as soon as they are made; the window only closes. */
function SettingsDialog({ store, onClose }: StoreProps & { onClose: () => void }): JSX.Element {
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent className="max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Settings</DialogTitle>
        </DialogHeader>
        <Section title="Appearance">
          <Choice
            store={store}
            name="appearance"
            label="Theme"
            choices={[
              { label: 'System', value: 'system' },
              { label: 'Light', value: 'light' },
              { label: 'Dark', value: 'dark' },
            ]}
          />
          <Choice
            store={store}
            name="colorTheme"
            label="Colors"
            choices={COLOR_THEMES.map((value) => ({ label: optionLabel(value), value }))}
          />
          <Choice
            store={store}
            name="calendarLook"
            label="Calendar look"
            choices={CALENDAR_LOOKS.map((value) => ({ label: optionLabel(value), value }))}
          />
          <Choice
            store={store}
            name="uiStyle"
            label="Component style"
            choices={UI_STYLES.map((value) => ({ label: optionLabel(value), value }))}
          />
        </Section>
        <Section title="Calendar">
          <Choice store={store} name="weekStart" label="Week starts on" choices={WEEKDAYS} />
          <Choice
            store={store}
            name="use24Hour"
            label="Time format"
            choices={[
              { label: '24 hour (13:00)', value: true },
              { label: '12 hour (1:00 PM)', value: false },
            ]}
          />
          <Toggle store={store} name="showWeekends" label="Show weekends" />
          <Toggle store={store} name="showWeekNumbers" label="Show week numbers" />
          <Toggle store={store} name="shadeWorkingHours" label="Shade time outside working hours" />
          <div className={ROW}>
            <span>Working hours</span>
            <span className="flex items-center gap-1.5 text-muted-foreground">
              <TimeInput store={store} name="workStart" label="Working hours start" />–
              <TimeInput store={store} name="workEnd" label="Working hours end" />
            </span>
          </div>
        </Section>
        <Section title="Events">
          <Toggle store={store} name="showDeclined" label="Show declined events" />
          <Toggle store={store} name="showWorkingLocation" label="Show working location" />
        </Section>
        <Shortcuts store={store} />
        <Section title="Sidebar">
          <Choice
            store={store}
            name="sidebarSide"
            label="Position"
            choices={[
              { label: 'Right', value: 'right' },
              { label: 'Left', value: 'left' },
            ]}
          />
          <Toggle store={store} name="sidebarHidden" label="Hide sidebar (⌘\\)" />
          <Toggle store={store} name="revealSidebarAtEdge" label="When hidden, show it at the window edge" />
        </Section>
        <DialogFooter>
          <Button onClick={onClose}>Done</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

let isOpen = false

export function openSettings(store: SettingsStore): void {
  if (isOpen) return
  isOpen = true
  void openPopup<never>((close) => (
    <SettingsDialog
      store={store}
      onClose={() => {
        isOpen = false
        close(null)
      }}
    />
  ))
}
