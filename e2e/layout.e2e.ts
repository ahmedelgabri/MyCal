import { boxOf, calendarEvents, eventDetails, expect, GRID, sidebar, signIn, test } from './app'

test('moves Up next and the sidebar toggle to the calendar when the sidebar is hidden', async ({ page }) => {
  await page.clock.setFixedTime(new Date(new Date().setHours(9, 0, 0, 0)))
  await page.reload()
  await signIn(page)
  const side = sidebar(page)
  const upNext = page.getByRole('region', { name: 'Up next' })
  await expect(upNext).toContainText('Standup')
  await side.getByRole('button', { name: 'Toggle sidebar' }).click()
  const main = page.getByRole('main')
  await expect(main.getByRole('region', { name: 'Up next' })).toContainText('Standup')
  await upNext.getByRole('button', { name: 'Block Standup on another calendar' }).click()
  await expect(page.getByRole('dialog', { name: /Block “Standup”/u })).toBeVisible()
  await page.keyboard.press('Escape')
  await main.getByRole('button', { name: 'Toggle sidebar' }).click()
  await expect(side.getByRole('region', { name: 'Up next' })).toContainText('Standup')
  await expect(upNext).toHaveCount(1)
})

test('opens an event from the agenda and remembers the sidebar mode', async ({ page }) => {
  await signIn(page)
  const side = sidebar(page)
  await side.getByRole('radio', { name: 'Agenda' }).click()
  await side
    .getByRole('region', { name: 'Today’s agenda' })
    .getByRole('button', { name: /Standup/u })
    .click()
  await expect(eventDetails(page)).toContainText('Standup')
  await page.keyboard.press('Escape')
  await page.reload()
  await expect(side.getByRole('radio', { name: 'Agenda' })).toBeChecked()
  await side.getByRole('radio', { name: 'Calendars' }).click()
  await expect(side.locator('#account-list')).toBeVisible()
})

test('keeps today’s agenda in sync with a drag and resize after switching views', async ({ page }) => {
  await signIn(page)
  const side = sidebar(page)
  await side.getByRole('radio', { name: 'Agenda' }).click()
  const item = side.getByRole('region', { name: 'Today’s agenda' }).getByRole('button', { name: /Standup/u })
  const view = page.locator('#view')
  const switchView = async (key: string, name: string): Promise<void> => {
    await page.keyboard.press(key)
    await expect(view).toHaveText(name)
  }
  await switchView('m', 'Month')
  await switchView('y', 'Year')
  await switchView('d', 'Day')
  await switchView('w', 'Week')
  await expect(item).toContainText('09:30 – 10:00')
  const event = calendarEvents(page, 'Standup')
  await event.scrollIntoViewIfNeeded()
  const drag = async (offsetFromBottom: number): Promise<void> => {
    const box = await boxOf(event)
    const x = box.x + box.width / 2
    const y = box.y + box.height - offsetFromBottom
    await page.mouse.move(x, y)
    await page.mouse.down()
    // Standup lasts half an hour, so a move by its height is one slot.
    await page.mouse.move(x, y + box.height, { steps: 10 })
    await page.mouse.up()
  }
  await drag((await boxOf(event)).height / 2)
  await expect(item).toContainText('10:00 – 10:30')
  await drag(2)
  await expect(item).toContainText('10:00 – 11:00')
})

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
