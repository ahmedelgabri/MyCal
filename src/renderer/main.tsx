import '@fontsource-variable/inter'
import '@fontsource-variable/schibsted-grotesk'
import '@fontsource-variable/figtree'
import '@fontsource-variable/hanken-grotesk'
import '@fontsource-variable/newsreader'
import './app.css'
import { RegistryContext } from '@effect/atom-react'
import { Effect, Scope } from 'effect'
import { createRef, type ComponentProps } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'

import { readEventLink } from '../shared/event-links'
import { runLatest } from '../shared/run-latest'
import { isFeedSource, isICloudSource } from '../shared/sources'
import type { CalendarEvent, ImportFile, SyncStatus } from '../shared/types'
import { openAccountFlow } from './AccountFlow'
import { App, type ToastState } from './App'
import { overBridge } from './calendar-api'
import type { CalendarHandle, CalendarView, ViewName } from './calendar-view'
import { openCommandMenu } from './CommandMenu'
import { createContextMenus } from './context-menus'
import { startOfDay } from './dates'
import { openColorPicker, promptText, openImportDialog, openICloudSetup, openMacRemovalNotice } from './Dialogs'
import { listen } from './dom-effects'
import { canDelete } from './editing'
import { createEventActions } from './event-actions'
import { createEventPopover, type PopoverAction } from './EventPopover'
import { isDayFirst } from './go-to-date'
import { spanOf } from './import-events'
import type { MoveTo } from './kit/forms/MacRemovalNotice'
import { mapLink } from './maps'
import { createMiniMonthState } from './MiniMonth'
import { addDays } from './panning'
import { createPendingDelete } from './pending-delete'
import { keptAtom, registry } from './registry'
import { createSettingsStore, zoomedSlotHeight, type Settings } from './settings'
import { openSettings, placeOf } from './SettingsDialog'
import { displayKey, menuShortcuts, resolveShortcuts } from './shortcut-keys'
import type { ShortcutDeps } from './shortcuts'
import { createSources, macCalendarsAnswer } from './sources'
import { readSetting, writeSetting } from './storage'
import type { ShownDates } from './TopBar'
import { answer, Cancelled, confirmed, request, settled, type RequestFailed } from './user-action'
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
/** The day the notice about calendars on this Mac last showed. */
const MAC_NOTICE_KEY = 'mac-notice-shown'
const VIEWS = new Set<string>(['timeGridDay', 'timeGridDays', 'timeGridWeek', 'dayGridMonth', 'multiMonthYear'])

const sources = createSources()

const settings = createSettingsStore()

/** Settings the main process acts on: the appearance, notifications and the app menu's keys. */
function applyToMainProcess(): void {
  void window.calendar.setAppearance(settings.get().appearance)
  void window.calendar.setOpenAtLogin(settings.get().openAtLogin)
  void window.calendar.setContactSuggestions(settings.get().suggestGuests)
  void window.calendar.setWorkspaceRooms(settings.get().workspaceRooms)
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
  suggestMapPlaces: false,
  mapsApp: false,
  workspaceRooms: false,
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
  openSettings(settings, accountActions)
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
      openSettings(settings, accountActions)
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
  mapFor: (place) => mapLink(settings.get().mapsApp, place),
  describeSource: (sourceId) => ({ ...sources.labelOf(sourceId), color: sources.colorOf(sourceId) }),
  onReply: (event, reply, askNote) => {
    void actions.respond(event, reply, askNote)
  },
  actions: (event) => {
    // Until the account has it, an event cannot be changed again.
    if (event.pending === true) return []
    const unblock: PopoverAction = {
      id: 'remove-block',
      label: 'Remove block',
      run: async () => actions.removeBlock(event),
    }
    if (event.blockOf) return [unblock]
    const buttons: PopoverAction[] = [
      ...(event.editable ? [{ id: 'edit' as const, label: 'Edit', run: async () => actions.edit(event) }] : []),
      ...(canDelete(event) ? [{ id: 'delete' as const, label: 'Delete', run: async () => actions.remove(event) }] : []),
    ]
    if (actions.blockTargets(event).length > 0) {
      buttons.push({ id: 'block', label: 'Block on…', run: async () => actions.block(event) })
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
  deleteKey: () => displayKey(resolveShortcuts(settings.get().shortcuts).deleteEvent),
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
// The window's life is the scope: it is never closed.
Effect.runSync(
  listen(window, 'pagehide', () =>
    Effect.sync(() => {
      void pendingDelete.flush()
    }),
  ).pipe(Scope.provide(Scope.makeUnsafe())),
)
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
  openEvent: popover.openEvent,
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
  // Details stand beside the event as it was drawn; once the calendar moves under them they point nowhere.
  onUserScroll: () => {
    popover.close()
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
          onReconnect: (account) => {
            void signInAgain(account)
          },
          onDismissWriteIssue: (key) => {
            void perform(request(async () => window.calendar.dismissWriteIssue(key)))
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

/** Shows an event: its day and hour, with its details next to it. */
const showEvent = (event: CalendarEvent): Effect.Effect<void> =>
  // An event of a hidden calendar is not drawn; its details still open, at the top of the calendar.
  Effect.promise(async () => view.showEvent(event)).pipe(
    Effect.flatMap((anchor) =>
      Effect.sync(() => {
        popover.open(event, anchor)
      }),
    ),
  )

/** Shows the event a mycal:// link from another app points to, or says why it cannot. */
const showLinkedEvent = (url: string): Effect.Effect<void, RequestFailed> =>
  Effect.gen(function* () {
    const link = readEventLink(url)
    if (!link) return yield* told('This link does not point to an event in MyCal.')
    // An all-day event starts on a date with no time, which is a day here, not in UTC.
    const day = startOfDay(new Date(link.start.length === 10 ? `${link.start}T00:00` : link.start))
    const { events } = yield* request(async () =>
      window.calendar.events(day.toISOString(), addDays(day, 1).toISOString()),
    )
    const event = events.find((found) => found.sourceId === link.sourceId && found.id === link.id)
    if (event) return yield* showEvent(event)
    view.gotoDate(day)
    return yield* told('MyCal could not find the event of this link.')
  })

/** Shows the event of a notification the user clicked, or of a link opened in another app. */
const showAskedEvent: Effect.Effect<void, RequestFailed> = Effect.gen(function* () {
  const event = yield* request(async () => window.calendar.takeEventToShow())
  if (event) yield* showEvent(event)
  const link = yield* request(async () => window.calendar.takeOpenedLink())
  if (link !== null) yield* showLinkedEvent(link)
})
window.calendar.onShowEvent(() => {
  void perform(showAskedEvent)
})

// The sidebar's order decides which copy of an event is on top of its stack.
registry.subscribe(sources.order, () => {
  view.redraw()
})
// Showing or hiding a calendar draws the calendar again from the events it already has.
registry.subscribe(sources.hidden, () => {
  view.redraw()
})

/** Runs an action of the window to its end: a cancel stops it quietly, and a failure shows in the toast. */
const perform = async (action: Effect.Effect<void, Cancelled | RequestFailed>): Promise<void> =>
  Effect.runPromise(settled(toast)(action))
const told = (message: string): Effect.Effect<void> => Effect.sync(() => toast(message))

const signInAgain = async (account: { id: string; email: string }): Promise<void> =>
  perform(
    Effect.gen(function* () {
      if (isICloudSource(account.id)) yield* answer(async () => openICloudSetup(account))
      else yield* request(async () => window.calendar.reconnectAccount(account.id))
      yield* told(`Signed in to ${account.email} again`)
    }),
  )
// Found signed out while MyCal ran, or signed in again: the sidebar and the banner follow.
window.calendar.onAccountsChanged(() => {
  void refreshAccounts()
})

/** Shows another person's calendar. Kept in the sidebar when `saved`, otherwise until MyCal quits. */
async function lookUpPerson(address: string, saved: boolean): Promise<void> {
  await changePeople(async () => window.calendar.lookUpPerson(address, saved))
}

const changePeople = async (change: () => Promise<void>): Promise<void> =>
  perform(request(change).pipe(Effect.andThen(request(refreshAccounts))))

const removeFeed = async (feed: { id: string; title: string }): Promise<void> =>
  perform(
    confirmed(`Remove ${feed.title} from this computer?`, 'Remove', 'The calendar itself does not change.').pipe(
      Effect.andThen(request(async () => window.calendar.removeFeed(feed.id))),
      Effect.andThen(request(loadFeeds)),
    ),
  )

const count = (n: number): string => `${n} ${n === 1 ? 'event' : 'events'}`

/**
 * Shows what is in a file, asks where it goes and copies the events there. `sourceId` is the calendar
 * picked at first; without it, the first one that can be written to.
 */
function importFile(file: ImportFile, sourceId?: string): Effect.Effect<void, Cancelled | RequestFailed> {
  const calendars = sources.writableCalendars()
  const [firstCalendar] = calendars
  if (file.events.length === 0) return told(`${file.name} has no events.`)
  if (!firstCalendar) return told('There is no calendar that MyCal can write to.')
  return Effect.gen(function* () {
    const span = spanOf(file.events)
    // What MyCal holds says which events a calendar has already; without it every event counts as new.
    const known = yield* request(async () =>
      window.calendar.events(span.start.toISOString(), span.end.toISOString()),
    ).pipe(
      Effect.map((result) => result.events),
      Effect.orElseSucceed((): CalendarEvent[] => []),
    )
    const choice = yield* answer(async () =>
      openImportDialog({
        file,
        calendars,
        sourceId: sourceId ?? firstCalendar.sourceId,
        known,
        use24Hour: settings.get().use24Hour,
      }),
    )
    yield* told(`Importing ${count(choice.events.length)}…`)
    const result = yield* request(async () =>
      window.calendar.importEvents(choice.sourceId, choice.events, choice.again),
    )
    const [failure] = result.failed
    yield* told(
      failure
        ? `Imported ${count(result.imported)}. ${result.failed.length} could not be imported: ${failure.title}: ${failure.message}`
        : `Imported ${count(result.imported)}.`,
    )
    const [first] = choice.events
    if (first && result.imported > 0) view.gotoDate(new Date(first.start))
  })
}

/**
 * Shows what is in a file, asks where it goes and copies the events there, or says what went wrong with
 * the file, such as text that is no calendar. `sourceId` is the calendar picked at first; without it, the
 * first one that can be written to. No file, as when the user picks none, does nothing.
 */
const importing = async (file: () => Promise<ImportFile | null>, sourceId?: string): Promise<void> =>
  perform(
    request(file).pipe(
      Effect.flatMap((picked) => (picked === null ? Effect.fail(new Cancelled()) : importFile(picked, sourceId))),
    ),
  )
const chooseAndImport = async (sourceId?: string): Promise<void> =>
  importing(async () => window.calendar.chooseImportFile(), sourceId)
function importDropped(name: string, text: string): void {
  void importing(async () => window.calendar.readImport(name, text))
}
window.calendar.onImport(() => {
  void chooseAndImport()
})
window.calendar.onImportFile(() => {
  void importing(async () => window.calendar.takeImportFile())
})

/** What Settings can take away, the same way the sidebar does. */
const accountActions = {
  removeAccount: (account: { id: string; email: string }): void => {
    void removeAccount(account)
  },
  removeFeed: (feed: { id: string; title: string }): void => {
    void removeFeed(feed)
  },
  signInToGoogle: (): void => {
    void accountFlow(false, 'google')
  },
}

const removeAccount = async (account: { id: string; email: string }): Promise<void> =>
  perform(
    confirmed(
      `Remove ${account.email} from this computer?`,
      'Remove',
      isICloudSource(account.id)
        ? 'Its events stay in iCloud. Revoke the MyCal app-specific password in your Apple Account.'
        : 'Its events stay at Google.',
    ).pipe(
      Effect.andThen(request(async () => window.calendar.removeAccount(account.id))),
      Effect.andThen(request(refreshAccounts)),
    ),
  )

const requestMacAccess = async (): Promise<void> =>
  perform(
    request(async () => window.calendar.requestMacAccess()).pipe(
      Effect.flatMap((calendars) =>
        Effect.sync(() => {
          sources.setMacCalendars(calendars)
          view.reload()
        }),
      ),
    ),
  )

/** A calendar from a link has no name of its own that MyCal could change, so the name is kept here. */
const renameFeed = async (sourceId: string): Promise<void> =>
  perform(
    answer(async () => promptText('Rename calendar', 'Name', sources.labelOf(sourceId).calendar)).pipe(
      Effect.filterOrFail(
        (name) => name !== '',
        () => new Cancelled(),
      ),
      Effect.flatMap((name) => request(async () => window.calendar.renameFeed(sourceId, name))),
      Effect.andThen(request(loadFeeds)),
    ),
  )

/** The list a calendar is in, read again after a change to it. */
function listOf(sourceId: string): () => Promise<void> {
  if (isFeedSource(sourceId)) return loadFeeds
  return sourceId.startsWith('mac:') ? loadMacCalendars : refreshAccounts
}

const changeColor = async (sourceId: string, anchor: DOMRect): Promise<void> =>
  perform(
    answer(async () => openColorPicker(anchor, sources.colorOf(sourceId))).pipe(
      Effect.flatMap((color) => request(async () => window.calendar.setCalendarColor(sourceId, color))),
      Effect.andThen(request(listOf(sourceId))),
    ),
  )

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
const askForMacContactsAgain = async (): Promise<void> =>
  Effect.runPromise(
    request(async () => window.calendar.setMacContactSuggestions(true)).pipe(
      Effect.orElseSucceed(() => 'denied' as const),
      Effect.flatMap((access) =>
        Effect.sync(() => {
          if (access !== 'granted') settings.update({ suggestMacContacts: false })
        }),
      ),
      Effect.when(Effect.sync(() => settings.get().suggestMacContacts)),
      Effect.asVoid,
    ),
  )
// Waited for at the end of the start: macOS may show its question, and the calendar loads meanwhile.
// oxlint-disable-next-line unicorn/prefer-top-level-await -- awaited below, after the calendar has loaded.
const askedForMacContacts = askForMacContactsAgain()

const savedView = readSetting(VIEW_KEY)
if (savedView !== null && VIEWS.has(savedView)) view.changeView(savedView as ViewName)
await loadCalendars()
// MyCal was opened with a file: the calendars it can go to are known now.
void importing(async () => window.calendar.takeImportFile())
// After a reload of the window, the main process already knows whether the accounts answer.
registry.set(syncStatus, await window.calendar.syncStatus())

// A window opened by a click on a notification, or by a link, starts on that event.
await perform(showAskedEvent)

// The Mac may have moved since the last start, or the permission may be gone. Not asked again here: the
// switch in Settings does that. Without a permission the switch goes off, also when macOS was never asked,
// as after the move from the helper to MyCal itself (#227). A place not found this time, or a request that
// fails, keeps the place from the last start.
if (settings.get().realSun) {
  const found = await window.calendar.macPlace(false).catch(() => null)
  const sunPlace = found && placeOf(found)
  if (found?.access === 'denied' || found?.access === 'notDetermined')
    settings.update({ realSun: false, sunPlace: null })
  else if (sunPlace) settings.update({ sunPlace })
}
await askedForMacContacts

/** Adds calendars step by step: for a new user as the first run, later from "Add an account". */
async function accountFlow(firstRun: boolean, start?: MoveTo): Promise<void> {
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
    start,
  )
}

// The first start welcomes a new user, once. Kept before the answer: closing MyCal with the welcome open
// is also a "not now". Someone who has calendars here already, or answered macOS before, is not new.
if (readSetting(WELCOME_SEEN_KEY) === null) {
  writeSetting(WELCOME_SEEN_KEY, 'yes')
  const macAccess = registry.get(macCalendarsAnswer)?.access
  if (sources.calendars().length === 0 && macAccess === 'notDetermined') await accountFlow(true)
}

// Calendars on this Mac go away (#233). A user who shows them hears it once a day, at the start.
const today = new Date().toLocaleDateString('sv')
if ((registry.get(macCalendarsAnswer)?.calendars.length ?? 0) > 0 && readSetting(MAC_NOTICE_KEY) !== today) {
  writeSetting(MAC_NOTICE_KEY, today)
  const to = await openMacRemovalNotice()
  if (to) await accountFlow(false, to)
}
