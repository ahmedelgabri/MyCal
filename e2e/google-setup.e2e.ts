import { EMAIL, expect, test, today } from './app'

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

  test('asks at the first start only, and again when a Google account is added', async ({ page }) => {
    const setup = page.getByRole('dialog', { name: 'Connect MyCal to Google' })
    await setup.getByRole('button', { name: 'Not now' }).click()
    await expect(setup).toBeHidden()

    // The next start does not ask: someone who uses no Google calendar said so once.
    await page.reload()
    await expect(page.getByRole('button', { name: 'Connect calendars on this Mac' })).toBeVisible()
    await expect(setup).toHaveCount(0)

    await page.locator('#add-account summary').click()
    await page.locator('[data-provider="google"]').click()
    await expect(setup).toBeVisible()
  })
})

test.describe('only calendars on this Mac, in a build without a Google client', () => {
  test.use({
    hasGoogleClient: false,
    macCalendar: {
      status: 'notDetermined',
      calendars: [{ id: 'home', title: 'Home', source: 'iCloud', color: '#ff2d55', writable: true }],
      events: [
        {
          id: 'dentist',
          calendarId: 'home',
          title: 'Dentist',
          start: today(15),
          end: today(16),
          allDay: false,
          busy: true,
          recurring: false,
          editable: true,
        },
      ],
      writes: [],
    },
  })

  test('asks macOS for access after the Google question is put off, and shows the calendars', async ({ page }) => {
    await page.getByRole('dialog', { name: 'Connect MyCal to Google' }).getByRole('button', { name: 'Not now' }).click()
    await page.getByRole('button', { name: 'Connect calendars on this Mac' }).click()
    await expect(page.locator('#account-list')).toContainText('Home')
    await expect(page.locator('.ev-title', { hasText: 'Dentist' })).toBeVisible()
  })
})
