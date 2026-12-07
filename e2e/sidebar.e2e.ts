import { accountFlow, expect, test } from './app'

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
