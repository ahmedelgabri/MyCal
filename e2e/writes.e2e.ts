import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'

import { createEvent, deleteEvent, expect, signIn, test, calendarEvents } from './app'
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

test('a delete that outlasts shutdown stays queued and is sent once on restart', async ({
  app,
  page,
  google,
  launchApp,
}) => {
  await signIn(page)
  await deleteEvent(page, 'Standup')
  // Both apps bound quit to five seconds. The provider has not accepted the request yet.
  google.writeDelayMs = 6500
  await app.close()
  expect(titles(google)).toContain('Standup')
  const db = new DatabaseSync(path.join(app.profile, 'events.db'), { readOnly: true })
  try {
    expect(db.prepare('SELECT count(*) AS waiting FROM pending_writes').get()?.waiting).toBe(1)
  } finally {
    db.close()
  }
  google.writeDelayMs = 0
  const restarted = await launchApp()
  try {
    await expect.poll(() => titles(google)).not.toContain('Standup')
  } finally {
    await restarted.close()
  }
  expect(google.writes.filter((write) => write.method === 'DELETE')).toHaveLength(1)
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
