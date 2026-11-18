import { EMAIL, expect, test } from './app'

test.describe('a build without a Google client', () => {
  test.use({ hasGoogleClient: false })

  test('asks for the client ID and secret at the start, then signs in with them', async ({ page }) => {
    const setup = page.getByRole('dialog', { name: 'Connect MyCal to Google' })
    await expect(setup).toBeVisible()

    await setup.getByRole('button', { name: 'Save' }).click()
    await expect(setup).toContainText('Enter both the client ID and the secret.')

    await setup.getByLabel('Client ID').fill('my-own-client')
    await setup.getByLabel('Client secret').fill('my-own-secret')
    await setup.getByRole('button', { name: 'Save' }).click()
    await expect(setup).toBeHidden()

    await page.locator('#add-account summary').click()
    await page.locator('[data-provider="google"]').click()
    await expect(page.locator('#account-list')).toContainText(EMAIL)

    // The saved client is still there after a restart of the page, so it does not ask again.
    await page.reload()
    await expect(page.locator('#account-list')).toContainText(EMAIL)
    await expect(setup).toHaveCount(0)
  })

  test('asks again when an account is added without one', async ({ page }) => {
    const setup = page.getByRole('dialog', { name: 'Connect MyCal to Google' })
    await setup.getByRole('button', { name: 'Not now' }).click()
    await expect(setup).toBeHidden()

    await page.locator('#add-account summary').click()
    await page.locator('[data-provider="google"]').click()
    await expect(setup).toBeVisible()
  })
})
