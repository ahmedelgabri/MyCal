import { chooseFromMenu, EMAIL, expect, signIn, test } from './app'

test('duplicates an event from its right-click menu', async ({ page, google }) => {
  await signIn(page)
  await page.locator('.ev-title', { hasText: 'Standup' }).click({ button: 'right' })
  const labels = await chooseFromMenu(page, ['Duplicate'])
  expect(labels).toEqual(['Edit…', 'Duplicate', 'Change calendar', '—', 'Block on…', '—', 'Delete'])
  await expect.poll(() => google.calendars[0]?.events.filter((e) => e.summary === 'Standup').length).toBe(2)
  await expect(page.locator('.ev-title', { hasText: 'Standup' })).toHaveCount(2)
})

test('moves an event to another calendar from its right-click menu', async ({ page, google }) => {
  await signIn(page)
  await page.locator('.ev-title', { hasText: 'Standup' }).click({ button: 'right' })
  await chooseFromMenu(page, ['Change calendar', `Team · ${EMAIL}`])
  await expect.poll(() => google.calendars.find((c) => c.id === 'team')?.events.map((e) => e.id)).toEqual(['standup'])
})

test('shows only one calendar from the sidebar right-click menu', async ({ page }) => {
  await signIn(page)
  await expect(page.locator('.ev-title', { hasText: 'Standup' })).toBeVisible()
  await page.locator('[data-source-id$="/team"]').click({ button: 'right' })
  await chooseFromMenu(page, ['Show only this calendar'])
  await expect(page.locator('.ev-title', { hasText: 'Standup' })).toHaveCount(0)

  await page.locator(`[data-source-id$="/${EMAIL}"]`).click({ button: 'right' })
  await chooseFromMenu(page, ['Show'])
  await expect(page.locator('.ev-title', { hasText: 'Standup' })).toBeVisible()
})

test('creates an event from a right-click on empty time', async ({ page }) => {
  await signIn(page)
  const lane = page.getByRole('row', { name: 'Timed' }).getByRole('cell').last()
  await lane.click({ button: 'right', position: { x: 20, y: 300 } })
  expect(await chooseFromMenu(page, ['New event…'])).toEqual(['New event…'])
  await expect(page.locator('dialog[open]')).toContainText('New event')
})

test('changes a calendar’s color with the color picker', async ({ page, google }) => {
  await signIn(page)
  await page.locator('[data-source-id$="/team"]').hover()
  await page.getByRole('button', { name: 'Change color of Team' }).click()
  await page.getByRole('option', { name: '#8e24aa' }).click()
  await expect.poll(() => google.calendars.find((c) => c.id === 'team')?.backgroundColor).toBe('#8e24aa')
  await expect(page.getByRole('listbox')).toHaveCount(0)
})

test('works with the keyboard', async ({ page, google }) => {
  await signIn(page)
  const standup = page.locator('.ev-title', { hasText: 'Standup' })
  await standup.click({ button: 'right' })
  await expect(page.getByRole('menuitem', { name: 'Edit…' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menu')).toHaveCount(0)

  await standup.click({ button: 'right' })
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowRight')
  await expect(page.getByRole('menu')).toHaveCount(2)
  await page.keyboard.press('Enter')
  await expect.poll(() => google.calendars.find((c) => c.id === 'team')?.events.map((e) => e.id)).toEqual(['standup'])
})
