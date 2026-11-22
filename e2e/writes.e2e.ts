import { createEvent, expect, signIn, test, calendarEvents } from './app'
import type { FakeGoogle } from './fake-google'

const titles = (google: FakeGoogle): string[] => google.calendars.flatMap((c) => c.events).map((e) => e.summary)

test('keeps a change made without a connection and sends it when the connection is back', async ({ page, google }) => {
  await signIn(page)
  await expect(calendarEvents(page, 'Standup')).toBeVisible()

  google.offline = true
  await createEvent(page, 'Dentist')
  // It is on screen at once, marked as not saved, and Google does not have it.
  const dentist = calendarEvents(page, 'Dentist')
  await expect(dentist).toHaveClass(/is-saving/u)
  expect(titles(google)).not.toContain('Dentist')

  // It is still there after the window is loaded again: the queue is kept on disk.
  await page.reload()
  await expect(dentist).toHaveClass(/is-saving/u)

  google.offline = false
  await page.locator('#sync-status').click()
  await expect.poll(() => titles(google)).toContain('Dentist')
  await expect(dentist).not.toHaveClass(/is-saving/u)
  await expect(dentist).toHaveCount(1)
})

test('undoes a change the account refuses, and says why', async ({ page, google }) => {
  await signIn(page)
  google.refuseWrites = true
  await createEvent(page, 'Dentist')

  await expect(page.locator('#toast')).toContainText('“Dentist” was not created')
  await expect(page.locator('#toast')).toContainText('writer access')
  await expect(calendarEvents(page, 'Dentist')).toHaveCount(0)
})

test('keeps a change while Google is busy, and sends it when Google answers again', async ({ page, google }) => {
  await signIn(page)
  // The first try is answered with a 503; MyCal tries again by itself.
  google.busyWrites = 1
  await createEvent(page, 'Dentist')
  await expect.poll(() => titles(google)).toContain('Dentist')
  await expect(calendarEvents(page, 'Dentist')).not.toHaveClass(/is-saving/u)
  await expect(page.locator('#toast')).not.toContainText('was not created')
  expect(google.busyWrites).toBe(0)
})

test('sends a new event once, also when the answer to it was lost', async ({ page, google }) => {
  await signIn(page)
  // Google makes the event, and the connection drops before MyCal hears so. MyCal tries again.
  google.loseAnswers = 1
  await createEvent(page, 'Dentist')
  await expect.poll(() => google.loseAnswers).toBe(0)
  await page.locator('#sync-status').click()
  await expect(calendarEvents(page, 'Dentist')).not.toHaveClass(/is-saving/u)
  expect(titles(google).filter((title) => title === 'Dentist')).toHaveLength(1)
})

test('refuses a request whose arguments do not fit, before it reaches the account', async ({ page }) => {
  await signIn(page)
  const answer = await page.evaluate(async () => {
    const { calendar } = window as unknown as { calendar: { createEvent: (...args: unknown[]) => Promise<unknown> } }
    return calendar.createEvent('google:someone/calendar', { title: 42, start: 'soon' }).then(() => 'created', String)
  })
  // The arguments' check names what does not fit; an unknown account would have been the next failure.
  expect(answer).toContain('["title"]')
  expect(answer).not.toContain('UnknownAccount')
})
