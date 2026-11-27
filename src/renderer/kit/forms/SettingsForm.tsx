import { Tabs } from '@base-ui/react/tabs'
import { Effect } from 'effect'
import { useState, type ComponentType, type JSX, type ReactNode } from 'react'

import type { CommandLineStatus } from '../../../shared/commands'
import { MENU_BAR_MAX_DAYS } from '../../../shared/types'
import { listen } from '../../dom-effects'
import { useLatestRun, useLayoutScoped } from '../../dom-effects'
import { DAY_COUNTS } from '../../panning'
import type { Settings } from '../../settings'
import { displayKey, keyFromEvent, resolveShortcuts, SHORTCUTS, type ShortcutAction } from '../../shortcut-keys'
import { IconPicker } from '../AppIcon'
import { Button, buttonClass } from '../Button'
import { Key } from '../Chip'
import { Segmented } from '../Choices'
import { Dialog } from '../Dialog'
import { TextField } from '../Field'
import { Bell, CalendarIcon, Gear, Info, Keys, Lines, Looks, PersonIcon } from '../icons'
import { List } from '../List'
import { SettingGroup, SettingRow } from '../SettingRows'
import { Switch } from '../Switch'
import { ThemePicker } from '../ThemePicker'

type BooleanSetting = { [K in keyof Settings]: Settings[K] extends boolean ? K : never }[keyof Settings]

/** What Settings can do besides changing a setting. Each is the app's to carry out. */
export interface SettingsActions {
  testNotification: () => void
  openNotificationSettings: () => void
  /** Explains and signs in again; answers what to tell the user, or null when they stepped back. */
  enableGuestSuggestions: Effect.Effect<string | null>
  /** Explains and signs in again; answers what to tell the user, or null when they stepped back. */
  enableWorkspaceRooms: Effect.Effect<string | null>
  /** Asks macOS for Contacts when turned on; answers whether MyCal may read them. */
  setMacContactSuggestions: (enabled: boolean) => Effect.Effect<boolean>
  openContactsPrivacySettings: () => void
  /** Asks macOS where this Mac is when turned on, and keeps the place; answers whether MyCal may know it. */
  setRealSun: (enabled: boolean) => Effect.Effect<boolean>
  openLocationPrivacySettings: () => void
  openGoogleSetup: () => void
  copyDebugInfo: () => void
  /** Looks for a newer MyCal now; answers what to tell the user. */
  checkForUpdate: Effect.Effect<string>
  /** Puts the `mycal` command in /usr/local/bin, or takes it away; macOS asks for the password. */
  installCommandLine: Effect.Effect<CommandLineStatus, { message: string }>
  removeCommandLine: Effect.Effect<CommandLineStatus, { message: string }>
}

interface Props {
  settings: Settings
  /** Changes apply as soon as they are made. */
  onChange: (change: Partial<Settings>) => void
  actions: SettingsActions
}

function Toggle({
  settings,
  onChange,
  name,
  label,
  hint,
}: Props & { name: BooleanSetting; label: string; hint?: string }): JSX.Element {
  return (
    <SettingRow name={label} hint={hint} asLabel>
      <Switch
        name={name}
        checked={settings[name]}
        onCheckedChange={(checked) => {
          onChange({ [name]: checked })
        }}
      />
    </SettingRow>
  )
}

/** One of a few values: all in view when they are two or three short words, in a list when they are more. */
function Choice<K extends keyof Settings>({
  settings,
  onChange,
  name,
  label,
  hint,
  choices,
  inList = false,
}: Props & {
  name: K
  label: string
  hint?: string
  choices: { label: string; value: Settings[K] }[]
  inList?: boolean
}): JSX.Element {
  // The controls work with text values; a setting can be a number or a boolean, so each choice goes by its place.
  const Control = inList ? List : Segmented
  return (
    <SettingRow name={label} hint={hint}>
      <Control
        label={label}
        name={name}
        value={String(choices.findIndex((c) => c.value === settings[name]))}
        options={choices.map((choice, i) => ({ label: choice.label, value: String(i) }))}
        onChange={(index: string) => {
          const picked = choices[Number(index)]
          if (picked) onChange({ [name]: picked.value })
        }}
      />
    </SettingRow>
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
const weekday = (day: number): { label: string; value: number } => ({
  label: new Date(2026, 10, 1 + day).toLocaleDateString(undefined, { weekday: 'long' }),
  value: day,
})
const WEEK_STARTS = [1, 0, 6].map(weekday)
const MENU_BAR_DAYS = Array.from({ length: MENU_BAR_MAX_DAYS }, (_, at) => ({
  label: at === 0 ? 'Today' : `${at + 1} days`,
  value: at + 1,
}))
/**
 * One row per action with its key. Click a key, then press the new one; Escape cancels. A key already in
 * use moves to the new action, and the action that had it is left without one.
 */
function Shortcuts({ settings, onChange }: Props): JSX.Element {
  const [recording, setRecording] = useState<ShortcutAction | null>(null)
  const keys = resolveShortcuts(settings.shortcuts)

  // A layout effect listens as soon as the button says "Press keys…"; a plain effect waits for the next frame.
  useLayoutScoped(() => {
    if (recording === null) return Effect.void
    return listen(
      window,
      'keydown',
      (e) =>
        Effect.sync(() => {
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
        }),
      { capture: true },
    )
  }, [recording, keys, settings.shortcuts, onChange])

  return (
    <>
      <SettingGroup title="Keyboard shortcuts" lead="Click a key, then press the new one. Escape leaves it as it is.">
        {SHORTCUTS.map(({ action, label }) => (
          <SettingRow name={label} key={action}>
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
          </SettingRow>
        ))}
      </SettingGroup>
      <Button
        look="quiet"
        size="s"
        className="-mt-2 self-start"
        onClick={() => {
          onChange({ shortcuts: {} })
        }}
      >
        Reset all to the defaults
      </Button>
    </>
  )
}

/** Turning it on needs the user's say and a new sign-in, so it is no plain switch. */
function GuestSuggestionsToggle({ settings, onChange, actions }: Props): JSX.Element {
  const { suggestGuests } = settings
  const [note, setNote] = useState<string | null>(null)
  const run = useLatestRun()
  return (
    <SettingRow
      name="Suggest guests from Google contacts"
      hint={note ?? 'Asks Google for one more permission.'}
      asLabel
    >
      <Switch
        name="suggestGuests"
        checked={suggestGuests}
        onCheckedChange={(checked) => {
          setNote(null)
          if (checked) run(actions.enableGuestSuggestions.pipe(Effect.map(setNote)))
          // Off also makes MyCal forget the contacts it read.
          else onChange({ suggestGuests: false })
        }}
      />
    </SettingRow>
  )
}

/** As for guest suggestions: turning it on needs the user's say and a new sign-in. */
function WorkspaceRoomsToggle({ settings, onChange, actions }: Props): JSX.Element {
  const [note, setNote] = useState<string | null>(null)
  const run = useLatestRun()
  return (
    <SettingRow
      name="Rooms from your Workspace's list"
      hint={note ?? 'Without it, the room calendars you added in Google Calendar.'}
      asLabel
    >
      <Switch
        name="workspaceRooms"
        checked={settings.workspaceRooms}
        onCheckedChange={(checked) => {
          setNote(null)
          if (checked) run(actions.enableWorkspaceRooms.pipe(Effect.map(setNote)))
          else onChange({ workspaceRooms: false })
        }}
      />
    </SettingRow>
  )
}

/** macOS decides whether a notification shows, and tells MyCal nothing: the user has to look. */
function NotificationCheck({ actions }: Pick<Props, 'actions'>): JSX.Element {
  return (
    <SettingRow name="Nothing showed?" hint="macOS may not allow MyCal to send notifications yet.">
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
          Open macOS settings
        </Button>
      </span>
    </SettingRow>
  )
}

/** Turning it on needs the macOS permission; without it the switch goes back to off and says why. */
function MacContactsToggle({ settings, onChange, actions }: Props): JSX.Element {
  const { suggestMacContacts } = settings
  const [refused, setRefused] = useState(false)
  const run = useLatestRun()
  const set = (enabled: boolean): void => {
    run(
      actions.setMacContactSuggestions(enabled).pipe(
        Effect.flatMap((granted) =>
          Effect.sync(() => {
            onChange({ suggestMacContacts: enabled && granted })
            setRefused(enabled && !granted)
          }),
        ),
      ),
    )
  }
  return (
    <SettingRow
      name="Suggest guests from Contacts on this Mac"
      hint={
        refused ? (
          <>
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
          </>
        ) : (
          'macOS asks for permission the first time.'
        )
      }
    >
      {/* The hint can hold a button, and a label would give its click to that button. */}
      <Switch
        name="suggestMacContacts"
        aria-label="Suggest guests from Contacts on this Mac"
        checked={suggestMacContacts}
        onCheckedChange={(checked) => {
          set(checked)
        }}
      />
    </SettingRow>
  )
}

/** The sky by the real sunrise and sunset. It needs to know where the Mac is; without that it stays off and says why. */
function RealSunToggle({ settings, actions }: Props): JSX.Element {
  const [refused, setRefused] = useState(false)
  const run = useLatestRun()
  const set = (enabled: boolean): void => {
    run(
      actions.setRealSun(enabled).pipe(
        Effect.flatMap((allowed) =>
          Effect.sync(() => {
            setRefused(enabled && !allowed)
          }),
        ),
      ),
    )
  }
  return (
    <SettingRow
      name="Real sunrise and sunset"
      hint={
        refused ? (
          <>
            macOS does not let MyCal know where this Mac is, so the sky keeps its fixed hours.{' '}
            <button
              type="button"
              className="underline"
              onClick={() => {
                actions.openLocationPrivacySettings()
              }}
            >
              Open Privacy settings
            </button>{' '}
            and turn MyCal on under Location Services, then try again.
          </>
        ) : (
          'Uses where this Mac is. When off: 6:00 to 19:30.'
        )
      }
    >
      {/* The hint can hold a button, and a label would give its click to that button. */}
      <Switch
        name="realSun"
        aria-label="Real sunrise and sunset"
        checked={settings.realSun}
        onCheckedChange={(checked) => {
          set(checked)
        }}
      />
    </SettingRow>
  )
}

/** A person's account or the calendars of this Mac, as Settings lists them. */
export interface AccountLine {
  name: string
  /** Where it is from and how many calendars it has, such as "Google, 3 calendars". */
  detail: string
  /** What can be done about it here, such as "Sign out". */
  action?: { label: string; run: () => void }
}

/** The Google project MyCal signs in with, as Settings shows it. */
export interface GoogleProjectLine {
  /** The client ID, or why there is none to show. */
  detail: string
  /** "Change…", or "Set up…" when MyCal has no project yet. */
  action: string
}

const SECTIONS = [
  { name: 'General', Icon: Gear },
  { name: 'Calendar', Icon: CalendarIcon },
  { name: 'Events', Icon: Lines },
  { name: 'Appearance', Icon: Looks },
  { name: 'Notifications', Icon: Bell },
  { name: 'Accounts', Icon: PersonIcon },
  { name: 'Shortcuts', Icon: Keys },
  { name: 'About', Icon: Info },
] as const satisfies readonly { name: string; Icon: ComponentType<{ className?: string }> }[]

/** One section of Settings: its groups, each with its own heading. */
function Pane({ name, children }: { name: (typeof SECTIONS)[number]['name']; children: ReactNode }): JSX.Element {
  return (
    <Tabs.Panel value={name} className="flex min-w-0 flex-col overflow-y-auto px-7 py-5 outline-none">
      {children}
    </Tabs.Panel>
  )
}

/** A command as it is typed in Terminal. */
const Code = ({ children }: { children: ReactNode }): JSX.Element => (
  <code className="rounded-[4px] bg-(--mc-field) px-1">{children}</code>
)

const COMMAND_HINTS: Record<CommandLineStatus['state'], (dir: string) => ReactNode> = {
  none: (dir) =>
    `Lists your events, names the next one and opens one from its link. macOS asks for your password to put it in ${dir}.`,
  installed: (dir) => (
    <>
      Installed in {dir}. Try <Code>mycal events</Code> in Terminal.
    </>
  ),
  homebrew: () => (
    <>
      Homebrew installed it with MyCal. Try <Code>mycal events</Code> in Terminal.
    </>
  ),
  unavailable: () => 'It comes with MyCal as installed; this build has none.',
}

/** The `mycal` command: installed from here into /usr/local/bin, or by Homebrew with MyCal. */
function CommandLineRow({
  status: given,
  actions,
}: Pick<Props, 'actions'> & { status: CommandLineStatus }): JSX.Element {
  const [status, setStatus] = useState(given)
  const [failure, setFailure] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const run = useLatestRun()
  const change = (action: Effect.Effect<CommandLineStatus, { message: string }>): void => {
    setBusy(true)
    setFailure(null)
    run(
      action.pipe(
        Effect.match({
          onSuccess: setStatus,
          onFailure: (error) => {
            setFailure(error.message)
          },
        }),
        Effect.ensuring(
          Effect.sync(() => {
            setBusy(false)
          }),
        ),
      ),
    )
  }
  const button =
    status.state === 'none'
      ? { label: 'Install…', action: actions.installCommandLine }
      : status.state === 'installed'
        ? { label: 'Remove…', action: actions.removeCommandLine }
        : null
  return (
    <SettingRow
      name={
        <>
          The <Code>mycal</Code> command
        </>
      }
      hint={
        failure === null ? COMMAND_HINTS[status.state](status.dir) : <span className="text-(--mc-bad)">{failure}</span>
      }
    >
      {button && (
        <Button
          size="s"
          disabled={busy}
          onClick={() => {
            change(button.action)
          }}
        >
          {button.label}
        </Button>
      )}
    </SettingRow>
  )
}

/** The version that runs, and a look for a newer one when the user asks. */
function VersionRow({ version, actions }: Pick<Props, 'actions'> & { version: string }): JSX.Element {
  const [found, setFound] = useState<string | null>(null)
  const [checking, setChecking] = useState(false)
  const run = useLatestRun()
  return (
    <SettingRow name={`Version ${version}`} hint={found ?? undefined}>
      <Button
        size="s"
        disabled={checking}
        onClick={() => {
          setChecking(true)
          run(
            actions.checkForUpdate.pipe(
              Effect.map(setFound),
              Effect.ensuring(
                Effect.sync(() => {
                  setChecking(false)
                }),
              ),
            ),
          )
        }}
      >
        Check now
      </Button>
    </SettingRow>
  )
}

/**
 * Every setting, a section at a time: the sections are listed at the left, so each has room and one more
 * does not make the dialog longer. Changes apply as soon as they are made; the dialog only closes.
 */
export function SettingsForm({
  onClose,
  accounts,
  project,
  version,
  commandLine,
  ...all
}: Props & {
  accounts: AccountLine[]
  project: GoogleProjectLine
  /** Whether the `mycal` command is on PATH; the row waits until MyCal has said. */
  commandLine?: CommandLineStatus
  /** The MyCal that runs, such as "0.2.0-260". */
  version: string
  onClose: () => void
}): JSX.Element {
  return (
    <Dialog
      title="Settings"
      hideTitle
      width="settings"
      className="h-[580px] grid-cols-[208px_1fr] grid-rows-1 gap-0 overflow-hidden p-0"
      closeButton
      onClose={() => {
        onClose()
      }}
    >
      <Tabs.Root defaultValue="General" orientation="vertical" className="contents">
        <Tabs.List className="flex flex-col gap-0.5 border-r border-(--mc-line) bg-(--mc-side) px-2.5 py-4">
          <span
            aria-hidden
            className="mx-2 mb-2.5 font-(family-name:--mc-display) text-[17px] font-(--mc-display-weight)"
          >
            Settings
          </span>
          {SECTIONS.map(({ name, Icon }) => (
            <Tabs.Tab
              key={name}
              value={name}
              className="flex items-center gap-[9px] rounded-(--mc-r-s) px-[9px] py-[7px] text-left text-(--mc-text-2) outline-none select-none hover:bg-(--mc-hover) focus-visible:ring-2 focus-visible:ring-(--mc-ring) aria-selected:bg-(--mc-surface) aria-selected:font-semibold aria-selected:text-(--mc-text) aria-selected:shadow-[0_0_0_1px_var(--mc-line),0_1px_2px_#0000000f]"
            >
              <Icon className="size-4 shrink-0" />
              {name}
            </Tabs.Tab>
          ))}
          <span className="mt-auto px-[9px] text-[11.5px] text-(--mc-text-3) select-text">MyCal {version}</span>
        </Tabs.List>
        <Pane name="General">
          <SettingGroup title="General" lead="How MyCal starts and keeps itself up to date.">
            <Toggle
              {...all}
              name="openAtLogin"
              label="Open at login"
              hint="MyCal starts in the menu bar, without a window."
            />
            <Toggle
              {...all}
              name="checkForUpdates"
              label="Tell me about new versions"
              hint="Checks once a day. Nothing is installed without you."
            />
          </SettingGroup>
          <SettingGroup
            title="Menu bar"
            lead="The next event of today shows by the icon, and the events of the days you pick in its menu. A calendar's menu in the sidebar takes its events out."
          >
            <Choice
              {...all}
              name="menuBarDays"
              label="Days in the menu"
              hint="Today, and the days after it."
              choices={MENU_BAR_DAYS}
              inList
            />
            <Toggle {...all} name="menuBarAllDay" label="All-day events" hint="In the menu, above the others." />
          </SettingGroup>
          {commandLine && (
            <SettingGroup title="Command line" lead="Your events in Terminal and in scripts.">
              <CommandLineRow status={commandLine} actions={all.actions} />
            </SettingGroup>
          )}
        </Pane>
        <Pane name="Calendar">
          <SettingGroup title="Week and time" lead="These apply to every view.">
            <Choice {...all} name="weekStart" label="Week starts on" choices={WEEK_STARTS} />
            <Choice
              {...all}
              name="use24Hour"
              label="Time format"
              choices={[
                { label: '13:00', value: true },
                { label: '1:00 PM', value: false },
              ]}
            />
            <Choice
              {...all}
              name="dayCount"
              label="Days in the days view"
              hint="Keys 2 to 6 change it while you look at the calendar."
              choices={DAY_COUNTS.map((count) => ({ label: `${count} days`, value: count }))}
              inList
            />
            <Toggle {...all} name="showWeekends" label="Show weekends" />
            <Toggle {...all} name="showWeekNumbers" label="Show week numbers" />
          </SettingGroup>
          <SettingGroup title="Working hours" lead="Time outside them is shaded in the day and week views.">
            <Toggle {...all} name="shadeWorkingHours" label="Shade time outside working hours" />
            <SettingRow name="Working hours">
              <span className="flex items-center gap-1.5">
                <TimeInput {...all} name="workStart" label="Working hours start" />
                <span className="text-(--mc-text-3)">to</span>
                <TimeInput {...all} name="workEnd" label="Working hours end" />
              </span>
            </SettingRow>
          </SettingGroup>
        </Pane>
        <Pane name="Events">
          <SettingGroup title="What is shown" lead="Events that some people want out of the way.">
            <Toggle {...all} name="showDeclined" label="Show declined events" hint="Dashed and struck through." />
            <Toggle
              {...all}
              name="showWorkingLocation"
              label="Show working location"
              hint="Home or an office, as a label above the day."
            />
          </SettingGroup>
          <SettingGroup title="Guests" lead="Where the suggestions come from while you type a name.">
            <GuestSuggestionsToggle {...all} />
            <MacContactsToggle {...all} />
          </SettingGroup>
          <SettingGroup title="Rooms" lead="Where the rooms come from while you type one, on a Google calendar.">
            <WorkspaceRoomsToggle {...all} />
          </SettingGroup>
          <SettingGroup
            title="Places"
            lead="Where the suggestions come from while you type a location. Places of your past events always are."
          >
            <Toggle
              {...all}
              name="suggestMapPlaces"
              label="Suggest places from Apple Maps"
              hint="What you type in Location goes to Apple."
            />
          </SettingGroup>
          <SettingGroup title="Calendars from links" lead="How often MyCal reads them again.">
            <Choice
              {...all}
              name="feedRefreshMinutes"
              label="Fetch every"
              choices={[1, 5, 10, 15, 30].map((minutes) => ({
                label: minutes === 1 ? '1 minute' : `${minutes} minutes`,
                value: minutes,
              }))}
              inList
            />
          </SettingGroup>
        </Pane>
        <Pane name="Appearance">
          <SettingGroup title="Theme" lead="MyCal follows macOS unless you say otherwise.">
            {/* First: it changes how the pictures below look. */}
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
            {/* The themes as pictures, as the first run shows them: a name says little to someone who has not tried one. */}
            <div className="p-3.5">
              <ThemePicker
                across={4}
                value={all.settings.theme}
                onChange={(theme) => {
                  all.onChange({ theme })
                }}
              />
            </div>
          </SettingGroup>
          <SettingGroup title="Dock icon" lead="When MyCal is closed, macOS shows the Classic icon.">
            <div className="p-3.5">
              <IconPicker
                value={all.settings.appIcon}
                theme={all.settings.theme}
                onChange={(appIcon) => {
                  all.onChange({ appIcon })
                }}
              />
            </div>
          </SettingGroup>
          <SettingGroup title="Sky" lead="At the top left of the window.">
            <Toggle {...all} name="sky" label="Sky behind the logo" hint="Follows the time of day." />
            {all.settings.sky && <RealSunToggle {...all} />}
          </SettingGroup>
          <SettingGroup title="Motion" lead="How things open, close and move.">
            <Choice
              {...all}
              name="animations"
              label="Animations"
              hint="Follow macOS obeys “Reduce motion” in the macOS settings."
              choices={[
                { label: 'Follow macOS', value: 'system' },
                { label: 'On', value: 'on' },
                { label: 'Off', value: 'off' },
              ]}
            />
            <Choice
              {...all}
              name="animationFeel"
              label="Feel"
              hint="Natural takes its time. Snappy is about twice as fast and moves half as far. Has an effect only when animations run."
              choices={[
                { label: 'Natural', value: 'natural' },
                { label: 'Snappy', value: 'snappy' },
              ]}
            />
          </SettingGroup>
          <SettingGroup title="Sidebar" lead="The list of calendars and the small month.">
            <Choice
              {...all}
              name="sidebarSide"
              label="Position"
              choices={[
                { label: 'Left', value: 'left' },
                { label: 'Right', value: 'right' },
              ]}
            />
            <SettingRow name="Hide sidebar" asLabel>
              <Key>{displayKey(resolveShortcuts(all.settings.shortcuts).toggleSidebar)}</Key>
              <Switch
                name="sidebarHidden"
                checked={all.settings.sidebarHidden}
                onCheckedChange={(checked) => {
                  all.onChange({ sidebarHidden: checked })
                }}
              />
            </SettingRow>
            <Toggle
              {...all}
              name="revealSidebarAtEdge"
              label="When hidden, show it at the window edge"
              hint="Move the pointer to the edge to see it."
            />
          </SettingGroup>
        </Pane>
        <Pane name="Notifications">
          <SettingGroup title="Notifications" lead="A message from macOS before an event starts.">
            <Toggle
              {...all}
              name="notifications"
              label="Notify me before events"
              hint="At the alert times that each event has."
            />
            <NotificationCheck actions={all.actions} />
          </SettingGroup>
        </Pane>
        <Pane name="Accounts">
          <SettingGroup title="Accounts" lead="Add and remove accounts in the sidebar. This list is for a quick look.">
            {accounts.length === 0 && <SettingRow name="No account yet." />}
            {accounts.map(({ name, detail, action }) => (
              <SettingRow name={name} hint={detail} key={name}>
                {action && (
                  <Button size="s" aria-label={`${action.label}: ${name}`} onClick={action.run}>
                    {action.label}
                  </Button>
                )}
              </SettingRow>
            ))}
          </SettingGroup>
          <SettingGroup title="Google project" lead="The client ID and secret that MyCal signs in to Google with.">
            <SettingRow name="Client ID" hint={project.detail}>
              <Button
                size="s"
                onClick={() => {
                  all.actions.openGoogleSetup()
                }}
              >
                {project.action}
              </Button>
            </SettingRow>
          </SettingGroup>
        </Pane>
        <Pane name="Shortcuts">
          <Shortcuts {...all} />
        </Pane>
        <Pane name="About">
          <SettingGroup title="About MyCal" lead="A personal calendar for macOS.">
            <VersionRow version={version} actions={all.actions} />
            <SettingRow name="What is new" hint="The notes of each release.">
              <a
                href="https://github.com/ahmedelgabri/MyCal/releases"
                target="_blank"
                rel="noreferrer"
                className={buttonClass({ size: 's' })}
              >
                Open
              </a>
            </SettingRow>
            <SettingRow name="Report a problem" hint="Copies details about this Mac and MyCal, without your events.">
              <Button
                size="s"
                onClick={() => {
                  all.actions.copyDebugInfo()
                }}
              >
                Copy debug info
              </Button>
            </SettingRow>
          </SettingGroup>
        </Pane>
      </Tabs.Root>
    </Dialog>
  )
}
