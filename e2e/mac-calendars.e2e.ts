/**
 * @file End-to-end tests of calendars on this Mac.
 * @deprecated Calendars on this Mac go away on 1 January 2027 (#233). Remove this with them.
 */
import { readFile } from 'node:fs/promises'

import {
  AFTER_UNDO,
  boxOf,
  createEvent,
  deleteEvent,
  expect,
  FAMILY,
  hourHeight,
  MAC_HOME,
  macEvent,
  test,
  today,
  EVENT,
  sidebar,
  writeMacData,
} from './app'
import type { MacData } from './fake-helper'

test.use({ macCalendar: MAC_HOME })

const allDayEvent = (id: string, title: string): MacData['events'][number] => ({
  ...macEvent(id, title, 12, 36),
  allDay: true,
})

test('shows an event added in macOS Calendar without being asked', async ({ page, macFile }) => {
  await expect(sidebar(page)).toContainText('Home')

  writeMacData(macFile, { ...MAC_HOME, events: [macEvent('dentist', 'Dentist', 15, 16)] })
  await expect(page.locator(EVENT, { hasText: 'Dentist' })).toBeVisible()
})

test('leaves the events on screen as they are when macOS Calendar changes', async ({ page, macFile }) => {
  const events = [allDayEvent('holiday', 'Holiday'), macEvent('lunch', 'Lunch', 12, 13)]
  writeMacData(macFile, { ...MAC_HOME, events })
  const lunch = page.locator(EVENT, { hasText: 'Lunch' })
  // In its calendar's color: the list of calendars can come after the events, and the color it brings
  // draws the event again. That is the start settling, not the change this test is about.
  await expect(lunch).toHaveAttribute('style', /#ff2d55/u)
  // A mark on the element itself: it is gone if MyCal draws every event again. That also empties the
  // all-day row for a moment, so the grid jumps at each change while an account syncs.
  await lunch.evaluate((el: HTMLElement) => {
    el.dataset['mark'] = 'same element'
  })

  writeMacData(macFile, { ...MAC_HOME, events: [...events, allDayEvent('birthday', 'Birthday')] })
  await expect(page.locator(EVENT, { hasText: 'Birthday' })).toBeVisible()
  await expect(lunch).toHaveAttribute('data-mark', 'same element')
})

test('keeps a resize that a change in macOS Calendar comes in the middle of', async ({ page, macFile }) => {
  const lunch = macEvent('lunch', 'Lunch', 12, 13)
  writeMacData(macFile, { ...MAC_HOME, events: [lunch] })
  const event = page.locator(EVENT, { hasText: 'Lunch' })
  await expect(event).toHaveAttribute('style', /#ff2d55/u)
  const hour = await hourHeight(page)
  // The edge to drag by appears when the pointer is over the event.
  await event.hover()
  const box = await boxOf(event)
  const x = box.x + box.width / 2
  const edge = box.y + box.height - 2
  await page.mouse.move(x, edge)
  await page.mouse.down()

  // The edge is pressed, and the drag has not begun yet: it begins after a few pixels. The event changes
  // in macOS Calendar meanwhile, and MyCal hears of it.
  writeMacData(macFile, { ...MAC_HOME, events: [{ ...lunch, title: 'Lunch with Ada' }] })
  await page.waitForTimeout(1500)
  await page.mouse.move(x, edge + hour / 2, { steps: 4 })
  await page.mouse.up()

  const written = async (): Promise<MacData> => JSON.parse(await readFile(macFile, 'utf8')) as MacData
  await expect
    .poll(async () => (await written()).writes.at(-1))
    .toMatchObject({ command: 'update', request: { fields: { end: new Date(today(13, 30)).toISOString() } } })
})

test('shows a calendar added in macOS Calendar without being asked', async ({ page, macFile }) => {
  await expect(sidebar(page)).toContainText('Home')
  writeMacData(macFile, { ...MAC_HOME, calendars: [...MAC_HOME.calendars, FAMILY] })
  await expect(sidebar(page)).toContainText('Family')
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
