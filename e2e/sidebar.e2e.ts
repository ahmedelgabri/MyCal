import type { ElectronApplication, Locator, Page } from '@playwright/test'

import { expect, test } from './app'

async function clickMenu(app: ElectronApplication, id: string): Promise<void> {
  await app.evaluate(({ Menu }, itemId) => {
    Menu.getApplicationMenu()?.getMenuItemById(itemId)?.click()
  }, id)
}

async function openSettings(app: ElectronApplication, page: Page): Promise<Locator> {
  await clickMenu(app, 'settings')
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

test('toggles the sidebar from the View menu and shows it only at the window edge', async ({ app, page }) => {
  const width = await page.evaluate(() => window.innerWidth)
  await clickMenu(app, 'toggle-sidebar')
  await expect.poll(async () => left(page, '.sidebar')).toBeGreaterThanOrEqual(width)

  // Near the edge, but not at it: the sidebar stays hidden.
  await page.mouse.move(width - 40, 300)
  await page.waitForTimeout(300)
  expect(await left(page, '.sidebar')).toBeGreaterThanOrEqual(width)

  await page.mouse.move(width - 1, 300)
  await expect.poll(async () => left(page, '.sidebar')).toBeLessThan(width - 200)
  await page.mouse.move(200, 300)
  await expect.poll(async () => left(page, '.sidebar')).toBeGreaterThanOrEqual(width)

  await clickMenu(app, 'toggle-sidebar')
  await expect.poll(async () => left(page, '.sidebar')).toBeLessThan(width - 200)
})
