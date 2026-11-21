import type { ElectronApplication } from '@playwright/test'

import {
  clickMenuItem,
  expect,
  hourHeight,
  inView,
  pick,
  shownDays,
  signIn,
  test,
  calendarEvents,
  settingsAt,
} from './app'
import type { FakeCalendar } from './fake-google'

async function openSettings(app: ElectronApplication): Promise<void> {
  await clickMenuItem(app, 'settings')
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
  await expect(calendarEvents(page, 'Lunch')).toBeVisible()
  await expect(calendarEvents(page, 'Skipped review')).toHaveCount(0)

  await openSettings(app)
  const dialog = await settingsAt(page, 'Events')
  await dialog.getByRole('switch', { name: 'Show declined events' }).check()
  await expect(calendarEvents(page, 'Skipped review')).toBeVisible()

  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
})

test('remembers settings after a reload', async ({ app, page, google }) => {
  withDeclinedInvite(google.calendars)
  await signIn(page)
  await openSettings(app)
  await (await settingsAt(page, 'Events')).getByRole('switch', { name: 'Show declined events' }).check()
  await page.reload()
  await expect(calendarEvents(page, 'Skipped review')).toBeVisible()
})

test('switches to 12 hour time and a Sunday week start', async ({ app, page }) => {
  await expect(page.locator('.nt-slot-label', { hasText: '08:00' })).toHaveCount(1)
  await expect.poll(async () => (await inView(page, '.dh-weekday'))[0]).toBe('Mon')

  await openSettings(app)
  const dialog = await settingsAt(page, 'Calendar')
  await pick(dialog, 'Time format', '12 hour (1:00 PM)')
  await pick(dialog, 'Week starts on', 'Sunday')

  await expect(page.locator('.nt-slot-label', { hasText: '8 AM' })).toHaveCount(1)
  await expect.poll(async () => (await inView(page, '.dh-weekday'))[0]).toBe('Sun')
  // The first header cell is the blank one above the week numbers.
  await expect(page.locator('[data-weekday]').first()).toHaveText('S')
})

test('hides weekends and week numbers', async ({ app, page }) => {
  await expect.poll(async () => shownDays(page)).toHaveLength(7)
  await openSettings(app)
  const dialog = await settingsAt(page, 'Calendar')
  await dialog.getByRole('switch', { name: 'Show weekends' }).uncheck()
  await expect.poll(async () => shownDays(page)).toHaveLength(5)
  await expect(page.locator('#title')).toHaveText(/W(eek )?\d+$/u)
  await dialog.getByRole('switch', { name: 'Show week numbers' }).uncheck()
  await expect(page.locator('#title')).not.toHaveText(/W(eek )?\d+$/u)
})

test('zooms the time grid from the View menu and remembers it', async ({ app, page }) => {
  const normal = await hourHeight(page)
  await clickMenuItem(app, 'zoom-in')
  await expect.poll(async () => hourHeight(page)).toBeGreaterThan(normal)
  await page.reload()
  await expect.poll(async () => hourHeight(page)).toBeGreaterThan(normal)
  await clickMenuItem(app, 'zoom-reset')
  await expect.poll(async () => hourHeight(page)).toBe(normal)
})

test('changes the theme, and keeps it', async ({ app, page }) => {
  const font = async (): Promise<string> => page.evaluate(() => getComputedStyle(document.body).fontFamily)
  // Classic until the user picks another.
  await expect.poll(font).toContain('Inter')
  await openSettings(app)
  await pick(await settingsAt(page, 'Appearance'), 'Theme', 'Pebble')
  await expect.poll(font).toContain('Figtree')
  await page.reload()
  await expect.poll(font).toContain('Figtree')
})

test('animates as macOS says until told otherwise, and has a faster feel', async ({ app, page }) => {
  const token = async (name: string): Promise<string> =>
    page.evaluate((prop) => getComputedStyle(document.documentElement).getPropertyValue(prop).trim(), name)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  // macOS asks for less motion: nothing grows as it appears.
  await expect.poll(async () => Number(await token('--mc-from'))).toBe(1)

  await openSettings(app)
  const dialog = await settingsAt(page, 'Appearance')
  await pick(dialog, 'Animations', 'On')
  await expect.poll(async () => Number(await token('--mc-from'))).toBe(0.95)
  await pick(dialog, 'Animation feel', 'Snappy')
  await expect.poll(async () => Number(await token('--mc-k'))).toBe(0.55)

  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await pick(dialog, 'Animations', 'Off')
  await expect.poll(async () => Number(await token('--mc-from'))).toBe(1)
  // With animations off there is no feel to choose.
  await expect(dialog.getByLabel('Animation feel')).toHaveCount(0)
})

test('draws a sky behind the logo until the user turns it off', async ({ app, page }) => {
  const sky = page.locator('.sky')
  await expect(sky).toBeVisible()
  await openSettings(app)
  const dialog = await settingsAt(page, 'Appearance')
  await dialog.getByRole('switch', { name: 'Sky behind the logo, by the time of day' }).uncheck()
  await expect(sky).toHaveCount(0)
})

test('switches between light and dark', async ({ app, page }) => {
  // Playwright emulates the page's color scheme, so check what MyCal sets in the main process instead.
  const theme = async (): Promise<string> => app.evaluate(({ nativeTheme }) => nativeTheme.themeSource)
  await expect.poll(theme).toBe('system')
  await openSettings(app)
  const dialog = await settingsAt(page, 'Appearance')
  await pick(dialog, 'Light or dark', 'Dark')
  await expect.poll(theme).toBe('dark')
  await pick(dialog, 'Light or dark', 'Light')
  await expect.poll(theme).toBe('light')
})
