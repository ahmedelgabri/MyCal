import { invoke } from '@tauri-apps/api/core'

import type { Answer } from '../src/shared/api'

const failures: string[] = []
function value<T>(answer: Answer<T>): T {
  if (!answer.ok) throw new Error(answer.error.tag)
  return answer.value
}
async function until(description: string, matches: () => boolean): Promise<void> {
  const deadline = performance.now() + 5000
  while (!matches()) {
    if (performance.now() > deadline) throw new Error('Timed out: ' + description)
    // oxlint-disable-next-line no-await-in-loop -- Wait for the next DOM update before checking again.
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 25)
    })
  }
}

function press(key: string): void {
  const target = document.activeElement ?? document
  target.dispatchEvent(
    new KeyboardEvent('keydown', {
      key,
      code: key.length === 1 ? 'Key' + key.toUpperCase() : key,
      bubbles: true,
      cancelable: true,
    }),
  )
}

const shortcut = async (key: string): Promise<void> => invoke('test_shortcut', { key })
const sidebarHidden = (): boolean => document.querySelector('#app.is-sidebar-hidden') !== null
async function view(key: string, label: string): Promise<void> {
  press(key)
  await until(label, () => document.querySelector('#view')?.textContent?.trim() === label)
}

async function checkWindow(): Promise<void> {
  await shortcut('\\')
  await until('hide sidebar', sidebarHidden)
  await shortcut('\\')
  await until('show sidebar', () => !sidebarHidden())
  await view('d', 'Day')
  await view('m', 'Month')
  await view('y', 'Year')
  await until('twelve months', () => document.querySelectorAll('[data-year-scroll] .nt-month').length === 12)
  await view('w', 'Week')
  await shortcut(',')
  await until('settings', () => document.querySelector('[data-dialog]')?.textContent?.includes('General') === true)
  document.querySelector<HTMLElement>('[data-dialog] [aria-label="Close"]')?.click()
  await until('dismiss settings', () => !document.querySelector('[data-dialog]'))
  await shortcut('k')
  await until('command menu', () => !!document.querySelector('[role="combobox"]'))
  press('Escape')
  await until('dismiss command menu', () => !document.querySelector('[data-dialog]'))
  await invoke('test_resize', { width: 640 })
  await until('narrow window', () => window.innerWidth === 640 && sidebarHidden())
  await invoke('test_resize', { width: 960 })
  await until('restore wide window', () => window.innerWidth === 960 && !sidebarHidden())
}

const linkedEvent = (): boolean => document.querySelector('[role="dialog"]')?.textContent?.includes('Standup') === true
const invalidLink = (): boolean => document.body.textContent.includes('This link does not point to an event in MyCal.')
const openedFile = (): boolean =>
  document.querySelector('[data-testid="import-event"]')?.textContent?.includes('Arrival') === true

const restartButton = (): HTMLElement | null => document.querySelector('#update-banner button')

async function checkCalendar(): Promise<string> {
  if (localStorage.getItem('transfer-check') !== 'present') throw new Error('Window preferences not transferred')
  const bridge = window.calendarBridge
  const update = value(await bridge.checkForUpdate())
  if (update !== null && update !== 'unavailable') {
    await until('update banner', () => restartButton() !== null)
    restartButton()?.click()
    return 'restart'
  }
  if (!document.querySelector('[data-pan-x][data-pan-y]')) throw new Error('Missing calendar grid')
  if (value(await bridge.listAccounts(true)).accounts.length > 0) {
    await until('restored window width', () => window.innerWidth === 960)
    await until('event link or opened file', () => linkedEvent() || openedFile() || invalidLink())
    if (invalidLink()) return 'invalid'
    return linkedEvent() ? 'ok' : 'import'
  }
  await checkWindow()
  let changed = false
  bridge.onAccountsChanged(() => {
    changed = true
  })
  const google = value(await bridge.addAccount('google'))
  const cloud = value(await bridge.connectICloud('calendar@example.test', 'abcd-efgh-ijkl-mnop'))
  if (google.provider !== 'google' || cloud.provider !== 'icloud') throw new Error('Sign-in')
  const now = Date.now()
  const day = 86_400_000
  const range: [string, string] = [new Date(now - day).toISOString(), new Date(now + day).toISOString()]
  const { events } = value(await bridge.events(...range))
  if (!events.some((event) => event.title === 'Standup')) throw new Error('Missing Google event')
  if (!changed) throw new Error('Missing account event')
  const previous = {
    title: 'Appointment',
    start: new Date(now).toISOString(),
    end: new Date(now + 3600_000).toISOString(),
    allDay: false,
    busy: true,
  }
  const { sourceId, id, start } = value(await bridge.createEvent('mac:home', previous))
  value(await bridge.updateEvent({ sourceId, id, previous, fields: { ...previous, title: 'Moved' }, scope: 'this' }))
  value(await bridge.deleteEvent(sourceId, id, start, 'this'))
  const file = value(
    await bridge.readImport(
      'test.ics',
      [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'BEGIN:VEVENT',
        'UID:example',
        'SUMMARY:Lunch',
        'DTSTART:20270101T120000Z',
        'DTEND:20270101T130000Z',
        'END:VEVENT',
        'END:VCALENDAR',
        '',
      ].join('\r\n'),
    ),
  )
  if (file.events[0]?.title !== 'Lunch') throw new Error('Calendar import')
  if (value(await bridge.readyUpdate()) !== null) throw new Error('Unexpected update')
  return 'close'
}

async function report(): Promise<void> {
  let result
  try {
    result = await checkCalendar()
    if (failures.length > 0) throw new Error(failures.join('; '))
    if (result === 'restart') return
    if (result === 'close') {
      await invoke('test_shortcut', { key: 'q' })
      return
    }
  } catch (error) {
    result = String(error) + ' ' + failures.join('; ')
  }
  await invoke('test_result', { result })
}

// Playwright cannot drive WKWebView on macOS. Run only inside the isolated test window.
if (Object.hasOwn(window, 'mycalTest')) {
  localStorage.setItem('welcome-seen', 'yes')
  localStorage.setItem('mac-notice-shown', new Date().toLocaleDateString('sv'))
  window.addEventListener('error', (event) => {
    failures.push(event.message)
  })
  window.addEventListener('unhandledrejection', (event) => {
    failures.push(String(event.reason))
  })
  window.addEventListener('load', () => {
    void report()
  })
}
