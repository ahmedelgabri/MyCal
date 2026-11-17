import '@fontsource-variable/inter'
import './styles.css'
import type { Provider } from '../shared/types'
import { createAccountsPanel } from './accounts-panel'
import { createCalendarView, type ViewName } from './calendar-view'
import { openColorPicker } from './color-picker'
import { createContextMenus } from './context-menus'
import { isoWeek } from './dates'
import { confirmAction } from './dialogs'
import { errorText } from './errors'
import { createEventActions } from './event-actions'
import { createEventPopover } from './event-popover'
import { createMacPanel } from './mac-panel'
import { createMiniMonth } from './mini-month'
import { createSettingsStore, zoomedSlotHeight } from './settings'
import { openSettings } from './settings-dialog'
import { menuShortcuts, resolveShortcuts } from './shortcut-keys'
import { installShortcuts } from './shortcuts'
import { readJsonSetting, readSetting, writeSetting } from './storage'
import { zoneHandlers } from './zone-actions'

/** Looks up an element from index.html and checks its type, so a renamed id fails loudly. */
function byId<T extends HTMLElement>(id: string, type: new () => T): T {
  const el = document.querySelector(`#${id}`)
  if (!(el instanceof type)) throw new TypeError(`Missing #${id} in index.html`)
  return el
}

const HIDDEN_KEY = 'hidden-accounts'
const VIEW_KEY = 'view'
const VIEWS = new Set<string>(['timeGridDay', 'timeGridWeek', 'dayGridMonth'])

const hidden = new Set(readJsonSetting<string[]>(HIDDEN_KEY, []))

/** Each calendar keeps the color set in its own app; this fallback only shows before lists load. */
const FALLBACK_COLOR = '#8e8e93'
const colorOf = (sourceId: string): string => panel.colorOf(sourceId) ?? macPanel.colorOf(sourceId) ?? FALLBACK_COLOR
const isVisible = (sourceId: string): boolean => !hidden.has(sourceId)

const settings = createSettingsStore()

const appEl = byId('app', HTMLDivElement)
const sidebarEdge = byId('sidebar-edge', HTMLDivElement)

function applyLayout(): void {
  const { sidebarSide, sidebarHidden, revealSidebarAtEdge, appearance } = settings.get()
  void window.calendar.setAppearance(appearance)
  void window.calendar.setMenuShortcuts(menuShortcuts(resolveShortcuts(settings.get().shortcuts)))
  appEl.classList.toggle('is-sidebar-right', sidebarSide === 'right')
  appEl.classList.toggle('is-sidebar-hidden', sidebarHidden)
  appEl.classList.remove('is-sidebar-peeking')
  sidebarEdge.hidden = !(sidebarHidden && revealSidebarAtEdge)
  sidebarEdge.classList.toggle('is-right', sidebarSide === 'right')
}
applyLayout()

// A hidden sidebar comes back only when the pointer reaches the window's edge, and goes as soon as the
// pointer is anywhere outside it.
sidebarEdge.addEventListener('mouseenter', () => {
  appEl.classList.add('is-sidebar-peeking')
})
document.addEventListener('mousemove', (e) => {
  if (!appEl.classList.contains('is-sidebar-peeking')) return
  const target = e.target instanceof Element ? e.target : null
  // The color picker opens from a sidebar row, so the sidebar stays while it is in use.
  if (!target?.closest('.sidebar, .sidebar-edge, .color-picker')) appEl.classList.remove('is-sidebar-peeking')
})
function toggleSidebar(): void {
  settings.update({ sidebarHidden: !settings.get().sidebarHidden })
}
window.calendar.onToggleSidebar(toggleSidebar)
byId('sidebar-toggle', HTMLButtonElement).addEventListener('click', toggleSidebar)

settings.onChange(() => {
  applyLayout()
  renderTitle()
  view.applySettings()
  mini.redraw()
})
window.calendar.onZoom((step) => {
  settings.update({ slotHeight: zoomedSlotHeight(settings.get().slotHeight, step) })
})
window.calendar.onOpenSettings(() => {
  openSettings(settings)
})

function actionButton(text: string, onClick: () => Promise<void>): HTMLButtonElement {
  const el = document.createElement('button')
  el.type = 'button'
  el.className = 'popover-action'
  el.textContent = text
  el.addEventListener('click', () => {
    void onClick()
  })
  return el
}

const popover = createEventPopover({
  use24Hour: () => settings.get().use24Hour,
  describeSource: (sourceId) => ({
    ...(panel.labelOf(sourceId) ?? macPanel.labelOf(sourceId) ?? { calendar: 'Calendar', account: '' }),
    color: colorOf(sourceId),
  }),
  actions: (event) => {
    if (event.blockOf) return [actionButton('Remove block', async () => actions.removeBlock(event))]
    const buttons = event.editable
      ? [
          actionButton('Edit', async () => actions.edit(event)),
          actionButton('Delete', async () => actions.remove(event)),
        ]
      : []
    if (actions.blockTargets(event).length > 0) {
      buttons.push(actionButton('Block on…', async () => actions.block(event)))
    }
    return buttons
  },
})

const actions = createEventActions({
  writableCalendars: () => [...panel.writableCalendars(), ...macPanel.writableCalendars()],
  reload: () => view.reload(),
  toast,
  closePopover: () => popover.close(),
})

function saveHidden(): void {
  writeSetting(HIDDEN_KEY, JSON.stringify([...hidden]))
  panel.render()
  macPanel.render()
  view.redraw()
}

function toggleSource(sourceId: string): void {
  if (hidden.has(sourceId)) hidden.delete(sourceId)
  else hidden.add(sourceId)
  saveHidden()
}

/** Every calendar listed in the sidebar, in order. */
const listedCalendars = (): string[] =>
  [...document.querySelectorAll<HTMLElement>('.sidebar [data-source-id]')].flatMap((el) => el.dataset['sourceId'] ?? [])

const menus = createContextMenus({
  actions,
  writableCalendars: () => [...panel.writableCalendars(), ...macPanel.writableCalendars()],
  isVisible,
  toggleVisible: toggleSource,
  showOnly: (sourceId) => {
    hidden.clear()
    for (const other of listedCalendars()) if (other !== sourceId) hidden.add(other)
    saveHidden()
  },
  changeColor: (sourceId, anchor) => {
    void changeColor(sourceId, anchor)
  },
})

document.querySelector('.sidebar')?.addEventListener('contextmenu', (e) => {
  const item = e.target instanceof Element ? e.target.closest<HTMLElement>('[data-source-id]') : null
  const sourceId = item?.dataset['sourceId']
  if (!item || sourceId === undefined) return
  e.preventDefault()
  void menus.forCalendar(sourceId, item.getBoundingClientRect())
})

function toast(message: string): void {
  const el = byId('toast', HTMLDivElement)
  el.textContent = message
  el.classList.add('is-visible')
  setTimeout(() => el.classList.remove('is-visible'), 6000)
}

const mini = createMiniMonth(byId('mini', HTMLElement), {
  onPick: (date) => view.gotoDate(date),
  weekStart: () => settings.get().weekStart,
  showWeekNumbers: () => settings.get().showWeekNumbers,
})

let shownDates: { type: ViewName; start: Date; end: Date; current: Date } | undefined

/** "November 2026", plus the ISO week in day and week views when week numbers are on. */
function renderTitle(): void {
  if (!shownDates) return
  const { type, start, end, current } = shownDates
  const month = document.createElement('strong')
  month.textContent = current.toLocaleDateString(undefined, { month: 'long' })
  const year = document.createElement('span')
  year.textContent = String(current.getFullYear())
  const title: (string | HTMLElement)[] = [month, ' ', year]
  if (settings.get().showWeekNumbers && type !== 'dayGridMonth') {
    // The middle of the range, so a Sunday-first week takes the ISO week most of its days are in.
    const week = document.createElement('span')
    week.className = 'title-week'
    week.textContent = `W${isoWeek(new Date((start.getTime() + end.getTime()) / 2))}`
    title.push(week)
  }
  byId('title', HTMLHeadingElement).replaceChildren(...title)
}

const view = createCalendarView(byId('calendar', HTMLDivElement), {
  colorOf,
  isVisible,
  settings: () => settings.get(),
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
    panel.setErrors(errors)
    macPanel.setErrors(errors)
  },
  onDatesChange: (dates) => {
    shownDates = dates
    renderTitle()
    const { type, start, end, current } = dates
    for (const button of document.querySelectorAll<HTMLButtonElement>('.views button')) {
      button.setAttribute('aria-checked', String(button.dataset['view'] === type))
    }
    writeSetting(VIEW_KEY, type)
    // A month is already obvious in the mini calendar; highlight only weeks and days.
    mini.show(current, type === 'dayGridMonth' ? null : { start, end })
  },
})

async function addAccount(provider: Provider): Promise<void> {
  byId('add-account', HTMLDetailsElement).open = false
  try {
    const account = await window.calendar.addAccount(provider)
    await refreshAccounts()
    toast(`Connected ${account.email}`)
  } catch (error) {
    toast(errorText(error))
  }
}

async function removeAccount(account: { id: string; email: string }): Promise<void> {
  if (!(await confirmAction(`Remove ${account.email} from this computer?`, 'Remove'))) return
  await window.calendar.removeAccount(account.id)
  await refreshAccounts()
}

const panel = createAccountsPanel(byId('account-list', HTMLUListElement), {
  isVisible,
  onToggle: toggleSource,
  onRemove: (account) => {
    void removeAccount(account)
  },
  onReconnect: (provider) => {
    void addAccount(provider)
  },
  onColor: (sourceId, anchor) => {
    void changeColor(sourceId, anchor)
  },
})

async function requestMacAccess(): Promise<void> {
  macPanel.setCalendars(await window.calendar.requestMacAccess())
  view.reload()
}

const macPanel = createMacPanel(byId('mac-section', HTMLElement), byId('mac-calendars', HTMLDivElement), {
  isVisible,
  onToggle: toggleSource,
  onRequestAccess: () => {
    void requestMacAccess()
  },
  onOpenSettings: () => {
    void window.calendar.openMacPrivacySettings()
  },
  onColor: (sourceId, anchor) => {
    void changeColor(sourceId, anchor)
  },
})

async function changeColor(sourceId: string, anchor: DOMRect): Promise<void> {
  const color = await openColorPicker(anchor, colorOf(sourceId))
  if (color === null) return
  try {
    await window.calendar.setCalendarColor(sourceId, color)

    if (sourceId.startsWith('mac:')) {
      await loadMacCalendars()
    } else {
      await refreshAccounts()
    }
  } catch (error) {
    toast(errorText(error))
  }
}

async function refreshAccounts(): Promise<void> {
  const { accounts, errors } = await window.calendar.listAccounts()
  panel.setAccounts(accounts, errors)
  view.reload()
}

async function loadMacCalendars(): Promise<void> {
  macPanel.setCalendars(await window.calendar.macCalendars())
  // Mac calendar colors arrive after the first render.
  view.redraw()
}

for (const button of document.querySelectorAll<HTMLButtonElement>('[data-provider]')) {
  button.addEventListener('click', () => {
    const { provider } = button.dataset
    if (provider === 'google') void addAccount(provider)
  })
}
for (const button of document.querySelectorAll<HTMLButtonElement>('[data-view]')) {
  button.addEventListener('click', () => {
    const name = button.dataset['view']
    if (name !== undefined && VIEWS.has(name)) view.changeView(name as ViewName)
  })
}
byId('today', HTMLButtonElement).addEventListener('click', () => view.today())
byId('prev', HTMLButtonElement).addEventListener('click', () => view.prev())
byId('next', HTMLButtonElement).addEventListener('click', () => view.next())

installShortcuts({
  view,
  keys: () => resolveShortcuts(settings.get().shortcuts),
  selectedEvent: () => popover.current,
  remove: async (event) => actions.remove(event),
})

const savedView = readSetting(VIEW_KEY)
if (savedView !== null && VIEWS.has(savedView)) view.changeView(savedView as ViewName)
await Promise.all([loadMacCalendars(), refreshAccounts()])
