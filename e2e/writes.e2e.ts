import { chmodSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'

import {
  createEvent,
  deleteEvent,
  EMAIL,
  expect,
  signIn,
  test,
  calendarEvents,
  installE2eCalendar,
  onTauri,
} from './app'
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

test('a failed sign-out keeps the account and its unsent edit across restart', async ({
  app,
  page,
  google,
  launchApp,
}) => {
  await signIn(page)
  google.offline = true
  const title = 'Keep on failure'
  await createEvent(page, title)
  await expect(calendarEvents(page, title)).toHaveClass(/is-saving/u)
  const account = `google:${EMAIL}`
  // Keep the open SQLite files writable but prevent replacement of accounts.json.
  try {
    chmodSync(app.profile, 0o500)
    await expect(page.evaluate(async (id) => window.e2eCalendar.removeAccount(id), account)).rejects.toThrow(
      /permission denied/iu,
    )
  } finally {
    chmodSync(app.profile, 0o700)
  }
  await app.close()
  google.offline = false
  const restarted = await launchApp()
  try {
    await expect.poll(() => titles(google)).toContain(title)
  } finally {
    await restarted.close()
  }
  expect(google.writes.filter((write) => write.method === 'POST')).toHaveLength(1)
})

if (onTauri) {
  test('a local credential failure preserves the edit across restart and recovery', async ({
    app,
    page,
    google,
    launchApp,
  }) => {
    await signIn(page)
    google.offline = true
    await createEvent(page, 'Waiting for access')
    await expect(calendarEvents(page, 'Waiting for access')).toHaveClass(/is-saving/u)
    await app.close()
    // A real local read error in the disposable profile, never a Keychain call.
    const client = path.join(app.profile, 'google-client.json')
    writeFileSync(client, JSON.stringify({ secret: 'invalid' }))
    google.offline = false
    const blocked = await launchApp()
    try {
      const blockedPage = await blocked.firstWindow()
      await blockedPage.evaluate(installE2eCalendar)
      await blockedPage.evaluate(async () => window.e2eCalendar.refresh())
    } finally {
      await blocked.close()
    }
    expect(titles(google)).not.toContain('Waiting for access')
    rmSync(client)
    const recovered = await launchApp()
    try {
      await expect.poll(() => titles(google)).toContain('Waiting for access')
    } finally {
      await recovered.close()
    }
    expect(google.writes.filter((write) => write.method === 'POST')).toHaveLength(1)
  })
}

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
