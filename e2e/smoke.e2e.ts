import { dragAcrossEmptyTime, expect, signIn, test } from './app'

const dates = async (page: import('@playwright/test').Page): Promise<string> =>
  (await page.locator('.dh-date').allTextContents()).join(',')

test('shows events from a signed-in Google account', async ({ page }) => {
  await signIn(page)
  await expect(page.locator('.ev-title', { hasText: 'Standup' })).toBeVisible()
  await expect(page.locator('.ev-title', { hasText: 'Lunch' })).toBeVisible()
})

test('moves between weeks with the buttons and the keyboard', async ({ page }) => {
  const thisWeek = await dates(page)
  await page.locator('#next').click()
  const nextWeek = await dates(page)
  expect(nextWeek).not.toBe(thisWeek)

  await page.keyboard.press('k')
  await expect.poll(async () => dates(page)).toBe(thisWeek)
  await page.keyboard.press('j')
  await expect.poll(async () => dates(page)).toBe(nextWeek)
  await page.locator('#today').click()
  await expect.poll(async () => dates(page)).toBe(thisWeek)
})

test('switches between day, week and month views', async ({ page }) => {
  await page.keyboard.press('m')
  await expect(page.locator('.nt-day-number').first()).toBeVisible()
  await page.keyboard.press('d')
  await expect(page.locator('.dh-date')).toHaveCount(1)
  await page.keyboard.press('w')
  await expect(page.locator('.dh-date')).toHaveCount(7)
})

test('opens the new event form after dragging across empty time, and still navigates', async ({ page }) => {
  await signIn(page)
  await dragAcrossEmptyTime(page)

  await expect(page.locator('dialog[open]')).toContainText('New event')
  await page.keyboard.press('Escape')

  const before = await dates(page)
  await page.locator('#next').click()
  await expect.poll(async () => dates(page)).not.toBe(before)
})

test('creates an event on double-click, not on a single click', async ({ page }) => {
  await signIn(page)
  const lane = page.getByRole('row', { name: 'Timed' }).getByRole('cell').last()
  await lane.click({ position: { x: 20, y: 300 } })
  await expect(page.locator('dialog[open]')).toHaveCount(0)

  await lane.dblclick({ position: { x: 20, y: 300 } })
  await expect(page.locator('dialog[open]')).toContainText('New event')
})

test('collapses and expands the all-day row', async ({ page, google }) => {
  const day = new Date().toISOString().slice(0, 10)
  const next = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10)
  for (const name of ['Holiday', 'Birthday', 'Conference']) {
    google.calendars[0]?.events.push({ id: name, summary: name, start: { date: day }, end: { date: next } })
  }
  await signIn(page)
  // FullCalendar keeps events behind "+N more" in the page, hidden, so only visible ones count.
  const allDayTitles = page
    .locator('.ev-title', { hasText: /^(Holiday|Birthday|Conference)$/u })
    .filter({ visible: true })
  await expect(allDayTitles).toHaveCount(3)

  await page.getByRole('button', { name: 'Collapse all-day events' }).click()
  // One row per day; with three events that row is the "+3 more" link.
  await expect(allDayTitles).toHaveCount(0)
  await expect(page.getByText('+3 more')).toBeVisible()

  await page.getByRole('button', { name: 'Show all all-day events' }).click()
  await expect(allDayTitles).toHaveCount(3)
})
