import type { Locator, Page } from '@playwright/test'

import { accountFlow, clickMenuItem, day, desktop, EMAIL, expect, MAC_HOME, macEvent, settingsAt, test } from './app'

const welcomeOf = (page: Page): Locator => page.getByRole('dialog', { name: 'Welcome to MyCal' })

/** A feed with one event tomorrow, as a calendar app publishes it. */
const FEED = [
  'BEGIN:VCALENDAR',
  'VERSION:2.0',
  'X-WR-CALNAME:Work calendar',
  'BEGIN:VEVENT',
  'UID:review@example.com',
  'SUMMARY:Design review',
  `DTSTART;VALUE=DATE:${day(1).replaceAll('-', '')}`,
  `DTEND;VALUE=DATE:${day(2).replaceAll('-', '')}`,
  'END:VEVENT',
  'END:VCALENDAR',
].join('\r\n')

test.describe('a user with no Google project yet', () => {
  test.use({ hasGoogleClient: false })

  test('sets up Google from Settings in three steps, and signs in from there', async ({ app, page }) => {
    await clickMenuItem(app, 'settings')
    const settings = await settingsAt(page, 'Accounts')
    await settings.getByRole('button', { name: 'Set up…' }).click()
    const setup = page.getByRole('dialog', { name: 'Connect MyCal to Google' })
    const paste = setup.getByRole('listitem').filter({ hasText: 'Paste what the project gave you' })
    await expect(paste.getByRole('img', { name: 'Done' })).toHaveCount(0)
    await setup.getByLabel('Client ID').fill('my-own-client')
    await setup.getByLabel('Client secret').fill('my-own-secret')
    await expect(paste.getByRole('img', { name: 'Done' })).toBeVisible()
    await setup.getByRole('button', { name: 'Save and sign in' }).click()

    const flow = accountFlow(page)
    await flow.getByRole('button', { name: /^Show \d+ calendars?$/u }).click()
    await expect(flow).toBeHidden()
    await expect(page.locator('#account-list')).toContainText(EMAIL)
  })
})

test.describe('a new user, in a build without a Google client', () => {
  test.use({ hasGoogleClient: false, welcome: true })

  test('copies a prompt that lets an AI agent guide the setup, and says so for a moment', async ({ app, page }) => {
    const welcome = welcomeOf(page)
    const button = welcome.getByRole('button', { name: 'Copy a prompt for it' })
    await button.click()
    await expect(welcome.getByRole('button', { name: 'Copied. Paste it into your agent.' })).toBeVisible()
    await expect(button).toBeVisible()
    const copied = (await desktop(app)).clipboard
    expect(copied).toMatch(/^Help me set up MyCal on this Mac/u)
    // The same guide that `mycal skill show` prints.
    for (const part of ['name: mycal', 'Google Calendar API', 'App-Specific Passwords']) expect(copied).toContain(part)
  })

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

  test('is welcomed once; the Google client is asked for only when a Google account is added', async ({ page }) => {
    await welcomeOf(page).getByRole('button', { name: 'Not now' }).click()
    await expect(welcomeOf(page)).toBeHidden()

    await page.reload()
    await expect(page.getByRole('button', { name: 'Connect calendars on this Mac' })).toBeVisible()
    await expect(page.getByRole('dialog')).toHaveCount(0)

    await page.locator('#add-account').click()
    const flow = accountFlow(page)
    await flow.getByRole('button', { name: /^Google, signed in from MyCal/u }).click()
    await expect(flow).toContainText('First, a Google Cloud project')
  })

  test('picks a calendar from a link: says what the link gives, then adds it', async ({ page, google }) => {
    google.feeds['work.ics'] = FEED
    const welcome = welcomeOf(page)
    await welcome.getByRole('button', { name: /^A calendar from a link/u }).click()

    // A link that gives a web page: the step says so, and how to find the right one.
    await welcome.getByLabel('Link to the calendar').fill(`${google.url}/feeds/none.ics`)
    await welcome.getByRole('button', { name: 'Check the link' }).click()
    await expect(welcome).toContainText('That link is not a calendar')

    await welcome.getByLabel('Link to the calendar').fill(`${google.url}/feeds/work.ics`)
    await welcome.getByRole('button', { name: 'Check the link' }).click()
    await expect(welcome.getByRole('status')).toContainText('Work calendar')
    await expect(welcome.getByRole('status')).toContainText('1 event in the next year')
    await welcome.getByRole('button', { name: 'Add calendar' }).click()

    await expect(welcome).toContainText('Pick a look')
    await expect(page.locator('#feed-section')).toContainText('Work calendar')
  })
})

test.describe('calendars on this Mac, which are going away', () => {
  test.use({
    hasGoogleClient: false,
    welcome: true,
    macCalendar: { ...MAC_HOME, status: 'notDetermined', events: [macEvent('dentist', 'Dentist', 15, 16)] },
  })

  test('the way is dimmed, and a click only says why and offers Google or iCloud', async ({ page }) => {
    const welcome = welcomeOf(page)
    const way = welcome.getByRole('button', { name: /^Calendars on this Mac/u })
    await expect(way).toHaveAttribute('aria-disabled', 'true')
    // Dimmed, and still a button a person can use. Playwright clicks only enabled ones, so: the keyboard.
    const pick = async (): Promise<void> => {
      await way.focus()
      await page.keyboard.press('Enter')
    }
    await pick()
    const notice = page.getByRole('dialog', { name: 'Calendars on this Mac are going away' })
    await expect(notice).toContainText('1 January 2027')
    await expect(notice).toContainText('cannot move your calendars over automatically')
    await notice.getByRole('button', { name: 'Later' }).click()
    await expect(notice).toBeHidden()
    await expect(welcome).toContainText('Where are your calendars?')

    await pick()
    await notice.getByRole('button', { name: 'Add iCloud' }).click()
    await expect(welcome).toContainText('Connect directly to iCloud')
    await expect(welcome.getByRole('link', { name: 'Apple Account' })).toHaveAttribute(
      'href',
      'https://account.apple.com/account/manage',
    )
  })
})

test.describe('a user who shows calendars on this Mac', () => {
  test.use({ hasGoogleClient: false, macNotice: true, macCalendar: MAC_HOME })

  test('hears once a day at the start that they go away, and can go straight to Google', async ({ page }) => {
    const notice = page.getByRole('dialog', { name: 'Calendars on this Mac are going away' })
    await expect(notice).toBeVisible()
    await notice.getByRole('button', { name: 'Add Google' }).click()
    const flow = accountFlow(page)
    await expect(flow).toContainText('First, a Google Cloud project')
    await page.keyboard.press('Escape')
    await expect(flow).toBeHidden()

    await page.reload()
    await expect(page.locator('[data-day-number]').first()).toBeVisible()
    await expect(notice).toHaveCount(0)
  })
})
