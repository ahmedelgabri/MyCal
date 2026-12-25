import { copyFile, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import type { Page } from '@playwright/test'

import { expect, MAC_HOME, signIn, test, calendarEvents, sidebar } from './app'
import type { FakeEvent, FakeGoogle } from './fake-google'
import type { MacData } from './fake-helper'
import type { DesktopApp } from './webkit'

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

/** Signs in to an account whose main calendar has the retro of the files already, under the same UID. */
async function signInWithRetro(page: Page, google: FakeGoogle): Promise<void> {
  google.calendars[0]?.events.push({
    id: 'known',
    iCalUID: 'retro',
    summary: 'Retro',
    start: { dateTime: at(15).toISOString() },
    end: { dateTime: at(16).toISOString() },
  })
  await signIn(page)
  await expect(calendarEvents(page, 'Retro')).toBeVisible()
}

/** The file the user picks in macOS's own dialog, which a test cannot click. */
async function choose(app: DesktopApp, file: string): Promise<void> {
  if ('evaluate' in app)
    return app.evaluate(({ dialog }, picked) => {
      Object.assign(dialog, {
        showOpenDialog: async (): Promise<{ canceled: boolean; filePaths: string[] }> => ({
          canceled: false,
          filePaths: [picked],
        }),
      })
    }, file)
  await copyFile(file, path.join(app.profile, 'picked.ics'))
}

test('imports a dropped file: shows its events, skips what the calendar has, and keeps a series whole', async ({
  page,
  google,
}) => {
  await signInWithRetro(page, google)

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
  await expect(calendarEvents(page, 'Kickoff')).toBeVisible()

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

test('imports a moved occurrence once, leaves out a cancellation and keeps an orphan as a single', async ({
  page,
  google,
}) => {
  await signIn(page)
  const start = at(9)
  const tomorrow = new Date(start.getTime() + 24 * 60 * 60 * 1000)
  const last = new Date(start.getTime() + 48 * 60 * 60 * 1000)
  await drop(
    page,
    'changes.ics',
    ics(
      vevent('team', 'Team', start, 'RRULE:FREQ=DAILY;COUNT=3'),
      vevent('team', 'Team moved', at(14), `RECURRENCE-ID:${stamp(tomorrow)}`),
      vevent('team', 'Cancelled', last, `RECURRENCE-ID:${stamp(last)}`, 'STATUS:CANCELLED'),
      vevent('orphan', 'Detached', at(16), `RECURRENCE-ID:${stamp(tomorrow)}`),
    ),
  )
  const dialog = page.getByRole('dialog', { name: 'Import events' })
  await expect(dialog).toContainText('Team moved')
  await expect(dialog).not.toContainText('Cancelled')
  await dialog.getByRole('button', { name: 'Import 3 events' }).click()
  await expect(page.locator('#toast')).toContainText('Imported 3 events.')
  const written = mainEvents(google)
  expect(written.find((event) => event.summary === 'Team')).toMatchObject({
    iCalUID: 'team',
    recurrence: ['RRULE:FREQ=DAILY;COUNT=3', `EXDATE:${stamp(tomorrow)}`, `EXDATE:${stamp(last)}`],
  })
  expect(written.find((event) => event.summary === 'Team moved')).toMatchObject({
    iCalUID: `team-${tomorrow.toISOString()}`,
  })
  expect(written.find((event) => event.summary === 'Detached')).toMatchObject({ iCalUID: 'orphan' })
})

test.describe('with a calendar on this Mac', () => {
  test.use({ macCalendar: MAC_HOME })

  test('imports into the account whose + was clicked', async ({ app, page, macFile }) => {
    await signIn(page)
    await expect(sidebar(page)).toContainText('Home')
    await choose(app, await saved('kickoff.ics', ics(vevent('kickoff', 'Kickoff', at(8), 'LOCATION:Room 4'))))
    // The button shows when the pointer is on the account, like the one that removes an account.
    await page.locator('[data-group-header]', { hasText: 'iCloud' }).hover()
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
