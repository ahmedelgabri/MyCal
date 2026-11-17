import type { ElectronApplication, Page } from '@playwright/test'

import { expect, inView, shownDays, signIn, test } from './app'
import type { FakeCalendar } from './fake-google'

/** Clicks MyCal > Settings… in the app menu, as ⌘, does. */
async function openSettings(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ Menu }) => {
    Menu.getApplicationMenu()?.getMenuItemById('settings')?.click()
  })
}

const withDeclinedInvite = (calendars: FakeCalendar[]): void => {
  calendars[0]?.events.push({
    id: 'skipped',
    summary: 'Skipped review',
    start: { dateTime: new Date(new Date().setHours(15, 0, 0, 0)).toISOString() },
    end: { dateTime: new Date(new Date().setHours(16, 0, 0, 0)).toISOString() },
    attendees: [{ self: true, responseStatus: 'declined' }],
  })
}

test('opens from the app menu and shows declined events when asked', async ({ app, page, google }) => {
  withDeclinedInvite(google.calendars)
  await signIn(page)
  await expect(page.locator('.ev-title', { hasText: 'Lunch' })).toBeVisible()
  await expect(page.locator('.ev-title', { hasText: 'Skipped review' })).toHaveCount(0)

  await openSettings(app)
  const dialog = page.getByRole('dialog', { name: 'Settings' })
  await dialog.getByLabel('Show declined events').check()
  await expect(page.locator('.ev-title', { hasText: 'Skipped review' })).toBeVisible()

  await dialog.getByRole('button', { name: 'Done' }).click()
  await expect(dialog).toBeHidden()
})

test('remembers settings after a reload', async ({ app, page, google }) => {
  withDeclinedInvite(google.calendars)
  await signIn(page)
  await openSettings(app)
  await page.getByRole('dialog', { name: 'Settings' }).getByLabel('Show declined events').check()
  await page.reload()
  await expect(page.locator('.ev-title', { hasText: 'Skipped review' })).toBeVisible()
})

test('switches to 12 hour time and a Sunday week start', async ({ app, page }) => {
  await expect(page.locator('.nt-slot-label', { hasText: '08:00' })).toHaveCount(1)
  await expect.poll(async () => (await inView(page, '.dh-weekday'))[0]).toBe('Mon')

  await openSettings(app)
  const dialog = page.getByRole('dialog', { name: 'Settings' })
  await dialog.getByLabel('Time format').selectOption({ label: '12 hour (1:00 PM)' })
  await dialog.getByLabel('Week starts on').selectOption({ label: 'Sunday' })

  await expect(page.locator('.nt-slot-label', { hasText: '8 AM' })).toHaveCount(1)
  await expect.poll(async () => (await inView(page, '.dh-weekday'))[0]).toBe('Sun')
  // The first header cell is the blank one above the week numbers.
  await expect(page.locator('.mini-weekday:not(:empty)').first()).toHaveText('S')
})

test('hides weekends and week numbers', async ({ app, page }) => {
  await expect.poll(async () => shownDays(page)).toHaveLength(7)
  await openSettings(app)
  const dialog = page.getByRole('dialog', { name: 'Settings' })
  await dialog.getByLabel('Show weekends').uncheck()
  await expect.poll(async () => shownDays(page)).toHaveLength(5)
  await expect(page.locator('#title .title-week')).toHaveText(/^W\d+$/u)
  await dialog.getByLabel('Show week numbers').uncheck()
  await expect(page.locator('#title .title-week')).toHaveCount(0)
})

/** The distance between the 08:00 and 09:00 labels. */
async function hourHeight(page: Page): Promise<number> {
  const eight = await page.locator('.nt-slot-label', { hasText: '08:00' }).boundingBox()
  const nine = await page.locator('.nt-slot-label', { hasText: '09:00' }).boundingBox()
  return (nine?.y ?? 0) - (eight?.y ?? 0)
}

test('zooms the time grid from the View menu and remembers it', async ({ app, page }) => {
  const clickMenu = async (id: string): Promise<void> => {
    await app.evaluate(({ Menu }, itemId) => {
      Menu.getApplicationMenu()?.getMenuItemById(itemId)?.click()
    }, id)
  }

  const normal = await hourHeight(page)
  await clickMenu('zoom-in')
  await expect.poll(async () => hourHeight(page)).toBeGreaterThan(normal)
  await page.reload()
  await expect.poll(async () => hourHeight(page)).toBeGreaterThan(normal)
  await clickMenu('zoom-reset')
  await expect.poll(async () => hourHeight(page)).toBe(normal)
})

test('switches between light and dark', async ({ app, page }) => {
  // Playwright emulates the page's color scheme, so check what MyCal sets in the main process instead.
  const theme = async (): Promise<string> => app.evaluate(({ nativeTheme }) => nativeTheme.themeSource)
  await expect.poll(theme).toBe('system')
  await openSettings(app)
  const dialog = page.getByRole('dialog', { name: 'Settings' })
  await dialog.getByLabel('Theme').selectOption({ label: 'Dark' })
  await expect.poll(theme).toBe('dark')
  await dialog.getByLabel('Theme').selectOption({ label: 'Light' })
  await expect.poll(theme).toBe('light')
})

test('switches the color theme for the whole window', async ({ app, page }) => {
  const sidebar = async (): Promise<string> =>
    page.locator('.sidebar').evaluate((el) => getComputedStyle(el).backgroundColor)
  const mycal = await sidebar()
  await openSettings(app)
  const dialog = page.getByRole('dialog', { name: 'Settings' })
  await dialog.getByLabel('Colors').selectOption({ label: 'Mauve' })
  await expect.poll(sidebar).not.toBe(mycal)

  await page.reload()
  await expect.poll(sidebar).not.toBe(mycal)
})

test('switches the calendar look and stays on the same days', async ({ app, page }) => {
  await signIn(page)
  await page.locator('#next').click()
  const days = await shownDays(page)
  await openSettings(app)
  const dialog = page.getByRole('dialog', { name: 'Settings' })

  await dialog.getByLabel('Calendar look').selectOption({ label: 'Pulse' })
  await dialog.getByRole('button', { name: 'Done' }).click()
  await expect.poll(async () => shownDays(page)).toEqual(days)

  // The new calendar still pans and still shows events.
  await page.locator('#today').click()
  await expect(page.locator('.ev-title', { hasText: 'Standup' })).toBeVisible()
  await expect(page.locator('[data-pan-x][data-pan-y]')).toHaveCount(1)
})
