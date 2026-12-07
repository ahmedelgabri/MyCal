import type { Page } from '@playwright/test'

import { boxOf, expect, GRID, pan, shownDays, slideEnded, test, DAY_NUMBER } from './app'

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
      const { width } = await boxOf(page.locator(GRID))
      // How far from a whole day: a hair before one counts as on it, as a hair after does.
      const days = grid[0] / (width / 7)
      return Math.abs(days - Math.round(days))
    })
    .toBeLessThan(0.02)
  expect(await shownDays(page)).toHaveLength(7)

  const after = await positions(page)
  expect(after.grid[0]).toBeGreaterThan(before.grid[0])
  expect(after.grid[1]).toBe(before.grid[1] + 90)
  expect(after.header).toBe(after.grid[0])
  expect(after.hours).toBe(after.grid[1])
})

test('pans the same over the all-day row as over the hours, and the rows stay over their days', async ({ page }) => {
  const week = await shownDays(page)
  const row = await boxOf(page.locator('[data-pan-x] .nt-day-row'))
  const { width } = await boxOf(page.locator(GRID))
  await page.mouse.move(row.x + row.width / 2, row.y + row.height / 2)
  // Less than half a day: a pan that rests on the day it started from, after moving off it.
  await page.mouse.wheel(width / 7 / 3, 0)

  const scrolls = async (): Promise<number[]> =>
    page.locator('[data-pan-x]').evaluateAll((els) => els.map((el) => el.scrollLeft))
  await expect(page.locator('[data-pan-x]')).toHaveCount(3)
  await expect.poll(async () => new Set(await scrolls()).size).toBe(1)
  // At rest the day header, the all-day row and the hours all sit on a day boundary.
  await expect
    .poll(async () => {
      const [left = 0] = await scrolls()
      const days = left / (width / 7)
      return Math.abs(days - Math.round(days))
    })
    .toBeLessThan(0.02)
  expect(new Set(await scrolls()).size).toBe(1)
  expect(await shownDays(page)).toEqual(week)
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
  await expect(page.locator(`${DAY_NUMBER}[aria-current="date"]`)).toBeInViewport()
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
  const { width } = await boxOf(page.locator(GRID))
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
  // At rest a week is at the top edge. Which one depends on when the weeks were drawn again around the
  // scroll: after all of it on a fast Mac, in the middle of it on a slow one.
  const onAWeek = async (): Promise<boolean> =>
    rows.evaluate((el) => {
      const weeks = el.scrollTop / (el.scrollHeight / el.querySelectorAll('[role=row]').length)
      return Math.abs(weeks - Math.round(weeks)) < 0.02
    })

  const box = await boxOf(page.locator('[data-month-scroll]'))
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  // More than the half year of weeks drawn below, in two scrolls with a rest between them.
  await wheelDown(page, box.height, 6)
  await expect.poll(async () => page.locator('#title').textContent()).not.toBe(title)
  await expect.poll(onAWeek).toBe(true)
  const later = await page.locator('#title').textContent()
  await wheelDown(page, box.height, 6)
  await expect.poll(async () => page.locator('#title').textContent()).not.toBe(later)
  await expect.poll(onAWeek).toBe(true)

  await page.locator('#today').click()
  await expect.poll(async () => page.locator('#title').textContent()).toBe(title)
})

test('shows as many days as the number key pressed, steps by that many and remembers it', async ({ page }) => {
  await page.keyboard.press('3')
  await expect.poll(async () => shownDays(page)).toHaveLength(3)
  const views = page.getByRole('button', { name: 'View' })
  await expect(views).toHaveText('3 days')

  const first = await shownDays(page)
  await page.locator('#next').click()
  await slideEnded(page)
  await expect.poll(async () => shownDays(page)).not.toEqual(first)
  expect(await shownDays(page)).toHaveLength(3)
  expect(await shownDays(page)).not.toContain(first[2])

  await page.reload()
  await expect.poll(async () => shownDays(page)).toHaveLength(3)

  await page.keyboard.press('5')
  await expect.poll(async () => shownDays(page)).toHaveLength(5)

  // Seven days are the week view, from the week's first day.
  await page.keyboard.press('7')
  await expect(views).toHaveText('Week')
  // The days view keeps its count for next time.
  await views.click()
  await expect(page.getByRole('menu')).toContainText('5 days')
})

test('slides the days in when it steps to the next week', async ({ page }) => {
  await page.locator('#next').click()
  // The slide is a Web Animation (made with element.animate), not one of the CSS animations or transitions.
  const sliding = await page.evaluate(
    () => document.getAnimations().filter((animation) => animation.constructor === Animation).length,
  )
  expect(sliding).toBeGreaterThan(0)
})

// A slow machine can draw no frame for a while, and the browser still times the slide: it ends between
// frames. The day header must be where the grid is then, not where it was at the last frame.
test('keeps the day header over its days when a slide ends between frames', async ({ page }) => {
  await page.locator('#next').click()
  await slideEnded(page)
  const offsets = await page.locator(GRID).evaluate(async (grid, header) => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', code: 'KeyK', bubbles: true }))
    await new Promise((resolve) => {
      requestAnimationFrame(resolve)
    })
    for (const animation of document.getAnimations()) animation.finish()
    return { grid: grid.scrollLeft, header: Number(document.querySelector(header)?.scrollLeft) }
  }, '[data-pan-x]:not([data-pan-y])')
  expect(Math.abs(offsets.header - offsets.grid)).toBeLessThanOrEqual(1)
})
