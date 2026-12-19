import { existsSync } from 'node:fs'
import path from 'node:path'

import { calendarEvents, clickMenuItem, copied, expect, ON_PURPOSE, signIn, test } from './app'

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

test('reopens after closing to the menu bar with saved window bounds', async ({ app, launchApp, page }) => {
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
