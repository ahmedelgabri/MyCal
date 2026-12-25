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
  return changeTime(page, key, previous, 12)
}

async function changeTime(
  page: Page,
  { sourceId, id }: EventKey,
  previous: EventFields,
  hour: number,
): Promise<EventFields> {
  const fields = { ...previous, start: today(hour), end: today(hour + 1) }
  await page.evaluate(async (change) => window.e2eCalendar.updateEvent(change), {
    sourceId,
    id,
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

test.describe('changing the time and Mac calendar together', () => {
  const key = { sourceId: 'mac:home', id: `appointment@${Date.parse(today(8)) / 1000}` }
  test.use({
    macCalendar: {
      ...MAC_HOME,
      calendars: [
        ...MAC_HOME.calendars,
        { id: 'alt', title: 'Other', source: 'iCloud', color: '#4285f4', writable: true },
      ],
      events: [macEvent(key.id, 'Appointment', 8, 9)],
    },
  })

  test('the same Google block follows a later edit on the new calendar', async ({ google, page }) => {
    await signIn(page)
    const original = { title: 'Appointment', start: today(8), end: today(9), allDay: false, busy: true }
    const target = `google:${EMAIL}/team`
    const moved = await blockAndMove(page, key, original, target)
    // Like the editor, pass the old occurrence ID with the new start.
    await page.evaluate(async ({ source, start }) => window.e2eCalendar.moveEvent(source, start, 'mac:alt'), {
      source: key,
      start: moved.start,
    })
    const current = await page.evaluate(async ({ start, end }) => {
      const { events } = await window.e2eCalendar.events(start, end)
      return events.find((event) => event.title === 'Appointment')
    }, moved)
    if (!current) throw new Error('Missing appointment after move')
    expect(current.sourceId).toBe('mac:alt')
    expect(current.id).not.toBe(key.id)
    const team = google.calendars.find((cal) => cal.id === 'team')
    expect(team?.events).toMatchObject([{ summary: 'Busy', start: { dateTime: moved.start } }])
    const blockId = team?.events[0]?.id
    expect(current.blocks).toMatchObject([{ sourceId: target, id: blockId }])
    const fields = await changeTime(page, current, moved, 15)
    await expect.poll(() => team?.events).toMatchObject([{ id: blockId, start: { dateTime: fields.start } }])
  })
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
