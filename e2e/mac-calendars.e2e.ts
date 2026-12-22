/**
 * @file End-to-end tests of calendars on this Mac.
 * @deprecated Calendars on this Mac go away on 1 January 2027 (#233). Remove this with them.
 */
import { readFile } from 'node:fs/promises'

import type { Page } from '@playwright/test'

import type { EventFields, EventKey } from '../src/shared/types'
import {
  AFTER_UNDO,
  createEvent,
  deleteEvent,
  expect,
  MAC_HOME,
  EMAIL,
  signIn,
  today,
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

async function blockAndMove(page: Page, key: EventKey, previous: EventFields, target: string): Promise<EventFields> {
  await page.evaluate(async (input) => window.e2eCalendar.blockEvent(input.key, input.previous, input.target, 'busy'), {
    key,
    previous,
    target,
  })
  const fields = { ...previous, start: today(12), end: today(13) }
  await page.evaluate(async (change) => window.e2eCalendar.updateEvent(change), {
    ...key,
    previous,
    fields,
    scope: 'this' as const,
  })
  return fields
}

test('keeps an EventKit block linked when its Google original moves and is deleted', async ({
  google,
  page,
  macFile,
}) => {
  const macEvents = async (): Promise<MacData['events']> =>
    (JSON.parse(await readFile(macFile, 'utf8')) as MacData).events
  await signIn(page)
  const key = { sourceId: `google:${EMAIL}/${EMAIL}`, id: 'standup' }
  const previous = { title: 'Standup', start: today(9, 30), end: today(10), allDay: false, busy: true }
  const fields = await blockAndMove(page, key, previous, 'mac:home')
  await expect.poll(macEvents).toMatchObject([{ start: fields.start, title: 'Busy' }])
  await page.evaluate(
    async ({ sourceId, start, end }) => {
      const { events } = await window.e2eCalendar.events(start, end)
      const original = events.find((e) => e.sourceId === sourceId && e.id === 'standup')
      if (original?.uid === undefined) throw new Error('Missing original')
      await window.e2eCalendar.deleteEvent(sourceId, original.id, start, 'this', false, original.revision, original.uid)
    },
    { sourceId: key.sourceId, start: fields.start, end: fields.end },
  )
  await expect.poll(macEvents).toEqual([])
  expect(google.writes.filter(({ method }) => method === 'DELETE')).toHaveLength(1)
})

test('keeps the Google block attached to the new EventKit occurrence ID', async ({ google, page }) => {
  await signIn(page)
  const previous = { title: 'Private', start: today(8), end: today(9), allDay: false, busy: true }
  const created = await page.evaluate(async (data) => window.e2eCalendar.createEvent('mac:home', data), previous)
  const key = { sourceId: created.sourceId, id: created.id }
  const fields = await blockAndMove(page, key, previous, `google:${EMAIL}/team`)
  const targets = (): string[] =>
    google.calendars.find((cal) => cal.id === 'team')?.events.map((event) => event.start.dateTime ?? '') ?? []
  await expect.poll(targets).toEqual([fields.start])
  await page.evaluate(async ({ start, end }) => {
    const { events } = await window.e2eCalendar.events(start, end)
    const source = events.find((e) => e.title === 'Private')
    if (!source) throw new Error('Missing moved event')
    await window.e2eCalendar.deleteEvent(source.sourceId, source.id, start, 'this')
  }, fields)
  await expect.poll(targets).toEqual([])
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
