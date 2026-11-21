import type { Page } from '@playwright/test'

import { AFTER_UNDO, expect, lastLane, pick, signIn, test, today, calendarEvents } from './app'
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

async function openForm(page: Page): Promise<ReturnType<Page['getByRole']>> {
  await signIn(page)
  await calendarEvents(page, 'Team sync').click()
  await page.getByRole('button', { name: 'Edit' }).click()
  return page.getByRole('dialog', { name: 'Edit event' })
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

test('still asks "this event or all events" when the rule is left alone', async ({ page, google }) => {
  addSeries(google, ['RRULE:FREQ=WEEKLY'])
  const form = await openForm(page)
  await form.getByPlaceholder('Add title').fill('Team sync (moved room)')
  await form.getByRole('button', { name: 'Save' }).click()
  await page.getByRole('dialog', { name: 'Change recurring event' }).getByRole('button', { name: 'This event' }).click()

  await expect
    .poll(() => google.calendars[0]?.events.find((e) => e.id === 'weekly_today')?.summary)
    .toBe('Team sync (moved room)')
  expect(recurrenceOf(google)).toEqual(['RRULE:FREQ=WEEKLY'])
})

test('makes a series a single event with "Does not repeat"', async ({ page, google }) => {
  addSeries(google, ['RRULE:FREQ=WEEKLY'])
  const form = await openForm(page)
  await pick(form, 'Repeat', 'Does not repeat')
  await form.getByRole('button', { name: 'Save' }).click()
  await expect.poll(() => recurrenceOf(google)).toEqual([])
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

test('creates a monthly event on a weekday of the month', async ({ page, google }) => {
  await signIn(page)
  await (await lastLane(page)).dblclick({ position: { x: 20, y: 300 } })
  const form = page.getByRole('dialog')
  await form.getByPlaceholder('Add title').fill('Board')
  await pick(form, 'Repeat', 'Custom…')
  await pick(form, 'Repeat unit', 'months')
  // "On the third Wednesday" or "On the last Friday", whichever the day offers.
  await form.getByLabel('Repeat on').click()
  await page
    .getByRole('option', { name: /^On the /u })
    .first()
    .click()
  // The form reads the rule back in words.
  await expect(form.getByText(/^Every month on the \w+ \w+\.$/u)).toBeVisible()
  await form.getByRole('button', { name: 'Save' }).click()

  await expect
    .poll(() => google.calendars[0]?.events.find((e) => e.summary === 'Board')?.recurrence)
    .toEqual([expect.stringMatching(/^RRULE:FREQ=MONTHLY;BYDAY=(?:-1|[1-4])[A-Z]{2}$/u)])
})

const eventIds = (google: FakeGoogle): string[] => google.calendars[0]?.events.map((e) => e.id) ?? []

async function deleteTeamSync(page: Page, scope: 'This event' | 'All events'): Promise<void> {
  await signIn(page)
  await calendarEvents(page, 'Team sync').click()
  await page.getByRole('button', { name: 'Delete' }).click()
  await page.getByRole('dialog', { name: 'Delete recurring event' }).getByRole('button', { name: scope }).click()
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
