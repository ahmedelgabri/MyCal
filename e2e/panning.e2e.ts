import type { Page } from '@playwright/test'

import { expect, shownDays, test } from './app'

const GRID = '[data-pan-x][data-pan-y]'

/** Scroll positions of the grid, the day header above it and the hour labels beside it. */
async function positions(page: Page): Promise<{ grid: [number, number]; header: number; hours: number }> {
  const read = async (selector: string, side: 'scrollLeft' | 'scrollTop'): Promise<number> =>
    page
      .locator(selector)
      .first()
      .evaluate((el, key) => el[key], side)
  return {
    grid: [await read(GRID, 'scrollLeft'), await read(GRID, 'scrollTop')],
    header: await read('[data-pan-x]:not([data-pan-y])', 'scrollLeft'),
    hours: await read('[data-pan-y]:not([data-pan-x])', 'scrollTop'),
  }
}

async function gridBox(page: Page, selector = GRID): Promise<{ x: number; y: number; width: number; height: number }> {
  const box = await page.locator(selector).boundingBox()
  if (!box) throw new Error('The time grid is missing')
  return box
}

/** Moves the trackpad over the middle of the grid, in `steps` equal moves. */
async function pan(page: Page, x: number, y: number, steps = 1): Promise<void> {
  const box = await gridBox(page)
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.wheel(x, y)
  await page.waitForTimeout(20)
  if (steps > 1) await pan(page, x, y, steps - 1)
}

async function wheelDown(page: Page, y: number, steps: number): Promise<void> {
  await page.mouse.wheel(0, y)
  await page.waitForTimeout(20)
  if (steps > 1) await wheelDown(page, y, steps - 1)
}

test('pans the week diagonally; the day header and the hour labels each follow on one axis', async ({ page }) => {
  const week = await shownDays(page)
  const before = await positions(page)
  await pan(page, 320, 90)

  // The pan comes to rest on a day boundary, with seven other days in view.
  await expect.poll(async () => (await shownDays(page)).join(',')).not.toBe(week.join(','))
  await expect
    .poll(async () => {
      const { grid } = await positions(page)
      const { width } = await gridBox(page)
      return Math.abs((grid[0] / (width / 7)) % 1)
    })
    .toBeLessThan(0.02)
  expect(await shownDays(page)).toHaveLength(7)

  const after = await positions(page)
  expect(after.grid[0]).toBeGreaterThan(before.grid[0])
  expect(after.grid[1]).toBe(before.grid[1] + 90)
  expect(after.header).toBe(after.grid[0])
  expect(after.hours).toBe(after.grid[1])
})

test('keeps panning past the days drawn at first, and the title follows', async ({ page }) => {
  const title = await page.locator('#title').textContent()
  const top = (await positions(page)).grid[1]
  // About ten weeks: far more than the two weeks drawn on each side.
  await pan(page, 300, 2, 35)
  await expect.poll(async () => page.locator('#title').textContent()).not.toBe(title)
  expect(await shownDays(page)).toHaveLength(7)
  expect((await positions(page)).grid[1]).toBe(top + 70)

  await page.locator('#today').click()
  await expect.poll(async () => page.locator('#title').textContent()).toBe(title)
  await expect(page.locator('.dh-date.is-today')).toBeInViewport()
})

test('shows the midnight label in full when scrolled to the top', async ({ page }) => {
  await pan(page, 0, -5000)
  const hours = page.locator('[data-pan-y]:not([data-pan-x])')
  await expect.poll(async () => hours.evaluate((el) => el.scrollTop)).toBe(0)
  const edge = await hours.evaluate((el) => el.getBoundingClientRect().top)
  const label = await page
    .locator('.nt-slot-label')
    .first()
    .evaluate((el) => el.getBoundingClientRect().top)
  expect(label).toBeGreaterThanOrEqual(edge)
  expect((await positions(page)).grid[1]).toBe(0)
})

test('pans day by day in the day view, and leaves the month view alone', async ({ page }) => {
  await page.keyboard.press('d')
  await expect.poll(async () => shownDays(page)).toHaveLength(1)
  const [today] = await shownDays(page)
  const { width } = await gridBox(page)
  await pan(page, width * 0.7, 0)
  await expect.poll(async () => shownDays(page)).not.toEqual([today])
  expect(await shownDays(page)).toHaveLength(1)

  await page.keyboard.press('m')
  await expect(page.locator('.nt-day-number').first()).toBeVisible()
  await expect(page.locator('[data-pan-x]')).toHaveCount(0)
})

test('scrolls the month view through the weeks without end, resting on a week', async ({ page }) => {
  await page.keyboard.press('m')
  const rows = page.locator('[data-month-scroll]')
  await expect(rows).toBeVisible()
  const title = await page.locator('#title').textContent()
  // FullCalendar gives the rows their height one step after they appear; the rest position is only known then.
  await expect
    .poll(async () =>
      rows.evaluate((el) => (el.clientHeight * el.querySelectorAll('[role=row]').length) / el.scrollHeight),
    )
    .toBeCloseTo(6)
  const start = await rows.evaluate((el) => el.scrollTop)

  const box = await gridBox(page, '[data-month-scroll]')
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  // More than the half year of weeks drawn below, in two scrolls with a rest between them.
  await wheelDown(page, box.height, 6)
  await expect.poll(async () => page.locator('#title').textContent()).not.toBe(title)
  await expect.poll(async () => rows.evaluate((el) => el.scrollTop)).toBe(start)
  const later = await page.locator('#title').textContent()
  await wheelDown(page, box.height, 6)
  await expect.poll(async () => page.locator('#title').textContent()).not.toBe(later)
  await expect.poll(async () => rows.evaluate((el) => el.scrollTop)).toBe(start)

  await page.locator('#today').click()
  await expect.poll(async () => page.locator('#title').textContent()).toBe(title)
})

test('shows as many days as the number key pressed, steps by that many and remembers it', async ({ page }) => {
  await page.keyboard.press('3')
  await expect.poll(async () => shownDays(page)).toHaveLength(3)
  await expect(page.locator('[data-view="timeGridDays"]')).toHaveText('3 days')

  const first = await shownDays(page)
  await page.locator('#next').click()
  await expect.poll(async () => shownDays(page)).not.toEqual(first)
  expect(await shownDays(page)).toHaveLength(3)
  expect(await shownDays(page)).not.toContain(first[2])

  await page.reload()
  await expect.poll(async () => shownDays(page)).toHaveLength(3)

  await page.keyboard.press('5')
  await expect.poll(async () => shownDays(page)).toHaveLength(5)

  // Seven days are the week view, from the week's first day.
  await page.keyboard.press('7')
  await expect(page.locator('[data-view="timeGridWeek"]')).toHaveAttribute('aria-checked', 'true')
  await expect(page.locator('[data-view="timeGridDays"]')).toHaveText('5 days')
})
