import {
  boxOf,
  calendarEvents,
  clickMenuItem,
  expect,
  settingsAt,
  signIn,
  suggestFromGoogleContacts,
  test,
  timedEvent,
} from './app'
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

const ada = (): Person => person('ada@example.com', true, [timedEvent('ada-1', 'Ada: design review', 15, 16)])

test("shows a colleague's shared calendar next to yours, read-only, and removes it", async ({ page, google }) => {
  google.people.push(ada())
  await signIn(page)
  const people = page.locator('#people-section')
  await page.getByLabel("Person's mail address").fill('ada@example.com')
  await page.getByLabel("Person's mail address").press('Enter')

  await expect(people).toContainText('ada@example.com')
  const theirs = calendarEvents(page, 'Ada: design review')
  await expect(theirs).toBeVisible()
  await theirs.click()
  await expect(page.getByRole('button', { name: 'Edit' })).toHaveCount(0)
  await page.keyboard.press('Escape')

  // Kept for the next start.
  await page.reload()
  await expect(theirs).toBeVisible()

  await people.getByRole('button', { name: 'Remove ada@example.com' }).click()
  await expect(people).toHaveCount(0)
  await expect(theirs).toHaveCount(0)
})

test('shows only when someone is busy if their calendar is not shared', async ({ page, google }) => {
  google.people.push(person('grace@example.com', false, [timedEvent('grace-1', 'Private: doctor', 15, 16)]))
  await signIn(page)
  await page.getByLabel("Person's mail address").fill('grace@example.com')
  await page.getByLabel("Person's mail address").press('Enter')

  await expect(calendarEvents(page, 'Busy')).toBeVisible()
  await expect(calendarEvents(page, 'doctor')).toHaveCount(0)
})

test('looks a person up from the command menu until MyCal quits, unless kept', async ({ app, page, google }) => {
  google.people.push(ada())
  await signIn(page)
  await clickMenuItem(app, 'command-menu')
  const command = page.getByRole('searchbox', { name: 'Command' })
  await command.fill('ada@example.com')
  await command.press('Enter')

  const people = page.locator('#people-section')
  await expect(calendarEvents(page, 'Ada: design review')).toBeVisible()
  await people.getByRole('button', { name: 'Keep' }).click()
  await expect(people.getByRole('button', { name: 'Keep' })).toHaveCount(0)
})

test('finds a person by name in the command menu, from the contacts', async ({ app, page, google }) => {
  google.contacts = [{ name: 'Ada Lovelace', email: 'ada@example.com' }]
  google.people.push(ada())
  await signIn(page)
  const settings = await suggestFromGoogleContacts(app, page)
  await expect(settings).toContainText('Guest suggestions are on.')
  await page.keyboard.press('Escape')

  await clickMenuItem(app, 'command-menu')
  const menu = page.getByRole('dialog', { name: 'Command menu' })
  await menu.getByRole('searchbox', { name: 'Command' }).fill('lovelace')
  await menu.getByRole('option', { name: 'Show the calendar of Ada Lovelace' }).click()
  await expect(calendarEvents(page, 'Ada: design review')).toBeVisible()
})

test('says so when there is no calendar for an address', async ({ page }) => {
  await signIn(page)
  const people = page.locator('#people-section')
  await page.getByLabel("Person's mail address").fill('nobody@example.com')
  await page.getByLabel("Person's mail address").press('Enter')
  await expect(page.locator('#toast')).toContainText('MyCal found no calendar for nobody@example.com.')
  await expect(people).toHaveCount(0)
})

test('suggests people in a list over the sidebar, which does not move', async ({ app, page, google }) => {
  google.contacts = [{ name: 'Ada Lovelace', email: 'ada@example.com' }]
  google.people.push(ada())
  await signIn(page)
  await suggestFromGoogleContacts(app, page)
  await page.keyboard.press('Escape')

  const below = page.locator('#person-search').locator('xpath=following::*[self::button or self::h2 or self::h3][1]')
  const before = await boxOf(below)
  await page.getByLabel("Person's mail address").fill('lovelace')
  await expect(page.getByRole('listbox', { name: 'Suggested people' }).getByRole('option')).toHaveText([
    /Ada Lovelace/u,
  ])
  expect(await boxOf(below)).toEqual(before)
})

test('suggests only people whose calendar MyCal can show', async ({ app, page, google }) => {
  google.contacts = [
    { name: 'Ada Lovelace', email: 'ada@example.com' },
    // Google has no calendar of Ada Byron that the account may see.
    { name: 'Ada Byron', email: 'byron@example.com' },
  ]
  google.people.push(ada())
  await signIn(page)
  await suggestFromGoogleContacts(app, page)
  await page.keyboard.press('Escape')

  await page.getByLabel("Person's mail address").fill('ada')
  await expect(page.getByRole('listbox', { name: 'Suggested people' }).getByRole('option')).toHaveText([
    /Ada Lovelace/u,
  ])

  await clickMenuItem(app, 'command-menu')
  const menu = page.getByRole('dialog', { name: 'Command menu' })
  await menu.getByRole('searchbox', { name: 'Command' }).fill('ada')
  await expect(menu.getByRole('option', { name: /^Show the calendar of/u })).toHaveText([/Ada Lovelace/u])
})

test('hides what needs a Google account until one is added', async ({ app, page }) => {
  await clickMenuItem(app, 'settings')
  const settings = await settingsAt(page, 'Events')
  await expect(settings.getByRole('switch', { name: 'Suggest guests from Contacts on this Mac' })).toBeVisible()
  await expect(settings.getByText('Suggest guests from Google contacts')).toHaveCount(0)
  await expect(settings.getByText("Rooms from your Workspace's list")).toHaveCount(0)
  await page.keyboard.press('Escape')

  await clickMenuItem(app, 'command-menu')
  const menu = page.getByRole('dialog', { name: 'Command menu' })
  const command = menu.getByRole('searchbox', { name: 'Command' })
  await expect(command).toHaveAttribute('placeholder', 'Go to a date or search for a command')
  await command.fill('ada@example.com')
  await expect(menu.getByRole('option', { name: /^Show the calendar of/u })).toHaveCount(0)
  await command.fill('google contacts')
  await expect(menu.getByText('Nothing matches “google contacts”.')).toBeVisible()
  await command.press('Escape')

  await signIn(page)
  await clickMenuItem(app, 'command-menu')
  await command.fill('ada@example.com')
  await expect(menu.getByRole('option', { name: 'Show the calendar of ada@example.com' })).toBeVisible()
})
