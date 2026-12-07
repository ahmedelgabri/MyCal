/**
 * @file End-to-end tests of calendars on this Mac.
 * @deprecated Calendars on this Mac go away on 1 January 2027 (#233). Remove this with them.
 */
import { readFile } from 'node:fs/promises'

import {
  AFTER_UNDO,
  createEvent,
  deleteEvent,
  expect,
  MAC_HOME,
  macEvent,
  test,
  EVENT,
  sidebar,
  writeMacData,
} from './app'
import type { MacData } from './fake-helper'

test.use({ macCalendar: MAC_HOME })

test('shows an event added in macOS Calendar without being asked', async ({ page, macFile }) => {
  await expect(sidebar(page)).toContainText('Home')

  writeMacData(macFile, { ...MAC_HOME, events: [macEvent('dentist', 'Dentist', 15, 16)] })
  await expect(page.locator(EVENT, { hasText: 'Dentist' })).toBeVisible()
})

test('creates an event on a calendar of this Mac and deletes it, with no Google account', async ({ page, macFile }) => {
  const written = async (): Promise<MacData> => JSON.parse(await readFile(macFile, 'utf8')) as MacData
  // A new event needs a calendar to go on.
  await expect(sidebar(page)).toContainText('Home')
  await createEvent(page, 'Dentist')

  const dentist = page.locator(EVENT, { hasText: 'Dentist' })
  await expect(dentist).toBeVisible()
  expect((await written()).writes).toMatchObject([
    { command: 'create', request: { calendarId: 'home', fields: { title: 'Dentist' } } },
  ])

  await deleteEvent(page, 'Dentist')
  await expect.poll(async () => (await written()).writes.at(-1), AFTER_UNDO).toMatchObject({ command: 'delete' })
})
