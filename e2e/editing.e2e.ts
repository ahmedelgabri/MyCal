import { EMAIL, expect, signIn, test } from './app'

test('moves an event to another calendar of the same account', async ({ page, google }) => {
  await signIn(page)
  await page.locator('.ev-title', { hasText: 'Standup' }).click()
  await page.getByRole('button', { name: 'Edit' }).click()

  const dialog = page.locator('dialog[open]')
  await dialog.locator('select[name="calendar"]').selectOption({ label: `Team · ${EMAIL}` })
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(dialog).toBeHidden()

  await expect.poll(() => google.calendars.find((c) => c.id === 'team')?.events.map((e) => e.id)).toEqual(['standup'])
  expect(google.calendars.find((c) => c.id === EMAIL)?.events.map((e) => e.id)).not.toContain('standup')
  // The event keeps its place in the grid after the reload.
  await expect(page.locator('.ev-title', { hasText: 'Standup' })).toBeVisible()
})

test('offers no other calendars for an event whose account has only one', async ({ page, google }) => {
  google.calendars.splice(1)
  await signIn(page)
  await page.locator('.ev-title', { hasText: 'Standup' }).click()
  await page.getByRole('button', { name: 'Edit' }).click()
  await expect(page.locator('dialog[open] select[name="calendar"]')).toHaveCount(0)
})
