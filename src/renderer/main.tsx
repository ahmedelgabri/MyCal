import '@fontsource-variable/inter'
import './app.css'
import { RegistryContext } from '@effect/atom-react'
import { Effect, Scope } from 'effect'
import { createRef, type ComponentProps } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'

import type { AskedBlocks } from '../shared/api'
import { readEventLink } from '../shared/event-links'
import { startMs } from '../shared/event-time'
import { runLatest } from '../shared/run-latest'
import { isFeedSource, isICloudSource } from '../shared/sources'
import { counted } from '../shared/text'
import type { CalendarEvent, ImportFile, MacPlace, MenuBarPrefs, SyncStatus } from '../shared/types'
import { App, type ToastState } from './App'
import { calendar, type RequestFailed } from './calendar-api'
import type { CalendarHandle, CalendarView, ViewName } from './calendar-view'
import { createContextMenus } from './context-menus'
import { clearDateFormats, startOfDay } from './dates'
import {
  askAboutBlocks,
  openColorPicker,
  promptText,
  openImportDialog,
  openICloudSetup,
  openMacRemovalNotice,
} from './Dialogs'
import { listen, nextFrame, promised, reported, run } from './dom-effects'
import { canDelete, isChangedBlock, localDate, slotStart } from './editing'
import { createEventActions } from './event-actions'
import { createEventPopover, type PopoverAction } from './EventPopover'
import type { MoveTo } from './kit/forms/MacRemovalNotice'
import { CHECKING } from './kit/UpdateNotice'
import { createMiniMonthState } from './MiniMonth'
import { addDays } from './panning'
import { createPendingDelete } from './pending-delete'
import { keptAtom, registry } from './registry'
import { createSettingsStore, localZone, zoomedSlotHeight, type Settings } from './settings'
import { displayKey, menuShortcuts, resolveShortcuts } from './shortcut-keys'
import type { ShortcutDeps } from './shortcuts'
import { accountsAnswer, createSources, feedsAnswer, hasGoogle, macCalendarsAnswer } from './sources'
import { readSetting, writeSetting } from './storage'
import type { ShownDates } from './TopBar'
import { checkForUpdate, readyUpdate } from './UpdateBanner'
import { answer, Cancelled, confirmed, settled } from './user-action'
import { zoneHandlers } from './zone-actions'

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

/** The menu bar leaves out the calendars hidden in the sidebar, and those taken out of the menu bar. */
const menuBarPrefs = (now: Settings): MenuBarPrefs => ({
  hidden: [...new Set([...now.menuBarHidden, ...registry.get(sources.hidden)])],
  allDay: now.menuBarAllDay,
  days: now.menuBarDays,
  use24Hour: now.use24Hour,
})

/** Settings the main process acts on: the appearance, notifications and the app menu's keys. */
function applyToMainProcess(changed?: Partial<Settings>): void {
  const now = settings.get()
  const has = (...keys: (keyof Settings)[]): boolean => changed === undefined || keys.some((key) => key in changed)
  const calls: Effect.Effect<unknown, RequestFailed>[] = []
  if (has('appearance')) calls.push(calendar.setAppearance(now.appearance))
  if (changed === undefined) {
    run(
      calendar.setAutomaticUpdates(now.checkForUpdates, 'startup').pipe(
        Effect.catch(() => {
          toast('Could not save automatic update settings. Automatic checks are off.')
          return Effect.succeed(false)
        }),
        Effect.map((checkForUpdates) => {
          if (settings.get().checkForUpdates !== checkForUpdates) settings.update({ checkForUpdates })
        }),
      ),
    )
  }
  if (has('openAtLogin')) calls.push(calendar.setOpenAtLogin(now.openAtLogin))
  if (has('feedRefreshMinutes')) calls.push(calendar.setFeedRefreshMinutes(now.feedRefreshMinutes))
  if (has('notifications', 'mutedCalendars', 'use24Hour'))
    calls.push(
      calendar.setNotifications({ enabled: now.notifications, muted: now.mutedCalendars, use24Hour: now.use24Hour }),
    )
  if (has('menuBarHidden', 'menuBarAllDay', 'menuBarDays', 'use24Hour'))
    calls.push(calendar.setMenuBar(menuBarPrefs(now)))
  if (has('shortcuts')) calls.push(calendar.setMenuShortcuts(menuShortcuts(resolveShortcuts(now.shortcuts))))
  if (calls.length > 0) run(Effect.all(calls, { concurrency: 'unbounded', discard: true }))
}
// Appearance affects dark/light colors immediately; the remaining main-process sync runs right after first paint.
const initialAppearance = settings.get().appearance
if (initialAppearance !== 'system') run(calendar.setAppearance(initialAppearance))

// A hidden sidebar comes back only when the pointer reaches the window's edge (the strip in App), and goes
// as soon as the pointer is anywhere outside it.
const sidebarPeeking = keptAtom(false)
function toggleSidebar(): void {
  settings.update({ sidebarHidden: !settings.get().sidebarHidden })
}
calendar.onToggleSidebar(toggleSidebar)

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
  sidebarMode: false,
  showUpNext: false,
  sidebarSide: false,
  sidebarHidden: false,
  revealSidebarAtEdge: false,
  openAtLogin: false,
  notifications: false,
  checkForUpdates: false,
  mutedCalendars: false,
  menuBarHidden: false,
  menuBarAllDay: false,
  menuBarDays: false,
  autoGoogleMeet: false,
  suggestMapPlaces: false,
  feedRefreshMinutes: false,
  shortcuts: false,
}
settings.onChange((_next, changed) => {
  applyToMainProcess(changed)
  registry.set(sidebarPeeking, false)
  if ((Object.keys(changed) as (keyof Settings)[]).some((name) => REDRAWS[name])) view.applySettings()
})
calendar.onZoom((step) => {
  settings.update({ slotHeight: zoomedSlotHeight(settings.get().slotHeight, step) })
})
const openSettingsLazy = (): void => {
  run(
    Effect.tryPromise(async () => import('./SettingsDialog')).pipe(
      Effect.flatMap(({ openSettings }) =>
        Effect.sync(() => {
          openSettings(settings, accountActions)
        }),
      ),
    ),
  )
}

// Match the command menu: one hour, starting at the next full hour.
function newEvent(now: Date): void {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours() + 1)
  run(actions.create(start, new Date(start.getTime() + 60 * 60 * 1000), false))
}

function showCommands(): void {
  const keys = resolveShortcuts(settings.get().shortcuts)
  const now = new Date()
  run(
    Effect.all(
      [Effect.tryPromise(async () => import('./CommandMenu')), Effect.tryPromise(async () => import('./go-to-date'))],
      { concurrency: 'unbounded' },
    ).pipe(
      Effect.flatMap(([{ openCommandMenu }, { isDayFirst }]) =>
        openCommandMenu(
          {
            now,
            dayFirst: isDayFirst(),
            dayCount: settings.get().dayCount,
            people: registry.get(hasGoogle),
            keyFor: (action) => displayKey(keys[action]),
            goTo: (date) => {
              view.gotoDate(date)
            },
            showView: (name) => {
              view.changeView(name)
            },
            newEvent: () => newEvent(now),
            openSettings: openSettingsLazy,
            toggleSidebar,
            refresh: () => {
              run(refresh)
            },
            importFile: () => {
              run(chooseAndImport())
            },
            colorOf: sources.colorOf,
            showEvent: (event) => {
              run(showEvent(event))
            },
            showPerson: (address) => {
              run(lookUpPerson(address, false))
            },
          },
          { store: settings, accountActions },
        ),
      ),
    ),
  )
}
calendar.onOpenSettings(openSettingsLazy)
calendar.onOpenCommandMenu(showCommands)

function blockAction(event: CalendarEvent): PopoverAction | undefined {
  if (event.pending === true || event.blockOf || actions.blockTargets(event).length === 0) return undefined
  return { id: 'block', label: 'Block on…', run: () => run(actions.block(event)) }
}

const popover = createEventPopover({
  use24Hour: () => settings.get().use24Hour,
  describeSource: (sourceId) => ({ ...sources.labelOf(sourceId), color: sources.colorOf(sourceId) }),
  onReply: (event, reply, askNote) => {
    run(actions.respond(event, reply, askNote))
  },
  copy: calendar.copyText,
  actions: (event) => {
    // Until the account has it, an event cannot be changed again.
    if (event.pending === true) return []
    const unblock: PopoverAction = {
      id: 'remove-block',
      label: 'Remove block',
      run: () => {
        run(actions.removeBlock(event))
      },
    }
    // A block that was changed elsewhere is no longer MyCal's to remove: it goes as any event does.
    if (event.blockOf && !isChangedBlock(event)) return [unblock]
    if (event.blockOf) {
      return canDelete(event) ? [{ id: 'delete', label: 'Delete', run: () => run(actions.remove(event)) }] : []
    }
    const buttons: PopoverAction[] = [
      ...(event.editable ? [{ id: 'edit' as const, label: 'Edit', run: () => run(actions.edit(event)) }] : []),
      ...(canDelete(event) ? [{ id: 'delete' as const, label: 'Delete', run: () => run(actions.remove(event)) }] : []),
    ]
    const block = blockAction(event)
    if (block) buttons.push(block)
    return buttons
  },
})

const actions = createEventActions({
  use24Hour: () => settings.get().use24Hour,
  autoGoogleMeet: () => settings.get().autoGoogleMeet,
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

/** The list without the calendar if it has it, and with it if not. */
const toggled = (ids: readonly string[], sourceId: string): string[] =>
  ids.includes(sourceId) ? ids.filter((id) => id !== sourceId) : [...ids, sourceId]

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
    run(changeColor(sourceId, anchor))
  },
  rename: (sourceId) => {
    run(renameFeed(sourceId))
  },
  isMuted: (sourceId) => settings.get().mutedCalendars.includes(sourceId),
  toggleMuted: (sourceId) => {
    settings.update({ mutedCalendars: toggled(settings.get().mutedCalendars, sourceId) })
  },
  isInMenuBar: (sourceId) => !settings.get().menuBarHidden.includes(sourceId),
  toggleInMenuBar: (sourceId) => {
    settings.update({ menuBarHidden: toggled(settings.get().menuBarHidden, sourceId) })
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
        run: () => {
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
/** A page error goes to problems.log, for the debug report. One that cannot be sent is let go. */
const noteProblem = (error: unknown): Effect.Effect<void> =>
  Effect.sync(() => {
    run(Effect.ignore(calendar.noteProblem(String(error))))
  })
// The window's life is the scope: it is never closed.
Effect.runSync(
  Effect.all([
    // A window that closes or loads again takes its timers along: the delete must not be lost with them.
    listen(window, 'pagehide', () => Effect.sync(() => run(pendingDelete.flush))),
    listen(window, 'error', (event) => noteProblem(event.error ?? event.message)),
    listen(window, 'unhandledrejection', (event) => noteProblem(event.reason)),
  ]).pipe(Scope.provide(Scope.makeUnsafe())),
)
calendar.onQuit(async () => promised(pendingDelete.flush))

const mini = createMiniMonthState()

// Whether the accounts can be reached. The main process knows from its requests; the browser knows at once
// when the Mac loses its connection.
const syncStatus = keptAtom<SyncStatus>({ state: 'ok', lastSuccess: null, message: '' })
calendar.onSyncStatus((status) => {
  registry.set(syncStatus, status)
})
/**
 * Reads a list of calendars again, then draws what changed. A calendar's color or name can change with
 * no event changing, and the colors arrive after the first render. Only what changed is drawn: macOS
 * reports many changes while an account syncs, and drawing everything each time makes the grid jump.
 */
const reloadAfter = (load: Effect.Effect<void, RequestFailed>): Effect.Effect<void, RequestFailed> =>
  load.pipe(Effect.andThen(Effect.sync(() => view.reload())))
const refreshAccounts = reloadAfter(sources.loadAccounts)
/** @deprecated Calendars on this Mac go away on 1 January 2027 (#233). Remove this with them. */
const loadMacCalendars = reloadAfter(sources.loadMacCalendars)
const loadFeeds = reloadAfter(sources.loadFeeds)

/** Asks the accounts again; stored events stay on screen until they answer. */
function syncNow(): void {
  run(refreshAccounts)
}
/** The lists of calendars, from every place they come from. */
const loadCalendars = Effect.all([loadMacCalendars, refreshAccounts, loadFeeds], {
  concurrency: 'unbounded',
  discard: true,
})
// Shorter than this, the turning icon would not be seen.
const REFRESH_SHOWN_MS = 600
const refreshing = keptAtom(false)
/** The user asks for everything again: the accounts, the links and the calendars on this Mac. */
const refreshAll = Effect.sync(() => registry.set(refreshing, true)).pipe(
  Effect.andThen(
    Effect.all(
      [calendar.refresh().pipe(Effect.ignore), loadCalendars.pipe(Effect.ignore), Effect.sleep(REFRESH_SHOWN_MS)],
      { concurrency: 'unbounded', discard: true },
    ),
  ),
  Effect.ensuring(Effect.sync(() => registry.set(refreshing, false))),
)
/** A refresh while one runs adds nothing. */
const refresh = Effect.suspend(() => (registry.get(refreshing) ? Effect.void : refreshAll))
calendar.onRefresh(() => {
  run(refresh)
})
const shownDates = keptAtom<ShownDates | null>(null)

const savedViewRaw = readSetting(VIEW_KEY)
const initialView: ViewName =
  savedViewRaw !== null && VIEWS.has(savedViewRaw) ? (savedViewRaw as ViewName) : 'timeGridWeek'

const loadedRange = keptAtom<{ events: CalendarEvent[]; start: Date; end: Date } | null>(null)
const viewRef = createRef<CalendarHandle>()
let shownDay: string | undefined
const calendarOptions: ComponentProps<typeof CalendarView>['options'] = {
  initialView,
  preparePanAtIdle: true,
  loadEvents: (start, end) =>
    calendar
      .events(start, end)
      .pipe(
        Effect.map((loaded) => ({ ...loaded, events: loaded.events.filter((event) => !pendingDelete.hides(event)) })),
      ),
  colorOf: (sourceId) => sources.colorOf(sourceId),
  orderOf: (sourceId) => sources.orderOf(sourceId),
  isVisible: (sourceId) => sources.isVisible(sourceId),
  settings: () => settings.get(),
  openEvent: popover.openEvent,
  onGuestDrag: () => {
    toast('To move this event for everyone, open it in Google Calendar.')
  },
  onEventClick: (event, anchor) => {
    // A working location is changed from a short menu rather than read in a popover.
    if (event.workingLocation) run(menus.forWorkingLocation(event))
    else popover.open(event, anchor)
  },
  onEventContextMenu: (event) => {
    popover.close()
    run(menus.forEvent(event))
  },
  handlers: {
    toggleAllDay: () => {
      settings.update({ allDayCollapsed: !settings.get().allDayCollapsed })
    },
    ...zoneHandlers(settings),
  },
  onEmptyContextMenu: (start, allDay) => {
    popover.close()
    run(menus.forEmptyTime(start, allDay))
  },
  onEventMove: (event, fields, revert) => {
    run(actions.move(event, fields, revert))
  },
  onSelect: (start, end, allDay) => {
    run(actions.create(start, end, allDay))
  },
  onLoaded: ({ events, errors }, start, end) => {
    registry.set(loadedRange, { events, start, end })
    registry.set(sources.eventErrors, errors)
  },
  onUserScroll: popover.close,
  onDatesChange: (dates) => {
    registry.set(shownDates, dates)
    const { type, start, end, current } = dates
    shownDay = localDate(current)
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
  remove: (event) => {
    run(actions.remove(event))
  },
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
  checkZone: () => {
    if (document.hidden) return
    const next = Intl.DateTimeFormat().resolvedOptions().timeZone
    if (next === registry.get(localZone)) return
    const dates = registry.get(shownDates)
    const now = new Date()
    // Follow today across midnight, but keep a day the user navigated away to.
    const restore = dates && (now < dates.start || now >= dates.end) ? shownDay : undefined
    calendarOptions.initialView = dates?.type ?? initialView
    clearDateFormats()
    flushSync(() => registry.set(localZone, next))
    view = startedView()
    if (restore !== undefined) view.gotoDate(slotStart(restore))
  },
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
        schedule={{ loadedRange, blockAction, onOpen: (event) => run(showEvent(event)) }}
        connection={connection}
        settings={settings}
        sidebarPeeking={sidebarPeeking}
        onToggleSidebar={toggleSidebar}
        toast={toastState}
        miniMonth={mini}
        onPickDate={(date) => {
          view.gotoDate(date)
        }}
        onCalendarMenu={(sourceId, anchor) => {
          run(menus.forCalendar(sourceId, anchor))
        }}
        sync={syncStatus}
        refreshing={refreshing}
        onDropFile={importDropped}
        onRetrySync={() => {
          run(refresh)
        }}
        onSignInAgain={(account) => {
          run(signInAgain(account))
        }}
        sources={{
          sources,
          onReconnect: (account) => {
            run(signInAgain(account))
          },
          onDismissWriteIssue: (key) => {
            run(settle(calendar.dismissWriteIssue(key)))
          },
          onRemoveAccount: (account) => {
            run(removeAccount(account))
          },
          onAdd: () => {
            run(accountFlow(false))
          },
          onLookUpPerson: (address) => {
            run(lookUpPerson(address, true))
          },
          onRemovePerson: (sourceId) => {
            run(changePeople(calendar.removePerson(sourceId)))
          },
          onSavePerson: (sourceId) => {
            run(changePeople(calendar.savePerson(sourceId)))
          },
          onRemoveFeed: (feed) => {
            run(removeFeed(feed))
          },
          onColor: (sourceId, anchor) => {
            run(changeColor(sourceId, anchor))
          },
          onImport: (sourceId) => {
            run(chooseAndImport(sourceId))
          },
          onRequestMacAccess: () => {
            run(requestMacAccess)
          },
          onOpenMacSettings: () => {
            run(calendar.openMacPrivacySettings())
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
          onNewEvent: () => newEvent(new Date()),
        }}
      />
    </RegistryContext>,
  )
})

function startedView(): CalendarHandle {
  if (!viewRef.current) throw new Error('The calendar did not start')
  return viewRef.current
}
let view = startedView()

calendar.onEventsChanged(() => {
  view.reload()
})
calendar.onCheckForUpdates(() => {
  toast(CHECKING)
  run(checkForUpdate.pipe(Effect.flatMap(told)))
})
calendar.onUpdateReady(() => {
  registry.refresh(readyUpdate)
})
calendar.onNotice((message) => {
  toast(message)
})
calendar.onHeldBlocks((held) => {
  run(askAboutHeldBlocks(held))
})
calendar.onFeedsChanged(() => {
  run(loadFeeds)
})
calendar.onMacCalendarsChanged(() => {
  run(loadMacCalendars)
})

/** Shows an event: its day and hour, with its details next to it. */
const showEvent = (event: CalendarEvent): Effect.Effect<void> =>
  // An event of a hidden calendar is not drawn; its details still open, at the top of the calendar.
  view.showEvent(event).pipe(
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
    const { events } = yield* calendar.events(day.toISOString(), addDays(day, 1).toISOString())
    const event =
      events.find((found) => found.sourceId === link.sourceId && found.id === link.id && found.start === link.start) ??
      events.find((found) => found.sourceId === link.sourceId && found.id === link.id)
    if (event) return yield* showEvent(event)
    view.gotoDate(day)
    return yield* told('MyCal could not find the event of this link.')
  })

/** Shows the event of a notification the user clicked, or of a link opened in another app. */
const showAskedEvent: Effect.Effect<void, RequestFailed> = Effect.gen(function* () {
  const event = yield* calendar.takeEventToShow()
  if (event) yield* showEvent(event)
  const link = yield* calendar.takeOpenedLink()
  if (link !== null) yield* showLinkedEvent(link)
})
calendar.onShowEvent(() => {
  run(settle(showAskedEvent))
})

// The sidebar's order decides which copy of an event is on top of its stack.
registry.subscribe(sources.order, () => {
  view.redraw()
})
// The `mycal` command names and colors calendars as the sidebar does; the main process keeps the list.
const queueCalendarList = runLatest()
const sendCalendarList = (): void => {
  queueCalendarList(
    Effect.yieldNow.pipe(
      Effect.andThen(
        Effect.suspend(() =>
          reported(
            calendar.setCalendarList(
              sources.calendars().map(({ sourceId, title, account, color }) => ({
                sourceId,
                title,
                ...(account ? { account: account.name } : {}),
                color,
              })),
            ),
          ).pipe(Effect.ignore),
        ),
      ),
    ),
  )
}
registry.subscribe(accountsAnswer, sendCalendarList)
registry.subscribe(macCalendarsAnswer, sendCalendarList)
registry.subscribe(feedsAnswer, sendCalendarList)
registry.subscribe(sources.order, sendCalendarList)

// Showing or hiding a calendar draws the calendar again from the events it already has, and the menu bar
// follows.
registry.subscribe(sources.hidden, () => {
  view.redraw()
  run(calendar.setMenuBar(menuBarPrefs(settings.get())))
})

/** An action of the window to its end: a cancel stops it quietly, and a failure shows in the toast. */
const settle = settled(toast)
const told = (message: string): Effect.Effect<void> => Effect.sync(() => toast(message))

const signInAgain = (account: { id: string; email: string }): Effect.Effect<void> =>
  settle(
    Effect.gen(function* () {
      if (isICloudSource(account.id)) yield* answer(openICloudSetup(account))
      else yield* calendar.reconnectAccount(account.id)
      yield* told(`Signed in to ${account.email} again`)
    }),
  )
// Found signed out while MyCal ran, or signed in again: the sidebar and the banner follow.
calendar.onAccountsChanged(() => {
  run(refreshAccounts)
})

const changePeople = (change: Effect.Effect<void, RequestFailed>): Effect.Effect<void> =>
  settle(change.pipe(Effect.andThen(refreshAccounts)))

/** Shows another person's calendar. Kept in the sidebar when `saved`, otherwise until MyCal quits. */
const lookUpPerson = (address: string, saved: boolean): Effect.Effect<void> =>
  changePeople(calendar.lookUpPerson(address, saved))

const removeFeed = (feed: { id: string; title: string }): Effect.Effect<void> =>
  settle(
    confirmed(`Remove ${feed.title} from this computer?`, 'Remove', 'The calendar itself does not change.').pipe(
      Effect.andThen(calendar.removeFeed(feed.id)),
      Effect.andThen(loadFeeds),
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
    const { spanOf } = yield* Effect.tryPromise(async () => import('./import-events')).pipe(Effect.orDie)
    const span = spanOf(file.events)
    // What MyCal holds says which events a calendar has already; without it every event counts as new.
    const known = yield* calendar.events(span.start.toISOString(), span.end.toISOString()).pipe(
      Effect.map((result) => result.events),
      Effect.orElseSucceed((): CalendarEvent[] => []),
    )
    const choice = yield* answer(
      openImportDialog({
        file,
        calendars,
        sourceId: sourceId ?? firstCalendar.sourceId,
        known,
        use24Hour: settings.get().use24Hour,
      }),
    )
    yield* told(`Importing ${count(choice.events.length)}…`)
    const result = yield* calendar.importEvents(choice.sourceId, choice.events, choice.again)
    const [failure] = result.failed
    yield* told(
      failure
        ? `Imported ${count(result.imported)}. ${result.failed.length} could not be imported: ${failure.title}: ${failure.message}`
        : `Imported ${count(result.imported)}.`,
    )
    const [first] = choice.events
    if (first && result.imported > 0) view.gotoDate(new Date(startMs(first)))
  })
}

/**
 * Shows what is in a file, asks where it goes and copies the events there, or says what went wrong with
 * the file, such as text that is no calendar. `sourceId` is the calendar picked at first; without it, the
 * first one that can be written to. No file, as when the user picks none, does nothing.
 */
const importing = (file: Effect.Effect<ImportFile | null, RequestFailed>, sourceId?: string): Effect.Effect<void> =>
  settle(answer(file).pipe(Effect.flatMap((picked) => importFile(picked, sourceId))))
const chooseAndImport = (sourceId?: string): Effect.Effect<void> => importing(calendar.chooseImportFile(), sourceId)
function importDropped(name: string, text: string): void {
  run(importing(calendar.readImport(name, text)))
}
calendar.onImport(() => {
  run(chooseAndImport())
})
calendar.onImportFile(() => {
  run(importing(calendar.takeImportFile()))
})

/** What Settings can take away, the same way the sidebar does. */
const accountActions = {
  removeAccount: (account: { id: string; email: string }): void => {
    run(removeAccount(account))
  },
  removeFeed: (feed: { id: string; title: string }): void => {
    run(removeFeed(feed))
  },
  signInToGoogle: () => {
    run(accountFlow(false, 'google'))
  },
}

const removeAccount = (account: { id: string; email: string }): Effect.Effect<void> =>
  settle(
    Effect.gen(function* () {
      yield* confirmed(
        `Remove ${account.email} from this computer?`,
        'Remove',
        isICloudSource(account.id)
          ? 'Its events stay in iCloud. Revoke the MyCal app-specific password in your Apple Account.'
          : 'Its events stay at Google.',
      )
      const blocks = yield* calendar.blocksFromAccount(account.id)
      const many = counted(blocks.count, 'block')
      const choice =
        blocks.count === 0
          ? 'keep'
          : yield* answer(
              askAboutBlocks(
                'Delete the blocks made from this account’s events?',
                `At least ${many} on other calendars ${blocks.count === 1 ? 'was' : 'were'} made from events of ${account.email}. Kept blocks stay on their calendars.`,
              ),
            )
      yield* calendar.removeAccount(account.id, choice === 'delete' ? blocks.batch : undefined)
      yield* refreshAccounts
    }),
  )

/** Asks about block deletes that wait for the user. Cancel leaves them waiting, until the next start. */
const askAboutHeldBlocks = (held: AskedBlocks): Effect.Effect<void> =>
  settle(
    Effect.gen(function* () {
      if (held.count === 0) return
      const choice = yield* askAboutBlocks(
        `MyCal wants to delete ${counted(held.count, 'block')}`,
        'Their events were cancelled or declined. Kept blocks become plain events and no longer follow anything.',
      )
      if (choice === null) return
      const left = yield* calendar.answerHeldBlocks(choice, held.batch)
      if (left > 0) {
        toast(
          `MyCal could not check ${counted(left, 'block')}, so ${left === 1 ? 'it stays' : 'they stay'}. It asks again when MyCal starts.`,
        )
      }
    }),
  )

/** @deprecated Calendars on this Mac go away on 1 January 2027 (#233). Remove this with them. */
const requestMacAccess: Effect.Effect<void> = settle(
  calendar.requestMacAccess().pipe(
    Effect.flatMap((calendars) =>
      Effect.sync(() => {
        sources.setMacCalendars(calendars)
        view.reload()
      }),
    ),
  ),
)

/** A calendar from a link has no name of its own that MyCal could change, so the name is kept here. */
const renameFeed = (sourceId: string): Effect.Effect<void> =>
  settle(
    answer(promptText('Rename calendar', 'Name', sources.labelOf(sourceId).calendar)).pipe(
      Effect.filterOrFail(
        (name) => name !== '',
        () => new Cancelled(),
      ),
      Effect.flatMap((name) => calendar.renameFeed(sourceId, name)),
      Effect.andThen(loadFeeds),
    ),
  )

/** The list a calendar is in, read again after a change to it. */
function listOf(sourceId: string): Effect.Effect<void, RequestFailed> {
  if (isFeedSource(sourceId)) return loadFeeds
  return sourceId.startsWith('mac:') ? loadMacCalendars : refreshAccounts
}

const changeColor = (sourceId: string, anchor: DOMRect): Effect.Effect<void> =>
  settle(
    answer(openColorPicker(anchor, sources.colorOf(sourceId))).pipe(
      Effect.flatMap((color) => calendar.setCalendarColor(sourceId, color)),
      Effect.andThen(listOf(sourceId)),
    ),
  )

/** The place macOS gave, or null when it gave none. */
const placeOf = ({ latitude, longitude }: MacPlace): { latitude: number; longitude: number } | null =>
  latitude === undefined || longitude === undefined ? null : { latitude, longitude }

/**
 * The Mac may have moved since the last start, or the permission may be gone. Not asked again here: the
 * switch in Settings does that. Without a permission the switch goes off, also when macOS was never asked,
 * as after the move from the helper to MyCal itself (#227). A place not found this time, or a request that
 * fails, keeps the place from the last start.
 */
const checkSunPlace = calendar.macPlace(false).pipe(
  Effect.orElseSucceed(() => null),
  Effect.flatMap((found) =>
    Effect.sync(() => {
      const sunPlace = found && placeOf(found)
      if (found?.access === 'denied' || found?.access === 'notDetermined') {
        settings.update({ realSun: false, sunPlace: null })
        return
      }
      if (sunPlace) settings.update({ sunPlace })
    }),
  ),
  Effect.when(Effect.sync(() => settings.get().realSun)),
  Effect.asVoid,
)

/** Adds calendars step by step: for a new user as the first run, later from "Add an account". */
const accountFlow = (firstRun: boolean, start?: MoveTo): Effect.Effect<void> =>
  Effect.tryPromise(async () => import('./AccountFlow')).pipe(
    Effect.orDie,
    Effect.flatMap(({ openAccountFlow }) =>
      openAccountFlow(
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
      ),
    ),
  )

/**
 * A user who shows calendars on this Mac hears once a day, at the start, that they go away.
 *
 * @deprecated Calendars on this Mac go away on 1 January 2027 (#233). Remove this with them.
 */
const noticeMacRemoval = Effect.gen(function* () {
  const today = new Date().toLocaleDateString('sv')
  if ((registry.get(macCalendarsAnswer)?.calendars.length ?? 0) === 0 || readSetting(MAC_NOTICE_KEY) === today) return
  writeSetting(MAC_NOTICE_KEY, today)
  const to = yield* openMacRemovalNotice()
  if (to) yield* accountFlow(false, to)
})

// At cold start, accounts already load their stored events through the initial `events` IPC; wait for all
// three calendar lists together and coalesce into a single redraw/reload instead of 3 parallel reloads.
const initialLoadCalendars = Effect.all(
  [
    sources.loadMacCalendars,
    sources.seedAccounts.pipe(Effect.ignore, Effect.andThen(sources.loadAccounts)),
    sources.loadFeeds,
  ],
  { concurrency: 'unbounded', discard: true },
).pipe(
  Effect.andThen(
    Effect.sync(() => {
      const hasMac = (registry.get(macCalendarsAnswer)?.calendars.length ?? 0) > 0
      const hasFeeds = (registry.get(feedsAnswer)?.length ?? 0) > 0
      const loadedIds = (registry.get(accountsAnswer)?.accounts ?? []).flatMap((a) => a.calendars.map((c) => c.id))
      const cached = sources.cachedAccountCalendarIds
      const accountsUnchanged = loadedIds.length === cached.size && loadedIds.every((id) => cached.has(id))
      if (!hasMac && !hasFeeds && accountsUnchanged) view.redraw()
      else view.reload()
    }),
  ),
)

// Loading calendars can finish before the first frame. Settings must still reach the main process.
run(nextFrame.pipe(Effect.andThen(Effect.sync(() => applyToMainProcess()))))

run(
  Effect.gen(function* () {
    yield* initialLoadCalendars
    // MyCal was opened with a file: the calendars it can go to are known now.
    yield* Effect.forkDetach(importing(calendar.takeImportFile()))
    // After a reload of the window, the main process already knows whether the accounts answer.
    registry.set(syncStatus, yield* calendar.syncStatus())
    // A window opened by a click on a notification, or by a link, starts on that event.
    yield* settle(showAskedEvent)
    yield* checkSunPlace
    // The first start welcomes a new user, once. Kept before the answer: closing MyCal with the welcome open
    // is also a "not now". Someone who has calendars here already, or answered macOS before, is not new.
    if (readSetting(WELCOME_SEEN_KEY) === null) {
      writeSetting(WELCOME_SEEN_KEY, 'yes')
      const macAccess = registry.get(macCalendarsAnswer)?.access
      if (sources.calendars().length === 0 && macAccess === 'notDetermined') {
        yield* Effect.all([accountFlow(true), settle(calendar.requestMacContacts())], {
          concurrency: 'unbounded',
          discard: true,
        })
      }
    }
    yield* noticeMacRemoval
    yield* askAboutHeldBlocks(yield* calendar.heldBlocks())
  }),
)
