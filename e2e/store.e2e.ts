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

  google.offline = true
  await page.reload()
  await expect(page.locator('.ev-title', { hasText: 'Standup' })).toBeVisible()
  await expect(page.locator('.ev-title', { hasText: 'Lunch' })).toBeVisible()
})
