import { readFile, writeFile } from 'node:fs/promises'

import { expect, lastLane, test, today } from './app'
import type { MacData } from './fake-helper'

const macCalendar: MacData = {
  status: 'granted',
  calendars: [{ id: 'home', title: 'Home', source: 'iCloud', color: '#ff2d55', writable: true }],
  events: [],
  writes: [],
}
test.use({ macCalendar })

test('shows an event added in macOS Calendar without being asked', async ({ page, macFile }) => {
  await expect(page.locator('.sidebar')).toContainText('Home')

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
  await expect(page.locator('.ev-title', { hasText: 'Dentist' })).toBeVisible()
})

test('shows a calendar added in macOS Calendar without being asked', async ({ page, macFile }) => {
  await expect(page.locator('.sidebar')).toContainText('Home')
  const family = { id: 'family', title: 'Family', source: 'iCloud', color: '#34c759', writable: true }
  await writeFile(macFile, JSON.stringify({ ...macCalendar, calendars: [...macCalendar.calendars, family] }))
  await expect(page.locator('.sidebar')).toContainText('Family')
})

test('creates an event on a calendar of this Mac and deletes it, with no Google account', async ({ page, macFile }) => {
  const written = async (): Promise<MacData> => JSON.parse(await readFile(macFile, 'utf8')) as MacData
  // A new event needs a calendar to go on.
  await expect(page.locator('.sidebar')).toContainText('Home')
  await (await lastLane(page)).dblclick({ position: { x: 20, y: 300 } })
  const form = page.getByRole('dialog', { name: 'New event' })
  await form.getByPlaceholder('Add title').fill('Dentist')
  await form.getByRole('button', { name: 'Save' }).click()

  const dentist = page.locator('.ev-title', { hasText: 'Dentist' })
  await expect(dentist).toBeVisible()
  expect((await written()).writes).toMatchObject([
    { command: 'create', request: { calendarId: 'home', fields: { title: 'Dentist' } } },
  ])

  await dentist.click()
  await page.getByRole('button', { name: 'Delete' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click()
  await expect(dentist).toHaveCount(0)
  expect((await written()).writes.at(-1)).toMatchObject({ command: 'delete' })
})
