import type { Contact, RoomSuggestion } from '../src/shared/types'
import { calendarEvents, clickMenuItem, EMAIL, expect, signIn, test, timedEvent, today } from './app'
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

test('retries visibility after a failed request, keeps answers and never suggests the account itself', async ({
  google,
  page,
}) => {
  const visible = { name: 'West Ada', email: 'ada@example.com' }
  google.contacts.push(visible, { name: 'West Bob', email: 'bob@example.com' }, { name: 'West Me', email: EMAIL })
  google.people.push(person(visible.email, true, []))
  await signIn(page)
  const search = async (): Promise<Contact[]> => page.evaluate(async () => window.e2eCalendar.searchPeople('West'))
  google.offline = true
  expect(await search()).toEqual([])
  google.offline = false
  expect(await search()).toEqual([visible])
  google.people.splice(0, 1, person('bob@example.com', true, []))
  expect(await search()).toEqual([visible])
})

test('rejects own calendars and promotes a temporary lookup without another provider request', async ({
  google,
  page,
}) => {
  google.people.push(person('ada@example.com', true, []))
  await signIn(page)
  await expect(page.evaluate(async (email) => window.e2eCalendar.lookUpPerson(email, false), EMAIL)).rejects.toThrow(
    'one of your own calendars',
  )
  await page.evaluate(async () => window.e2eCalendar.lookUpPerson(' Ada@example.com ', false))
  google.people.length = 0
  const people = await page.evaluate(async () => {
    const api = window.e2eCalendar
    await api.lookUpPerson('ada@example.com', true)
    await api.lookUpPerson('ada@example.com', false)
    const { accounts } = await api.listAccounts(true)
    return accounts.flatMap((account) => account.calendars).filter((calendar) => calendar.person)
  })
  expect(people).toMatchObject([{ title: 'ada@example.com', writable: false, person: { saved: true } }])
})

test('an empty Workspace directory overrides subscribed rooms and is reused across searches', async ({
  google,
  page,
}) => {
  const email = 'hall@resource.calendar.google.com'
  google.calendars.push({ ...person(email, true, []), summary: 'Hall' })
  google.rooms = []
  await signIn(page)
  const search = async (): Promise<RoomSuggestion[]> =>
    page.evaluate(async ({ source, start, end }) => window.e2eCalendar.searchRooms(source, 'hall', start, end), {
      source: `google:${EMAIL}/${EMAIL}`,
      start: today(12),
      end: today(13),
    })
  expect(await search()).toEqual([])
  google.rooms.push({ resourceName: 'Hall', resourceEmail: email })
  expect(await search()).toEqual([])
})

test('shows only when someone is busy if their calendar is not shared', async ({ page, google }) => {
  google.people.push(person('grace@example.com', false, [timedEvent('grace-1', 'Private: doctor', 15, 16)]))
  await signIn(page)
  await page.getByLabel("Person's mail address").fill('grace@example.com')
  await page.getByLabel("Person's mail address").press('Enter')

  await expect(calendarEvents(page, 'Busy')).toBeVisible()
  await expect(calendarEvents(page, 'doctor')).toHaveCount(0)
})
