import { calendarEvents, expect, signIn, test } from './app'

test('shows events from a signed-in Google account', async ({ page }) => {
  await signIn(page)
  await expect(calendarEvents(page, 'Standup')).toBeVisible()
  await expect(calendarEvents(page, 'Lunch')).toBeVisible()
})
