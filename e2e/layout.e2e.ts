import { boxOf, calendarEvents, eventDetails, expect, GRID, signIn, test } from './app'

test('opens event details over the calendar without resizing it and closes them on scroll', async ({ page }) => {
  await signIn(page)
  const grid = page.locator(GRID)
  const before = await boxOf(grid)
  await calendarEvents(page, 'Standup').click()
  await expect(eventDetails(page)).toContainText('Standup')
  expect(await boxOf(grid)).toEqual(before)
  await grid.hover({ position: { x: 10, y: 10 } })
  await page.mouse.wheel(0, 60)
  await expect(eventDetails(page)).toBeHidden()
})

test('keeps unsaved edits when the window gets smaller', async ({ app, page }) => {
  await signIn(page)
  await calendarEvents(page, 'Standup').click()
  await page.getByRole('button', { name: 'Edit' }).click()
  const form = page.getByRole('dialog', { name: 'Edit event' })
  await form.getByPlaceholder('Add title').fill('Revised standup')
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0]?.setSize(920, 680)
  })
  await expect(form.getByPlaceholder('Add title')).toHaveValue('Revised standup')
  await form.getByRole('button', { name: 'Save' }).click()
  await calendarEvents(page, 'Revised standup').click()
  await expect(eventDetails(page)).toContainText('Revised standup')
})
