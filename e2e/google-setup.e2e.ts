import type { Locator, Page } from '@playwright/test'

import { accountFlow, day, desktop, EMAIL, expect, test, today, calendarEvents } from './app'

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

  test('picks the calendars on this Mac: macOS is asked, the calendars show, and the last step counts them', async ({
    page,
  }) => {
    const welcome = welcomeOf(page)
    await welcome.getByRole('button', { name: 'Use these' }).click()
    await expect(welcome).toContainText('Let MyCal read your calendars')
    await welcome.getByRole('button', { name: 'Ask macOS' }).click()

    await expect(welcome).toContainText('1 calendar found')
    await expect(welcome.getByRole('group', { name: 'iCloud' }).getByRole('checkbox', { name: 'Home' })).toBeChecked()
    await welcome.getByRole('button', { name: 'Show 1 calendar' }).click()
    await welcome.getByRole('button', { name: 'Continue' }).click()
    await welcome.getByRole('button', { name: 'Continue' }).click()
    await expect(welcome).toContainText('1 calendar, 1 event this week.')
    await welcome.getByRole('button', { name: 'Open my calendar' }).click()

    await expect(page.locator('#account-list')).toContainText('Home')
    await expect(calendarEvents(page, 'Dentist')).toBeVisible()
  })
})

test.describe('calendars on this Mac that macOS does not give', () => {
  test.use({
    hasGoogleClient: false,
    welcome: true,
    macCalendar: { status: 'notDetermined', refuses: true, calendars: [], events: [], writes: [] },
  })

  test('says where to allow MyCal, opens that place, and offers another way', async ({ app, page }) => {
    const welcome = welcomeOf(page)
    await welcome.getByRole('button', { name: 'Use these' }).click()
    await welcome.getByRole('button', { name: 'Ask macOS' }).click()
    await expect(welcome).toContainText('MyCal cannot see your calendars')
    await welcome.getByRole('button', { name: 'Open System Settings' }).click()
    await expect
      .poll(async () => (await desktop(app)).opened)
      .toEqual(['x-apple.systempreferences:com.apple.preference.security?Privacy_Calendars'])
    await welcome.getByRole('button', { name: 'Use another way' }).click()
    await expect(welcome).toContainText('Where are your calendars?')
  })
})

test.describe('calendars on this Mac when the helper fails', () => {
  test.use({
    hasGoogleClient: false,
    welcome: true,
    macCalendar: { status: 'notDetermined', fails: ['request-access'], calendars: [], events: [], writes: [] },
  })

  test('says what went wrong on the step, and not on the next one', async ({ page }) => {
    const welcome = welcomeOf(page)
    await welcome.getByRole('button', { name: 'Use these' }).click()
    await welcome.getByRole('button', { name: 'Ask macOS' }).click()
    await expect(welcome.getByRole('alert')).toContainText('EventKit did not answer')
    await welcome.getByRole('button', { name: 'Back' }).click()
    await expect(welcome).toContainText('Where are your calendars?')
    await expect(welcome.getByRole('alert')).toBeHidden()
  })
})
