import type { ElectronApplication, Page } from '@playwright/test'

import { expect, test } from './app'

async function openSettings(app: ElectronApplication, page: Page): Promise<import('@playwright/test').Locator> {
  await app.evaluate(({ Menu }) => {
    Menu.getApplicationMenu()?.getMenuItemById('settings')?.click()
  })
  return page.getByRole('dialog', { name: 'Settings' })
}

const left = async (page: Page, selector: string): Promise<number> =>
  (await page.locator(selector).boundingBox())?.x ?? Number.NaN

test('puts the sidebar on the right by default, and on the left when asked', async ({ app, page }) => {
  expect(await left(page, '.sidebar')).toBeGreaterThan(await left(page, '.main'))

  const dialog = await openSettings(app, page)
  await dialog.getByLabel('Position').selectOption({ label: 'Left' })
  await expect.poll(async () => left(page, '.sidebar')).toBeLessThan(await left(page, '.main'))
})

test('hides the sidebar until the pointer reaches the edge', async ({ app, page }) => {
  const dialog = await openSettings(app, page)
  await dialog.getByLabel('Hide until the pointer reaches the edge').check()
  await dialog.getByRole('button', { name: 'Done' }).click()

  const width = await page.evaluate(() => window.innerWidth)
  const sidebar = page.locator('.sidebar')
  // Off screen to the right, except for a thin strip.
  await expect.poll(async () => (await sidebar.boundingBox())?.x).toBeGreaterThan(width - 10)
  await page.mouse.move(width - 2, 300)
  await expect.poll(async () => (await sidebar.boundingBox())?.x).toBeLessThan(width - 200)
})
