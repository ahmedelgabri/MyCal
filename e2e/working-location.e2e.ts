import { chooseFromMenu, expect, signIn, test, today } from './app'
import type { FakeEvent, FakeGoogle } from './fake-google'

const day = today(0).slice(0, 10)
const nextDay = new Date(Date.parse(`${day}T12:00:00`) + 86_400_000).toISOString().slice(0, 10)
const home = { eventType: 'workingLocation', workingLocationProperties: { type: 'homeOffice', homeOffice: {} } }

/** A weekly "Home" schedule, as Google returns it: the series, far in the past, and today's occurrence. */
function addHomeSeries(google: FakeGoogle): void {
  google.calendars[0]?.events.push(
    {
      ...home,
      id: 'series',
      summary: 'Home',
      start: { date: '2022-01-05' },
      end: { date: '2022-01-06' },
      recurrence: ['RRULE:FREQ=WEEKLY'],
    },
    {
      ...home,
      id: 'series_today',
      recurringEventId: 'series',
      summary: 'Home',
      start: { date: day },
      end: { date: nextDay },
    },
  )
}

const todays = (google: FakeGoogle): FakeEvent[] =>
  (google.calendars[0]?.events ?? []).filter((e) => e.eventType === 'workingLocation' && e.start.date === day)

test('changes one day of a repeating working location with a separate entry', async ({ page, google }) => {
  addHomeSeries(google)
  await signIn(page)
  await page.locator('.is-working-location', { hasText: 'Home' }).click()
  expect(await chooseFromMenu(page, ['Office…'])).toEqual([
    'Home',
    'Office…',
    'Other location…',
    '—',
    'Remove for this day',
  ])
  await page.getByRole('textbox', { name: 'Location name' }).fill('Amsterdam office')
  await page.getByRole('button', { name: 'Save' }).click()

  await expect(page.locator('.is-working-location', { hasText: 'Amsterdam office' })).toBeVisible()
  await expect(page.locator('.is-working-location', { hasText: 'Home' })).toHaveCount(0)
  expect(todays(google).find((e) => e.recurringEventId === undefined)).toMatchObject({
    summary: 'Amsterdam office',
    workingLocationProperties: { type: 'officeLocation', officeLocation: { label: 'Amsterdam office' } },
  })
  expect(google.calendars[0]?.events.find((e) => e.id === 'series')?.['recurrence']).toEqual([
    'RRULE:FREQ=WEEKLY',
    `EXDATE;VALUE=DATE:${day.replaceAll('-', '')}`,
  ])
})

test('removes one day of a repeating working location by leaving it out of the series', async ({ page, google }) => {
  addHomeSeries(google)
  await signIn(page)
  await page.locator('.is-working-location', { hasText: 'Home' }).click()
  await chooseFromMenu(page, ['Remove for this day'])
  await expect(page.locator('.is-working-location')).toHaveCount(0)
  expect(google.calendars[0]?.events.find((e) => e.id === 'series')?.['recurrence']).toHaveLength(2)
})

test('edits a one-day working location entry directly', async ({ page, google }) => {
  google.calendars[0]?.events.push({
    ...home,
    id: 'once',
    summary: 'Home',
    start: { date: day },
    end: { date: nextDay },
  })
  await signIn(page)
  await page.locator('.is-working-location', { hasText: 'Home' }).click()
  await chooseFromMenu(page, ['Other location…'])
  await page.getByRole('textbox', { name: 'Location name' }).fill('Library')
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.locator('.is-working-location', { hasText: 'Library' })).toBeVisible()
  expect(todays(google)).toHaveLength(1)
})
