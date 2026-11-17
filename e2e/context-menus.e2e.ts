import { chooseFromMenu, EMAIL, expect, signIn, test } from './app'

test('duplicates an event from its right-click menu', async ({ app, page, google }) => {
  await signIn(page)
  await page.locator('.ev-title', { hasText: 'Standup' }).click({ button: 'right' })
  const labels = await chooseFromMenu(app, ['Duplicate'])
  expect(labels).toEqual(['Edit…', 'Duplicate', 'Change calendar', '—', 'Block on…', '—', 'Delete'])
  await expect.poll(() => google.calendars[0]?.events.filter((e) => e.summary === 'Standup').length).toBe(2)
  await expect(page.locator('.ev-title', { hasText: 'Standup' })).toHaveCount(2)
})

test('moves an event to another calendar from its right-click menu', async ({ app, page, google }) => {
  await signIn(page)
  await page.locator('.ev-title', { hasText: 'Standup' }).click({ button: 'right' })
  await chooseFromMenu(app, ['Change calendar', `Team · ${EMAIL}`])
  await expect.poll(() => google.calendars.find((c) => c.id === 'team')?.events.map((e) => e.id)).toEqual(['standup'])
})

test('shows only one calendar from the sidebar right-click menu', async ({ app, page }) => {
  await signIn(page)
  await expect(page.locator('.ev-title', { hasText: 'Standup' })).toBeVisible()
  await page.locator('[data-source-id$="/team"]').click({ button: 'right' })
  await chooseFromMenu(app, ['Show only this calendar'])
  await expect(page.locator('.ev-title', { hasText: 'Standup' })).toHaveCount(0)

  await page.locator(`[data-source-id$="/${EMAIL}"]`).click({ button: 'right' })
  await chooseFromMenu(app, ['Show'])
  await expect(page.locator('.ev-title', { hasText: 'Standup' })).toBeVisible()
})

test('creates an event from a right-click on empty time', async ({ app, page }) => {
  await signIn(page)
  const lane = page.getByRole('row', { name: 'Timed' }).getByRole('cell').last()
  await lane.click({ button: 'right', position: { x: 20, y: 300 } })
  expect(await chooseFromMenu(app, ['New event…'])).toEqual(['New event…'])
  await expect(page.locator('dialog[open]')).toContainText('New event')
})
