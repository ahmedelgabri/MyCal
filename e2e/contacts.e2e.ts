import { writeFile } from 'node:fs/promises'

import { clickMenuItem, desktop, EMAIL, expect, lastLane, signIn, test, settingsAt } from './app'
import type { MacData } from './fake-helper'

test("suggests guests from the account's contacts once the user turns that on", async ({ app, page, google }) => {
  google.contacts = [
    { name: 'Ada Lovelace', email: 'ada@example.com' },
    { name: 'Grace Hopper', email: 'grace@example.com' },
    { email: 'adam@example.org' },
  ]
  await signIn(page)
  const form = page.getByRole('dialog', { name: 'New event' })
  const guest = form.getByLabel('Add a guest')

  // Off at first: nothing is suggested, and MyCal did not ask Google for contacts.
  await (await lastLane(page)).dblclick({ position: { x: 20, y: 300 } })
  await guest.fill('ada')
  await expect(form.getByRole('listbox', { name: 'Suggested guests' })).toBeHidden()
  await form.getByRole('button', { name: 'Cancel' }).click()

  await clickMenuItem(app, 'settings')
  const settings = await settingsAt(page, 'Events')
  await settings.getByRole('switch', { name: 'Suggest guests from Google contacts' }).click()
  const setup = page.getByRole('dialog', { name: 'Suggest guests from Google contacts' })
  await expect(setup).toContainText('People API')
  await expect(setup).toContainText(EMAIL)
  await setup.getByRole('button', { name: 'Continue' }).click()
  await expect(settings).toContainText('Guest suggestions are on.')
  await page.keyboard.press('Escape')

  await (await lastLane(page)).dblclick({ position: { x: 20, y: 300 } })
  await form.getByPlaceholder('Add title').fill('Planning')
  await guest.fill('ada')
  // Names that start with the text first, then those that only have it.
  await expect(form.getByRole('option')).toHaveText([
    /Ada Lovelaceada@example\.com$/u,
    /adam@example\.org$/u,
    'Invite “ada” as typed',
  ])
  await guest.press('Enter')
  await expect(form.getByRole('list', { name: 'Guests' })).toHaveText(/ada@example\.com/u)
  // Someone already invited is not suggested again.
  await guest.fill('ada')
  await expect(form.getByRole('option')).toHaveText([/adam@example\.org$/u, 'Invite “ada” as typed'])
})

test('says why when the People API is not enabled in the Google project', async ({ app, page, google }) => {
  google.peopleApi = false
  await signIn(page)
  await clickMenuItem(app, 'settings')
  const settings = await settingsAt(page, 'Events')
  await settings.getByRole('switch', { name: 'Suggest guests from Google contacts' }).click()
  await page
    .getByRole('dialog', { name: 'Suggest guests from Google contacts' })
    .getByRole('button', { name: 'Continue' })
    .click()
  await expect(settings).toContainText('People API has not been used in this project before or it is disabled.')
})

const withContacts = (contactsStatus: string): MacData => ({
  status: 'notDetermined',
  calendars: [],
  events: [],
  writes: [],
  contactsStatus,
  contacts: [{ name: 'Katherine Johnson', email: 'katherine@example.com' }],
})

test.describe('Contacts on this Mac', () => {
  test.use({ macCalendar: withContacts('notDetermined') })

  test('suggests guests from them once the user turns that on and allows it', async ({ app, page }) => {
    await signIn(page)
    await clickMenuItem(app, 'settings')
    const settings = await settingsAt(page, 'Events')
    const toggle = settings.getByRole('switch', { name: 'Suggest guests from Contacts on this Mac' })
    await toggle.click()
    await expect(toggle).toBeChecked()
    await page.keyboard.press('Escape')

    await (await lastLane(page)).dblclick({ position: { x: 20, y: 300 } })
    const form = page.getByRole('dialog', { name: 'New event' })
    await form.getByLabel('Add a guest').fill('john')
    await expect(form.getByRole('option')).toHaveText([
      /Katherine Johnsonkatherine@example\.com$/u,
      'Invite “john” as typed',
    ])
  })

  test('asks macOS again at a start when the switch is on and the permission is gone', async ({
    app,
    page,
    macFile,
  }) => {
    await signIn(page)
    await clickMenuItem(app, 'settings')
    const toggle = (await settingsAt(page, 'Events')).getByRole('switch', {
      name: 'Suggest guests from Contacts on this Mac',
    })
    await toggle.click()
    await expect(toggle).toBeChecked()
    await page.keyboard.press('Escape')

    // As after an update that macOS takes for a new app: the setting is still on, the permission is not there.
    await writeFile(macFile, JSON.stringify(withContacts('notDetermined')))
    await page.reload()
    await (await lastLane(page)).dblclick({ position: { x: 20, y: 300 } })
    const form = page.getByRole('dialog', { name: 'New event' })
    await form.getByLabel('Add a guest').fill('john')
    await expect(form.getByRole('option')).toHaveText([
      /Katherine Johnsonkatherine@example\.com$/u,
      'Invite “john” as typed',
    ])
  })
})

test.describe('Contacts on this Mac, refused', () => {
  test.use({ macCalendar: withContacts('denied') })

  test('stays off and points to the privacy settings when macOS refuses', async ({ app, page }) => {
    await clickMenuItem(app, 'settings')
    const settings = await settingsAt(page, 'Events')
    const toggle = settings.getByRole('switch', { name: 'Suggest guests from Contacts on this Mac' })
    await toggle.click()
    await expect(settings).toContainText('macOS does not let MyCal read Contacts.')
    await expect(toggle).not.toBeChecked()
    await settings.getByRole('button', { name: 'Open Privacy settings' }).click()
    await expect
      .poll(async () => (await desktop(app)).opened)
      .toEqual(['x-apple.systempreferences:com.apple.preference.security?Privacy_Contacts'])
  })
})
