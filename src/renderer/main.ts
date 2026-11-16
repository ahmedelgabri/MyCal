import '@fontsource-variable/inter'
import './styles.css'
import type { Provider } from '../shared/types'
import { createAccountsPanel } from './accounts-panel'
import { createCalendarView, type ViewName } from './calendar-view'
import { openColorPicker } from './color-picker'
import { confirmAction } from './dialogs'
import { errorText } from './errors'
import { createEventActions } from './event-actions'
import { createEventPopover } from './event-popover'
import { createMacPanel } from './mac-panel'
import { createMiniMonth } from './mini-month'
import { readJsonSetting, readSetting, writeSetting } from './storage'

/** Looks up an element from index.html and checks its type, so a renamed id fails loudly. */
function byId<T extends HTMLElement>(id: string, type: new () => T): T {
  const el = document.querySelector(`#${id}`)
  if (!(el instanceof type)) throw new TypeError(`Missing #${id} in index.html`)
  return el
}

const HIDDEN_KEY = 'hidden-accounts'
const VIEW_KEY = 'view'
const SHOW_DECLINED_KEY = 'show-declined'
const COLOR_OVERRIDES_KEY = 'color-overrides'
const VIEWS = new Set<string>(['timeGridDay', 'timeGridWeek', 'dayGridMonth'])

const hidden = new Set(readJsonSetting<string[]>(HIDDEN_KEY, []))
const colorOverrides = new Map(Object.entries(readJsonSetting<Record<string, string>>(COLOR_OVERRIDES_KEY, {})))

/** Each calendar keeps the color set in its own app; this fallback only shows before lists load. */
const FALLBACK_COLOR = '#8e8e93'
const colorOf = (sourceId: string): string => panel.colorOf(sourceId) ?? macPanel.colorOf(sourceId) ?? FALLBACK_COLOR
const isVisible = (sourceId: string): boolean => !hidden.has(sourceId)

const showDeclined = byId('show-declined', HTMLInputElement)
showDeclined.checked = readSetting(SHOW_DECLINED_KEY) === 'true'
showDeclined.addEventListener('change', () => {
  writeSetting(SHOW_DECLINED_KEY, String(showDeclined.checked))
  view.redraw()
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

function toggleSource(sourceId: string): void {
  if (hidden.has(sourceId)) hidden.delete(sourceId)
  else hidden.add(sourceId)
  writeSetting(HIDDEN_KEY, JSON.stringify([...hidden]))
  panel.render()
  macPanel.render()
  view.redraw()
}

function toast(message: string): void {
  const el = byId('toast', HTMLDivElement)
  el.textContent = message
  el.classList.add('is-visible')
  setTimeout(() => el.classList.remove('is-visible'), 6000)
}

const mini = createMiniMonth(byId('mini', HTMLElement), { onPick: (date) => view.gotoDate(date) })

const view = createCalendarView(byId('calendar', HTMLDivElement), {
  colorOf,
  isVisible,
  showDeclined: () => showDeclined.checked,
  onEventClick: (event, anchor) => popover.open(event, anchor),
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
  onDatesChange: ({ type, start, end, current }) => {
    const month = document.createElement('strong')
    month.textContent = current.toLocaleDateString(undefined, { month: 'long' })
    const year = document.createElement('span')
    year.textContent = String(current.getFullYear())
    byId('title', HTMLHeadingElement).replaceChildren(month, ' ', year)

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
  colorOverride: (sourceId) => colorOverrides.get(sourceId),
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
    const result = await window.calendar.setCalendarColor(sourceId, color)
    // Providers that store the color become the source of truth again.
    if (result === 'local') colorOverrides.set(sourceId, color)
    else colorOverrides.delete(sourceId)
    writeSetting(COLOR_OVERRIDES_KEY, JSON.stringify(Object.fromEntries(colorOverrides)))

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
    if (provider === 'google' || provider === 'microsoft') void addAccount(provider)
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

const shortcuts = new Map<string, () => void>([
  ['t', (): void => view.today()],
  ['j', (): void => view.next()],
  ['k', (): void => view.prev()],
  ['ArrowRight', (): void => view.next()],
  ['ArrowLeft', (): void => view.prev()],
  ['d', (): void => view.changeView('timeGridDay')],
  ['w', (): void => view.changeView('timeGridWeek')],
  ['m', (): void => view.changeView('dayGridMonth')],
])
document.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return
  if (e.target instanceof Element && e.target.closest('input, textarea, select, [contenteditable], dialog')) return
  const selected = popover.current
  if ((e.key === 'Delete' || e.key === 'Backspace') && selected?.editable === true) {
    e.preventDefault()
    void actions.remove(selected)
    return
  }
  shortcuts.get(e.key)?.()
})

const savedView = readSetting(VIEW_KEY)
if (savedView !== null && VIEWS.has(savedView)) view.changeView(savedView as ViewName)
await Promise.all([loadMacCalendars(), refreshAccounts()])
