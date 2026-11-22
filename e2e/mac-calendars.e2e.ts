import { readFile, writeFile } from 'node:fs/promises'

import { AFTER_UNDO, boxOf, createEvent, expect, hourHeight, test, today, EVENT, sidebar } from './app'
import type { MacData } from './fake-helper'

const macCalendar: MacData = {
  status: 'granted',
  calendars: [{ id: 'home', title: 'Home', source: 'iCloud', color: '#ff2d55', writable: true }],
  events: [],
  writes: [],
}
test.use({ macCalendar })

const allDayEvent = (id: string, title: string): MacData['events'][number] => ({
  id,
  calendarId: 'home',
  title,
  start: today(12),
  end: today(36),
  allDay: true,
  busy: true,
  recurring: false,
  editable: true,
})

test('shows an event added in macOS Calendar without being asked', async ({ page, macFile }) => {
  await expect(sidebar(page)).toContainText('Home')

  const dentist = {
    id: 'dentist',
    calendarId: 'home',
    title: 'Dentist',
    start: today(15),
    end: today(16),
    allDay: false,
    busy: true,
    recurring: false,
    editable: true,
  }
  await writeFile(macFile, JSON.stringify({ ...macCalendar, events: [dentist] }))
  await expect(page.locator(EVENT, { hasText: 'Dentist' })).toBeVisible()
})

test('leaves the events on screen as they are when macOS Calendar changes', async ({ page, macFile }) => {
  const events = [
    allDayEvent('holiday', 'Holiday'),
    { ...allDayEvent('lunch', 'Lunch'), end: today(13), allDay: false },
  ]
  await writeFile(macFile, JSON.stringify({ ...macCalendar, events }))
  const lunch = page.locator(EVENT, { hasText: 'Lunch' })
  // In its calendar's color: the list of calendars can come after the events, and the color it brings
  // draws the event again. That is the start settling, not the change this test is about.
  await expect(lunch).toHaveAttribute('style', /#ff2d55/u)
  // A mark on the element itself: it is gone if MyCal draws every event again. That also empties the
  // all-day row for a moment, so the grid jumps at each change while an account syncs.
  await lunch.evaluate((el: HTMLElement) => {
    el.dataset['mark'] = 'same element'
  })

  await writeFile(macFile, JSON.stringify({ ...macCalendar, events: [...events, allDayEvent('birthday', 'Birthday')] }))
  await expect(page.locator(EVENT, { hasText: 'Birthday' })).toBeVisible()
  await expect(lunch).toHaveAttribute('data-mark', 'same element')
})

test('keeps a resize that a change in macOS Calendar comes in the middle of', async ({ page, macFile }) => {
  const lunch = { ...allDayEvent('lunch', 'Lunch'), start: today(12), end: today(13), allDay: false }
  await writeFile(macFile, JSON.stringify({ ...macCalendar, events: [lunch] }))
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
  await writeFile(macFile, JSON.stringify({ ...macCalendar, events: [{ ...lunch, title: 'Lunch with Ada' }] }))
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
  const family = { id: 'family', title: 'Family', source: 'iCloud', color: '#34c759', writable: true }
  await writeFile(macFile, JSON.stringify({ ...macCalendar, calendars: [...macCalendar.calendars, family] }))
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

  await dentist.click()
  await page.getByRole('button', { name: 'Delete' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click()
  await expect(dentist).toHaveCount(0)
  await expect.poll(async () => (await written()).writes.at(-1), AFTER_UNDO).toMatchObject({ command: 'delete' })
})
