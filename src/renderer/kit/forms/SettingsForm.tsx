import { Tabs } from '@base-ui/react/tabs'
import { useLayoutEffect, useState, type JSX, type ReactNode } from 'react'

import { DAY_COUNTS } from '../../panning'
import type { Settings } from '../../settings'
import { displayKey, keyFromEvent, resolveShortcuts, SHORTCUTS, type ShortcutAction } from '../../shortcut-keys'
import { Button } from '../Button'
import { Dialog } from '../Dialog'
import { TextField } from '../Field'
import { Link } from '../Link'
import { List } from '../List'
import { Switch } from '../Switch'

const NOTHING_TO_CLEAN_UP = (): void => {
  // An effect with nothing to undo.
}

type BooleanSetting = { [K in keyof Settings]: Settings[K] extends boolean ? K : never }[keyof Settings]

/** What Settings can do besides changing a setting. Each is the app's to carry out. */
export interface SettingsActions {
  testNotification: () => void
  openNotificationSettings: () => void
  /** Explains and signs in again; resolves with what to tell the user, or null when they stepped back. */
  enableGuestSuggestions: () => Promise<string | null>
  /** Asks macOS for Contacts when turned on; resolves with whether MyCal may read them. */
  setMacContactSuggestions: (enabled: boolean) => Promise<boolean>
  openContactsPrivacySettings: () => void
  openGoogleSetup: () => void
}

interface Props {
  settings: Settings
  /** Changes apply as soon as they are made. */
  onChange: (change: Partial<Settings>) => void
  actions: SettingsActions
}

const ROW = 'flex min-h-8 items-center justify-between gap-4'

function Toggle({ settings, onChange, name, label }: Props & { name: BooleanSetting; label: string }): JSX.Element {
  return (
    <label className={ROW}>
      <span>{label}</span>
      <Switch
        name={name}
        checked={settings[name]}
        onCheckedChange={(checked) => {
          onChange({ [name]: checked })
        }}
      />
    </label>
  )
}

function Choice<K extends keyof Settings>({
  settings,
  onChange,
  name,
  label,
  choices,
}: Props & { name: K; label: string; choices: { label: string; value: Settings[K] }[] }): JSX.Element {
  // The list works with text values; a setting can be a number or a boolean, so each choice goes by its place.
  return (
    <div className={ROW}>
      <span>{label}</span>
      <List
        label={label}
        name={name}
        value={String(choices.findIndex((c) => c.value === settings[name]))}
        options={choices.map((choice, i) => ({ label: choice.label, value: String(i) }))}
        onChange={(index) => {
          const picked = choices[Number(index)]
          if (picked) onChange({ [name]: picked.value })
        }}
      />
    </div>
  )
}

function TimeInput({
  settings,
  onChange,
  name,
  label,
}: Props & { name: 'workStart' | 'workEnd'; label: string }): JSX.Element {
  return (
    <TextField
      type="time"
      className="w-auto"
      name={name}
      aria-label={label}
      value={settings[name]}
      onChange={(e) => {
        if (e.currentTarget.value !== '') onChange({ [name]: e.currentTarget.value })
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
function Shortcuts({ settings, onChange }: Props): JSX.Element {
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
      const next: Partial<Record<ShortcutAction, string>> = { ...settings.shortcuts, [recording]: pressed }
      for (const other of SHORTCUTS) {
        if (other.action !== recording && keys[other.action] === pressed) next[other.action] = ''
      }
      onChange({ shortcuts: next })
      setRecording(null)
    }
    window.addEventListener('keydown', record, true)
    return (): void => {
      window.removeEventListener('keydown', record, true)
    }
  }, [recording, keys, settings.shortcuts, onChange])

  return (
    <>
      {SHORTCUTS.map(({ action, label }) => (
        <div className={ROW} key={action}>
          <span>{label}</span>
          <Button
            look={recording === action ? 'primary' : 'plain'}
            size="s"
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
        size="s"
        className="self-start"
        onClick={() => {
          onChange({ shortcuts: {} })
        }}
      >
        Restore default shortcuts
      </Button>
    </>
  )
}

/** Turning it on needs the user's say and a new sign-in, so it is no plain switch. */
function GuestSuggestionsToggle({ settings, onChange, actions }: Props): JSX.Element {
  const { suggestGuests } = settings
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
            if (checked) void actions.enableGuestSuggestions().then(setNote)
            // Off also makes MyCal forget the contacts it read.
            else onChange({ suggestGuests: false })
          }}
        />
      </label>
      {note !== null && <p className="text-xs whitespace-pre-line text-(--mc-text-2)">{note}</p>}
    </>
  )
}

/** macOS decides whether a notification shows, and tells MyCal nothing: the user has to look. */
function NotificationCheck({ actions }: Pick<Props, 'actions'>): JSX.Element {
  return (
    <div className={ROW}>
      <span className="text-xs text-(--mc-text-2)">Nothing showed? Allow MyCal in the macOS settings.</span>
      <span className="flex gap-2">
        <Button
          size="s"
          onClick={() => {
            actions.testNotification()
          }}
        >
          Send a test
        </Button>
        <Button
          size="s"
          onClick={() => {
            actions.openNotificationSettings()
          }}
        >
          macOS settings
        </Button>
      </span>
    </div>
  )
}

/** Turning it on needs the macOS permission; without it the switch goes back to off and says why. */
function MacContactsToggle({ settings, onChange, actions }: Props): JSX.Element {
  const { suggestMacContacts } = settings
  const [refused, setRefused] = useState(false)
  const set = async (enabled: boolean): Promise<void> => {
    const granted = await actions.setMacContactSuggestions(enabled)
    onChange({ suggestMacContacts: enabled && granted })
    setRefused(enabled && !granted)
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
        <p className="text-xs text-(--mc-text-2)">
          macOS does not let MyCal read Contacts.{' '}
          <button
            type="button"
            className="underline"
            onClick={() => {
              actions.openContactsPrivacySettings()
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

/** A person's account or the calendars of this Mac, as Settings lists them. */
export interface AccountLine {
  name: string
  /** Where it is from and how many calendars it has, such as "Google, 3 calendars". */
  detail: string
}

const SECTIONS = [
  'General',
  'Calendar',
  'Events',
  'Appearance',
  'Notifications',
  'Accounts',
  'Shortcuts',
  'About',
] as const

/** One section of Settings: its name, a line that says what it holds, and its settings. */
function Pane({
  name,
  about,
  children,
}: {
  name: (typeof SECTIONS)[number]
  about: string
  children: ReactNode
}): JSX.Element {
  return (
    <Tabs.Panel value={name} className="flex min-w-0 flex-col gap-1.5 overflow-y-auto p-5 outline-none">
      <h3 className="font-(family-name:--mc-display) text-sm font-(--mc-display-weight)">{name}</h3>
      <p className="mb-2 text-(--mc-text-2)">{about}</p>
      {children}
    </Tabs.Panel>
  )
}

/**
 * Every setting, a section at a time: the sections are listed at the left, so each has room and one more
 * does not make the dialog longer. Changes apply as soon as they are made; the dialog only closes.
 */
export function SettingsForm({
  onClose,
  accounts,
  version,
  ...all
}: Props & {
  accounts: AccountLine[]
  /** The MyCal that runs, such as "0.2.0-260". */
  version: string
  onClose: () => void
}): JSX.Element {
  return (
    <Dialog
      title="Settings"
      hideTitle
      width="settings"
      className="h-[34rem] grid-cols-[11rem_1fr] grid-rows-1 gap-0 overflow-hidden p-0"
      closeButton
      onClose={() => {
        onClose()
      }}
    >
      <Tabs.Root defaultValue="General" orientation="vertical" className="contents">
        <Tabs.List className="flex flex-col gap-0.5 border-r border-(--mc-line) bg-(--mc-side) p-3">
          <span aria-hidden className="px-2 pb-2 font-(family-name:--mc-display) text-sm font-(--mc-display-weight)">
            Settings
          </span>
          {SECTIONS.map((name) => (
            <Tabs.Tab
              key={name}
              value={name}
              className="rounded-(--mc-r-s) px-2 py-1.5 text-left outline-none select-none hover:bg-(--mc-hover) focus-visible:ring-2 focus-visible:ring-(--mc-ring) aria-selected:bg-(--mc-selected) aria-selected:font-medium"
            >
              {name}
            </Tabs.Tab>
          ))}
        </Tabs.List>
        <Pane name="General" about="How MyCal starts and stays up to date.">
          <Toggle {...all} name="openAtLogin" label="Open at login, in the menu bar" />
          <Toggle {...all} name="checkForUpdates" label="Tell me when a newer MyCal is out" />
        </Pane>
        <Pane name="Calendar" about="What the calendar shows and how.">
          <Choice {...all} name="weekStart" label="Week starts on" choices={WEEKDAYS} />
          <Choice
            {...all}
            name="dayCount"
            label="Days in the days view (keys 2 to 6)"
            choices={DAY_COUNTS.map((count) => ({ label: `${count} days`, value: count }))}
          />
          <Choice
            {...all}
            name="use24Hour"
            label="Time format"
            choices={[
              { label: '24 hour (13:00)', value: true },
              { label: '12 hour (1:00 PM)', value: false },
            ]}
          />
          <Choice
            {...all}
            name="feedRefreshMinutes"
            label="Fetch calendars from links every"
            choices={[1, 5, 10, 15, 30].map((minutes) => ({
              label: minutes === 1 ? '1 minute' : `${minutes} minutes`,
              value: minutes,
            }))}
          />
          <Toggle {...all} name="showWeekends" label="Show weekends" />
          <Toggle {...all} name="showWeekNumbers" label="Show week numbers" />
          <Toggle {...all} name="shadeWorkingHours" label="Shade time outside working hours" />
          <div className={ROW}>
            <span>Working hours</span>
            <span className="flex items-center gap-1.5 text-(--mc-text-2)">
              <TimeInput {...all} name="workStart" label="Working hours start" />–
              <TimeInput {...all} name="workEnd" label="Working hours end" />
            </span>
          </div>
        </Pane>
        <Pane name="Events" about="Guests, and which events are drawn.">
          <GuestSuggestionsToggle {...all} />
          <MacContactsToggle {...all} />
          <Toggle {...all} name="showDeclined" label="Show declined events" />
          <Toggle {...all} name="showWorkingLocation" label="Show working location" />
        </Pane>
        <Pane name="Appearance" about="The look of the window, and how things move.">
          <Choice
            {...all}
            name="theme"
            label="Theme"
            choices={[
              { label: 'Classic', value: 'classic' },
              { label: 'Daylight', value: 'daylight' },
              { label: 'Pebble', value: 'pebble' },
            ]}
          />
          <Choice
            {...all}
            name="appearance"
            label="Light or dark"
            choices={[
              { label: 'System', value: 'system' },
              { label: 'Light', value: 'light' },
              { label: 'Dark', value: 'dark' },
            ]}
          />
          <Choice
            {...all}
            name="animations"
            label="Animations"
            choices={[
              { label: 'As macOS says', value: 'system' },
              { label: 'On', value: 'on' },
              { label: 'Off', value: 'off' },
            ]}
          />
          {all.settings.animations !== 'off' && (
            <Choice
              {...all}
              name="animationFeel"
              label="Animation feel"
              choices={[
                { label: 'Natural', value: 'natural' },
                { label: 'Snappy', value: 'snappy' },
              ]}
            />
          )}
          <Toggle {...all} name="sky" label="Sky behind the logo, by the time of day" />
          <h4 className="mt-3 text-(--mc-text-2)">Sidebar</h4>
          <Choice
            {...all}
            name="sidebarSide"
            label="Position"
            choices={[
              { label: 'Right', value: 'right' },
              { label: 'Left', value: 'left' },
            ]}
          />
          <Toggle {...all} name="sidebarHidden" label="Hide sidebar (⌘\\)" />
          <Toggle {...all} name="revealSidebarAtEdge" label="When hidden, show it at the window edge" />
        </Pane>
        <Pane name="Notifications" about="A message from macOS before an event starts.">
          <Toggle {...all} name="notifications" label="Notify me before events" />
          <NotificationCheck actions={all.actions} />
        </Pane>
        <Pane name="Accounts" about="Accounts are added and removed in the sidebar. This is what MyCal reads now.">
          {accounts.length === 0 && <p className="text-(--mc-text-2)">No account yet.</p>}
          {accounts.map((account) => (
            <div className={ROW} key={account.name}>
              <span className="min-w-0 truncate">{account.name}</span>
              <span className="shrink-0 text-(--mc-text-2)">{account.detail}</span>
            </div>
          ))}
          <h4 className="mt-3 text-(--mc-text-2)">Google project</h4>
          <div className={ROW}>
            <span>Client ID and secret for signing in</span>
            <Button
              size="s"
              onClick={() => {
                all.actions.openGoogleSetup()
              }}
            >
              Change…
            </Button>
          </div>
        </Pane>
        <Pane name="Shortcuts" about="Click a key, then press the new one. Escape leaves it as it is.">
          <Shortcuts {...all} />
        </Pane>
        <Pane name="About" about="A calendar for macOS that keeps your accounts in one quiet window.">
          <div className={ROW}>
            <span>Version</span>
            <span className="text-(--mc-text-2) select-text">{version}</span>
          </div>
          <div className={ROW}>
            <span>How to set up, and what is new</span>
            <Link href="https://github.com/ahmedelgabri/MyCal#readme">Open the guide</Link>
          </div>
        </Pane>
      </Tabs.Root>
    </Dialog>
  )
}
