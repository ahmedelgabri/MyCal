import type { ElectronApplication, Page } from '@playwright/test'

import { clickMenuItem, expect, shownDays, test, settingsAt } from './app'

async function openSettings(app: ElectronApplication, page: Page): Promise<import('@playwright/test').Locator> {
  await clickMenuItem(app, 'settings')
  return page.getByRole('dialog', { name: 'Settings' })
}

const dates = async (page: Page): Promise<string> => (await shownDays(page)).join(',')

test('reassigns a page shortcut', async ({ app, page }) => {
  const thisWeek = await dates(page)
  await openSettings(app, page)
  const dialog = await settingsAt(page, 'Shortcuts')
  await dialog.getByRole('button', { name: 'Shortcut for Go to today' }).click()
  await page.keyboard.press('y')
  await expect(dialog.getByRole('button', { name: 'Shortcut for Go to today' })).toHaveText('Y')
  await page.keyboard.press('Escape')

  await page.keyboard.press('j')
  await expect.poll(async () => dates(page)).not.toBe(thisWeek)
  await page.keyboard.press('t')
  await page.waitForTimeout(200)
  expect(await dates(page)).not.toBe(thisWeek)
  await page.keyboard.press('y')
  await expect.poll(async () => dates(page)).toBe(thisWeek)
})

test('takes a key pressed in an open dialog as no shortcut', async ({ app, page }) => {
  const thisWeek = await dates(page)
  await expect(await openSettings(app, page)).toBeVisible()
  // Also while the focus is not in the dialog, as in the moment before the dialog takes it.
  await page.evaluate(() => {
    ;(document.activeElement as HTMLElement).blur()
  })
  await page.keyboard.press('j')
  await page.keyboard.press('Escape')
  await page.keyboard.press('j')
  // Only the second press, after the dialog closed, moved the calendar: one week on, not two.
  await expect.poll(async () => dates(page)).not.toBe(thisWeek)
  await page.keyboard.press('k')
  await expect.poll(async () => dates(page)).toBe(thisWeek)
})

test('reassigns a menu shortcut and frees the key it took', async ({ app, page }) => {
  const accelerator = async (id: string): Promise<string | null | undefined> =>
    app.evaluate(({ Menu }, itemId) => Menu.getApplicationMenu()?.getMenuItemById(itemId)?.accelerator, id)
  expect(await accelerator('settings')).toBe('Cmd+,')

  await openSettings(app, page)
  const dialog = await settingsAt(page, 'Shortcuts')
  await dialog.getByRole('button', { name: 'Shortcut for Settings' }).click()
  await page.keyboard.press('Meta+Shift+P')
  await expect.poll(async () => accelerator('settings')).toBe('Cmd+Shift+P')

  // Taking another action's key leaves that action without one.
  await dialog.getByRole('button', { name: 'Shortcut for Day view' }).click()
  await page.keyboard.press('w')
  await expect(dialog.getByRole('button', { name: 'Shortcut for Week view' })).toHaveText('None')
})
