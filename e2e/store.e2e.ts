import { expect, signIn, test } from './app'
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

  // Days that were never fetched have nothing to show, and that must not hide the days that were.
  await page.locator('#next').click()
  await page.locator('#today').click()
  await expect(page.locator('.ev-title', { hasText: 'Standup' })).toBeVisible()

  // Back online: a click on the line tries again.
  google.offline = false
  await status.click()
  await expect(status).toContainText('Connected')
})
