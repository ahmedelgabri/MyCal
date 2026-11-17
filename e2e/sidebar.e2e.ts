import type { ElectronApplication, Locator, Page } from '@playwright/test'

import { expect, signIn, test } from './app'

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

test('shows week numbers in the mini month, following the setting', async ({ app, page }) => {
  await expect(page.locator('.mini-week', { hasText: /^47$/u })).toHaveCount(1)
  const dialog = await openSettings(app, page)
  await dialog.getByLabel('Show week numbers').uncheck()
  await expect(page.locator('.mini-week')).toHaveCount(0)
})

test('keeps the mini month in place while the calendar list scrolls', async ({ page, google }) => {
  for (let i = 1; i <= 30; i += 1) {
    google.calendars.push({
      id: `extra-${i}`,
      summary: `Extra ${i}`,
      backgroundColor: '#888888',
      accessRole: 'reader',
      events: [],
    })
  }
  await signIn(page)
  const mini = page.locator('#mini')
  const before = (await mini.boundingBox())?.y
  await page.locator('.sidebar-scroll').evaluate((el) => {
    el.scrollTop = el.scrollHeight
  })
  await expect(page.getByText('Extra 30')).toBeInViewport()
  expect((await mini.boundingBox())?.y).toBe(before)
})

test('toggles the sidebar with the button in the top bar', async ({ page }) => {
  const width = await page.evaluate(() => window.innerWidth)
  await page.getByRole('button', { name: 'Toggle sidebar' }).click()
  await expect.poll(async () => left(page, '.sidebar')).toBeGreaterThanOrEqual(width)
  await page.getByRole('button', { name: 'Toggle sidebar' }).click()
  await expect.poll(async () => left(page, '.sidebar')).toBeLessThan(width - 200)
})
