import { existsSync } from 'node:fs'
import path from 'node:path'

import {
  calendarEvents,
  clickMenuItem,
  copied,
  createEvent,
  day,
  EMAIL,
  eventDetails,
  expect,
  onTauri,
  ON_PURPOSE,
  signIn,
  test,
} from './app'
import { receiveReply } from './webkit'

test('shows events from a signed-in Google account', async ({ page }) => {
  await signIn(page)
  await expect(calendarEvents(page, 'Standup')).toBeVisible()
  await expect(calendarEvents(page, 'Lunch')).toBeVisible()
})

test('keeps commands in the View menu but not on the toolbar', async ({ app, page }) => {
  await signIn(page)
  await expect(page.getByRole('button', { name: 'Command menu' })).toHaveCount(0)
  await clickMenuItem(app, 'command-menu')
  const commands = page.getByRole('dialog', { name: 'Command menu' })
  await expect(commands).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(commands).toBeHidden()
})

test('finds an event on a hidden calendar and opens its day without showing the calendar', async ({
  app,
  google,
  page,
}) => {
  await signIn(page)
  await expect(calendarEvents(page, 'Standup')).toBeVisible()
  google.offline = true
  const primary = page.locator(`[data-source-id$="/${EMAIL}"]`).getByRole('checkbox')
  await primary.click()
  await expect(calendarEvents(page, 'Standup')).toHaveCount(0)
  await page.keyboard.press('d')
  await page.locator('#next').click()
  await clickMenuItem(app, 'command-menu')
  const input = page.getByRole('combobox', { name: 'Command', exact: true })
  await input.fill('lunch')
  await expect(page.getByRole('option', { selected: true })).toContainText('Lunch')
  await input.fill('standpu')
  await expect(page.getByRole('option', { selected: true })).toContainText('Standup')
  await input.press('Enter')
  await expect(eventDetails(page)).toContainText('Standup')
  await expect(primary).not.toBeChecked()
  await expect(page.locator(`#calendar [data-date="${day(0)}"]`).first()).toBeInViewport()
})

test('keeps a matching event in the menu as the search narrows', async ({ app, page }) => {
  await signIn(page)
  await expect(calendarEvents(page, 'Lunch')).toBeVisible()
  await clickMenuItem(app, 'command-menu')
  const input = page.getByRole('combobox', { name: 'Command', exact: true })
  await input.fill('lun')
  const lunch = page.getByRole('option', { name: /Lunch/u })
  await expect(lunch).toBeVisible()
  const row = await lunch.elementHandle()
  await input.pressSequentially('ch')
  expect(await row.evaluate((element) => element.isConnected)).toBe(true)
  await input.fill('standup')
  await expect(lunch).toHaveCount(0)
  await expect(page.getByRole('option', { selected: true })).toContainText('Standup')
})

test('matches typos in commands, settings and their values without losing date navigation', async ({ app, page }) => {
  await clickMenuItem(app, 'command-menu')
  const input = page.getByRole('combobox', { name: 'Command', exact: true })
  const selected = page.getByRole('option', { selected: true })
  await input.fill('monht vi')
  await expect(selected).toContainText('Month view')
  await input.fill('tomorrow')
  await expect(selected).toContainText('Go to')
  await input.fill('week strats')
  await expect(selected).toContainText('Week starts on')
  await input.press('Enter')
  await input.fill('satudray')
  await expect(selected).toContainText('Saturday')
})

test('search sees a new event immediately after a previous search', async ({ page }) => {
  await signIn(page)
  const search = async (): Promise<string[]> =>
    page.evaluate(async () => (await window.e2eCalendar.searchEvents('dentist')).map(({ title }) => title))
  expect(await search()).toEqual([])
  await createEvent(page, 'Dentist')
  expect(await search()).toEqual(['Dentist'])
})

test('animates the first New event dialog after startup', async ({ page }) => {
  await signIn(page)
  await page.reload()
  await expect(calendarEvents(page, 'Standup')).toBeVisible()
  const motion = await page.evaluateHandle(() => {
    const state = { started: false }
    document.addEventListener('transitionrun', (event) => {
      if (
        event.propertyName === 'transform' &&
        event.target instanceof HTMLElement &&
        event.target.matches('[data-dialog]')
      ) {
        state.started = true
      }
    })
    return state
  })
  await page.getByRole('button', { name: 'New event' }).click()
  await expect(page.getByRole('dialog', { name: 'New event' })).toBeVisible()
  await expect.poll(async () => motion.evaluate((state) => state.started)).toBe(true)
})

async function unexpected(): Promise<never> {
  throw new Error('Unexpected event')
}

// pnpm test:tauri checks native close, restored bounds and reopen in WKWebView before this suite.
// The Playwright WebKit transport has no native window to close.
if (onTauri) {
  test('reports malformed WebKit replies as rejected promises', async () => {
    const reply = Promise.withResolvers<unknown>()
    const pending = new Map([[1, reply]])
    await expect(receiveReply('not JSON', pending, unexpected)).rejects.toThrow(SyntaxError)
    await receiveReply('{"id":1,"answer":{"Ok":true}}', pending, unexpected)
    await expect(reply.promise).resolves.toBe(true)
  })
} else {
  test('reopens after closing to the menu bar with saved window bounds', async ({ app, launchApp, page }) => {
    if (!('evaluate' in app)) throw new Error('Expected Electron')
    await page.waitForLoadState()
    const stateFile = path.join(
      await app.evaluate(({ app: electron }) => electron.getPath('userData')),
      'window-state.json',
    )
    // Closing the first start writes window-state.json so the restart opens with prefetched bounds.
    await clickMenuItem(app, 'to-menu-bar')
    await expect.poll(() => existsSync(stateFile)).toBe(true)
    await app.close()

    const restarted = await launchApp()
    try {
      if (!('windows' in restarted)) throw new Error('Expected Electron on restart')
      await (await restarted.firstWindow()).waitForLoadState()
      await clickMenuItem(restarted, 'to-menu-bar')
      await expect.poll(() => restarted.windows().length).toBe(0)
      const reopened = restarted.waitForEvent('window')
      await restarted.evaluate(({ app: electron }) => {
        electron.emit('activate')
      })
      await expect((await reopened).getByRole('columnheader').first()).toBeVisible()
    } finally {
      await restarted.close()
    }
  })
}

test('puts what fails in the window in the debug report', async ({ app, page }) => {
  const failure = `${ON_PURPOSE}a failure`
  const lost = `${ON_PURPOSE}a Promise no one waits for`
  await page.evaluate(
    ([thrown, rejected]) => {
      reportError(new Error(thrown))
      void Promise.reject(new Error(rejected))
    },
    [failure, lost],
  )
  await expect
    .poll(async () => {
      await clickMenuItem(app, 'copy-debug-info')
      return copied(app)
    })
    .toContain(`Window: Error: ${failure}`)
  expect(await copied(app)).toContain(`Window: Error: ${lost}`)
})
