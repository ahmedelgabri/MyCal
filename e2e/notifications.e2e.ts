import { clickMenuItem, clickNotification, desktop, expect, signIn, test, EVENT, eventDetails, settingsAt } from './app'

const MEET = 'https://meet.google.com/abc-defg-hij'

test('notifies at the alert time; the button joins the meeting and a click opens the event', async ({
  app,
  page,
  google,
}) => {
  // An alert 10 minutes before the start, due a few seconds from now.
  const start = Date.now() + 10 * 60_000 + 4000
  google.calendars[0]?.events.push({
    id: 'review',
    summary: 'Review',
    start: { dateTime: new Date(start).toISOString() },
    end: { dateTime: new Date(start + 30 * 60_000).toISOString() },
    location: MEET,
    reminders: { useDefault: false, overrides: [{ method: 'popup', minutes: 10 }] },
  })
  await signIn(page)

  await expect
    .poll(async () => (await desktop(app)).notifications, { timeout: 15_000 })
    .toEqual([{ title: 'Review', body: expect.stringMatching(/^In 10 minutes, at /u), action: 'Join Google Meet' }])

  await clickNotification(app, 0, 'button')
  await expect.poll(async () => (await desktop(app)).opened).toEqual([MEET])

  await clickNotification(app, 0, 'body')
  const details = eventDetails(page).getByRole('heading', { name: 'Review' })
  await expect(details).toBeVisible()
  // The details open next to the event, which is in view at its hour. Near midnight it runs into the
  // next day and is drawn in two pieces; the first is where it starts.
  const event = page.locator(`${EVENT}:visible`, { hasText: 'Review' }).first()
  await expect(event).toBeInViewport()
})

test('stays quiet for a calendar whose notifications are off', async ({ app, page, google }) => {
  const start = Date.now() + 10 * 60_000 + 6000
  google.calendars[0]?.events.push({
    id: 'review',
    summary: 'Review',
    start: { dateTime: new Date(start).toISOString() },
    end: { dateTime: new Date(start + 30 * 60_000).toISOString() },
    reminders: { useDefault: false, overrides: [{ method: 'popup', minutes: 10 }] },
  })
  await signIn(page)
  await page.locator('[data-source-id$="/e2e@example.com"]').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Turn notifications off' }).click()

  await page.waitForTimeout(9000)
  expect((await desktop(app)).notifications).toEqual([])
})

test('notifies a minute before a call that has no alert of its own', async ({ app, page, google }) => {
  const start = Date.now() + 60_000 + 5000
  google.calendars[0]?.events.push({
    id: 'sync',
    summary: 'Sync',
    start: { dateTime: new Date(start).toISOString() },
    end: { dateTime: new Date(start + 30 * 60_000).toISOString() },
    location: MEET,
    reminders: { useDefault: false },
  })
  await signIn(page)

  await expect
    .poll(async () => (await desktop(app)).notifications, { timeout: 15_000 })
    .toEqual([{ title: 'Sync', body: expect.stringMatching(/^In 1 minute, at /u), action: 'Join Google Meet' }])
})

test('shows a test notification from Settings', async ({ app, page }) => {
  await clickMenuItem(app, 'settings')
  await (await settingsAt(page, 'Notifications')).getByRole('button', { name: 'Send a test' }).click()
  await expect
    .poll(async () => (await desktop(app)).notifications)
    .toEqual([{ title: 'MyCal', body: 'Notifications work.' }])
})
