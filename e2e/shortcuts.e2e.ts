import type { ElectronApplication, Page } from '@playwright/test'

import { expect, test } from './app'

async function openSettings(app: ElectronApplication, page: Page): Promise<import('@playwright/test').Locator> {
  await app.evaluate(({ Menu }) => {
    Menu.getApplicationMenu()?.getMenuItemById('settings')?.click()
  })
  return page.getByRole('dialog', { name: 'Settings' })
}

const dates = async (page: Page): Promise<string> => (await page.locator('.dh-date').allTextContents()).join(',')

test('reassigns a page shortcut', async ({ app, page }) => {
  const thisWeek = await dates(page)
  const dialog = await openSettings(app, page)
  await dialog.getByRole('button', { name: 'Shortcut for Go to today' }).click()
  await page.keyboard.press('y')
  await expect(dialog.getByRole('button', { name: 'Shortcut for Go to today' })).toHaveText('Y')
  await dialog.getByRole('button', { name: 'Done' }).click()

  await page.keyboard.press('j')
  await expect.poll(async () => dates(page)).not.toBe(thisWeek)
  await page.keyboard.press('t')
  await page.waitForTimeout(200)
  expect(await dates(page)).not.toBe(thisWeek)
  await page.keyboard.press('y')
  await expect.poll(async () => dates(page)).toBe(thisWeek)
})

test('reassigns a menu shortcut and frees the key it took', async ({ app, page }) => {
  const accelerator = async (id: string): Promise<string | null | undefined> =>
    app.evaluate(({ Menu }, itemId) => Menu.getApplicationMenu()?.getMenuItemById(itemId)?.accelerator, id)
  expect(await accelerator('settings')).toBe('Cmd+,')

  const dialog = await openSettings(app, page)
  await dialog.getByRole('button', { name: 'Shortcut for Settings' }).click()
  await page.keyboard.press('Meta+Shift+P')
  await expect.poll(async () => accelerator('settings')).toBe('Cmd+Shift+P')

  // Taking another action's key leaves that action without one.
  await dialog.getByRole('button', { name: 'Shortcut for Day view' }).click()
  await page.keyboard.press('w')
  await expect(dialog.getByRole('button', { name: 'Shortcut for Week view' })).toHaveText('None')
})
