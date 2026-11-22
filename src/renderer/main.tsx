import '@fontsource-variable/inter'
import '@fontsource-variable/schibsted-grotesk'
import '@fontsource-variable/figtree'
import '@fontsource-variable/hanken-grotesk'
import '@fontsource-variable/newsreader'
import './app.css'
import { RegistryContext } from '@effect/atom-react'
import { Effect } from 'effect'
import { createRef, type ComponentProps } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'

import { isFeedSource } from '../shared/sources'
import type { ImportFile, Provider, SyncStatus } from '../shared/types'
import { openAccountFlow } from './AccountFlow'
import { App, type ToastState } from './App'
import { overBridge } from './calendar-api'
import type { CalendarHandle, CalendarView, ViewName } from './calendar-view'
import { openColorPicker } from './ColorPicker'
import { openCommandMenu } from './CommandMenu'
import { createContextMenus } from './context-menus'
import { confirmAction, promptText } from './Dialogs'
import { canDelete } from './editing'
import { errorText } from './errors'
import { createEventActions } from './event-actions'
import { createEventPopover, type PopoverAction } from './EventPopover'
import { isDayFirst } from './go-to-date'
import { openGoogleSetup } from './GoogleSetup'
import { spanOf } from './import-events'
import { openImportDialog } from './ImportDialog'
import { createMiniMonthState } from './MiniMonth'
import { createPendingDelete } from './pending-delete'
import { keptAtom, registry } from './registry'
import { runLatest } from './run-latest'
import { createSettingsStore, zoomedSlotHeight, type Settings } from './settings'
import { openSettings, placeOf } from './SettingsDialog'
import { displayKey, menuShortcuts, resolveShortcuts } from './shortcut-keys'
import type { ShortcutDeps } from './shortcuts'
import { createSources, macCalendarsAnswer } from './sources'
import { readSetting, writeSetting } from './storage'
import type { ShownDates } from './TopBar'
import { zoneHandlers } from './zone-actions'

// Before anything asks the main process. The modules above ask only when they are used.
window.calendar = overBridge(window.calendarBridge)

/** Looks up an element by id and checks its type, so a renamed id fails loudly. */
function byId<T extends HTMLElement>(id: string, type: new () => T): T {
  const el = document.querySelector(`#${id}`)
  if (!(el instanceof type)) throw new TypeError(`Missing #${id} in index.html`)
  return el
}

const VIEW_KEY = 'view'
const WELCOME_SEEN_KEY = 'welcome-seen'
const VIEWS = new Set<string>(['timeGridDay', 'timeGridDays', 'timeGridWeek', 'dayGridMonth', 'multiMonthYear'])

const sources = createSources()

const settings = createSettingsStore()

/** Settings the main process acts on: the appearance, notifications and the app menu's keys. */
function applyToMainProcess(): void {
  void window.calendar.setAppearance(settings.get().appearance)
  void window.calendar.setOpenAtLogin(settings.get().openAtLogin)
  void window.calendar.setContactSuggestions(settings.get().suggestGuests)
  void window.calendar.setFeedRefreshMinutes(settings.get().feedRefreshMinutes)
  void window.calendar.setNotifications({
    enabled: settings.get().notifications,
    muted: settings.get().mutedCalendars,
    use24Hour: settings.get().use24Hour,
  })
  void window.calendar.setMenuShortcuts(menuShortcuts(resolveShortcuts(settings.get().shortcuts)))
}
applyToMainProcess()

// A hidden sidebar comes back only when the pointer reaches the window's edge (the strip in App), and goes
// as soon as the pointer is anywhere outside it.
const sidebarPeeking = keptAtom(false)
function toggleSidebar(): void {
  settings.update({ sidebarHidden: !settings.get().sidebarHidden })
}
window.calendar.onToggleSidebar(toggleSidebar)

/**
 * Whether the calendar draws again when a setting changes. A redraw is a full FullCalendar render, a forced
 * layout and a second render, so only what the calendar reads asks for one; the sidebar settings change the
 * calendar's size, which draws it again by itself. Every setting is here, so a new one has to choose.
 */
const REDRAWS: Record<keyof Settings, boolean> = {
  dayCount: true,
  weekStart: true,
  use24Hour: true,
  showWeekends: true,
  showWeekNumbers: true,
  shadeWorkingHours: true,
  workStart: true,
  workEnd: true,
  slotHeight: true,
  zoneColumns: true,
  allDayCollapsed: true,
  showDeclined: true,
  showWorkingLocation: true,
  theme: false,
  appIcon: false,
  appearance: false,
  animations: false,
  animationFeel: false,
  sky: false,
  realSun: false,
  sunPlace: false,
  sidebarSide: false,
  sidebarHidden: false,
  revealSidebarAtEdge: false,
  openAtLogin: false,
  notifications: false,
  checkForUpdates: false,
  mutedCalendars: false,
  suggestGuests: false,
  suggestMacContacts: false,
  feedRefreshMinutes: false,
  shortcuts: false,
}
settings.onChange((_next, changed) => {
  applyToMainProcess()
  registry.set(sidebarPeeking, false)
  if ((Object.keys(changed) as (keyof Settings)[]).some((name) => REDRAWS[name])) view.applySettings()
})
window.calendar.onZoom((step) => {
  settings.update({ slotHeight: zoomedSlotHeight(settings.get().slotHeight, step) })
})
window.calendar.onOpenSettings(() => {
  openSettings(settings, removers)
})
window.calendar.onOpenCommandMenu(() => {
  const keys = resolveShortcuts(settings.get().shortcuts)
  const now = new Date()
  void openCommandMenu({
    now,
    dayFirst: isDayFirst(),
    dayCount: settings.get().dayCount,
    keyFor: (action) => displayKey(keys[action]),
    goTo: (date) => {
      view.gotoDate(date)
    },
    showView: (name) => {
      view.changeView(name)
    },
    newEvent: () => {
      // The next full hour, for one hour.
      const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours() + 1)
      void actions.create(start, new Date(start.getTime() + 60 * 60 * 1000), false)
    },
    openSettings: () => {
      openSettings(settings, removers)
    },
    toggleSidebar,
    refresh: () => {
      void refresh()
    },
    importFile: () => {
      void chooseAndImport()
    },
    showPerson: (address) => {
      void lookUpPerson(address, false)
    },
  })
})

const popover = createEventPopover({
  use24Hour: () => settings.get().use24Hour,
  describeSource: (sourceId) => ({ ...sources.labelOf(sourceId), color: sources.colorOf(sourceId) }),
  onReply: (event, reply, askNote) => {
    void actions.respond(event, reply, askNote)
  },
  actions: (event) => {
    // Until the account has it, an event cannot be changed again.
    if (event.pending === true) return []
    const unblock: PopoverAction = { label: 'Remove block', run: async () => actions.removeBlock(event) }
    if (event.blockOf) return [unblock]
    const buttons: PopoverAction[] = [
      ...(event.editable ? [{ label: 'Edit', run: async () => actions.edit(event) }] : []),
      ...(canDelete(event) ? [{ label: 'Delete', run: async () => actions.remove(event) }] : []),
    ]
    if (actions.blockTargets(event).length > 0) {
      buttons.push({ label: 'Block on…', run: async () => actions.block(event) })
    }
    return buttons
  },
})

const actions = createEventActions({
  writableCalendars: () => sources.writableCalendars(),
  reload: () => view.reload(),
  hold: (change) =>
    Effect.acquireUseRelease(
      Effect.sync(() => view.holdChanges()),
      () => change,
      (letGo) => Effect.sync(letGo),
    ),
  toast,
  closePopover: () => popover.close(),
  deleteLater: (waiting) => {
    pendingDelete.hold(waiting)
    view.reload()
    toast(
      `Deleted “${waiting.event.title}”`,
      {
        label: 'Undo',
        run: () => {
          if (pendingDelete.undo()) view.reload()
        },
      },
      UNDO_MS,
    )
  },
})

const menus = createContextMenus({
  actions,
  writableCalendars: () => sources.writableCalendars(),
  isVisible: (sourceId) => sources.isVisible(sourceId),
  toggleVisible: (sourceId) => {
    sources.toggle(sourceId)
  },
  showOnly: (sourceId) => {
    sources.showOnly(sourceId)
  },
  changeColor: (sourceId, anchor) => {
    void changeColor(sourceId, anchor)
  },
  rename: (sourceId) => {
    void renameFeed(sourceId)
  },
  isMuted: (sourceId) => settings.get().mutedCalendars.includes(sourceId),
  toggleMuted: (sourceId) => {
    const muted = settings.get().mutedCalendars
    settings.update({
      mutedCalendars: muted.includes(sourceId) ? muted.filter((id) => id !== sourceId) : [...muted, sourceId],
    })
  },
})

const TOAST_MS = 6000
const toastState = keptAtom<ToastState>({ message: '', visible: false })
const toastTimer = runLatest()
const hideToast = Effect.sync(() => {
  registry.update(toastState, (shown) => ({ ...shown, visible: false }))
})
/** Shows a message for a while. With `action`, it has a button that does it and takes the message away. */
function toast(message: string, action?: { label: string; run: () => void }, ms = TOAST_MS): void {
  registry.set(toastState, {
    message,
    visible: true,
    ...(action && {
      action: {
        label: action.label,
        run: (): void => {
          toastTimer(hideToast)
          action.run()
        },
      },
    }),
  })
  toastTimer(Effect.sleep(ms).pipe(Effect.andThen(hideToast)))
}

/** How long a delete waits for "Undo" before it goes to the account. The message stays that long. */
const UNDO_MS = 5000
const pendingDelete = createPendingDelete(UNDO_MS)
// A window that closes or loads again takes its timers along: the delete must not be lost with them.
window.addEventListener('pagehide', () => {
  void pendingDelete.flush()
})
window.calendar.onQuit(pendingDelete.flush)

const mini = createMiniMonthState()

// Whether the accounts can be reached. The main process knows from its requests; the browser knows at once
// when the Mac loses its connection.
const syncStatus = keptAtom<SyncStatus>({ state: 'ok', lastSuccess: null, message: '' })
window.calendar.onSyncStatus((status) => {
  registry.set(syncStatus, status)
})
/** Asks the accounts again; stored events stay on screen until they answer. */
function syncNow(): void {
  void refreshAccounts()
}
/** The lists of calendars, from every place they come from. */
const loadCalendars = async (): Promise<unknown> => Promise.all([loadMacCalendars(), refreshAccounts(), loadFeeds()])
// Shorter than this, the turning icon would not be seen.
const REFRESH_SHOWN_MS = 600
const refreshing = keptAtom(false)
/** The user asks for everything again: the accounts, the links and the calendars on this Mac. */
const refreshAll = Effect.sync(() => registry.set(refreshing, true)).pipe(
  Effect.andThen(
    Effect.all(
      [
        Effect.tryPromise(async () => window.calendar.refresh()).pipe(Effect.ignore),
        Effect.tryPromise(loadCalendars).pipe(Effect.ignore),
        Effect.sleep(REFRESH_SHOWN_MS),
      ],
      { concurrency: 'unbounded', discard: true },
    ),
  ),
  Effect.ensuring(Effect.sync(() => registry.set(refreshing, false))),
)
/** A refresh while one runs adds nothing. */
const refresh = async (): Promise<void> =>
  Effect.runPromise(Effect.suspend(() => (registry.get(refreshing) ? Effect.void : refreshAll)))
window.calendar.onRefresh(() => {
  void refresh()
})
const shownDates = keptAtom<ShownDates | null>(null)

const viewRef = createRef<CalendarHandle>()
const calendarOptions: ComponentProps<typeof CalendarView>['options'] = {
  loadEvents: async (start, end) => {
    const loaded = await window.calendar.events(start, end)
    return { ...loaded, events: loaded.events.filter((event) => !pendingDelete.hides(event)) }
  },
  colorOf: (sourceId) => sources.colorOf(sourceId),
  orderOf: (sourceId) => sources.calendars().findIndex((calendar) => calendar.sourceId === sourceId),
  isVisible: (sourceId) => sources.isVisible(sourceId),
  settings: () => settings.get(),
  onGuestDrag: () => {
    toast('To move this event for everyone, open it in Google Calendar.')
  },
  onEventClick: (event, anchor) => {
    // A working location is changed from a short menu rather than read in a popover.
    if (event.workingLocation) void menus.forWorkingLocation(event)
    else popover.open(event, anchor)
  },
  onEventContextMenu: (event) => {
    popover.close()
    void menus.forEvent(event)
  },
  handlers: {
    toggleAllDay: () => {
      settings.update({ allDayCollapsed: !settings.get().allDayCollapsed })
    },
    ...zoneHandlers(settings),
  },
  onEmptyContextMenu: (start, allDay) => {
    popover.close()
    void menus.forEmptyTime(start, allDay)
  },
  onEventMove: (event, fields, revert) => {
    void actions.move(event, fields, revert)
  },
  onSelect: (start, end, allDay) => {
    void actions.create(start, end, allDay)
  },
  onErrors: (errors) => {
    registry.set(sources.eventErrors, errors)
  },
  onDatesChange: (dates) => {
    registry.set(shownDates, dates)
    const { type, start, end, current } = dates
    writeSetting(VIEW_KEY, type)
    // A month is already obvious in the mini calendar; highlight only weeks and days.
    mini.show(current, type === 'dayGridMonth' || type === 'multiMonthYear' ? null : { start, end })
  },
}

const shortcuts: ShortcutDeps = {
  view: () => view,
  showDays: (count) => {
    settings.update({ dayCount: count })
    view.changeView('timeGridDays')
  },
  keys: () => resolveShortcuts(settings.get().shortcuts),
  selectedEvent: () => popover.current,
  remove: async (event) => actions.remove(event),
}
const connection: ComponentProps<typeof App>['connection'] = {
  onOffline: () => {
    registry.update(syncStatus, (now): SyncStatus => ({
      ...now,
      state: 'offline',
      message: 'This Mac has no connection',
    }))
  },
  onOnline: syncNow,
  onMinuteInView: () => {
    view.reload()
  },
}

// The whole window is drawn first, at once, so the calendar can be steered from the next line on.
flushSync(() => {
  createRoot(byId('root', HTMLDivElement)).render(
    <RegistryContext value={registry}>
      <App
        calendar={{ options: calendarOptions, handle: viewRef }}
        shortcuts={shortcuts}
        EventPopover={popover.Popover}
        connection={connection}
        settings={settings}
        sidebarPeeking={sidebarPeeking}
        toast={toastState}
        miniMonth={mini}
        onPickDate={(date) => {
          view.gotoDate(date)
        }}
        onCalendarMenu={(sourceId, anchor) => {
          void menus.forCalendar(sourceId, anchor)
        }}
        sync={syncStatus}
        refreshing={refreshing}
        onDropFile={importDropped}
        onRetrySync={() => {
          void refresh()
        }}
        onSignInAgain={(account) => {
          void signInAgain(account)
        }}
        sources={{
          sources,
          onAddAccount: (provider) => {
            void addAccount(provider)
          },
          onRemoveAccount: (account) => {
            void removeAccount(account)
          },
          onAdd: () => {
            void accountFlow(false)
          },
          onLookUpPerson: (address) => {
            void lookUpPerson(address, true)
          },
          onRemovePerson: (sourceId) => {
            void changePeople(async () => window.calendar.removePerson(sourceId))
          },
          onSavePerson: (sourceId) => {
            void changePeople(async () => window.calendar.savePerson(sourceId))
          },
          onRemoveFeed: (feed) => {
            void removeFeed(feed)
          },
          onColor: (sourceId, anchor) => {
            void changeColor(sourceId, anchor)
          },
          onImport: (sourceId) => {
            void chooseAndImport(sourceId)
          },
          onRequestMacAccess: () => {
            void requestMacAccess()
          },
          onOpenMacSettings: () => {
            void window.calendar.openMacPrivacySettings()
          },
        }}
        topBar={{
          dates: shownDates,
          onToday: () => {
            view.today()
          },
          onPrevious: () => {
            view.prev()
          },
          onNext: () => {
            view.next()
          },
          onView: (name) => {
            view.changeView(name)
          },
          onToggleSidebar: toggleSidebar,
        }}
      />
    </RegistryContext>,
  )
})

function startedView(): CalendarHandle {
  if (!viewRef.current) throw new Error('The calendar did not start')
  return viewRef.current
}
const view = startedView()

window.calendar.onEventsChanged(() => {
  view.reload()
})
window.calendar.onNotice((message) => {
  toast(message)
})
window.calendar.onFeedsChanged(() => {
  void loadFeeds()
})
window.calendar.onMacCalendarsChanged(() => {
  void loadMacCalendars()
})

/** Shows the event of a notification the user clicked: its day and hour, with its details next to it. */
async function showNotifiedEvent(): Promise<void> {
  const event = await window.calendar.takeEventToShow()
  if (!event) return
  // An event of a hidden calendar is not drawn; its details still open, at the top of the calendar.
  popover.open(event, await view.showEvent(event))
}
window.calendar.onShowEvent(() => {
  void showNotifiedEvent()
})

// The sidebar's order decides which copy of an event is on top of its stack.
registry.subscribe(sources.order, () => {
  view.redraw()
})
// Showing or hiding a calendar draws the calendar again from the events it already has.
registry.subscribe(sources.hidden, () => {
  view.redraw()
})

async function addAccount(provider: Provider): Promise<void> {
  // Without a Google client there is nothing to sign in with; ask for one first.
  const { source } = await window.calendar.googleClient()
  if (source === 'none' && !(await openGoogleSetup())) return
  try {
    const account = await window.calendar.addAccount(provider)
    await refreshAccounts()
    toast(`Connected ${account.email}`)
  } catch (error) {
    toast(errorText(error))
  }
}

async function signInAgain(account: { id: string; email: string }): Promise<void> {
  try {
    await window.calendar.reconnectAccount(account.id)
    toast(`Signed in to ${account.email} again`)
  } catch (error) {
    toast(errorText(error))
  }
}
// Found signed out while MyCal ran, or signed in again: the sidebar and the banner follow.
window.calendar.onAccountsChanged(() => {
  void refreshAccounts()
})

/** Shows another person's calendar. Kept in the sidebar when `saved`, otherwise until MyCal quits. */
async function lookUpPerson(address: string, saved: boolean): Promise<void> {
  await changePeople(async () => window.calendar.lookUpPerson(address, saved))
}

async function changePeople(change: () => Promise<void>): Promise<void> {
  try {
    await change()
    await refreshAccounts()
  } catch (error) {
    toast(errorText(error))
  }
}

async function removeFeed(feed: { id: string; title: string }): Promise<void> {
  if (
    !(await confirmAction(`Remove ${feed.title} from this computer?`, 'Remove', 'The calendar itself does not change.'))
  )
    return
  await window.calendar.removeFeed(feed.id)
  await loadFeeds()
}

const count = (n: number): string => `${n} ${n === 1 ? 'event' : 'events'}`

/**
 * Shows what is in a file, asks where it goes and copies the events there. `sourceId` is the calendar
 * picked at first; without it, the first one that can be written to.
 */
async function importFile(file: ImportFile | null, sourceId?: string): Promise<void> {
  if (!file) return
  const calendars = sources.writableCalendars()
  const [firstCalendar] = calendars
  if (file.events.length === 0) toast(`${file.name} has no events.`)
  else if (!firstCalendar) toast('There is no calendar that MyCal can write to.')
  if (file.events.length === 0 || !firstCalendar) return
  const span = spanOf(file.events)
  // What MyCal holds says which events a calendar has already; without it every event counts as new.
  const known = await window.calendar
    .events(span.start.toISOString(), span.end.toISOString())
    .then((result) => result.events)
    .catch(() => [])
  const choice = await openImportDialog({
    file,
    calendars,
    sourceId: sourceId ?? firstCalendar.sourceId,
    known,
    use24Hour: settings.get().use24Hour,
  })
  if (!choice) return
  toast(`Importing ${count(choice.events.length)}…`)
  const result = await window.calendar.importEvents(choice.sourceId, choice.events, choice.again)
  const [failure] = result.failed
  toast(
    failure
      ? `Imported ${count(result.imported)}. ${result.failed.length} could not be imported: ${failure.title}: ${failure.message}`
      : `Imported ${count(result.imported)}.`,
  )
  const [first] = choice.events
  if (first && result.imported > 0) view.gotoDate(new Date(first.start))
}

/** Runs an import and says what went wrong with the file, such as text that is no calendar. */
async function importing(file: Promise<ImportFile | null>, sourceId?: string): Promise<void> {
  try {
    await importFile(await file, sourceId)
  } catch (error) {
    toast(errorText(error))
  }
}
const chooseAndImport = async (sourceId?: string): Promise<void> =>
  importing(window.calendar.chooseImportFile(), sourceId)
function importDropped(name: string, text: string): void {
  void importing(window.calendar.readImport(name, text))
}
window.calendar.onImport(() => {
  void chooseAndImport()
})
window.calendar.onImportFile(() => {
  void importing(window.calendar.takeImportFile())
})

/** What Settings can take away, the same way the sidebar does. */
const removers = {
  removeAccount: (account: { id: string; email: string }): void => {
    void removeAccount(account)
  },
  removeFeed: (feed: { id: string; title: string }): void => {
    void removeFeed(feed)
  },
}

async function removeAccount(account: { id: string; email: string }): Promise<void> {
  if (!(await confirmAction(`Remove ${account.email} from this computer?`, 'Remove', 'Its events stay at Google.')))
    return
  await window.calendar.removeAccount(account.id)
  await refreshAccounts()
}

async function requestMacAccess(): Promise<void> {
  try {
    sources.setMacCalendars(await window.calendar.requestMacAccess())
    view.reload()
  } catch (error) {
    toast(errorText(error))
  }
}

/** A calendar from a link has no name of its own that MyCal could change, so the name is kept here. */
async function renameFeed(sourceId: string): Promise<void> {
  const name = await promptText('Rename calendar', 'Name', sources.labelOf(sourceId).calendar)
  if (name === null || name === '') return
  try {
    await window.calendar.renameFeed(sourceId, name)
    await loadFeeds()
  } catch (error) {
    toast(errorText(error))
  }
}

async function changeColor(sourceId: string, anchor: DOMRect): Promise<void> {
  const color = await openColorPicker(anchor, sources.colorOf(sourceId))
  if (color === null) return
  try {
    await window.calendar.setCalendarColor(sourceId, color)

    if (isFeedSource(sourceId)) await loadFeeds()
    else if (sourceId.startsWith('mac:')) await loadMacCalendars()
    else await refreshAccounts()
  } catch (error) {
    toast(errorText(error))
  }
}

/**
 * Reads a list of calendars again, then draws what changed. A calendar's color or name can change with
 * no event changing, and the colors arrive after the first render. Only what changed is drawn: macOS
 * reports many changes while an account syncs, and drawing everything each time makes the grid jump.
 */
async function reloadAfter(load: () => Promise<void>): Promise<void> {
  await load()
  view.reload()
}
async function refreshAccounts(): Promise<void> {
  await reloadAfter(async () => sources.loadAccounts())
}
async function loadMacCalendars(): Promise<void> {
  await reloadAfter(async () => sources.loadMacCalendars())
}
async function loadFeeds(): Promise<void> {
  await reloadAfter(async () => sources.loadFeeds())
}

/**
 * The switch for Contacts on this Mac can be on while macOS has no answer for this app: after an update
 * that macOS takes for a new app, or when the permission was taken away. Ask again, as turning the switch
 * on does, and let the switch show what macOS said. First thing at a start: a guest typed before the
 * answer found no one on this Mac.
 */
async function askForMacContactsAgain(): Promise<void> {
  if (!settings.get().suggestMacContacts) return
  const access = await window.calendar.setMacContactSuggestions(true).catch(() => 'denied' as const)
  if (access !== 'granted') settings.update({ suggestMacContacts: false })
}
// Waited for at the end of the start: macOS may show its question, and the calendar loads meanwhile.
// oxlint-disable-next-line unicorn/prefer-top-level-await -- awaited below, after the calendar has loaded.
const askedForMacContacts = askForMacContactsAgain()

const savedView = readSetting(VIEW_KEY)
if (savedView !== null && VIEWS.has(savedView)) view.changeView(savedView as ViewName)
await loadCalendars()
// MyCal was opened with a file: the calendars it can go to are known now.
void importing(window.calendar.takeImportFile())
// After a reload of the window, the main process already knows whether the accounts answer.
registry.set(syncStatus, await window.calendar.syncStatus())

// A window opened by a click on a notification starts on that event.
await showNotifiedEvent()

// The Mac may have moved since the last start, or the permission may be gone. Not asked again here: the
// switch in Settings does that. Only a "no" from macOS turns the switch off: macOS may not have answered
// yet, or the place may not be found this time, and then the place from the last start stays.
if (settings.get().realSun) {
  const found = await window.calendar.macPlace(false).catch(() => null)
  const sunPlace = found && placeOf(found)
  if (found?.access === 'denied') settings.update({ realSun: false, sunPlace: null })
  else if (sunPlace) settings.update({ sunPlace })
}
await askedForMacContacts

/** Adds calendars step by step: for a new user as the first run, later from "Add an account". */
async function accountFlow(firstRun: boolean): Promise<void> {
  await openAccountFlow(
    {
      settings,
      sources,
      refreshAccounts,
      loadFeeds,
      redraw: () => {
        view.reload()
      },
    },
    firstRun,
  )
}

// The first start welcomes a new user, once. Kept before the answer: closing MyCal with the welcome open
// is also a "not now". Someone who has calendars here already, or answered macOS before, is not new.
if (readSetting(WELCOME_SEEN_KEY) === null) {
  writeSetting(WELCOME_SEEN_KEY, 'yes')
  const macAccess = registry.get(macCalendarsAnswer)?.access
  if (sources.calendars().length === 0 && macAccess === 'notDetermined') await accountFlow(true)
}
