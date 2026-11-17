import { chooseFromMenu, expect, signIn, test, today } from './app'

test('changes a day’s working location from Home to an office', async ({ app, page, google }) => {
  const day = today(0).slice(0, 10)
  google.calendars[0]?.events.push({
    id: 'where',
    summary: 'Home',
    start: { date: day },
    end: { date: new Date(Date.parse(`${day}T12:00:00`) + 86_400_000).toISOString().slice(0, 10) },
    eventType: 'workingLocation',
    workingLocationProperties: { type: 'homeOffice', homeOffice: {} },
  })
  await signIn(page)
  await page.locator('.is-working-location', { hasText: 'Home' }).click()
  expect(await chooseFromMenu(app, ['Office…'])).toEqual([
    'Home',
    'Office…',
    'Other location…',
    '—',
    'Remove for this day',
  ])
  await page.getByRole('textbox', { name: 'Location name' }).fill('Amsterdam office')
  await page.getByRole('button', { name: 'Save' }).click()

  await expect(page.locator('.is-working-location', { hasText: 'Amsterdam office' })).toBeVisible()
  expect(google.calendars[0]?.events.find((e) => e.id === 'where')).toMatchObject({
    workingLocationProperties: { type: 'officeLocation', officeLocation: { label: 'Amsterdam office' } },
  })
})
