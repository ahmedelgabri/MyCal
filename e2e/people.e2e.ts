import { calendarEvents, clickMenuItem, expect, signIn, test, timedEvent } from './app'
import type { FakeEvent, FakeGoogle } from './fake-google'

type Person = FakeGoogle['people'][number]

/** Another person's calendar, as the account sees it: `shared` lets the account read its events. */
const person = (email: string, shared: boolean, events: FakeEvent[]): Person => ({
  id: email,
  summary: email,
  backgroundColor: '#8e24aa',
  accessRole: 'reader',
  shared,
  events,
})

test('finds a person by a misspelled name only when their calendar is accessible', async ({ app, google, page }) => {
  google.contacts.push(
    { name: 'Marion West', email: 'west@example.com' },
    { name: 'Marion Hall', email: 'hall@example.com' },
  )
  google.people.push(person('west@example.com', true, []))
  await signIn(page)
  await clickMenuItem(app, 'command-menu')
  await page.getByRole('combobox', { name: 'Command', exact: true }).fill('maroin')
  await expect(page.getByRole('option')).toHaveText([/Marion West/u])
})

test('shows only when someone is busy if their calendar is not shared', async ({ page, google }) => {
  google.people.push(person('grace@example.com', false, [timedEvent('grace-1', 'Private: doctor', 15, 16)]))
  await signIn(page)
  await page.getByLabel("Person's mail address").fill('grace@example.com')
  await page.getByLabel("Person's mail address").press('Enter')

  await expect(calendarEvents(page, 'Busy')).toBeVisible()
  await expect(calendarEvents(page, 'doctor')).toHaveCount(0)
})
