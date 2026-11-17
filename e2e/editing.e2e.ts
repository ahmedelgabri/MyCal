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

test('creates an event from the form', async ({ page, google }) => {
  await signIn(page)
  const lane = page.getByRole('row', { name: 'Timed' }).getByRole('cell').last()
  await lane.dblclick({ position: { x: 20, y: 300 } })
  const dialog = page.locator('dialog[open]')
  await dialog.getByPlaceholder('Add title').fill('Dentist')
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(dialog).toBeHidden()
  await expect.poll(() => google.calendars[0]?.events.map((e) => e.summary)).toContain('Dentist')
  await expect(page.locator('.ev-title', { hasText: 'Dentist' })).toBeVisible()
})

test('renames an event, then deletes it after confirming', async ({ page, google }) => {
  await signIn(page)
  await page.locator('.ev-title', { hasText: 'Standup' }).click()
  await page.getByRole('button', { name: 'Edit' }).click()
  const dialog = page.locator('dialog[open]')
  await dialog.getByPlaceholder('Add title').fill('Daily standup')
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(page.locator('.ev-title', { hasText: 'Daily standup' })).toBeVisible()

  await page.locator('.ev-title', { hasText: 'Daily standup' }).click()
  await page.getByRole('button', { name: 'Delete' }).click()
  await page.locator('dialog[open]').getByRole('button', { name: 'Delete' }).click()
  await expect.poll(() => google.calendars[0]?.events.map((e) => e.id)).not.toContain('standup')
})

test('blocks an event on another calendar as busy', async ({ page, google }) => {
  await signIn(page)
  await page.locator('.ev-title', { hasText: 'Standup' }).click()
  await page.getByRole('button', { name: 'Block on…' }).click()
  const dialog = page.locator('dialog[open]')
  await expect(dialog.getByRole('radio', { name: /Busy/u })).toBeChecked()
  await dialog.getByRole('button', { name: 'Block time' }).click()
  await expect.poll(() => google.calendars.find((c) => c.id === 'team')?.events.map((e) => e.summary)).toEqual(['Busy'])
})
