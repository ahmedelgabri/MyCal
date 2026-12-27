import type { Locator, Page } from '@playwright/test'

import { boxOf, calendarEvents, day, expect, GRID, signIn, test } from './app'

/** Presses at one point and moves to another; the pointer stays down. */
async function dragTo(page: Page, from: { x: number; y: number }, to: { x: number; y: number }): Promise<void> {
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(to.x, to.y, { steps: 8 })
}

test('a drag across empty time makes a new event of that length, and Escape gives it up', async ({ page }) => {
  await signIn(page)
  const lane = await boxOf(page.locator(`${GRID} [role="cell"][data-date="${day(0)}"]`).last())
  const event = await boxOf(calendarEvents(page, 'Standup'))
  // Standup starts at 09:30 and fills half an hour, but for a line of ground; from 13:00 to 15:00 is free.
  const half = event.height + 1
  const x = lane.x + lane.width - 4
  const from = { x, y: event.y + half * 7.2 }
  const to = { x, y: event.y + half * 10.2 }
  const dialog = page.getByRole('dialog', { name: 'New event' })

  await dragTo(page, from, to)
  await expect(page.locator('.ev-pill')).toHaveText('13:00 – 14:45')
  await page.keyboard.press('Escape')
  await expect(page.locator('.ev-pill')).toHaveCount(0)
  await page.mouse.up()
  await expect(dialog).toHaveCount(0)

  // Upward, the other way around.
  await dragTo(page, to, from)
  await page.mouse.up()
  await expect(dialog.getByLabel('Start time')).toHaveValue('13:00')
  await expect(dialog.getByLabel('End time')).toHaveValue('14:45')
})

test('opens in the month view on whole weeks, where a drag moves an event to another day', async ({ page, google }) => {
  await signIn(page)
  await page.keyboard.press('m')
  const cell = (offset: number): Locator => page.locator(`#calendar [role="cell"][data-date="${day(offset)}"]`)
  await expect(cell(0)).toBeVisible()
  await page.reload()
  await expect(page.locator('#calendar').getByRole('columnheader').first()).toHaveText('Mon')

  const event = calendarEvents(page, 'Standup')
  await expect(cell(0).filter({ has: event })).toBeVisible()
  const [box, target] = [await boxOf(event), await boxOf(cell(1))]
  await dragTo(
    page,
    { x: box.x + 20, y: box.y + box.height / 2 },
    { x: target.x + target.width / 2, y: target.y + target.height / 2 },
  )
  await page.mouse.up()
  await expect(cell(1).filter({ has: event })).toBeVisible()
  const start = (): string | undefined =>
    google.calendars[0]?.events.find((item) => item.summary === 'Standup')?.start.dateTime
  await expect.poll(() => new Date(start() ?? 0).toLocaleDateString('sv')).toBe(day(1))
  expect(new Date(start() ?? 0).getHours()).toBe(9)
})
