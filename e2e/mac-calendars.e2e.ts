import { writeFile } from 'node:fs/promises'

import { expect, test, today } from './app'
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
