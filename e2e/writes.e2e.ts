import { expect, lastLane, signIn, test } from './app'
import type { FakeGoogle } from './fake-google'

const titles = (google: FakeGoogle): string[] => google.calendars.flatMap((c) => c.events).map((e) => e.summary)

async function createEvent(page: import('@playwright/test').Page, title: string): Promise<void> {
  const lane = await lastLane(page)
  await lane.dblclick({ position: { x: 20, y: 300 } })
  const dialog = page.getByRole('dialog')
  await dialog.getByPlaceholder('Add title').fill(title)
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(dialog).toBeHidden()
}

test('keeps a change made without a connection and sends it when the connection is back', async ({ page, google }) => {
  await signIn(page)
  await expect(page.locator('.ev-title', { hasText: 'Standup' })).toBeVisible()

  google.offline = true
  await createEvent(page, 'Dentist')
  // It is on screen at once, marked as not saved, and Google does not have it.
  const dentist = page.locator('.nt-event', { hasText: 'Dentist' })
  await expect(dentist).toHaveClass(/is-saving/u)
  expect(titles(google)).not.toContain('Dentist')

  // It is still there after the window is loaded again: the queue is kept on disk.
  await page.reload()
  await expect(dentist).toHaveClass(/is-saving/u)

  google.offline = false
  await page.locator('.sync-status').click()
  await expect.poll(() => titles(google)).toContain('Dentist')
  await expect(dentist).not.toHaveClass(/is-saving/u)
  await expect(dentist).toHaveCount(1)
})

test('undoes a change the account refuses, and says why', async ({ page, google }) => {
  await signIn(page)
  google.refuseWrites = true
  await createEvent(page, 'Dentist')

  await expect(page.locator('#toast')).toContainText('“Dentist” was not created')
  await expect(page.locator('#toast')).toContainText('writer access')
  await expect(page.locator('.nt-event', { hasText: 'Dentist' })).toHaveCount(0)
})
