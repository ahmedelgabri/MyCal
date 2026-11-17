import type { ElectronApplication, Page } from '@playwright/test'

import { expect, signIn, test } from './app'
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
  await expect(page.locator('.dh-weekday').first()).toHaveText('Mon')

  await openSettings(app)
  const dialog = page.getByRole('dialog', { name: 'Settings' })
  await dialog.getByLabel('Time format').selectOption({ label: '12 hour (1:00 PM)' })
  await dialog.getByLabel('Week starts on').selectOption({ label: 'Sunday' })

  await expect(page.locator('.nt-slot-label', { hasText: '8 AM' })).toHaveCount(1)
  await expect(page.locator('.dh-weekday').first()).toHaveText('Sun')
  // The first header cell is the blank one above the week numbers.
  await expect(page.locator('.mini-weekday:not(:empty)').first()).toHaveText('S')
})

test('hides weekends and week numbers', async ({ app, page }) => {
  await expect(page.locator('.dh-date')).toHaveCount(7)
  await openSettings(app)
  const dialog = page.getByRole('dialog', { name: 'Settings' })
  await dialog.getByLabel('Show weekends').uncheck()
  await expect(page.locator('.dh-date')).toHaveCount(5)
  await expect(page.getByRole('columnheader', { name: /^Week \d+$/u })).toHaveCount(1)
  await dialog.getByLabel('Show week numbers').uncheck()
  await expect(page.getByRole('columnheader', { name: /^Week \d+$/u })).toHaveCount(0)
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

test('adds a named time zone column and moves it', async ({ app, page }) => {
  await openSettings(app)
  const dialog = page.getByRole('dialog', { name: 'Settings' })
  await dialog.getByRole('button', { name: 'Add time zone' }).click()
  await dialog.getByLabel('Time zone 1', { exact: true }).selectOption('America/Los_Angeles')
  await dialog.getByLabel('Name for time zone 1').fill('SF')
  await dialog.getByLabel('Name for time zone 1').press('Enter')

  const names = page.locator('.nt-zone-name')
  // The local zone's short name depends on the machine: GMT+1 here, UTC on CI.
  await expect(names).toHaveText(['SF', /^(GMT|UTC)/u])
  const eight = page.locator('.nt-slot-label').filter({ hasText: /08:00/u }).first()
  await expect(eight.locator('.nt-zone-time')).toHaveCount(2)

  await dialog.getByRole('button', { name: 'Move time zone 1 right' }).click()
  await expect(names).toHaveText([/^(GMT|UTC)/u, 'SF'])

  await dialog.getByRole('button', { name: 'Remove time zone 2' }).click()
  await expect(names).toHaveCount(0)
})
