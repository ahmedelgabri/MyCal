import assert from 'node:assert/strict'

import type { ElectronApplication } from '@playwright/test'

import { eventLink } from '../src/shared/event-links'
import { closeAllWindows, DAY_NUMBER, eventDetails, expect, signIn, test } from './app'

/** What macOS does when another app, or `open` in a terminal, opens a mycal:// link. */
async function openLink(app: ElectronApplication, url: string): Promise<void> {
  await app.evaluate(({ app: electron }, link) => {
    electron.emit('open-url', { preventDefault: () => null }, link)
  }, url)
}

test('opens an event from its link, also when no window is open', async ({ app, page }) => {
  await signIn(page)
  const standup = await page.evaluate(async () => {
    const day = new Date()
    day.setHours(0, 0, 0, 0)
    const { events } = await window.e2eCalendar.events(
      day.toISOString(),
      new Date(day.getTime() + 86_400_000).toISOString(),
    )
    return events.find((event) => event.title === 'Standup')
  })
  assert.ok(standup, 'No Standup today')
  const link = eventLink(standup)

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
