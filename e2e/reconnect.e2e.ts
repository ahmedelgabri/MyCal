import { EMAIL, expect, signIn, test } from './app'

test('says when Google took the sign-in back, and signs in again with one click', async ({ page, google }) => {
  await signIn(page)
  await expect(page.locator('.ev-title', { hasText: 'Standup' })).toBeVisible()
  const banner = page.locator('.banner[role="alert"]')
  await expect(banner).toHaveCount(0)

  // The user removes MyCal's access at Google. MyCal finds out at its next request, without a reload.
  google.revoked = true
  await expect(banner).toContainText(`MyCal is signed out of ${EMAIL}`)
  // What MyCal holds stays on screen.
  await expect(page.locator('.ev-title', { hasText: 'Standup' })).toBeVisible()

  // Meanwhile the event was renamed at Google.
  google.calendars[0]?.events.filter((e) => e.id === 'standup').map((e) => Object.assign(e, { summary: 'Daily sync' }))
  await banner.getByRole('button', { name: 'Sign in again' }).click()
  await expect(banner).toHaveCount(0)
  await expect(page.locator('#toast')).toContainText(`Signed in to ${EMAIL} again`)
  await expect(page.locator('.ev-title', { hasText: 'Daily sync' })).toBeVisible()
})
