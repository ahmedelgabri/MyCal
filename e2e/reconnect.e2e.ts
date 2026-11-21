import { createEvent, EMAIL, expect, signIn, test, calendarEvents } from './app'

test('says when Google took the sign-in back, and signs in again with one click', async ({ page, google }) => {
  await signIn(page)
  await expect(calendarEvents(page, 'Standup')).toBeVisible()
  const banner = page.getByRole('alert')
  await expect(banner).toHaveCount(0)

  // The user removes MyCal's access at Google. MyCal finds out at its next request, without a reload.
  google.revoked = true
  await expect(banner).toContainText(`${EMAIL} is signed out.`)
  // What MyCal holds stays on screen.
  await expect(calendarEvents(page, 'Standup')).toBeVisible()

  // Meanwhile the event was renamed at Google.
  google.calendars[0]?.events.filter((e) => e.id === 'standup').map((e) => Object.assign(e, { summary: 'Daily sync' }))
  await banner.getByRole('button', { name: 'Sign in again' }).click()
  await expect(banner).toHaveCount(0)
  await expect(page.locator('#toast')).toContainText(`Signed in to ${EMAIL} again`)
  await expect(calendarEvents(page, 'Daily sync')).toBeVisible()
})

test('keeps a change made while signed out, and sends it after the new sign-in', async ({ page, google }) => {
  await signIn(page)
  google.revoked = true
  const banner = page.getByRole('alert')
  await expect(banner).toContainText(`${EMAIL} is signed out.`)

  await createEvent(page, 'Dentist')
  const dentist = calendarEvents(page, 'Dentist')
  await expect(dentist).toHaveClass(/is-saving/u)
  await expect(page.locator('#toast')).not.toContainText('was not created')

  await banner.getByRole('button', { name: 'Sign in again' }).click()
  await expect.poll(() => google.calendars.flatMap((c) => c.events).map((e) => e.summary)).toContain('Dentist')
  await expect(dentist).not.toHaveClass(/is-saving/u)
})
