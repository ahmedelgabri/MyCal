import { clickMenuItem, EMAIL, expect, lastLane, signIn, test } from './app'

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
  const settings = page.getByRole('dialog', { name: 'Settings' })
  await settings.getByRole('switch', { name: 'Suggest guests from Google contacts' }).click()
  const setup = page.getByRole('dialog', { name: 'Suggest guests from Google contacts' })
  await expect(setup).toContainText('People API')
  await expect(setup).toContainText(EMAIL)
  await setup.getByRole('button', { name: 'Continue' }).click()
  await expect(settings).toContainText('Guest suggestions are on.')
  await settings.getByRole('button', { name: 'Done' }).click()

  await (await lastLane(page)).dblclick({ position: { x: 20, y: 300 } })
  await form.getByPlaceholder('Add title').fill('Planning')
  await guest.fill('ada')
  // Names that start with the text first, then those that only have it.
  await expect(form.getByRole('option')).toHaveText(['Ada Lovelaceada@example.com', 'adam@example.org'])
  await guest.press('Enter')
  await expect(form.getByRole('list', { name: 'Guests' })).toHaveText(/ada@example\.com/u)
  // Someone already invited is not suggested again.
  await guest.fill('ada')
  await expect(form.getByRole('option')).toHaveText(['adam@example.org'])
})

test('says why when the People API is not enabled in the Google project', async ({ app, page, google }) => {
  google.peopleApi = false
  await signIn(page)
  await clickMenuItem(app, 'settings')
  const settings = page.getByRole('dialog', { name: 'Settings' })
  await settings.getByRole('switch', { name: 'Suggest guests from Google contacts' }).click()
  await page
    .getByRole('dialog', { name: 'Suggest guests from Google contacts' })
    .getByRole('button', { name: 'Continue' })
    .click()
  await expect(settings).toContainText('People API has not been used in this project before or it is disabled.')
})
