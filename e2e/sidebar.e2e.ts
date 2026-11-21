import type { ElectronApplication, Locator, Page } from '@playwright/test'

import { calendarEvents, EMAIL, accountFlow, clickMenuItem, choose, expect, signIn, test, settingsAt } from './app'

async function openSettings(app: ElectronApplication, page: Page): Promise<Locator> {
  await clickMenuItem(app, 'settings')
  return page.getByRole('dialog', { name: 'Settings' })
}

test('shows that a refresh runs, from the menu and from the status line', async ({ app, page }) => {
  const status = page.locator('#sync-status')
  await expect(status).toHaveAttribute('aria-busy', 'false')

  await clickMenuItem(app, 'refresh')
  await expect(status).toHaveAttribute('aria-busy', 'true')
  await expect(status).toHaveAttribute('aria-busy', 'false')

  await status.click()
  await expect(status).toHaveAttribute('aria-busy', 'true')
  await expect(status).toHaveAttribute('aria-busy', 'false')
})

const left = async (page: Page, selector: string): Promise<number> =>
  (await page.locator(selector).boundingBox())?.x ?? Number.NaN

test('puts the sidebar on the right by default, and on the left when asked', async ({ app, page }) => {
  expect(await left(page, '.sidebar')).toBeGreaterThan(await left(page, '.main'))

  await openSettings(app, page)
  const dialog = await settingsAt(page, 'Appearance')
  await choose(dialog, 'Position', 'Left')
  await expect.poll(async () => left(page, '.sidebar')).toBeLessThan(await left(page, '.main'))
})

test('keeps the sky in the left corner of the top bar when a sidebar at the right is hidden', async ({ app, page }) => {
  await clickMenuItem(app, 'settings')
  const dialog = await settingsAt(page, 'Appearance')
  await choose(dialog, 'Position', 'Right')
  await page.keyboard.press('Escape')
  await clickMenuItem(app, 'toggle-sidebar')
  const sky = page.locator('#topbar .sky')
  await expect(sky).toBeVisible()
  // By the window buttons and the mark, which stay at the left.
  await expect.poll(async () => left(page, '#topbar .sky')).toBe(await left(page, '#topbar'))
})

test('toggles the sidebar from the View menu and shows it only at the window edge', async ({ app, page }) => {
  const width = await page.evaluate(() => window.innerWidth)
  await clickMenuItem(app, 'toggle-sidebar')
  await expect.poll(async () => left(page, '.sidebar')).toBeGreaterThanOrEqual(width)

  // Near the edge, but not at it: the sidebar stays hidden.
  await page.mouse.move(width - 40, 300)
  await page.waitForTimeout(300)
  expect(await left(page, '.sidebar')).toBeGreaterThanOrEqual(width)

  await page.mouse.move(width - 1, 300)
  await expect.poll(async () => left(page, '.sidebar')).toBeLessThan(width - 200)
  await page.mouse.move(200, 300)
  await expect.poll(async () => left(page, '.sidebar')).toBeGreaterThanOrEqual(width)

  await clickMenuItem(app, 'toggle-sidebar')
  await expect.poll(async () => left(page, '.sidebar')).toBeLessThan(width - 200)
})

test('in a narrow window: no sidebar, a short title, and one list for the view and Today', async ({ app, page }) => {
  await expect(page.locator('#title')).toHaveText(/W(eek )?\d+$/u)
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0]?.setSize(560, 700)
  })
  await expect(page.locator('#app')).toHaveClass(/is-sidebar-hidden/u)
  // "Nov 2026": the month in short, and no week.
  await expect(page.locator('#title')).toHaveText(/^\S{3,5} \d{4}$/u)
  await expect(page.locator('#today')).toHaveCount(0)

  const views = page.getByRole('button', { name: 'View' })
  await expect(views).toHaveText('Week')
  await views.click()
  await page.getByRole('menu').getByText('Month').click()
  await expect(views).toHaveText('Month')
  await views.click()
  await page.getByRole('menu').getByText('Today').click()
  await expect(page.locator('[data-date][aria-current="date"]').first()).toBeInViewport()
})

test('refuses a Google sign-in that comes back without the calendars, and says what to tick', async ({
  page,
  google,
}) => {
  google.withheld = ['https://www.googleapis.com/auth/calendar']
  await page.locator('#add-account').click()
  const flow = accountFlow(page)
  await flow.getByRole('button', { name: /^Google, signed in from MyCal/u }).click()
  await expect(flow).toContainText('MyCal did not get your calendars')
  await expect(flow).toContainText('tick the box for Calendar')
  await expect(page.locator('#account-list')).not.toContainText(google.email)

  // With the box ticked, the same button signs in.
  google.withheld = []
  await flow.getByRole('button', { name: 'Sign in again' }).click()
  await expect(flow).toContainText('Which ones do you want to see?')
})

test("folds an account's calendars away and remembers it; the events stay", async ({ page }) => {
  await signIn(page)
  const team = page.locator('[data-source-id$="/team"]')
  await expect(team).toBeVisible()
  await page.locator('#account-list [data-group-header]').first().hover()
  await page.getByRole('button', { name: `Hide the calendars of ${EMAIL}` }).click()
  await expect(team).toBeHidden()
  // Folding only hides the list.
  await expect(calendarEvents(page, 'Standup')).toBeVisible()

  await page.reload()
  await expect(page.locator('#account-list')).toContainText(EMAIL)
  await expect(page.locator('[data-source-id$="/team"]')).toBeHidden()
  // Folded, the button is in view without the pointer on the heading.
  await page.getByRole('button', { name: `Show the calendars of ${EMAIL}` }).click()
  await expect(page.locator('[data-source-id$="/team"]')).toBeVisible()
})

test('shows week numbers in the mini month, following the setting', async ({ app, page }) => {
  await expect(page.locator('[data-week-number]', { hasText: /^47$/u })).toHaveCount(1)
  await openSettings(app, page)
  const dialog = await settingsAt(page, 'Calendar')
  await dialog.getByRole('switch', { name: 'Show week numbers' }).uncheck()
  await expect(page.locator('[data-week-number]')).toHaveCount(0)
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
  await page.locator('#calendar-sources').evaluate((el) => {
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

test('opens the steps that add calendars from "Add an account", without the steps of a first run', async ({ page }) => {
  await page.locator('#add-account').click()
  const flow = accountFlow(page)
  await expect(flow).toContainText('Where are your calendars?')
  const dialog = await flow.elementHandle()
  // This build has a Google project: the sign-in starts at once, and the calendars are the last step.
  await flow.getByRole('button', { name: /^Google, signed in from MyCal/u }).click()
  await expect(flow.getByRole('img', { name: 'Step 3 of 3' })).toBeVisible()
  // One dialog from the first step to the last: a step changes what is in it, and nothing opens again.
  expect(await flow.evaluate((now, first) => now === first, dialog)).toBe(true)
  await flow.getByRole('button', { name: /^Show \d+ calendars?$/u }).click()
  await expect(flow).toBeHidden()
  await expect(page.getByRole('dialog')).toHaveCount(0)
})
