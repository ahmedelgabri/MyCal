import { chooseFromMenu, EMAIL, expect, lastLane, signIn, test, calendarEvents } from './app'

test('duplicates an event from its right-click menu', async ({ page, google }) => {
  await signIn(page)
  await calendarEvents(page, 'Standup').click({ button: 'right' })
  const labels = await chooseFromMenu(page, ['Duplicate'])
  expect(labels).toEqual(['Edit…', 'Duplicate', 'Change calendar', '—', 'Block on…', 'Copy MyCal link', '—', 'Delete⌫'])
  await expect.poll(() => google.calendars[0]?.events.filter((e) => e.summary === 'Standup').length).toBe(2)
  await expect(calendarEvents(page, 'Standup')).toHaveCount(2)
})

test('moves an event to another calendar from its right-click menu', async ({ page, google }) => {
  await signIn(page)
  await calendarEvents(page, 'Standup').click({ button: 'right' })
  await chooseFromMenu(page, ['Change calendar', `Team · ${EMAIL}`])
  await expect.poll(() => google.calendars.find((c) => c.id === 'team')?.events.map((e) => e.id)).toEqual(['standup'])
})

test('shows only one calendar from the sidebar right-click menu', async ({ page }) => {
  await signIn(page)
  await expect(calendarEvents(page, 'Standup')).toBeVisible()
  await page.locator('[data-source-id$="/team"]').click({ button: 'right' })
  await chooseFromMenu(page, ['Show only this calendar'])
  await expect(calendarEvents(page, 'Standup')).toHaveCount(0)

  await page.locator(`[data-source-id$="/${EMAIL}"]`).click({ button: 'right' })
  await chooseFromMenu(page, ['Show'])
  await expect(calendarEvents(page, 'Standup')).toBeVisible()
})

test('creates an event from a right-click on empty time', async ({ page }) => {
  await signIn(page)
  const lane = await lastLane(page)
  await lane.click({ button: 'right', position: { x: 20, y: 300 } })
  expect(await chooseFromMenu(page, ['New event…'])).toEqual(['New event…'])
  await expect(page.getByRole('dialog')).toContainText('New event')
})

test('changes a calendar’s color with the color picker', async ({ page, google }) => {
  await signIn(page)
  await page.locator('[data-source-id$="/team"]').hover()
  await page.getByRole('button', { name: 'Change color of Team' }).click()
  await page.getByRole('option', { name: '#8e24aa' }).click()
  await expect.poll(() => google.calendars.find((c) => c.id === 'team')?.backgroundColor).toBe('#8e24aa')
  await expect(page.getByRole('listbox')).toHaveCount(0)
})

test('takes any color as hex in the color picker', async ({ page, google }) => {
  await signIn(page)
  await page.locator('[data-source-id$="/team"]').hover()
  await page.getByRole('button', { name: 'Change color of Team' }).click()
  const hex = page.getByLabel('Color as hex')
  await hex.fill('#12AB9')
  await hex.press('Enter')
  // Not a color yet: nothing is picked.
  await expect(hex).toBeVisible()
  await hex.fill('#12AB9C')
  await hex.press('Enter')
  await expect.poll(() => google.calendars.find((c) => c.id === 'team')?.backgroundColor).toBe('#12ab9c')
})

test('works with the keyboard', async ({ page, google }) => {
  await signIn(page)
  const standup = calendarEvents(page, 'Standup')
  await standup.click({ button: 'right' })
  await expect(page.getByRole('menu')).toHaveCount(1)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menu')).toHaveCount(0)

  // Like a macOS menu opened with the pointer, it starts with no item picked; the first arrow picks one.
  await standup.click({ button: 'right' })
  await expect(page.getByRole('menu')).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(page.getByRole('menuitem', { name: 'Edit…' })).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowRight')
  await expect(page.getByRole('menu')).toHaveCount(2)
  await expect(page.getByRole('menuitem', { name: `Team · ${EMAIL}` })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect.poll(() => google.calendars.find((c) => c.id === 'team')?.events.map((e) => e.id)).toEqual(['standup'])
})

test('a duplicate keeps the guests and asks whether to email them', async ({ page, google }) => {
  google.calendars[0]?.events
    .filter((e) => e.id === 'standup')
    .map((e) => Object.assign(e, { attendees: [{ email: 'ada@example.com' }] }))
  await signIn(page)
  await calendarEvents(page, 'Standup').click({ button: 'right' })
  await chooseFromMenu(page, ['Duplicate'])
  await page
    .getByRole('dialog', { name: 'Email an invitation to the guests?' })
    .getByRole('button', { name: 'Don’t send' })
    .click()

  await expect
    .poll(() => google.calendars[0]?.events.filter((e) => e.summary === 'Standup').map((e) => e['attendees']))
    .toEqual([[{ email: 'ada@example.com' }], [{ email: 'ada@example.com' }]])
  expect(google.writes.map((write) => `${write.method} ${write.sendUpdates}`)).toEqual(['POST none'])
})
