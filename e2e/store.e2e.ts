import type { Page } from '@playwright/test'

import { expect, signIn, test, today } from './app'
import type { FakeGoogle } from './fake-google'

/** Changes an event on the fake server directly, as an edit in Google Calendar would. */
function rename(google: FakeGoogle, id: string, summary: string): void {
  const event = google.calendars.flatMap((calendar) => calendar.events).find((e) => e.id === id)
  if (!event) throw new Error(`The fake server has no event ${id}`)
  event.summary = summary
}

test('shows a change made outside MyCal without being asked', async ({ page, google }) => {
  await signIn(page)
  await expect(page.locator('.ev-title', { hasText: 'Standup' })).toBeVisible()

  // Renamed in Google Calendar. MyCal still holds the old name, shows it, and fetches again behind it.
  rename(google, 'standup', 'Daily sync')
  await page.reload()
  await expect(page.locator('.ev-title', { hasText: 'Daily sync' })).toBeVisible()
  await expect(page.locator('.ev-title', { hasText: 'Standup' })).toHaveCount(0)
})

test('follows a change made in Google while the window stays as it is', async ({ page, google }) => {
  await signIn(page)
  await expect(page.locator('.ev-title', { hasText: 'Standup' })).toBeVisible()

  // No reload and no click: MyCal asks Google what changed and draws it.
  rename(google, 'standup', 'Daily sync')
  google.calendars[0]?.events.splice(
    google.calendars[0].events.findIndex((e) => e.id === 'lunch'),
    1,
  )
  await expect(page.locator('.ev-title', { hasText: 'Daily sync' })).toBeVisible()
  await expect(page.locator('.ev-title', { hasText: 'Lunch' })).toHaveCount(0)
})

test('draws only the event that changed, and leaves the others as they are', async ({ page, google }) => {
  await signIn(page)
  const lunch = page.locator('.nt-event', { hasText: 'Lunch' })
  await expect(lunch).toBeVisible()
  // A mark on the element itself: it is gone if MyCal draws the event again.
  await lunch.evaluate((el: HTMLElement) => {
    el.dataset['mark'] = 'same element'
  })

  rename(google, 'standup', 'Daily sync')
  await expect(page.locator('.ev-title', { hasText: 'Daily sync' })).toBeVisible()
  await expect(lunch).toHaveAttribute('data-mark', 'same element')

  // Events put in one by one must not stay behind when the dates change and come back.
  await page.locator('#next').click()
  await page.locator('#prev').click()
  await expect(page.locator('.ev-title:visible')).toHaveText(['Daily sync', 'Lunch'])
})

test('leaves the other events as they are when a calendar is hidden', async ({ page, google }) => {
  google.calendars[1]?.events.push({
    id: 'retro',
    summary: 'Retro',
    start: { dateTime: today(15) },
    end: { dateTime: today(16) },
  })
  await signIn(page)
  const lunch = page.locator('.nt-event', { hasText: 'Lunch' })
  await expect(lunch).toBeVisible()
  await lunch.evaluate((el: HTMLElement) => {
    el.dataset['mark'] = 'same element'
  })

  await page.locator('.sidebar').getByText('Team', { exact: true }).click()
  await expect(page.locator('.ev-title', { hasText: 'Retro' })).toHaveCount(0)
  await expect(lunch).toHaveAttribute('data-mark', 'same element')
})

test('shows the events it holds when Google cannot be reached', async ({ page, google }) => {
  await signIn(page)
  await expect(page.locator('.ev-title', { hasText: 'Standup' })).toBeVisible()

  const status = page.locator('.sync-status')
  await expect(status).toContainText('Connected')

  google.offline = true
  await page.reload()
  await expect(page.locator('.ev-title', { hasText: 'Standup' })).toBeVisible()
  await expect(page.locator('.ev-title', { hasText: 'Lunch' })).toBeVisible()
  await expect(status).toContainText('Offline')
  await expect(status).toContainText('Events as of')

  // Moving away and back still works without a connection.
  await page.locator('#next').click()
  await page.locator('#today').click()
  await expect(page.locator('.ev-title', { hasText: 'Standup' })).toBeVisible()

  // Back online: a click on the line tries again.
  google.offline = false
  await status.click()
  await expect(status).toContainText('Connected')
})

/** The colors the standup and the retro are drawn in. */
const colors = async (page: Page): Promise<string[]> =>
  page
    .locator('.nt-event')
    .filter({ hasText: /Standup|Retro/u })
    .evaluateAll((events) => events.map((el) => getComputedStyle(el).getPropertyValue('--fc-event-color')))

test("draws the events in their calendar's color from the start, also when the calendars load after them", async ({
  page,
  google,
}) => {
  google.calendars[1]?.events.push({
    id: 'retro',
    summary: 'Retro',
    start: { dateTime: today(15) },
    end: { dateTime: today(16) },
  })
  await signIn(page)
  await expect(page.locator('.nt-event', { hasText: 'Retro' })).toBeVisible()
  const atFirst = await colors(page)
  expect(new Set(atFirst).size).toBe(2)

  // At the next start the events come from the store at once, before the list of calendars is there.
  google.calendarListDelayMs = 500
  await page.reload()
  await expect(page.locator('.nt-event', { hasText: 'Retro' })).toBeVisible()
  await expect.poll(async () => colors(page)).toEqual(atFirst)
})
