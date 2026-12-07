import { calendarEvents, expect, signIn, test, timedEvent } from './app'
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

test('shows only when someone is busy if their calendar is not shared', async ({ page, google }) => {
  google.people.push(person('grace@example.com', false, [timedEvent('grace-1', 'Private: doctor', 15, 16)]))
  await signIn(page)
  await page.getByLabel("Person's mail address").fill('grace@example.com')
  await page.getByLabel("Person's mail address").press('Enter')

  await expect(calendarEvents(page, 'Busy')).toBeVisible()
  await expect(calendarEvents(page, 'doctor')).toHaveCount(0)
})
