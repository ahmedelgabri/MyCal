import { useSelector } from '@tanstack/react-store'
import { useLayoutEffect, useState, type JSX, type ReactNode } from 'react'

import { Button } from './components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from './components/ui/dialog'
import { Input } from './components/ui/input'
import { Switch } from './components/ui/switch'
import { openGoogleSetup } from './GoogleSetup'
import { enableGuestSuggestions } from './GuestSuggestions'
import { ListSelect } from './ListSelect'
import { DAY_COUNTS } from './panning'
import { openPopup } from './popup'
import type { Settings, SettingsStore } from './settings'
import { displayKey, keyFromEvent, resolveShortcuts, SHORTCUTS, type ShortcutAction } from './shortcut-keys'

const NOTHING_TO_CLEAN_UP = (): void => {
  // An effect with nothing to undo.
}

type BooleanSetting = { [K in keyof Settings]: Settings[K] extends boolean ? K : never }[keyof Settings]

interface StoreProps {
  store: SettingsStore
}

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
  return (
    <div className={ROW}>
      <span>{label}</span>
      <ListSelect
        label={label}
        name={name}
        value={String(choices.findIndex((c) => c.value === settings[name]))}
        options={choices.map((choice, i) => ({ label: choice.label, value: String(i) }))}
        onChange={(index) => {
          const picked = choices[Number(index)]
          if (picked) store.update({ [name]: picked.value })
        }}
      />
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

/** Turning it on needs the user's say and a new sign-in, so it is no plain switch. */
function GuestSuggestionsToggle({ store }: StoreProps): JSX.Element {
  const { suggestGuests } = useSelector(store.state)
  const [note, setNote] = useState<string | null>(null)
  return (
    <>
      <label className={ROW}>
        <span>Suggest guests from Google contacts</span>
        <Switch
          name="suggestGuests"
          checked={suggestGuests}
          onCheckedChange={(checked) => {
            setNote(null)
            if (checked) void enableGuestSuggestions(store).then(setNote)
            // Off also makes MyCal forget the contacts it read.
            else store.update({ suggestGuests: false })
          }}
        />
      </label>
      {note !== null && <p className="text-xs whitespace-pre-line text-muted-foreground">{note}</p>}
    </>
  )
}

/** macOS decides whether a notification shows, and tells MyCal nothing: the user has to look. */
function NotificationCheck(): JSX.Element {
  return (
    <div className={ROW}>
      <span className="text-xs text-muted-foreground">Nothing showed? Allow MyCal in the macOS settings.</span>
      <span className="flex gap-2">
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            void window.calendar.testNotification()
          }}
        >
          Send a test
        </Button>
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            void window.calendar.openNotificationSettings()
          }}
        >
          macOS settings
        </Button>
      </span>
    </div>
  )
}

/** Turning it on needs the macOS permission; without it the switch goes back to off and says why. */
function MacContactsToggle({ store }: StoreProps): JSX.Element {
  const { suggestMacContacts } = useSelector(store.state)
  const [refused, setRefused] = useState(false)
  const set = async (enabled: boolean): Promise<void> => {
    // A helper that fails is the same to the user as a "no": the switch goes back and says why.
    const access = await window.calendar.setMacContactSuggestions(enabled).catch(() => 'denied' as const)
    store.update({ suggestMacContacts: enabled && access === 'granted' })
    setRefused(enabled && access !== 'granted')
  }
  return (
    <>
      <label className={ROW}>
        <span>Suggest guests from Contacts on this Mac</span>
        <Switch
          name="suggestMacContacts"
          checked={suggestMacContacts}
          onCheckedChange={(checked) => {
            void set(checked)
          }}
        />
      </label>
      {refused && (
        <p className="text-xs text-muted-foreground">
          macOS does not let MyCal read Contacts.{' '}
          <button
            type="button"
            className="underline"
            onClick={() => {
              void window.calendar.openContactsPrivacySettings()
            }}
          >
            Open Privacy settings
          </button>{' '}
          and turn MyCal on under Contacts, then try again.
        </p>
      )}
    </>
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
        <Section title="General">
          <Toggle store={store} name="openAtLogin" label="Open at login, in the menu bar" />
        </Section>
        <Section title="Notifications">
          <Toggle store={store} name="notifications" label="Notify me before events" />
          <NotificationCheck />
        </Section>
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
        </Section>
        <Section title="Calendar">
          <Choice store={store} name="weekStart" label="Week starts on" choices={WEEKDAYS} />
          <Choice
            store={store}
            name="dayCount"
            label="Days in the days view (keys 2 to 6)"
            choices={DAY_COUNTS.map((count) => ({ label: `${count} days`, value: count }))}
          />
          <Choice
            store={store}
            name="use24Hour"
            label="Time format"
            choices={[
              { label: '24 hour (13:00)', value: true },
              { label: '12 hour (1:00 PM)', value: false },
            ]}
          />
          <Choice
            store={store}
            name="feedRefreshMinutes"
            label="Fetch calendars from links every"
            choices={[1, 5, 10, 15, 30].map((minutes) => ({
              label: minutes === 1 ? '1 minute' : `${minutes} minutes`,
              value: minutes,
            }))}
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
          <GuestSuggestionsToggle store={store} />
          <MacContactsToggle store={store} />
          <Toggle store={store} name="showDeclined" label="Show declined events" />
          <Toggle store={store} name="showWorkingLocation" label="Show working location" />
        </Section>
        <Shortcuts store={store} />
        <Section title="Google project">
          <div className={ROW}>
            <span>Client ID and secret for signing in</span>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                void openGoogleSetup()
              }}
            >
              Change…
            </Button>
          </div>
        </Section>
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
