import { Schema } from 'effect'

import { CommandCalendarSchema, type CommandCalendar, type CommandLineStatus } from './commands'
import type { SentError } from './errors'
import {
  BlockModeSchema,
  EditScopeSchema,
  EventChangeSchema,
  EventFieldsSchema,
  EventKeySchema,
  EventIntentSchema,
  GoogleClientSchema,
  ImportedEventSchema,
  InviteReplySchema,
  NotificationPrefsSchema,
  MenuBarPrefsSchema,
  ProviderSchema,
  WorkingLocationChangeSchema,
} from './types'
import type {
  Account,
  AccountsResult,
  BlockMode,
  CalendarEvent,
  CalendarFeed,
  FeedPreview,
  Contact,
  PlaceSuggestion,
  RoomSuggestion,
  CurrentRepeat,
  EditScope,
  EventChange,
  EventFields,
  EventKey,
  EventIntent,
  EventsResult,
  GoogleClient,
  GoogleClientStatus,
  ImportFile,
  ImportResult,
  ImportedEvent,
  InviteReply,
  MacAccess,
  MacPlace,
  MacCalendars,
  NotificationPrefs,
  MenuBarPrefs,
  Provider,
  SyncStatus,
  Update,
  WorkingLocationChange,
} from './types'

/** Blocks the user is asked about: how many, and a fingerprint the answer carries, so it applies to those only. */
export interface AskedBlocks {
  count: number
  batch: string
}

/**
 * The original a block was shown for, when the user removes the block: its key, and its UID (from the
 * original) or the UID's hash (from the block's tag), so a block bound to another event since is left alone.
 */
const BlockOriginSchema = Schema.Struct({
  ...EventKeySchema.fields,
  uid: Schema.optional(Schema.String),
  uidh: Schema.optional(Schema.String),
})
export type BlockOrigin = typeof BlockOriginSchema.Type

/** What the window asks the main process for, as `window.calendar`. A failure rejects with its typed error. */
export interface CalendarApi {
  /** Accounts with their calendars. Fetches each account's calendar list from its provider. */
  listAccounts(): Promise<AccountsResult>
  addAccount(provider: Provider): Promise<Account>
  connectICloud(email: string, password: string, reconnectId?: string): Promise<Account>
  /**
   * Removes an account from this Mac. With `deleteBlocks`, the `batch` of `blocksFromAccount` the user
   * answered, first deletes those blocks; a notice says how many could not be deleted.
   */
  removeAccount(id: string, deleteBlocks?: string): Promise<void>
  /** The blocks made from the account's events that MyCal knows (there may be more), to ask about. */
  blocksFromAccount(id: string): Promise<AskedBlocks>
  /** The block deletes that wait for the user's answer. */
  heldBlocks(): Promise<AskedBlocks>
  /**
   * The user's answer to "MyCal wants to delete N blocks", for the `batch` that question named. Answers
   * how many blocks MyCal could not check, and so left waiting.
   */
  answerHeldBlocks(choice: 'delete' | 'keep', batch: string): Promise<number>
  /** Block deletes wait for the user's answer. */
  onHeldBlocks(listener: (held: AskedBlocks) => void): void
  /** Signs in again to an account that is signed out. Opens the browser; resolves when the sign-in is done. */
  reconnectAccount(id: string): Promise<void>
  /** Opens the page of the sign-in that waits in the browser once more, for the user who lost it. */
  reopenSignIn(): Promise<void>
  /** An account was found signed out, or was signed in again; list the accounts again. */
  onAccountsChanged(listener: () => void): void
  /** Start and end are ISO 8601 instants. */
  events(start: string, end: string): Promise<EventsResult>
  createEvent(sourceId: string, fields: EventFields): Promise<CalendarEvent>
  /** Returns warnings about blocks that could not follow; the event itself was changed. */
  updateEvent(change: EventChange): Promise<string[]>
  dismissWriteIssue(key: number): Promise<void>
  /** `start` is the occurrence's current start; EventKit needs it to find the occurrence. Returns block warnings. */
  deleteEvent(
    sourceId: string,
    id: string,
    start: string,
    scope: EditScope,
    notifyGuests?: boolean,
    revision?: string,
    /** The UID of the event as the window showed it: the delete goes only to that event. */
    uid?: string,
  ): Promise<string[]>
  /**
   * Shows another person's calendar next to the user's, by its mail address. Without sharing, Google
   * only gives when the person is busy. `saved` keeps it in the sidebar for the next start.
   */
  lookUpPerson(address: string, saved: boolean): Promise<void>
  removePerson(sourceId: string): Promise<void>
  /** Keeps a person's calendar that was only looked up. */
  savePerson(sourceId: string): Promise<void>
  listFeeds(): Promise<CalendarFeed[]>
  /** Subscribes to the calendar at a link (https or webcal). An empty title takes the calendar's own name. */
  addFeed(link: string, title: string): Promise<CalendarFeed>
  /** Fetches a link and says what calendar it gives, without adding it. Fails as `addFeed` does. */
  previewFeed(link: string): Promise<FeedPreview>
  removeFeed(sourceId: string): Promise<void>
  /** Gives a calendar from a link the user's own name for it. */
  renameFeed(sourceId: string, title: string): Promise<void>
  /** A calendar read from a link started or stopped failing; list them again. */
  onFeedsChanged(listener: () => void): void
  /** How often, in minutes, MyCal fetches the calendars it reads from links. */
  setFeedRefreshMinutes(minutes: number): Promise<void>
  /** How an existing event repeats, read from its series. `start` is the occurrence's start. */
  repeatOf(event: EventKey, start: string): Promise<CurrentRepeat>
  /** Turns guest suggestions from the accounts' contacts on or off. Off also forgets the contacts MyCal read. */
  setContactSuggestions(enabled: boolean): Promise<void>
  /** Whether MyCal asks Google for the Workspace's list of rooms; the next sign-in asks for the permission. */
  setWorkspaceRooms(enabled: boolean): Promise<void>
  /**
   * Turns guest suggestions from macOS Contacts on or off. Turning it on asks macOS for access the first
   * time; the answer comes back, and it stays off unless that is `granted`.
   */
  setMacContactSuggestions(enabled: boolean): Promise<MacAccess>
  openContactsPrivacySettings(): Promise<void>
  /**
   * Where this Mac is, for the sky's real sunrise and sunset. With `ask`, macOS shows its prompt the first
   * time; without, the place is read only when the user allowed it before.
   */
  macPlace(ask: boolean): Promise<MacPlace>
  openLocationPrivacySettings(): Promise<void>
  /** People whose name or address has the text, to suggest as guests. */
  searchContacts(text: string): Promise<Contact[]>
  /** People whose name or address has the text and whose calendar an account may see, to show it. */
  searchPeople(text: string): Promise<Contact[]>
  /** Rooms for an event on this Google calendar whose name has the text, each with whether it is free then. */
  searchRooms(sourceId: string, text: string, start: string, end: string): Promise<RoomSuggestion[]>
  /** Places that match the text, to suggest as an event's location; with `maps`, also from Apple Maps. */
  searchPlaces(text: string, maps: boolean): Promise<PlaceSuggestion[]>
  /** Changes one day's Google working location entry, or removes it for that day with null. */
  setWorkingLocation(event: EventKey, change: WorkingLocationChange | null): Promise<void>
  /** Answers an invitation on a Google calendar, for one occurrence or the series, with an optional note. */
  respond(event: EventIntent, reply: InviteReply, scope: EditScope, note?: string): Promise<void>
  /** Moves an event to another calendar of the same account, or between calendars on this Mac. */
  moveEvent(event: EventIntent, start: string, targetSourceId: string): Promise<void>
  /** Creates a linked block for `source` on another calendar. */
  blockEvent(source: EventKey, fields: EventFields, targetSourceId: string, mode: BlockMode): Promise<void>
  /** `of`: the original the window showed the block for; nothing is deleted when it is bound to another now. */
  removeBlock(block: EventKey, start: string, of?: BlockOrigin): Promise<void>
  /** @deprecated Calendars on this Mac go away on 1 January 2027 (#233). Remove this with them. */
  macCalendars(): Promise<MacCalendars>
  /**
   * Shows the macOS permission prompt the first time; later calls only report the status.
   *
   * @deprecated Calendars on this Mac go away on 1 January 2027 (#233). Remove this with them.
   */
  requestMacAccess(): Promise<MacCalendars>
  /** @deprecated Calendars on this Mac go away on 1 January 2027 (#233). Remove this with them. */
  openMacPrivacySettings(): Promise<void>
  /** Writes the color to Google Calendar or macOS Calendar. */
  setCalendarColor(sourceId: string, color: string): Promise<void>
  copyText(text: string): Promise<void>
  /** The MyCal that runs, such as "0.2.0-260.g1a2b3c4". */
  appVersion(): Promise<string>
  /** Copies details about this Mac and MyCal for a problem report, without events, names or addresses. */
  copyDebugInfo(): Promise<void>
  /** Where the Google client ID and secret come from. */
  googleClient(): Promise<GoogleClientStatus>
  /** Saves the user's own Google client, encrypted; null removes it. */
  saveGoogleClient(client: GoogleClient | null): Promise<void>
  /** The app menu's keys, in accelerator format, keyed by menu item ID. Rebuilds the menu. */
  setMenuShortcuts(keys: Record<string, string>): Promise<void>
  /** Light, dark, or following macOS; the page's prefers-color-scheme follows it. */
  setAppearance(appearance: 'system' | 'light' | 'dark'): Promise<void>
  /**
   * Shows a picture as MyCal's icon in the Dock while it runs: a PNG as a data URL. macOS shows the icon
   * inside the app again when MyCal quits.
   */
  setDockIcon(png: string): Promise<void>
  /** Whether macOS opens MyCal at login, in the menu bar only. Has no effect in a development build. */
  setOpenAtLogin(openAtLogin: boolean): Promise<void>
  /** Whether MyCal shows notifications, and for which calendars. Kept for starts without a window. */
  setNotifications(prefs: NotificationPrefs): Promise<void>
  /** Which events the menu bar shows: the next one's title, and today's in its menu. Kept for starts without a window. */
  setMenuBar(prefs: MenuBarPrefs): Promise<void>
  /** The calendars as the sidebar lists them, with names and colors, for the `mycal` command. Kept for starts without a window. */
  setCalendarList(calendars: readonly CommandCalendar[]): Promise<void>
  /** Something failed in the window that nothing handled: the main process adds it to problems.log. */
  noteProblem(message: string): Promise<void>
  /** Whether the `mycal` command is on PATH, and how. */
  commandLine(): Promise<CommandLineStatus>
  /** Links `mycal` into /usr/local/bin; macOS asks for the user's password. */
  installCommandLine(): Promise<CommandLineStatus>
  /** Takes away the link that installCommandLine made. */
  removeCommandLine(): Promise<CommandLineStatus>
  /** The release that is newer than this MyCal, if the public cask names one. One request, to GitHub. */
  checkForUpdate(): Promise<Update | null>
  /** Shows a notification now, so the user can see whether macOS lets MyCal's through. */
  testNotification(): Promise<void>
  openNotificationSettings(): Promise<void>
  /** The user clicked a notification or opened a mycal:// link; ask with `takeEventToShow` and `takeOpenedLink`. */
  onShowEvent(listener: () => void): void
  /** The event of the notification the user clicked, once; null when there is none. */
  takeEventToShow(): Promise<CalendarEvent | null>
  /** The mycal:// link opened in another app, once, as it came; null when there is none. */
  takeOpenedLink(): Promise<string | null>
  /** View > Command Menu… (⌘K). */
  onOpenCommandMenu(listener: () => void): void
  /** Called when the user picks MyCal > Settings… or presses ⌘,. */
  onOpenSettings(listener: () => void): void
  /** View > Toggle Sidebar (⌘\\). */
  onToggleSidebar(listener: () => void): void
  /** File > Import… */
  onImport(listener: () => void): void
  /** A file was opened from Finder; `takeImportFile` has it. */
  onImportFile(listener: () => void): void
  /** The file opened from Finder, once; null when there is none. */
  takeImportFile(): Promise<ImportFile | null>
  /** Asks the user for an .ics file; null when they pick none. */
  chooseImportFile(): Promise<ImportFile | null>
  /** Reads the text of an .ics file dropped on the window. */
  readImport(name: string, text: string): Promise<ImportFile>
  /** Copies events to a calendar. Those whose UID is in `again` are on it already and get a second copy. */
  importEvents(sourceId: string, events: ImportedEvent[], again: string[]): Promise<ImportResult>
  /** View > Refresh (⌘R). */
  onRefresh(listener: () => void): void
  /** Asks every account and link for changes now, and sends what waits. Answers when they have answered. */
  refresh(): Promise<void>
  /** Events shown from this Mac's store turned out to have changed; fetch them again. */
  onEventsChanged(listener: () => void): void
  /** MyCal is about to quit: the listener sends what the window holds back, and MyCal waits for it. */
  onQuit(listener: () => Promise<void>): void
  /**
   * Something changed in macOS Calendar: a calendar was added, renamed, recolored or removed, or an event changed.
   *
   * @deprecated Calendars on this Mac go away on 1 January 2027 (#233). Remove this with them.
   */
  onMacCalendarsChanged(listener: () => void): void
  /** Something the user should know that no request of theirs is waiting for, such as a change an account refused. */
  onNotice(listener: (message: string) => void): void
  syncStatus(): Promise<SyncStatus>
  onSyncStatus(listener: (status: SyncStatus) => void): void
  /** View > Zoom In (1), Zoom Out (-1) or Actual Size (0). */
  onZoom(listener: (step: number) => void): void
}

/** A request's answer as it crosses from the main process: its value, or the failure as plain data. */
export type Answer<T> = { ok: true; value: T } | { ok: false; error: SentError }

/** What the preload script exposes as `window.calendarBridge`: `CalendarApi`, with each request answering an `Answer`. */
export type CalendarBridge = {
  [K in keyof CalendarApi]: CalendarApi[K] extends (...args: infer Args) => Promise<infer Value>
    ? (...args: Args) => Promise<Answer<Value>>
    : CalendarApi[K]
}

export const channels = {
  listAccounts: 'accounts:list',
  addAccount: 'accounts:add',
  connectICloud: 'accounts:connect-icloud',
  removeAccount: 'accounts:remove',
  blocksFromAccount: 'accounts:blocks-from',
  heldBlocks: 'blocks:held',
  answerHeldBlocks: 'blocks:answer-held',
  onHeldBlocks: 'blocks:held-changed',
  reconnectAccount: 'accounts:reconnect',
  onAccountsChanged: 'accounts:changed',
  events: 'events:range',
  createEvent: 'events:create',
  updateEvent: 'events:update',
  dismissWriteIssue: 'events:dismiss-write-issue',
  deleteEvent: 'events:delete',
  repeatOf: 'events:repeat-of',
  lookUpPerson: 'people:look-up',
  removePerson: 'people:remove',
  savePerson: 'people:save',
  listFeeds: 'feeds:list',
  reopenSignIn: 'accounts:reopen-sign-in',
  addFeed: 'feeds:add',
  previewFeed: 'feeds:preview',
  removeFeed: 'feeds:remove',
  renameFeed: 'feeds:rename',
  onFeedsChanged: 'feeds:changed',
  setFeedRefreshMinutes: 'feeds:set-refresh',
  setContactSuggestions: 'contacts:set-suggestions',
  setWorkspaceRooms: 'rooms:set-workspace',
  searchContacts: 'contacts:search',
  searchPeople: 'people:search',
  searchPlaces: 'places:search',
  searchRooms: 'rooms:search',
  setMacContactSuggestions: 'contacts:set-mac-suggestions',
  openContactsPrivacySettings: 'contacts:open-privacy-settings',
  macPlace: 'mac:place',
  openLocationPrivacySettings: 'mac:open-location-settings',
  moveEvent: 'events:move',
  setWorkingLocation: 'events:set-working-location',
  respond: 'events:respond',
  blockEvent: 'blocks:create',
  removeBlock: 'blocks:remove',
  macCalendars: 'mac:calendars',
  requestMacAccess: 'mac:request-access',
  openMacPrivacySettings: 'mac:open-privacy-settings',
  setCalendarColor: 'calendars:set-color',
  copyText: 'clipboard:write',
  appVersion: 'app:version',
  copyDebugInfo: 'app:copy-debug-info',
  googleClient: 'google-client:status',
  saveGoogleClient: 'google-client:save',
  setMenuShortcuts: 'menu:set-shortcuts',
  setAppearance: 'window:set-appearance',
  setDockIcon: 'dock:set-icon',
  setOpenAtLogin: 'app:set-open-at-login',
  setNotifications: 'notifications:set',
  setMenuBar: 'menu-bar:set',
  setCalendarList: 'commands:set-calendars',
  noteProblem: 'problems:note',
  commandLine: 'commands:status',
  installCommandLine: 'commands:install',
  removeCommandLine: 'commands:remove',
  onShowEvent: 'notifications:show-event',
  takeEventToShow: 'notifications:take-event',
  takeOpenedLink: 'links:take',
  testNotification: 'notifications:test',
  checkForUpdate: 'updates:check',
  openNotificationSettings: 'notifications:open-settings',
  onOpenSettings: 'menu:open-settings',
  onOpenCommandMenu: 'menu:open-command-menu',
  onZoom: 'menu:zoom',
  onToggleSidebar: 'menu:toggle-sidebar',
  onRefresh: 'menu:refresh',
  onImport: 'menu:import',
  onImportFile: 'import:file-opened',
  takeImportFile: 'import:take-file',
  chooseImportFile: 'import:choose-file',
  readImport: 'import:read',
  importEvents: 'import:events',
  refresh: 'sync:refresh',
  onEventsChanged: 'events:changed',
  onQuit: 'app:quit',
  onMacCalendarsChanged: 'mac:changed',
  onNotice: 'notice',
  syncStatus: 'sync:status',
  onSyncStatus: 'sync:status-changed',
} as const satisfies Record<keyof CalendarApi, string>

/** The methods of `CalendarApi` that ask the main process and wait for its answer; the rest are listeners. */
export type Request = {
  [K in keyof CalendarApi]: ReturnType<CalendarApi[K]> extends Promise<unknown> ? K : never
}[keyof CalendarApi]

const args = <const Items extends readonly Schema.Top[]>(...items: Items): Schema.mutable<Schema.Tuple<Items>> =>
  Schema.mutable(Schema.Tuple(items))

const { String: Text, Boolean: Flag, Number: Count } = Schema

/** The arguments of each request, as the main process checks them before it answers. */
export const REQUEST_ARGS: { [K in Request]: Schema.Decoder<Parameters<CalendarApi[K]>> } = {
  listAccounts: args(),
  addAccount: args(ProviderSchema),
  connectICloud: args(Text, Text, Schema.optional(Text)),
  removeAccount: args(Text, Schema.optional(Text)),
  blocksFromAccount: args(Text),
  heldBlocks: args(),
  answerHeldBlocks: args(Schema.Literals(['delete', 'keep']), Text),
  reconnectAccount: args(Text),
  reopenSignIn: args(),
  events: args(Text, Text),
  createEvent: args(Text, EventFieldsSchema),
  updateEvent: args(EventChangeSchema),
  dismissWriteIssue: args(Count),
  deleteEvent: args(
    Text,
    Text,
    Text,
    EditScopeSchema,
    Schema.optional(Flag),
    Schema.optional(Text),
    Schema.optional(Text),
  ),
  lookUpPerson: args(Text, Flag),
  removePerson: args(Text),
  savePerson: args(Text),
  listFeeds: args(),
  addFeed: args(Text, Text),
  previewFeed: args(Text),
  removeFeed: args(Text),
  renameFeed: args(Text, Text),
  setFeedRefreshMinutes: args(Count.check(Schema.isInt(), Schema.isBetween({ minimum: 1, maximum: 1440 }))),
  repeatOf: args(EventKeySchema, Text),
  setContactSuggestions: args(Flag),
  setWorkspaceRooms: args(Flag),
  setMacContactSuggestions: args(Flag),
  openContactsPrivacySettings: args(),
  macPlace: args(Flag),
  openLocationPrivacySettings: args(),
  searchContacts: args(Text),
  searchPeople: args(Text),
  searchPlaces: args(Text, Flag),
  searchRooms: args(Text, Text, Text, Text),
  setWorkingLocation: args(EventKeySchema, Schema.NullOr(WorkingLocationChangeSchema)),
  respond: args(EventIntentSchema, InviteReplySchema, EditScopeSchema, Schema.optional(Text)),
  moveEvent: args(EventIntentSchema, Text, Text),
  blockEvent: args(EventKeySchema, EventFieldsSchema, Text, BlockModeSchema),
  removeBlock: args(EventKeySchema, Text, Schema.optional(BlockOriginSchema)),
  macCalendars: args(),
  requestMacAccess: args(),
  openMacPrivacySettings: args(),
  setCalendarColor: args(Text, Text),
  copyText: args(Text),
  appVersion: args(),
  copyDebugInfo: args(),
  googleClient: args(),
  saveGoogleClient: args(Schema.NullOr(GoogleClientSchema)),
  setMenuShortcuts: args(Schema.Record(Text, Text)),
  setAppearance: args(Schema.Literals(['system', 'light', 'dark'])),
  setDockIcon: args(Text),
  setOpenAtLogin: args(Flag),
  setNotifications: args(NotificationPrefsSchema),
  setMenuBar: args(MenuBarPrefsSchema),
  setCalendarList: args(Schema.Array(CommandCalendarSchema)),
  noteProblem: args(Text),
  commandLine: args(),
  installCommandLine: args(),
  removeCommandLine: args(),
  checkForUpdate: args(),
  testNotification: args(),
  openNotificationSettings: args(),
  takeEventToShow: args(),
  takeOpenedLink: args(),
  takeImportFile: args(),
  chooseImportFile: args(),
  readImport: args(Text, Text),
  importEvents: args(Text, Schema.mutable(Schema.Array(ImportedEventSchema)), Schema.mutable(Schema.Array(Text))),
  refresh: args(),
  syncStatus: args(),
}
