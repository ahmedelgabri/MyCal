import type { Locator, Page } from '@playwright/test'

import { AFTER_UNDO, expect, openEditEvent, signIn, test, today, calendarEvents } from './app'
import type { FakeGoogle } from './fake-google'

/** A weekly series as Google returns it: the series, started long ago, and today's occurrence. */
function addSeries(google: FakeGoogle, recurrence: string[]): void {
  google.calendars[0]?.events.push(
    {
      id: 'weekly',
      summary: 'Team sync',
      start: { dateTime: '2026-01-07T14:00:00Z' },
      end: { dateTime: '2026-01-07T15:00:00Z' },
      recurrence,
    },
    {
      id: 'weekly_today',
      recurringEventId: 'weekly',
      summary: 'Team sync',
      start: { dateTime: today(14) },
      end: { dateTime: today(15) },
    },
  )
}

const recurrenceOf = (google: FakeGoogle): unknown =>
  google.calendars[0]?.events.find((e) => e.id === 'weekly')?.recurrence

async function openForm(page: Page): Promise<Locator> {
  await signIn(page)
  return openEditEvent(page, 'Team sync')
}

test('shows the rule of a series; a changed rule goes to the whole series without a question', async ({
  page,
  google,
}) => {
  addSeries(google, ['RRULE:FREQ=WEEKLY', 'EXDATE:20260114T140000Z'])
  const form = await openForm(page)
  await expect(form.getByLabel('Repeat', { exact: true })).toHaveText('Every week')

  await form.getByLabel('Repeat', { exact: true }).click()
  await page.getByRole('option', { name: 'Custom…' }).click()
  await form.getByLabel('Repeat every').fill('2')
  await form.getByRole('button', { name: 'Save' }).click()

  // No "This event or all events": the rule belongs to the series. The day left out of it stays out.
  await expect.poll(() => recurrenceOf(google)).toEqual(['RRULE:FREQ=WEEKLY;INTERVAL=2', 'EXDATE:20260114T140000Z'])
  await expect(page.getByRole('dialog')).toHaveCount(0)
})

test('leaves a rule it cannot show as it is', async ({ page, google }) => {
  const rule = ['RRULE:FREQ=MONTHLY;BYDAY=MO,TU;BYSETPOS=2']
  addSeries(google, rule)
  const form = await openForm(page)
  await expect(form.getByLabel('Repeat', { exact: true })).toHaveText('Custom, set elsewhere')
  await form.getByPlaceholder('Add title').fill('Renamed')
  await form.getByRole('button', { name: 'Save' }).click()
  await page.getByRole('dialog', { name: 'Change recurring event' }).getByRole('button', { name: 'All events' }).click()

  await expect.poll(() => google.calendars[0]?.events.find((e) => e.id === 'weekly')?.summary).toBe('Renamed')
  expect(recurrenceOf(google)).toEqual(rule)
})

const eventIds = (google: FakeGoogle): string[] => google.calendars[0]?.events.map((e) => e.id) ?? []

async function deleteTeamSync(page: Page, scope: 'This event' | 'All events'): Promise<void> {
  await signIn(page)
  await calendarEvents(page, 'Team sync').click()
  await page.getByRole('button', { name: 'Delete' }).click()
  const question = page.getByRole('dialog', { name: 'Delete “Team sync”?' })
  await question.getByRole('radio', { name: scope }).click()
  await question.getByRole('button', { name: 'Delete' }).click()
  await expect(calendarEvents(page, 'Team sync')).toHaveCount(0)
}

test('deletes one day of a series and leaves the series', async ({ page, google }) => {
  addSeries(google, ['RRULE:FREQ=WEEKLY'])
  await deleteTeamSync(page, 'This event')
  await expect.poll(() => eventIds(google), AFTER_UNDO).not.toContain('weekly_today')
  expect(eventIds(google)).toContain('weekly')
})

test('deletes a whole series', async ({ page, google }) => {
  addSeries(google, ['RRULE:FREQ=WEEKLY'])
  await deleteTeamSync(page, 'All events')
  await expect.poll(() => eventIds(google), AFTER_UNDO).not.toContain('weekly')
})
