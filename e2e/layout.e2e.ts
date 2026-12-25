import { resize, onTauri } from './app'
import {
  boxOf,
  calendarEvents,
  clickMenuItem,
  eventDetails,
  expect,
  GRID,
  settingsAt,
  sidebar,
  signIn,
  test,
} from './app'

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

for (const position of ['Left', 'Right']) {
  test(`restores the sidebar on the ${position.toLowerCase()} and pins it from the edge`, async ({ app, page }) => {
    await clickMenuItem(app, 'settings')
    const layout = await settingsAt(page, 'Layout')
    await layout.getByRole('radio', { name: position, exact: true }).click()
    await page.keyboard.press('Escape')

    const side = sidebar(page)
    const toggle = side.getByRole('button', { name: 'Toggle sidebar' })
    await toggle.click()
    const main = page.getByRole('main')
    const restore = main.getByRole('button', { name: 'Toggle sidebar' })
    await expect(page.locator('.sidebar')).not.toBeInViewport()
    await expect(restore).toBeInViewport({ ratio: 1 })
    const width = await page.evaluate(() => window.innerWidth)
    expect((await boxOf(restore)).x < width / 2).toBe(position === 'Left')
    const grid = page.locator(GRID)
    const before = await boxOf(grid)

    await page.locator('#sidebar-edge').hover()
    await expect(side).toBeInViewport({ ratio: 1 })
    expect(await boxOf(grid)).toEqual(before)
    // Playwright's click bypasses the native window drag region, even if it covers the button.
    const toolbar = page.locator('#topbar')
    const region = onTauri ? '--window-region' : 'app-region'
    await expect(toolbar).not.toHaveCSS(region, 'drag')
    await toggle.click()
    await grid.hover()
    await expect(side).toBeInViewport({ ratio: 1 })
    await expect(toolbar).toHaveCSS(region, 'drag')
    await expect.poll(async () => (await boxOf(grid)).width).toBeLessThan(before.width)
  })
}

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
  const drag = async (offsetFromBottom?: number): Promise<void> => {
    // The view fetch can replace the hovered node before WebKit measures
    // it. Locate the new node before pressing; never retry the drag.
    let box!: Awaited<ReturnType<typeof boxOf>>
    await expect(async () => {
      await event.hover()
      box = await boxOf(event)
    }).toPass({ timeout: 5000 })
    const x = box.x + box.width / 2
    const y = box.y + box.height - (offsetFromBottom ?? box.height / 2)
    await page.mouse.move(x, y)
    await page.mouse.down()
    // Standup lasts half an hour, so a move by its height is one slot.
    await page.mouse.move(x, y + box.height, { steps: 10 })
    await page.mouse.up()
  }
  await drag()
  await expect(item).toContainText('10:00 – 10:30')
  // During the move FullCalendar briefly renders both the old and new times.
  await expect(event.and(page.getByRole('button', { name: /Standup 10:00/u }))).toBeVisible()
  await expect(event).toHaveCount(1)
  // The pending element is replaced after the provider confirms the move.
  await expect(event).not.toHaveClass(/is-saving/u)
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
  await resize(app, page, 920, 680)
  await expect(form.getByPlaceholder('Add title')).toHaveValue('Revised standup')
  await form.getByRole('button', { name: 'Save' }).click()
  await calendarEvents(page, 'Revised standup').click()
  await expect(eventDetails(page)).toContainText('Revised standup')
})
