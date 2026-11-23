import { readFile } from 'node:fs/promises'

import type { ElectronApplication, Locator, Page } from '@playwright/test'

import {
  clickMenuItem,
  expect,
  hourHeight,
  inView,
  choose,
  shownDays,
  signIn,
  desktop,
  EMAIL,
  test,
  calendarEvents,
  settingsAt,
  writeMacData,
} from './app'
import type { FakeCalendar } from './fake-google'
import type { MacData } from './fake-helper'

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
  await choose(dialog, 'Time format', '1:00 PM')
  await choose(dialog, 'Week starts on', 'Sunday')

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
  const pane = await settingsAt(page, 'Appearance')
  await choose(pane, 'Theme', 'Pebble')
  await expect.poll(font).toContain('Figtree')
  await expect(pane.getByText('Pebble: soft, round, one violet.')).toBeVisible()
  await page.reload()
  await expect.poll(font).toContain('Figtree')
})

/** Counts the nodes added to or taken from the calendar from now on. A redraw of the calendar changes hundreds. */
async function watchCalendar(page: Page): Promise<() => Promise<number>> {
  await page.locator('#calendar').evaluate((calendar) => {
    const seen = { changes: 0 }
    Object.assign(window, { calendarChanges: seen })
    new MutationObserver((records) => {
      seen.changes += records.length
    }).observe(calendar, { subtree: true, childList: true })
  })
  return async () =>
    page.evaluate(() => (window as unknown as { calendarChanges: { changes: number } }).calendarChanges.changes)
}

test('changes the theme and light or dark without drawing the calendar again', async ({ app, page }) => {
  await expect(page.locator('.nt-slot-label', { hasText: '08:00' })).toBeVisible()
  await openSettings(app)
  const pane = await settingsAt(page, 'Appearance')
  const changes = await watchCalendar(page)
  // Not Pebble: its calendar is a smaller card, and a new size draws the calendar again, as a resize does.
  await choose(pane, 'Theme', 'Daylight')
  await choose(pane, 'Light or dark', 'Dark')
  // The main process has the new appearance, so everything the change started has run.
  await expect.poll(async () => app.evaluate(({ nativeTheme }) => nativeTheme.themeSource)).toBe('dark')
  expect(await changes()).toBe(0)
})

test('animates as macOS says until told otherwise, and has a faster feel', async ({ app, page }) => {
  const token = async (name: string): Promise<string> =>
    page.evaluate((prop) => getComputedStyle(document.documentElement).getPropertyValue(prop).trim(), name)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  // macOS asks for less motion: nothing grows as it appears.
  await expect.poll(async () => Number(await token('--mc-from'))).toBe(1)

  await openSettings(app)
  const dialog = await settingsAt(page, 'Appearance')
  await choose(dialog, 'Animations', 'On')
  await expect.poll(async () => Number(await token('--mc-from'))).toBe(0.95)
  await choose(dialog, 'Feel', 'Snappy')
  await expect.poll(async () => Number(await token('--mc-k'))).toBe(0.55)

  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await choose(dialog, 'Animations', 'Off')
  await expect.poll(async () => Number(await token('--mc-from'))).toBe(1)
})

test('draws a sky behind the logo until the user turns it off', async ({ app, page }) => {
  const sky = page.locator('.sky')
  await expect(sky).toBeVisible()
  await openSettings(app)
  const dialog = await settingsAt(page, 'Appearance')
  await dialog.getByRole('switch', { name: 'Sky behind the logo' }).uncheck()
  await expect(sky).toHaveCount(0)
})

test('switches between light and dark', async ({ app, page }) => {
  // Playwright emulates the page's color scheme, so check what MyCal sets in the main process instead.
  const theme = async (): Promise<string> => app.evaluate(({ nativeTheme }) => nativeTheme.themeSource)
  await expect.poll(theme).toBe('system')
  await openSettings(app)
  const dialog = await settingsAt(page, 'Appearance')
  await choose(dialog, 'Light or dark', 'Dark')
  await expect.poll(theme).toBe('dark')
  await choose(dialog, 'Light or dark', 'Light')
  await expect.poll(theme).toBe('light')
})

test('lists what MyCal reads under Accounts, signs an account out from there, and names the Google project', async ({
  app,
  page,
}) => {
  await signIn(page)
  await openSettings(app)
  const dialog = await settingsAt(page, 'Accounts')
  await expect(dialog).toContainText(`${EMAIL}Google, 2 calendars.`)
  await expect(dialog).toContainText('Built into this MyCal.')

  await dialog.getByRole('button', { name: `Sign out: ${EMAIL}` }).click()
  await page
    .getByRole('dialog', { name: `Remove ${EMAIL} from this computer?` })
    .getByRole('button', { name: 'Remove' })
    .click()
  await expect(dialog).toContainText('No account yet.')
  await expect(page.locator('#account-list')).not.toContainText(EMAIL)
})

const AT = { latitude: 52.4, longitude: 4.9 }

test.describe('the sky by the real sunrise and sunset', () => {
  test.use({ macCalendar: { status: 'granted', calendars: [], events: [], writes: [], place: AT } })

  test('asks macOS where the Mac is, keeps the place for the next start, and forgets it when turned off', async ({
    app,
    page,
  }) => {
    const kept = async (): Promise<unknown> =>
      page.evaluate(() => (JSON.parse(String(localStorage.getItem('settings'))) as { sunPlace?: unknown }).sunPlace)
    await openSettings(app)
    const dialog = await settingsAt(page, 'Appearance')
    const real = dialog.getByRole('switch', { name: 'Real sunrise and sunset' })
    await real.click()
    await expect(real).toBeChecked()
    expect(await kept()).toEqual(AT)

    await real.click()
    await expect(real).not.toBeChecked()
    expect(await kept()).toBeNull()
  })

  test('stays on at the next start when the place is not found, and goes off without a permission', async ({
    app,
    page,
    macFile,
  }) => {
    const kept = async (): Promise<unknown> =>
      page.evaluate(() => (JSON.parse(String(localStorage.getItem('settings'))) as { sunPlace?: unknown }).sunPlace)
    const realSwitch = async (): Promise<Locator> => {
      await openSettings(app)
      return (await settingsAt(page, 'Appearance')).getByRole('switch', { name: 'Real sunrise and sunset' })
    }
    const startWith = async (change: Partial<MacData>): Promise<void> => {
      const data = JSON.parse(await readFile(macFile, 'utf8')) as MacData
      writeMacData(macFile, { ...data, ...change })
      await page.reload()
    }
    const turnOn = async (): Promise<void> => {
      const real = await realSwitch()
      await real.click()
      await expect(real).toBeChecked()
      expect(await kept()).toEqual(AT)
    }
    const expectOff = async (): Promise<void> => {
      await expect.poll(kept).toBeNull()
      await expect(await realSwitch()).not.toBeChecked()
    }
    await turnOn()

    await startWith({ place: undefined })
    await expect(await realSwitch()).toBeChecked()
    expect(await kept()).toEqual(AT)

    // Never asked, as after the move from the helper to MyCal itself: the switch was on from before.
    await startWith({ locationStatus: 'notDetermined', place: AT })
    await expectOff()

    await turnOn()
    await startWith({ locationStatus: 'denied' })
    await expectOff()
  })
})

test.describe('the sky when macOS does not say where the Mac is', () => {
  test.use({ macCalendar: { status: 'granted', calendars: [], events: [], writes: [], locationStatus: 'denied' } })

  test('keeps the fixed hours, says why, and points to the privacy settings', async ({ app, page }) => {
    await openSettings(app)
    const dialog = await settingsAt(page, 'Appearance')
    const real = dialog.getByRole('switch', { name: 'Real sunrise and sunset' })
    await real.click()
    await expect(dialog).toContainText('macOS does not let MyCal know where this Mac is')
    await expect(real).not.toBeChecked()
    await dialog.getByRole('button', { name: 'Open Privacy settings' }).click()
    await expect
      .poll(async () => (await desktop(app)).opened)
      .toEqual(['x-apple.systempreferences:com.apple.preference.security?Privacy_LocationServices'])
  })
})
