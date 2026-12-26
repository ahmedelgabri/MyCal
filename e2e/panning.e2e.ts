import type { Locator, Page } from '@playwright/test'

import { ALL_DAY_ROW, boxOf, day, expect, GRID, pan, signIn, test } from './app'

const positions = async (page: Page): Promise<number[]> =>
  page.locator('[data-pan-x]').evaluateAll((els) => els.map((el) => el.scrollLeft))

test('keeps the all-day row on whole pixels as it grows to fit late events', async ({ page, google }) => {
  for (const id of ['one', 'two', 'three']) {
    google.calendars[0]?.events.push({ id, summary: id, start: { date: day(0) }, end: { date: day(1) } })
  }
  const row = page.locator(ALL_DAY_ROW)
  // A slow renderer can skip every intermediate frame. Seek the actual transition instead.
  const samples = await row.evaluateHandle((el) => {
    const heights: number[] = []
    const observer = new MutationObserver(() => {
      const [move] = el.getAnimations()
      if (!move?.effect) return
      observer.disconnect()
      const duration = Number(move.effect.getComputedTiming().duration)
      for (const progress of [0, 0.25, 0.5, 0.75, 1]) {
        move.currentTime = duration * progress
        heights.push(el.getBoundingClientRect().height)
      }
    })
    observer.observe(el, { attributes: true, attributeFilter: ['style'] })
    return heights
  })

  await signIn(page)
  await expect(row).toContainText('three')
  await expect.poll(async () => samples.jsonValue()).not.toHaveLength(0)
  const measured = await samples.jsonValue()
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
  const { width } = await boxOf(grid)
  const top = await grid.evaluate((el) => el.scrollTop)
  await pan(page, width, 0)
  const busyDay = /^plan-7-\d+$/u
  const more = row.locator('.nt-more')
  await expect(row.getByText(/^plan-8-\d+$/u)).toHaveCount(10)
  await expect(row.getByText(busyDay)).toHaveCount(10)
  await expect(more).toBeInViewport()
  expect(await grid.evaluate((el) => el.scrollTop)).toBe(top)

  await page.getByRole('button', { name: 'Collapse all-day events' }).click()
  await expect(more.filter({ hasText: '11' })).toBeInViewport()
  await page.getByRole('button', { name: 'Expand all-day events' }).click()
  await expect(row.getByText(busyDay)).toHaveCount(10)
  await expect(more).toHaveText(/\b1\b/u)
  await more.click()
  await expect(page.getByRole('dialog').getByText(busyDay)).toHaveCount(11)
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

test('prepares adjacent weeks and keeps all three rows aligned when panning out and back', async ({ page }) => {
  const grid = page.locator(GRID)
  await expect
    .poll(async () =>
      grid.evaluate((el) => Math.min(el.scrollLeft, el.scrollWidth - el.clientWidth - el.scrollLeft) / el.clientWidth),
    )
    .toBeGreaterThanOrEqual(1)
  const left = await grid.evaluate((el) => el.scrollLeft)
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
  await expect.poll(async () => positions(page)).toEqual([left + 100, left + 100, left + 100])
  await pan(page, -100, 0)
  await expect.poll(async () => positions(page)).toEqual([left, left, left])
})

test('a long scroll that the browser makes by itself stops at a drawn day', async ({ page }) => {
  const grid = page.locator(GRID)
  // MyCal cannot cancel the wheel events of a gesture that started up and down, so it does not move the days.
  await page.locator('#calendar').evaluate((calendar) => {
    calendar.parentElement?.addEventListener('wheel', (event) => event.stopPropagation(), { capture: true })
  })
  const { width } = await boxOf(grid)
  await pan(page, width * 4.3, 0)
  // Drawn only after the scroll came to rest.
  await expect(grid.locator(`[data-date="${day(20)}"]`).first()).toBeAttached()
  const emptySpace = async (): Promise<number> =>
    grid.evaluate((el) => {
      const days = el.firstElementChild?.getBoundingClientRect().right ?? 0
      return Math.max(0, Math.round(el.getBoundingClientRect().right - days))
    })
  await expect.poll(emptySpace).toBe(0)
})
