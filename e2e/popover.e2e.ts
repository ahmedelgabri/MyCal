import { expect, signIn, test, today } from './app'

test('names the meeting app on the join button, from a link in the location', async ({ page, google }) => {
  google.calendars[0]?.events.push({
    id: 'sync',
    summary: 'Vendor sync',
    start: { dateTime: today(15) },
    end: { dateTime: today(16) },
    location: 'https://acme.zoom.us/j/987654321',
  })
  await signIn(page)
  await page.locator('.ev-title', { hasText: 'Vendor sync' }).click()
  const join = page.getByRole('link', { name: 'Join Zoom' })
  await expect(join).toHaveAttribute('href', 'https://acme.zoom.us/j/987654321')
})
