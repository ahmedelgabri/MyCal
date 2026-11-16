import '@fontsource-variable/inter'
import './styles.css'
import type { Provider } from '../shared/types'
import { createAccountsPanel } from './accounts-panel'
import { createCalendarView, type ViewName } from './calendar-view'
import { openColorPicker } from './color-picker'
import { createEventActions } from './event-actions'
import { createEventPopover } from './event-popover'
import { createMacPanel } from './mac-panel'
import { createMiniMonth } from './mini-month'

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T

const HIDDEN_KEY = 'hidden-accounts'
const VIEW_KEY = 'view'
const SHOW_DECLINED_KEY = 'show-declined'
const COLOR_OVERRIDES_KEY = 'color-overrides'

// Visibility and view choice are local conveniences; losing them is harmless.
function loadSet(key: string): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(key) ?? '[]') as string[])
  } catch {
    return new Set()
  }
}

const hidden = loadSet(HIDDEN_KEY)
const colorOverrides: Record<string, string> = (() => {
  try {
    return JSON.parse(localStorage.getItem(COLOR_OVERRIDES_KEY) ?? '{}') as Record<string, string>
  } catch {
    return {}
  }
})()

/** Each calendar keeps the color set in its own app; this fallback only shows before lists load. */
const FALLBACK_COLOR = '#8e8e93'
const colorOf = (sourceId: string): string => panel.colorOf(sourceId) ?? macPanel.colorOf(sourceId) ?? FALLBACK_COLOR
const isVisible = (sourceId: string): boolean => !hidden.has(sourceId)

function save(key: string, value: string): void {
  try {
    localStorage.setItem(key, value)
  } catch {
    // Storage can be unavailable; the setting then resets next launch.
  }
}

const showDeclined = $<HTMLInputElement>('show-declined')
showDeclined.checked = (() => {
  try {
    return localStorage.getItem(SHOW_DECLINED_KEY) === 'true'
  } catch {
    return false
  }
})()
showDeclined.addEventListener('change', () => {
  save(SHOW_DECLINED_KEY, String(showDeclined.checked))
  view.redraw()
})

const actionButton = (text: string, onClick: () => void): HTMLButtonElement => {
  const el = document.createElement('button')
  el.type = 'button'
  el.className = 'popover-action'
  el.textContent = text
  el.addEventListener('click', onClick)
  return el
}

const popover = createEventPopover({
  describeSource: (sourceId) => ({
    ...(panel.labelOf(sourceId) ?? macPanel.labelOf(sourceId) ?? { calendar: 'Calendar', account: '' }),
    color: colorOf(sourceId),
  }),
  actions: (event) => {
    if (event.blockOf) return [actionButton('Remove block', () => void actions.removeBlock(event))]
    const buttons = event.editable
      ? [actionButton('Edit', () => void actions.edit(event)), actionButton('Delete', () => void actions.remove(event))]
      : []
    if (actions.blockTargets(event).length > 0) {
      buttons.push(actionButton('Block on…', () => void actions.block(event)))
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
  save(HIDDEN_KEY, JSON.stringify([...hidden]))
  panel.render()
  macPanel.render()
  view.redraw()
}

function toast(message: string): void {
  const el = $('toast')
  el.textContent = message
  el.classList.add('is-visible')
  window.setTimeout(() => el.classList.remove('is-visible'), 6000)
}

const mini = createMiniMonth($('mini'), { onPick: (date) => view.gotoDate(date) })

const view = createCalendarView($('calendar'), {
  colorOf,
  isVisible,
  showDeclined: () => showDeclined.checked,
  onEventClick: (event, anchor) => popover.open(event, anchor),
  onEventMove: (event, fields, revert) => void actions.move(event, fields, revert),
  onSelect: (start, end, allDay) => void actions.create(start, end, allDay),
  onErrors: (errors) => {
    panel.setErrors(errors)
    macPanel.setErrors(errors)
  },
  onDatesChange: ({ type, start, end, current }) => {
    const title = $('title')
    const month = current.toLocaleDateString(undefined, { month: 'long' })
    title.innerHTML = `<strong></strong> <span></span>`
    title.querySelector('strong')!.textContent = month
    title.querySelector('span')!.textContent = String(current.getFullYear())

    for (const button of document.querySelectorAll<HTMLButtonElement>('.views button')) {
      button.setAttribute('aria-checked', String(button.dataset['view'] === type))
    }
    save(VIEW_KEY, type)
    // A month is already obvious in the mini calendar; highlight only weeks and days.
    mini.show(current, type === 'dayGridMonth' ? null : { start, end })
  },
})

async function addAccount(provider: Provider): Promise<void> {
  $<HTMLDetailsElement>('add-account').open = false
  try {
    const account = await window.calendar.addAccount(provider)
    await refreshAccounts()
    toast(`Connected ${account.email}`)
  } catch (err) {
    toast(String((err as Error).message).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''))
  }
}

const panel = createAccountsPanel($<HTMLUListElement>('account-list'), {
  isVisible,
  onToggle: toggleSource,
  onRemove: async (account) => {
    if (!window.confirm(`Remove ${account.email} from this computer?`)) return
    await window.calendar.removeAccount(account.id)
    await refreshAccounts()
  },
  onReconnect: (provider) => void addAccount(provider),
  onColor: (sourceId, anchor) => void changeColor(sourceId, anchor),
  colorOverride: (sourceId) => colorOverrides[sourceId],
})

const macPanel = createMacPanel($('mac-section'), $('mac-calendars'), {
  isVisible,
  onToggle: toggleSource,
  onRequestAccess: async () => {
    macPanel.setCalendars(await window.calendar.requestMacAccess())
    view.reload()
  },
  onOpenSettings: () => void window.calendar.openMacPrivacySettings(),
  onColor: (sourceId, anchor) => void changeColor(sourceId, anchor),
})

async function changeColor(sourceId: string, anchor: DOMRect): Promise<void> {
  const color = await openColorPicker(anchor, colorOf(sourceId))
  if (!color) return
  try {
    const result = await window.calendar.setCalendarColor(sourceId, color)
    // Providers that store the color become the source of truth again.
    if (result === 'local') colorOverrides[sourceId] = color
    else delete colorOverrides[sourceId]
    save(COLOR_OVERRIDES_KEY, JSON.stringify(colorOverrides))

    if (sourceId.startsWith('mac:')) {
      macPanel.setCalendars(await window.calendar.macCalendars())
      view.redraw()
    } else {
      await refreshAccounts()
    }
  } catch (err) {
    toast(String((err as Error).message).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''))
  }
}

async function refreshAccounts(): Promise<void> {
  const { accounts, errors } = await window.calendar.listAccounts()
  panel.setAccounts(accounts, errors)
  view.reload()
}

for (const button of document.querySelectorAll<HTMLButtonElement>('[data-provider]')) {
  button.addEventListener('click', () => void addAccount(button.dataset['provider'] as Provider))
}
for (const button of document.querySelectorAll<HTMLButtonElement>('[data-view]')) {
  button.addEventListener('click', () => view.changeView(button.dataset['view'] as ViewName))
}
$('today').addEventListener('click', () => view.today())
$('prev').addEventListener('click', () => view.prev())
$('next').addEventListener('click', () => view.next())

const shortcuts: Record<string, () => void> = {
  t: () => view.today(),
  j: () => view.next(),
  k: () => view.prev(),
  ArrowRight: () => view.next(),
  ArrowLeft: () => view.prev(),
  d: () => view.changeView('timeGridDay'),
  w: () => view.changeView('timeGridWeek'),
  m: () => view.changeView('dayGridMonth'),
}
document.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return
  if ((e.target as HTMLElement).closest('input, textarea, select, [contenteditable], dialog')) return
  const selected = popover.current
  if ((e.key === 'Delete' || e.key === 'Backspace') && selected?.editable) {
    e.preventDefault()
    void actions.remove(selected)
    return
  }
  shortcuts[e.key]?.()
})

const savedView = (() => {
  try {
    return localStorage.getItem(VIEW_KEY) as ViewName | null
  } catch {
    return null
  }
})()
if (savedView) view.changeView(savedView)
void window.calendar.macCalendars().then((calendars) => {
  macPanel.setCalendars(calendars)
  // Mac calendar colors arrive after the first render.
  view.redraw()
})
void refreshAccounts()
