import type { Effect } from 'effect'

import type { CommandLineStatus } from '../shared/commands'
import { MENU_BAR_MAX_DAYS } from '../shared/types'
import { DAY_COUNTS } from './panning'
import { SIDEBAR_MODES, THEMES, type Settings } from './settings'

/** What Settings can do besides changing a setting. Each is the app's to carry out. */
export interface SettingsActions {
  testNotification: () => void
  openNotificationSettings: () => void
  /** Explains and signs in again; answers what to tell the user, or null when they stepped back. */
  enableGuestSuggestions: Effect.Effect<string | null>
  /** Explains and signs in again; answers what to tell the user, or null when they stepped back. */
  enableWorkspaceRooms: Effect.Effect<string | null>
  /** Asks macOS for Contacts when turned on, and saves what comes of it; answers whether macOS refused. */
  setMacContactSuggestions: (enabled: boolean) => Effect.Effect<boolean>
  openContactsPrivacySettings: () => void
  /** Asks macOS where this Mac is when turned on, and keeps the place; answers whether macOS refused. */
  setRealSun: (enabled: boolean) => Effect.Effect<boolean>
  openLocationPrivacySettings: () => void
  openGoogleSetup: () => void
  copyDebugInfo: Effect.Effect<void, { message: string }>
  /** Looks for a newer MyCal now; answers what to tell the user. */
  checkForUpdate: Effect.Effect<string>
  /** Puts the `mycal` command in /usr/local/bin, or takes it away; macOS asks for the password. */
  installCommandLine: Effect.Effect<CommandLineStatus, { message: string }>
  removeCommandLine: Effect.Effect<CommandLineStatus, { message: string }>
}

/** A person's account or the calendars of this Mac, as Settings lists them. */
export interface AccountLine {
  /** Two accounts can have one address, as a Google and an iCloud one. */
  id: string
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

/** The notes of each release. */
export const RELEASES_URL = 'https://github.com/ahmedelgabri/MyCal/releases'

export const SETTINGS_SECTIONS = [
  'General',
  'Calendar',
  'Events',
  'Appearance',
  'Layout',
  'Notifications',
  'Accounts',
  'Shortcuts',
  'About',
] as const
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number]

/** A row of Settings that can say how an action went. */
export type NoteRow = 'suggestGuests' | 'workspaceRooms' | 'suggestMacContacts' | 'realSun' | 'commandLine' | 'version'

/**
 * Where Settings opens: a section, the control to focus by its name, and what a row says, such as why an
 * action started elsewhere failed.
 */
export interface SettingsStart {
  section: SettingsSection
  focus?: string
  note?: { row: NoteRow; text: string }
}

export type BooleanSetting = { [K in keyof Settings]: Settings[K] extends boolean ? K : never }[keyof Settings]

/** A setting as Settings shows it, and where. */
export interface SettingSpec {
  label: string
  hint?: string
  section: SettingsSection
  /** The group it stands in, which the command menu also searches. */
  group: string
  /** Its name in the command menu, where the group is not there to explain the label. */
  command?: string
  /** It works only with a Google account, and is hidden without one. */
  google?: true
}

export interface ChoiceSpec<K extends keyof Settings> extends SettingSpec {
  choices: readonly { label: string; value: Settings[K] }[]
  /** In a list that drops down; otherwise the choices are all in view. */
  inList?: boolean
}

/** A choice as code that handles every choice sees it: its values are of no one setting's type. */
export interface AnyChoiceSpec extends SettingSpec {
  choices: readonly { label: string; value: unknown }[]
  inList?: boolean
}

export const TOGGLES = {
  openAtLogin: {
    label: 'Open at login',
    hint: 'MyCal starts in the menu bar, without a window.',
    section: 'General',
    group: 'General',
  },
  checkForUpdates: {
    label: 'Tell me about new versions',
    hint: 'Checks once a day. Nothing is installed without you.',
    section: 'General',
    group: 'General',
  },
  menuBarAllDay: {
    label: 'All-day events',
    hint: 'In the menu, above the others.',
    section: 'General',
    group: 'Menu bar',
    command: 'All-day events in the menu bar',
  },
  showWeekends: { label: 'Show weekends', section: 'Calendar', group: 'Week and time' },
  showWeekNumbers: { label: 'Show week numbers', section: 'Calendar', group: 'Week and time' },
  shadeWorkingHours: { label: 'Shade time outside working hours', section: 'Calendar', group: 'Working hours' },
  showDeclined: {
    label: 'Show declined events',
    hint: 'Dashed and struck through.',
    section: 'Events',
    group: 'What is shown',
  },
  showWorkingLocation: {
    label: 'Show working location',
    hint: 'Home or an office, as a label above the day.',
    section: 'Events',
    group: 'What is shown',
  },
  autoGoogleMeet: {
    label: 'Automatically add Google Meet to new events with guests',
    hint: 'On Google calendars. You can change this for each event.',
    section: 'Events',
    group: 'Guests',
    google: true,
  },
  suggestGuests: {
    label: 'Suggest guests from Google contacts',
    hint: 'Asks Google for one more permission.',
    section: 'Events',
    group: 'Guests',
    google: true,
  },
  suggestMacContacts: {
    label: 'Suggest guests from Contacts on this Mac',
    hint: 'macOS asks for permission the first time.',
    section: 'Events',
    group: 'Guests',
  },
  workspaceRooms: {
    label: "Rooms from your Workspace's list",
    hint: 'Without it, the room calendars you added in Google Calendar.',
    section: 'Events',
    group: 'Rooms',
    google: true,
  },
  suggestMapPlaces: {
    label: 'Suggest places from Apple Maps',
    hint: 'What you type in Location goes to Apple.',
    section: 'Events',
    group: 'Places',
  },
  sky: { label: 'Sky behind the logo', hint: 'Follows the time of day.', section: 'Appearance', group: 'Sky' },
  realSun: {
    label: 'Real sunrise and sunset',
    hint: 'Uses where this Mac is. When off: 6:00 to 19:30.',
    section: 'Appearance',
    group: 'Sky',
  },
  showUpNext: {
    label: 'Show Up next',
    hint: 'Quick actions for the next event today.',
    section: 'Layout',
    group: 'Sidebar',
  },
  sidebarHidden: { label: 'Hide sidebar', section: 'Layout', group: 'Sidebar' },
  revealSidebarAtEdge: {
    label: 'When hidden, show it at the window edge',
    hint: 'Move the pointer to the edge to see it.',
    section: 'Layout',
    group: 'Sidebar',
    command: 'Show the hidden sidebar at the window edge',
  },
  notifications: {
    label: 'Notify me before events',
    hint: 'At the alert times that each event has.',
    section: 'Notifications',
    group: 'Notifications',
  },
} as const satisfies Partial<Record<BooleanSetting, SettingSpec>>
export type ToggleSetting = keyof typeof TOGGLES

// November 1, 2026 is a Sunday, so day i of that week has getDay() === i.
const weekday = (day: number): { label: string; value: number } => ({
  label: new Date(2026, 10, 1 + day).toLocaleDateString(undefined, { weekday: 'long' }),
  value: day,
})

export type ChoiceSetting =
  | 'menuBarDays'
  | 'weekStart'
  | 'use24Hour'
  | 'dayCount'
  | 'feedRefreshMinutes'
  | 'appearance'
  | 'theme'
  | 'appIcon'
  | 'animations'
  | 'animationFeel'
  | 'sidebarMode'
  | 'sidebarSide'

export const CHOICES: { [K in ChoiceSetting]: ChoiceSpec<K> } = {
  menuBarDays: {
    label: 'Days in the menu',
    hint: 'Today, and the days after it.',
    section: 'General',
    group: 'Menu bar',
    command: "Days in the menu bar's menu",
    choices: Array.from({ length: MENU_BAR_MAX_DAYS }, (_, at) => ({
      label: at === 0 ? 'Today' : `${at + 1} days`,
      value: at + 1,
    })),
    inList: true,
  },
  weekStart: { label: 'Week starts on', section: 'Calendar', group: 'Week and time', choices: [1, 0, 6].map(weekday) },
  use24Hour: {
    label: 'Time format',
    section: 'Calendar',
    group: 'Week and time',
    choices: [
      { label: '13:00', value: true },
      { label: '1:00 PM', value: false },
    ],
  },
  dayCount: {
    label: 'Days in the days view',
    hint: 'Keys 2 to 6 change it while you look at the calendar.',
    section: 'Calendar',
    group: 'Week and time',
    choices: DAY_COUNTS.map((count) => ({ label: `${count} days`, value: count })),
    inList: true,
  },
  feedRefreshMinutes: {
    label: 'Fetch every',
    section: 'Events',
    group: 'Calendars from links',
    command: 'Fetch calendars from links every',
    choices: [1, 5, 10, 15, 30].map((minutes) => ({
      label: minutes === 1 ? '1 minute' : `${minutes} minutes`,
      value: minutes,
    })),
    inList: true,
  },
  appearance: {
    label: 'Light or dark',
    section: 'Appearance',
    group: 'Theme',
    choices: [
      { label: 'System', value: 'system' },
      { label: 'Light', value: 'light' },
      { label: 'Dark', value: 'dark' },
    ],
  },
  theme: {
    label: 'Theme',
    section: 'Appearance',
    group: 'Theme',
    choices: THEMES.map(({ name, label }) => ({ label, value: name })),
  },
  appIcon: {
    label: 'Dock icon',
    section: 'Appearance',
    group: 'Dock icon',
    choices: [{ label: 'Theme', value: 'theme' }, ...THEMES.map(({ name, label }) => ({ label, value: name }))],
  },
  animations: {
    label: 'Animations',
    section: 'Appearance',
    group: 'Motion',
    choices: [
      { label: 'On', value: 'on' },
      { label: 'Off', value: 'off' },
    ],
  },
  animationFeel: {
    label: 'Feel',
    hint: 'Natural takes its time. Snappy is about twice as fast and moves half as far. Has an effect only when animations run.',
    section: 'Appearance',
    group: 'Motion',
    command: 'Animation feel',
    choices: [
      { label: 'Natural', value: 'natural' },
      { label: 'Snappy', value: 'snappy' },
    ],
  },
  sidebarMode: {
    label: 'Show',
    section: 'Layout',
    group: 'Sidebar',
    command: 'Sidebar content',
    choices: SIDEBAR_MODES,
  },
  sidebarSide: {
    label: 'Position',
    section: 'Layout',
    group: 'Sidebar',
    command: 'Sidebar position',
    choices: [
      { label: 'Left', value: 'left' },
      { label: 'Right', value: 'right' },
    ],
  },
}
