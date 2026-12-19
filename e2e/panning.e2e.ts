import type { Locator, Page } from '@playwright/test'

import { ALL_DAY_ROW, boxOf, day, expect, GRID, pan, signIn, test } from './app'

const positions = async (page: Page): Promise<number[]> =>
  page.locator('[data-pan-x]').evaluateAll((els) => els.map((el) => el.scrollLeft))

test('keeps the all-day row on whole pixels as it grows to fit late events', async ({ page, google }) => {
  for (const id of ['one', 'two', 'three']) {
    google.calendars[0]?.events.push({ id, summary: id, start: { date: day(0) }, end: { date: day(1) } })
  }
  const row = page.locator(ALL_DAY_ROW)
  const samples = await row.evaluateHandle((el) => {
    const heights: number[] = []
    const observer = new ResizeObserver(() => {
      heights.push(el.getBoundingClientRect().height)
    })
    observer.observe(el)
    return { el, heights, observer }
  })

  await signIn(page)
  await expect(row).toContainText('three')
  const measured = await samples.evaluate(async ({ el, heights, observer }) => {
    await Promise.all(el.getAnimations().map(async (animation) => animation.finished))
    observer.disconnect()
    return heights
  })
  expect(new Set(measured).size).toBeGreaterThan(2)
  expect(measured.filter((height) => !Number.isInteger(height))).toEqual([])
})

test('shows ten all-day events and opens the rest after panning without changing the visible hour', async ({
  page,
  google,
}) => {
  for (const [offset, count] of [
    [0, 2],
    [7, 11],
    [8, 10],
  ] as const) {
    for (let i = 0; i < count; i += 1) {
      const id = `plan-${offset}-${i}`
      google.calendars[0]?.events.push({
        id,
        summary: id,
        start: { date: day(offset) },
        end: { date: day(offset + 1) },
      })
    }
  }
  await signIn(page)
  const grid = page.locator(GRID)
  const row = page.locator(ALL_DAY_ROW)
  await expect(row).toContainText('plan-0-1')
  const movement = await row.evaluateHandle(async (el) => {
    await Promise.all(el.getAnimations().map(async (animation) => animation.finished))
    const times = { lastWheel: 0, resized: 0 }
    document.addEventListener(
      'wheel',
      () => {
        times.lastWheel = performance.now()
      },
      { passive: true },
    )
    el.addEventListener('transitionstart', (event) => {
      if (event.target === el && !times.resized) times.resized = performance.now()
    })
    return times
  })
  const { width } = await boxOf(grid)
  const top = await grid.evaluate((el) => el.scrollTop)
  await pan(page, width, 0)
  // oxlint-disable-next-line no-await-in-loop -- Consecutive inputs, not one coalesced wheel event.
  for (let i = 0; i < 6; i += 1) await page.mouse.wheel(4, 0)
  const busyDay = /^plan-7-\d+$/u
  const more = row.locator('.nt-more')
  await expect(row.getByText(/^plan-8-\d+$/u)).toHaveCount(10)
  await expect(row.getByText(busyDay)).toHaveCount(10)
  await expect(more).toBeInViewport()
  await expect
    .poll(async () => {
      const { lastWheel, resized } = await movement.jsonValue()
      return resized - lastWheel
    })
    .toBeGreaterThan(0)
  expect(await grid.evaluate((el) => el.scrollTop)).toBe(top)

  await page.getByRole('button', { name: 'Collapse all-day events' }).click()
  await expect(more.filter({ hasText: '11' })).toBeInViewport()
  await page.getByRole('button', { name: 'Expand all-day events' }).click()
  await expect(row.getByText(busyDay)).toHaveCount(10)
  await expect(more).toHaveText(/\b1\b/u)
  await more.click()
  await expect(page.getByRole('dialog').getByText(busyDay)).toHaveCount(11)
})

test('prepares a full week on each side before the first pan', async ({ page }) => {
  const grid = page.locator(GRID)
  await expect
    .poll(async () =>
      grid.evaluate((el) => Math.min(el.scrollLeft, el.scrollWidth - el.clientWidth - el.scrollLeft) / el.clientWidth),
    )
    .toBeGreaterThanOrEqual(1)
})

test('keeps the dates and all-day row aligned when a swipe returns to the starting pixel', async ({ page }) => {
  const grid = page.locator(GRID)
  await expect.poll(async () => grid.evaluate((el) => el.scrollLeft >= el.clientWidth)).toBe(true)
  const before = await positions(page)
  await grid.evaluate((el) => {
    el.scrollLeft += 40
  })
  await expect.poll(async () => positions(page)).toEqual(before.map((x) => x + 40))
  await grid.evaluate((el) => {
    el.scrollLeft -= 40
  })
  await expect.poll(async () => positions(page)).toEqual(before)
})

test('carries a fast swipe beyond the drawn weeks without snapping to a day', async ({ page }) => {
  const grid = page.locator(GRID)
  const column = (offset: number): Locator => grid.locator(`[data-date="${day(offset)}"]`).first()
  const { width } = await boxOf(grid)
  const { x } = await boxOf(column(0))
  const distance = width * 2 + 37
  await pan(page, distance, 0)
  await expect(column(14)).toBeAttached()
  await expect.poll(async () => Math.abs((await boxOf(column(14))).x - (x - 37))).toBeLessThan(2)
  await pan(page, -distance, 0, page.locator(ALL_DAY_ROW))
  await expect(column(0)).toBeAttached()
  await expect.poll(async () => Math.abs((await boxOf(column(0))).x - x)).toBeLessThan(2)
})

test('pans the same over the all-day row as over the hours, and the rows stay over their days', async ({ page }) => {
  const left = await page.locator(GRID).evaluate((grid) => grid.scrollLeft)
  const atWheel = await page.evaluateHandle(() => {
    const offsets: number[] = []
    window.addEventListener(
      'wheel',
      () => {
        for (const el of document.querySelectorAll('[data-pan-x]')) offsets.push(el.scrollLeft)
      },
      { once: true },
    )
    return offsets
  })
  await pan(page, 100, 0, page.locator(ALL_DAY_ROW))

  // Waiting for the scroll event lets Chromium paint one row ahead of the others.
  await expect.poll(async () => atWheel.jsonValue()).toEqual([left + 100, left + 100, left + 100])
  await page.waitForTimeout(300)
  expect(await positions(page)).toEqual([left + 100, left + 100, left + 100])
})
