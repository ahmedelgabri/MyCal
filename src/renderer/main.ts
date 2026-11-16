import '@fontsource-variable/inter'
import './styles.css'
import type { Account, Provider } from '../shared/types'
import { createAccountsPanel } from './accounts-panel'
import { createCalendarView, type ViewName } from './calendar-view'
import { colorFor } from './colors'
import { createMacPanel } from './mac-panel'
import { createMiniMonth } from './mini-month'

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T

const HIDDEN_KEY = 'hidden-accounts'
const VIEW_KEY = 'view'

// Visibility and view choice are local conveniences; losing them is harmless.
function loadSet(key: string): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(key) ?? '[]') as string[])
  } catch {
    return new Set()
  }
}

let accounts: Account[] = []
const hidden = loadSet(HIDDEN_KEY)

// Mac calendars keep the color set in macOS Calendar; accounts take the palette in order.
const colorOf = (sourceId: string): string =>
  macPanel.colorOf(sourceId) ?? colorFor(Math.max(0, accounts.findIndex((a) => a.id === sourceId)))
const isVisible = (sourceId: string): boolean => !hidden.has(sourceId)

function toggleSource(sourceId: string): void {
  if (hidden.has(sourceId)) hidden.delete(sourceId)
  else hidden.add(sourceId)
  try {
    localStorage.setItem(HIDDEN_KEY, JSON.stringify([...hidden]))
  } catch {
    // Storage can be unavailable; visibility then resets next launch.
  }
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
    try {
      localStorage.setItem(VIEW_KEY, type)
    } catch {
      // Storage can be unavailable; the view simply resets next launch.
    }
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
  colorOf,
  isVisible,
  onToggle: toggleSource,
  onRemove: async (account) => {
    if (!window.confirm(`Remove ${account.email} from this computer?`)) return
    await window.calendar.removeAccount(account.id)
    await refreshAccounts()
  },
  onReconnect: (provider) => void addAccount(provider),
})

const macPanel = createMacPanel($('mac-section'), $('mac-calendars'), {
  isVisible,
  onToggle: toggleSource,
  onRequestAccess: async () => {
    macPanel.setCalendars(await window.calendar.requestMacAccess())
    view.reload()
  },
  onOpenSettings: () => void window.calendar.openMacPrivacySettings(),
})

async function refreshAccounts(): Promise<void> {
  accounts = await window.calendar.listAccounts()
  panel.setAccounts(accounts)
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
  if ((e.target as HTMLElement).closest('input, textarea, [contenteditable]')) return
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
