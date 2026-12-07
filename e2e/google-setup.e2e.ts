import type { Locator, Page } from '@playwright/test'

import { EMAIL, expect, test } from './app'

const welcomeOf = (page: Page): Locator => page.getByRole('dialog', { name: 'Welcome to MyCal' })

test.describe('a new user, in a build without a Google client', () => {
  test.use({ hasGoogleClient: false, welcome: true })

  test('picks Google: the project, its two values, the sign-in, the calendars, and the two last steps', async ({
    page,
  }) => {
    const welcome = welcomeOf(page)
    await welcome.getByRole('button', { name: /^Google, signed in from MyCal/u }).click()
    await expect(welcome).toContainText('First, a Google Cloud project')
    await welcome.getByRole('button', { name: 'I have a client ID' }).click()
    await welcome.getByRole('button', { name: 'Save and sign in' }).click()
    await expect(welcome).toContainText('Enter both the client ID and the secret.')

    await welcome.getByLabel('Client ID').fill('my-own-client')
    await welcome.getByLabel('Client secret').fill('my-own-secret')
    await welcome.getByRole('button', { name: 'Save and sign in' }).click()

    // Signed in: the account's calendars, all to be shown. One is left out here.
    await expect(welcome).toContainText('Which ones do you want to see?')
    await expect(welcome.getByRole('group', { name: EMAIL })).toBeVisible()
    await welcome.getByText('Team', { exact: true }).click()
    await expect(welcome.getByRole('checkbox', { name: 'Team' })).not.toBeChecked()
    await welcome.getByRole('button', { name: /^Show \d+ calendars?$/u }).click()

    // The look: it changes behind the dialog at once, and stays.
    await expect(welcome).toContainText('Pick a look')
    await welcome.getByRole('radio', { name: 'Dial' }).click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dial')
    await welcome.getByRole('button', { name: 'Continue' }).click()
    await expect(welcome).toContainText('A few things, while you are here')
    await welcome.getByRole('radio', { name: 'Sunday' }).click()
    await welcome.getByRole('button', { name: 'Continue' }).click()
    await expect(welcome).toContainText('Four things worth knowing')
    await welcome.getByRole('button', { name: 'Open my calendar' }).click()
    await expect(welcome).toBeHidden()

    await expect(page.locator('#account-list')).toContainText(EMAIL)
    await expect(page.locator('[data-source-id$="/team"]').getByRole('checkbox')).not.toBeChecked()
    await expect(page.locator('[data-weekday]').first()).toHaveText('S')

    // The next start asks nothing.
    await page.reload()
    await expect(page.locator('#account-list')).toContainText(EMAIL)
    await expect(page.getByRole('dialog')).toHaveCount(0)
  })
})
