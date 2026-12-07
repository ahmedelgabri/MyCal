import { expect, signIn, test, calendarEvents } from './app'
import type { FakeGoogle } from './fake-google'

/** Changes an event on the fake server directly, as an edit in Google Calendar would. */
function rename(google: FakeGoogle, id: string, summary: string): void {
  const event = google.calendars.flatMap((calendar) => calendar.events).find((e) => e.id === id)
  if (!event) throw new Error(`The fake server has no event ${id}`)
  event.summary = summary
}

test('follows a change made in Google while the window stays as it is', async ({ page, google }) => {
  await signIn(page)
  await expect(calendarEvents(page, 'Standup')).toBeVisible()

  // No reload and no click: MyCal asks Google what changed and draws it.
  rename(google, 'standup', 'Daily sync')
  google.calendars[0]?.events.splice(
    google.calendars[0].events.findIndex((e) => e.id === 'lunch'),
    1,
  )
  await expect(calendarEvents(page, 'Daily sync')).toBeVisible()
  await expect(calendarEvents(page, 'Lunch')).toHaveCount(0)
})

test('shows the events it holds when Google cannot be reached', async ({ page, google }) => {
  await signIn(page)
  await expect(calendarEvents(page, 'Standup')).toBeVisible()

  const status = page.locator('#sync-status')
  await expect(status).toContainText('Connected')

  google.offline = true
  await page.reload()
  await expect(calendarEvents(page, 'Standup')).toBeVisible()
  await expect(calendarEvents(page, 'Lunch')).toBeVisible()
  await expect(status).toContainText('Offline')
  await expect(status).toContainText('Events as of')

  // Moving away and back still works without a connection.
  await page.locator('#next').click()
  await page.locator('#today').click()
  await expect(calendarEvents(page, 'Standup')).toBeVisible()

  // Back online: a click on the line tries again.
  google.offline = false
  await status.click()
  await expect(status).toContainText('Connected')
})
