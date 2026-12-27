import { setTimeout } from 'node:timers/promises'

import type { Locator } from '@playwright/test'

import { ALL_DAY_ROW, boxOf, day, expect, GRID, pan, signIn, test } from './app'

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
  const { width } = await boxOf(page.getByRole('columnheader').nth(1))
  const top = await grid.evaluate((el) => el.scrollTop)
  await pan(page, width * 7, 0)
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
  const { x, width } = await boxOf(column(0))
  const distance = width * 14 + 37
  await pan(page, distance, 0)
  await expect(column(14)).toBeAttached()
  await expect.poll(async () => Math.abs((await boxOf(column(14))).x - (x - 37))).toBeLessThan(2)
  await pan(page, -distance, 0, page.locator(ALL_DAY_ROW))
  await expect(column(0)).toBeAttached()
  await expect.poll(async () => Math.abs((await boxOf(column(0))).x - x)).toBeLessThan(2)
})

test('keeps the day names, the all-day row and the hours in line when panning out and back', async ({ page }) => {
  const parts = page.locator(`${GRID} [data-date="${day(0)}"]`)
  const lefts = async (): Promise<number[]> =>
    parts.evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().left)))
  await expect(parts).toHaveCount(3)
  const [left = 0] = await lefts()
  await pan(page, 100, 0, page.locator(ALL_DAY_ROW))
  await expect.poll(lefts).toEqual([left - 100, left - 100, left - 100])
  await pan(page, -100, 0)
  await expect.poll(lefts).toEqual([left, left, left])
})

test('has more days to pan to, however far a pan goes', async ({ page }) => {
  const grid = page.locator(GRID)
  const column = (offset: number): Locator => grid.locator(`[data-date="${day(offset)}"]`).first()
  const { x, width } = await boxOf(column(0))
  await expect.poll(async () => grid.evaluate((el) => el.scrollLeft / el.clientWidth)).toBeGreaterThan(1)
  await pan(page, width * 300, 0)
  await expect.poll(async () => Math.abs((await boxOf(column(300))).x - x)).toBeLessThan(2)
  // The grid makes more days to that side once it is at rest. The next pan needs them.
  await expect
    .poll(async () => grid.evaluate((el) => el.scrollWidth - el.clientWidth - el.scrollLeft))
    .toBeGreaterThan(width * 300)
  // WebKit scrolls to whole pixels only, so each pan can stop a pixel short: measure this one from its own start.
  const { x: from } = await boxOf(column(300))
  await pan(page, width * 300, 0)
  await expect.poll(async () => Math.abs((await boxOf(column(600))).x - from)).toBeLessThan(2)
})

test('stays where it is when a control at its edge takes the focus', async ({ page }) => {
  const grid = page.locator(GRID)
  const at = async (): Promise<number[]> => grid.evaluate((el) => [el.scrollLeft, el.scrollTop])
  const [left = 0, top = 0] = await at()
  const before = [left + 300, top + 100]
  await pan(page, 300, 100)
  await expect.poll(at).toEqual(before)
  await page.getByRole('button', { name: 'Collapse all-day events' }).focus()
  expect(await at()).toEqual(before)
})

test('opens on the morning, also when the styles come after the first draw', async ({ page }) => {
  // WebKit runs the script without them.
  await page.route('**/*.css', async (route) => {
    await setTimeout(300)
    await route.fallback()
  })
  await page.reload()
  const grid = page.locator(GRID)
  const hour = page.locator(`${GRID} .nt-hours`)
  // Half past seven of the 24 hours is at the top.
  await expect
    .poll(async () => (await grid.evaluate((el) => el.scrollTop)) / (await boxOf(hour)).height)
    .toBeCloseTo(7.5 / 24, 1)
})
