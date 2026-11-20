import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import type { ElectronApplication, Page } from '@playwright/test'

import { clickMenuItem, expect, signIn, test } from './app'
import type { FakeEvent, FakeGoogle } from './fake-google'
import type { MacData } from './fake-helper'

const stamp = (date: Date): string => date.toISOString().replaceAll(/[-:]|\.\d{3}/gu, '')

/** An hour of today in UTC, so the file and the calendar agree on the day wherever the test runs. */
function at(hours: number): Date {
  const date = new Date()
  date.setHours(hours, 0, 0, 0)
  return date
}

const vevent = (uid: string, title: string, start: Date, ...more: string[]): string =>
  [
    'BEGIN:VEVENT',
    `UID:${uid}`,
    `SUMMARY:${title}`,
    `DTSTART:${stamp(start)}`,
    `DTEND:${stamp(new Date(start.getTime() + 60 * 60 * 1000))}`,
    ...more,
    'END:VEVENT',
  ].join('\r\n')

const ics = (...events: string[]): string => ['BEGIN:VCALENDAR', 'VERSION:2.0', ...events, 'END:VCALENDAR'].join('\r\n')

/** Writes the text to a file of its own, as a download leaves it. */
async function saved(name: string, text: string): Promise<string> {
  const file = path.join(await mkdtemp(path.join(os.tmpdir(), 'mycal-e2e-ics-')), name)
  await writeFile(file, text)
  return file
}

async function drop(page: Page, name: string, text: string): Promise<void> {
  await page.evaluate(
    ([fileName, fileText]) => {
      const data = new DataTransfer()
      data.items.add(new File([fileText], fileName, { type: 'text/calendar' }))
      window.dispatchEvent(new DragEvent('drop', { dataTransfer: data, cancelable: true }))
    },
    [name, text] as const,
  )
}

/** The events on the account's main calendar, as the fake Google holds them. */
function mainEvents(google: FakeGoogle): FakeEvent[] {
  const [main] = google.calendars
  if (!main) throw new Error('The fake Google has no calendar')
  return main.events
}

/** The file the user picks in macOS's own dialog, which a test cannot click. */
async function choose(app: ElectronApplication, file: string): Promise<void> {
  await app.evaluate(({ dialog }, picked) => {
    Object.assign(dialog, {
      showOpenDialog: async (): Promise<{ canceled: boolean; filePaths: string[] }> => ({
        canceled: false,
        filePaths: [picked],
      }),
    })
  }, file)
}

test('imports a dropped file: shows its events, skips what the calendar has, and keeps a series whole', async ({
  page,
  google,
}) => {
  google.calendars[0]?.events.push({
    id: 'known',
    iCalUID: 'retro',
    summary: 'Retro',
    start: { dateTime: at(15).toISOString() },
    end: { dateTime: at(16).toISOString() },
  })
  await signIn(page)
  await expect(page.locator('.ev-title', { hasText: 'Retro' })).toBeVisible()

  await drop(
    page,
    'offsite.ics',
    ics(
      vevent('kickoff', 'Kickoff', at(8), 'ATTENDEE:mailto:sam@example.com'),
      vevent('retro', 'Retro', at(15)),
      vevent(
        'sync',
        'Weekly sync',
        at(17),
        'RRULE:FREQ=WEEKLY;COUNT=4',
        `EXDATE:${stamp(new Date(at(17).getTime() + 7 * 24 * 60 * 60 * 1000))}`,
      ),
    ),
  )
  const dialog = page.getByRole('dialog', { name: 'Import events' })
  await expect(dialog).toContainText('offsite.ics')
  await expect(dialog).toContainText('3 events')
  const rows = dialog.getByRole('list', { name: 'Events in the file' }).getByRole('listitem')
  await expect(rows.filter({ hasText: 'Retro' })).toContainText('already there')
  // Four times by its rule, less the one the file leaves out.
  await expect(rows.filter({ hasText: 'Weekly sync' })).toContainText('Every week · 3 times')
  await expect(dialog).toContainText('1 of these events is already on this calendar.')

  await dialog.getByRole('button', { name: 'Import 2 events' }).click()
  await expect(page.locator('#toast')).toContainText('Imported 2 events.')
  await expect(page.locator('.ev-title', { hasText: 'Kickoff' })).toBeVisible()

  const written = mainEvents(google)
  expect(written.filter((event) => event.summary === 'Retro')).toHaveLength(1)
  // The copy keeps the file's UID and has no guests.
  expect(written.find((event) => event.summary === 'Kickoff')).toMatchObject({ iCalUID: 'kickoff' })
  expect(written.find((event) => event.summary === 'Kickoff')).not.toHaveProperty('attendees')
  const series = written.find((event) => event.summary === 'Weekly sync')
  expect(series?.['recurrence']).toEqual([
    'RRULE:FREQ=WEEKLY;COUNT=4',
    `EXDATE:${stamp(new Date(at(17).getTime() + 7 * 24 * 60 * 60 * 1000))}`,
  ])
})

test('imports an event a second time as a new event when the user asks for that', async ({ page, google }) => {
  google.calendars[0]?.events.push({
    id: 'known',
    iCalUID: 'retro',
    summary: 'Retro',
    start: { dateTime: at(15).toISOString() },
    end: { dateTime: at(16).toISOString() },
  })
  await signIn(page)
  await expect(page.locator('.ev-title', { hasText: 'Retro' })).toBeVisible()

  await drop(page, 'retro.ics', ics(vevent('retro', 'Retro', at(15))))
  const dialog = page.getByRole('dialog', { name: 'Add event' })
  await expect(dialog).toContainText('This event is already on this calendar.')
  await expect(dialog.getByRole('button', { name: 'Add to calendar' })).toBeDisabled()

  await dialog.getByText('Add it again', { exact: true }).click()
  await dialog.getByRole('button', { name: 'Add to calendar' }).click()
  await expect(page.locator('#toast')).toContainText('Imported 1 event.')
  const copies = mainEvents(google).filter((event) => event.summary === 'Retro')
  // Google refuses the same UID twice on one calendar, so the second copy has none of its own.
  expect(copies.map((event) => event['iCalUID'])).toEqual(['retro', undefined])
})

test('opens one event from File > Import and shows how long its series goes on', async ({ app, page }) => {
  await signIn(page)
  const file = await saved(
    'sync.ics',
    ics(
      vevent(
        'sync',
        'Weekly sync',
        at(17),
        'RRULE:FREQ=WEEKLY;COUNT=4',
        `LOCATION:https://meet.example.com/join/${'a1b2c3d4'.repeat(20)}`,
        'ORGANIZER;CN=Sam Lee:mailto:sam@example.com',
        'ATTENDEE:mailto:a@example.com',
        'ATTENDEE:mailto:b@example.com',
      ),
    ),
  )
  await choose(app, file)
  await clickMenuItem(app, 'import')

  const dialog = page.getByRole('dialog', { name: 'Add event' })
  const card = dialog.getByTestId('import-event')
  await expect(card).toContainText('Weekly sync')
  expect(await dialog.evaluate((box) => box.scrollWidth <= box.clientWidth)).toBe(true)
  await expect(card).toContainText('Every week · 4 times')
  await expect(card).toContainText('meet.example.com')
  await expect(card).toContainText('From Sam Lee · 2 guests (not copied)')
  await expect(dialog.getByTestId('series-span')).not.toContainText('no end')

  await dialog.getByRole('button', { name: 'Add to calendar' }).click()
  await expect(page.locator('.ev-title', { hasText: 'Weekly sync' })).toBeVisible()
})

test('opens a file from Finder, and says so when it is no calendar', async ({ app, page }) => {
  await signIn(page)
  const open = async (file: string): Promise<void> =>
    app.evaluate(({ app: electron }, opened) => {
      electron.emit('open-file', { preventDefault: () => null }, opened)
    }, file)

  await open(await saved('kickoff.ics', ics(vevent('kickoff', 'Kickoff', at(8)))))
  const dialog = page.getByRole('dialog', { name: 'Add event' })
  await expect(dialog).toContainText('Kickoff')
  await dialog.getByRole('button', { name: 'Cancel' }).click()

  await open(await saved('page.ics', '<html>Sign in</html>'))
  await expect(page.locator('#toast')).toContainText('does not give a calendar')
})

test.describe('with a calendar on this Mac', () => {
  const macCalendar: MacData = {
    status: 'granted',
    calendars: [{ id: 'home', title: 'Home', source: 'iCloud', color: '#ff2d55', writable: true }],
    events: [],
    writes: [],
  }
  test.use({ macCalendar })

  test('imports into the account whose + was clicked', async ({ app, page, macFile }) => {
    await signIn(page)
    await expect(page.locator('.sidebar')).toContainText('Home')
    await choose(app, await saved('kickoff.ics', ics(vevent('kickoff', 'Kickoff', at(8), 'LOCATION:Room 4'))))
    // The button shows when the pointer is on the account, like the one that removes an account.
    await page.locator('.account-header', { hasText: 'iCloud' }).hover()
    await page.getByRole('button', { name: 'Import events into iCloud' }).click()

    const dialog = page.getByRole('dialog', { name: 'Add event' })
    await expect(dialog.getByLabel('Calendar')).toContainText('Home')
    await dialog.getByRole('button', { name: 'Add to calendar' }).click()
    await expect(page.locator('#toast')).toContainText('Imported 1 event.')

    const { writes } = JSON.parse(await readFile(macFile, 'utf8')) as MacData
    expect(writes).toMatchObject([
      { command: 'create', request: { calendarId: 'home', fields: { title: 'Kickoff', location: 'Room 4' } } },
    ])
  })
})
