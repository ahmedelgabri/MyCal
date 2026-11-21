import { writeFile } from 'node:fs/promises'

import type { Locator, Page } from '@playwright/test'

import { EMAIL, expect, test, today } from './app'

const welcomeOf = (page: Page): Locator => page.getByRole('dialog', { name: 'Welcome to MyCal' })

test.describe('a new user, in a build without a Google client', () => {
  test.use({ hasGoogleClient: false, welcome: true })

  test('picks Google in the welcome: enters the client ID and secret, then signs in', async ({ page }) => {
    await welcomeOf(page)
      .getByRole('button', { name: /^Google/u })
      .click()
    const setup = page.getByRole('dialog', { name: 'Connect MyCal to Google' })
    await setup.getByRole('button', { name: 'Save' }).click()
    await expect(setup).toContainText('Enter both the client ID and the secret.')

    await setup.getByLabel('Client ID').fill('my-own-client')
    await setup.getByLabel('Client secret').fill('my-own-secret')
    await setup.getByRole('button', { name: 'Save' }).click()
    await expect(page.locator('#account-list')).toContainText(EMAIL)

    // The next start asks nothing.
    await page.reload()
    await expect(page.locator('#account-list')).toContainText(EMAIL)
    await expect(page.getByRole('dialog')).toHaveCount(0)
  })

  test('imports the client file Google Cloud gives, then signs in', async ({ app, page }, testInfo) => {
    const web = testInfo.outputPath('web.json')
    const desktop = testInfo.outputPath('desktop.json')
    await writeFile(web, JSON.stringify({ web: { client_id: 'web-client', client_secret: 'web-secret' } }))
    await writeFile(
      desktop,
      JSON.stringify({ installed: { client_id: 'my-own-client', client_secret: 'my-own-secret' } }),
    )
    const pick = async (file: string): Promise<void> => {
      await app.evaluate(({ dialog }, picked) => {
        Object.assign(dialog, {
          showOpenDialog: async (): Promise<{ canceled: boolean; filePaths: string[] }> => ({
            canceled: false,
            filePaths: [picked],
          }),
        })
      }, file)
    }

    await welcomeOf(page)
      .getByRole('button', { name: /^Google/u })
      .click()
    const setup = page.getByRole('dialog', { name: 'Connect MyCal to Google' })
    await pick(web)
    await setup.getByRole('button', { name: 'Import JSON file' }).click()
    await expect(setup).toContainText('MyCal needs one of type Desktop app.')

    await pick(desktop)
    await setup.getByRole('button', { name: 'Import JSON file' }).click()
    await expect(page.locator('#account-list')).toContainText(EMAIL)
  })

  test('is welcomed once; the Google client is asked for only when a Google account is added', async ({ page }) => {
    await welcomeOf(page).getByRole('button', { name: 'Not now' }).click()
    await expect(welcomeOf(page)).toBeHidden()

    await page.reload()
    await expect(page.getByRole('button', { name: 'Connect calendars on this Mac' })).toBeVisible()
    await expect(page.getByRole('dialog')).toHaveCount(0)

    await page.locator('#add-account').click()
    await page.locator('[data-provider="google"]').click()
    await expect(page.getByRole('dialog', { name: 'Connect MyCal to Google' })).toBeVisible()
  })

  test('picks a calendar from a link in the welcome', async ({ page }) => {
    await welcomeOf(page)
      .getByRole('button', { name: /^Calendar from a link/u })
      .click()
    await expect(page.getByRole('dialog', { name: 'Calendar from a link' })).toBeVisible()
  })
})

test.describe('only calendars on this Mac, in a build without a Google client', () => {
  test.use({
    hasGoogleClient: false,
    welcome: true,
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

  test('picks the calendars on this Mac in the welcome: macOS is asked, and the calendars show', async ({ page }) => {
    await welcomeOf(page)
      .getByRole('button', { name: /^Calendars on this Mac/u })
      .click()
    await expect(page.locator('#account-list')).toContainText('Home')
    await expect(page.locator('.ev-title', { hasText: 'Dentist' })).toBeVisible()
  })
})
