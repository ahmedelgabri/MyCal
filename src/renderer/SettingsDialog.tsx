import { useSelector } from '@tanstack/react-store'
import type { JSX, ReactNode } from 'react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'

import { openPopup } from './popup'
import { CALENDAR_LOOKS, COLOR_THEMES, type Settings, type SettingsStore } from './settings'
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

function Section({ title, children }: { title: string; children: ReactNode }): JSX.Element {
  return (
    <section className="settings-section">
      <h3>{title}</h3>
      {children}
    </section>
  )
}

function Toggle({ store, name, label }: StoreProps & { name: BooleanSetting; label: string }): JSX.Element {
  const settings = useSelector(store.state)
  return (
    <label className="settings-row">
      <span>{label}</span>
      <input
        type="checkbox"
        name={name}
        checked={settings[name]}
        onChange={(e) => {
          store.update({ [name]: e.currentTarget.checked })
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
  const current = choices.findIndex((c) => c.value === settings[name])
  return (
    <label className="settings-row">
      <span>{label}</span>
      <select
        name={name}
        value={String(current)}
        onChange={(e) => {
          const picked = choices[e.currentTarget.selectedIndex]
          if (picked) store.update({ [name]: picked.value })
        }}
      >
        {choices.map((c, i) => (
          <option key={c.label} value={String(i)}>
            {c.label}
          </option>
        ))}
      </select>
    </label>
  )
}

function TimeInput({ store, name, label }: StoreProps & { name: 'workStart' | 'workEnd'; label: string }): JSX.Element {
  const settings = useSelector(store.state)
  return (
    <input
      type="time"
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
        <div className="settings-row" key={action}>
          <span>{label}</span>
          <button
            type="button"
            className={`shortcut-key${recording === action ? ' is-recording' : ''}`}
            aria-label={`Shortcut for ${label}`}
            onClick={() => {
              setRecording(action)
            }}
          >
            {recording === action ? 'Press keys…' : keys[action] === '' ? 'None' : displayKey(keys[action])}
          </button>
        </div>
      ))}
      <button
        type="button"
        className="dialog-button"
        onClick={() => {
          store.update({ shortcuts: {} })
        }}
      >
        Restore default shortcuts
      </button>
    </Section>
  )
}

/** Changes apply as soon as they are made; the window only closes. */
function SettingsDialog({ store, onClose }: StoreProps & { onClose: () => void }): JSX.Element {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    dialog.current?.showModal()
  }, [])

  return (
    <dialog
      ref={dialog}
      className="dialog settings-dialog"
      aria-label="Settings"
      onClose={onClose}
      onMouseDown={(e) => {
        // A click on the backdrop lands on the dialog element itself.
        if (e.target === e.currentTarget) e.currentTarget.close()
      }}
    >
      <h2 className="dialog-title">Settings</h2>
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
        <div className="settings-row">
          <span>Working hours</span>
          <span className="settings-times">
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
      <div className="dialog-actions">
        <button
          type="button"
          className="dialog-button is-primary"
          onClick={() => {
            dialog.current?.close()
          }}
        >
          Done
        </button>
      </div>
    </dialog>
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
