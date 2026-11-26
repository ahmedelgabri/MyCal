import type { ElectronApplication } from '@playwright/test'

import { calendarEvents, closeAllWindows, DAY_NUMBER, desktop, eventDetails, expect, signIn, test } from './app'

/** What macOS does when another app, or `open` in a terminal, opens a mycal:// link. */
async function openLink(app: ElectronApplication, url: string): Promise<void> {
  await app.evaluate(({ app: electron }, link) => {
    electron.emit('open-url', { preventDefault: () => null }, link)
  }, url)
}

test('opens an event from the link MyCal copies, also when no window is open', async ({ app, page }) => {
  await signIn(page)
  await calendarEvents(page, 'Standup').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Copy MyCal link' }).click()
  const link = (await desktop(app)).clipboard
  expect(link).toMatch(/^mycal:\/\/event\?/u)

  await openLink(app, link)
  await expect(eventDetails(page).getByRole('heading', { name: 'Standup' })).toBeVisible()

  await closeAllWindows(app)
  await openLink(app, link)
  const reopened = await app.firstWindow()
  await reopened.locator(DAY_NUMBER).first().waitFor()
  await expect(eventDetails(reopened).getByRole('heading', { name: 'Standup' })).toBeVisible()
})

test('says so when the event of a link is not there, and when a link is no MyCal event link', async ({ app, page }) => {
  await signIn(page)
  await openLink(app, `mycal://event?source=nowhere&id=gone&start=${new Date().toISOString()}`)
  await expect(page.locator('#toast')).toContainText('MyCal could not find the event of this link.')
  await openLink(app, 'mycal://event?id=gone')
  await expect(page.locator('#toast')).toContainText('This link does not point to an event in MyCal.')
})
