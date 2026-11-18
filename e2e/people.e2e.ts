import { clickMenuItem, expect, signIn, test, today } from './app'

const event = (
  id: string,
  summary: string,
  from: number,
  to: number,
): { id: string; summary: string; start: object; end: object } => ({
  id,
  summary,
  start: { dateTime: today(from) },
  end: { dateTime: today(to) },
})

test("shows a colleague's shared calendar next to yours, read-only, and removes it", async ({ page, google }) => {
  google.people.push({
    id: 'ada@example.com',
    summary: 'ada@example.com',
    backgroundColor: '#8e24aa',
    accessRole: 'reader',
    shared: true,
    events: [event('ada-1', 'Ada: design review', 15, 16)],
  })
  await signIn(page)
  const people = page.locator('#people-section')
  await page.getByLabel("Person's mail address").fill('ada@example.com')
  await page.getByLabel("Person's mail address").press('Enter')

  await expect(people).toContainText('ada@example.com')
  const theirs = page.locator('.ev-title', { hasText: 'Ada: design review' })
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
  google.people.push({
    id: 'grace@example.com',
    summary: 'grace@example.com',
    backgroundColor: '#8e24aa',
    accessRole: 'reader',
    shared: false,
    events: [event('grace-1', 'Private: doctor', 15, 16)],
  })
  await signIn(page)
  await page.getByLabel("Person's mail address").fill('grace@example.com')
  await page.getByLabel("Person's mail address").press('Enter')

  await expect(page.locator('.ev-title', { hasText: 'Busy' })).toBeVisible()
  await expect(page.locator('.ev-title', { hasText: 'doctor' })).toHaveCount(0)
})

test('looks a person up from the command menu until MyCal quits, unless kept', async ({ app, page, google }) => {
  google.people.push({
    id: 'ada@example.com',
    summary: 'ada@example.com',
    backgroundColor: '#8e24aa',
    accessRole: 'reader',
    shared: true,
    events: [event('ada-1', 'Ada: design review', 15, 16)],
  })
  await signIn(page)
  await clickMenuItem(app, 'command-menu')
  const command = page.getByRole('searchbox', { name: 'Command' })
  await command.fill('ada@example.com')
  await command.press('Enter')

  const people = page.locator('#people-section')
  await expect(page.locator('.ev-title', { hasText: 'Ada: design review' })).toBeVisible()
  await people.getByRole('button', { name: 'Keep' }).click()
  await expect(people.getByRole('button', { name: 'Keep' })).toHaveCount(0)
})

test('finds a person by name in the command menu, from the contacts', async ({ app, page, google }) => {
  google.contacts = [{ name: 'Ada Lovelace', email: 'ada@example.com' }]
  google.people.push({
    id: 'ada@example.com',
    summary: 'ada@example.com',
    backgroundColor: '#8e24aa',
    accessRole: 'reader',
    shared: true,
    events: [event('ada-1', 'Ada: design review', 15, 16)],
  })
  await signIn(page)
  await clickMenuItem(app, 'settings')
  const settings = page.getByRole('dialog', { name: 'Settings' })
  await settings.getByRole('switch', { name: 'Suggest guests from Google contacts' }).click()
  await page
    .getByRole('dialog', { name: 'Suggest guests from Google contacts' })
    .getByRole('button', { name: 'Continue' })
    .click()
  await expect(settings).toContainText('Guest suggestions are on.')
  await settings.getByRole('button', { name: 'Done' }).click()

  await clickMenuItem(app, 'command-menu')
  const menu = page.getByRole('dialog', { name: 'Command menu' })
  await menu.getByRole('searchbox', { name: 'Command' }).fill('lovelace')
  await menu.getByRole('option', { name: 'Show the calendar of Ada Lovelace' }).click()
  await expect(page.locator('.ev-title', { hasText: 'Ada: design review' })).toBeVisible()
})

test('says so when there is no calendar for an address', async ({ page }) => {
  await signIn(page)
  const people = page.locator('#people-section')
  await page.getByLabel("Person's mail address").fill('nobody@example.com')
  await page.getByLabel("Person's mail address").press('Enter')
  await expect(page.locator('#toast')).toContainText('MyCal found no calendar for nobody@example.com.')
  await expect(people).toHaveCount(0)
})
