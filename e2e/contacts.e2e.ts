import type { ElectronApplication, Page } from '@playwright/test'

import {
  clickMenuItem,
  desktop,
  EMAIL,
  expect,
  openNewEvent,
  signIn,
  suggestFromGoogleContacts,
  test,
  settingsAt,
  writeMacData,
} from './app'
import type { MacData } from './fake-helper'

test("suggests guests from the account's contacts once the user turns that on", async ({ app, page, google }) => {
  google.contacts = [
    { name: 'Ada Lovelace', email: 'ada@example.com' },
    { name: 'Grace Hopper', email: 'grace@example.com' },
    { email: 'adam@example.org' },
  ]
  await signIn(page)

  // Off at first: nothing is suggested, and MyCal did not ask Google for contacts.
  const form = await openNewEvent(page)
  const guest = form.getByLabel('Add a guest')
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

  await openNewEvent(page)
  await form.getByPlaceholder('Add title').fill('Planning')
  const showAs = form.getByRole('radiogroup', { name: 'Show as' })
  // Measured once the form has finished growing in.
  await form.evaluate(async (el) => Promise.all(el.getAnimations({ subtree: true }).map(async (a) => a.finished)))
  const before = await showAs.boundingBox()
  await guest.fill('ada')
  // Names that start with the text first, then those that only have it.
  await expect(form.getByRole('option')).toHaveText([
    /Ada Lovelaceada@example\.com$/u,
    /adam@example\.org$/u,
    'Invite “ada” as typed',
  ])
  // The suggestions drop down over the form; the fields under the guests stay where they were.
  await expect(form.getByRole('listbox', { name: 'Suggested guests' })).toBeVisible()
  expect(await showAs.boundingBox()).toEqual(before)
  await guest.press('Enter')
  await expect(form.getByRole('list', { name: 'Guests' })).toHaveText(/ada@example\.com/u)
  // Someone already invited is not suggested again.
  await guest.fill('ada')
  await expect(form.getByRole('option')).toHaveText([/adam@example\.org$/u, 'Invite “ada” as typed'])
})

test('says why when the People API is not enabled in the Google project', async ({ app, page, google }) => {
  google.peopleApi = false
  await signIn(page)
  const settings = await suggestFromGoogleContacts(app, page)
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
    await turnOnMacContacts(app, page)
    await expectKatherineSuggested(page)
  })

  test('asks macOS again at a start when the switch is on and the permission is gone', async ({
    app,
    page,
    macFile,
  }) => {
    await signIn(page)
    await turnOnMacContacts(app, page)

    // As after an update that macOS takes for a new app: the setting is still on, the permission is not there.
    writeMacData(macFile, withContacts('notDetermined'))
    await page.reload()
    await expectKatherineSuggested(page)
  })
})

async function turnOnMacContacts(app: ElectronApplication, page: Page): Promise<void> {
  await clickMenuItem(app, 'settings')
  const settings = await settingsAt(page, 'Events')
  const toggle = settings.getByRole('switch', { name: 'Suggest guests from Contacts on this Mac' })
  await toggle.click()
  await expect(toggle).toBeChecked()
  await page.keyboard.press('Escape')
}

/** The person in Contacts on this Mac is suggested as a guest of a new event. */
async function expectKatherineSuggested(page: Page): Promise<void> {
  const form = await openNewEvent(page)
  await form.getByLabel('Add a guest').fill('john')
  await expect(form.getByRole('option')).toHaveText([
    /Katherine Johnsonkatherine@example\.com$/u,
    'Invite “john” as typed',
  ])
}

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
