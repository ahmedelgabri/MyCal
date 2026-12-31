import { setTimeout } from 'node:timers/promises'

import type { Locator, Page } from '@playwright/test'

import { ALL_DAY_ROW, boxOf, day, expect, GRID, onTauri, pan, signIn, test } from './app'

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

/**
 * The day at the left edge once a scroll is over, as days from 1970. A day must be there, and not a part of
 * one. After a scroll, `from` is the day it left: a busy Mac can take a second to draw the first step of it.
 */
async function dayAtRest(page: Page, from?: number): Promise<number> {
  const grid = page.locator(GRID)
  let left: number | undefined
  let shown = Number.NaN
  const isAtRest = async (): Promise<boolean> => {
    const now = await grid.evaluate((el) => {
      const edge = el.querySelector('.nt-corner')?.getBoundingClientRect().right ?? 0
      const gapOf = (head: Element): number => Math.abs(head.getBoundingClientRect().left - edge)
      const [first] = [...el.querySelectorAll<HTMLElement>('.nt-day-header')].toSorted((a, b) => gapOf(a) - gapOf(b))
      return { left: el.scrollLeft, date: first?.dataset['date'] ?? '', gap: first ? gapOf(first) : Infinity }
    })
    const isStill = now.left === left
    left = now.left
    shown = Date.parse(now.date) / (24 * 60 * 60 * 1000)
    return isStill && now.gap < 2 && shown !== from
  }
  // Longer than WebKit waits before it brings a scroll to rest.
  await expect.poll(isAtRest, { intervals: [300] }).toBe(true)
  return shown
}

/**
 * How many days a wheel may have moved the grid that was turned for `days`. Chromium goes to the nearest day.
 * WebKit goes on to the next in the direction of a wheel; for a trackpad it has another way, which no test
 * can imitate.
 */
const movedBy = (days: number): number[] => (onTauri ? [days, days + Math.sign(days)] : [days])

test('carries a fast swipe beyond the drawn weeks, and comes to rest with a day at the left edge', async ({ page }) => {
  const { width } = await boxOf(page.locator(`${GRID} .nt-day-header`).first())
  const start = await dayAtRest(page)
  await pan(page, width * 14 + 37, 0)
  const there = await dayAtRest(page, start)
  expect(movedBy(14)).toContain(there - start)
  await pan(page, -(width * 14 + 37), 0, page.locator(ALL_DAY_ROW))
  expect(movedBy(-14)).toContain((await dayAtRest(page, there)) - there)
})

test('keeps the day names, the all-day row and the hours in line when panning out and back', async ({ page }) => {
  const parts = page.locator(`${GRID} [data-date="${day(0)}"]`)
  const lefts = async (): Promise<number[]> =>
    parts.evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().left)))
  await expect(parts).toHaveCount(3)
  const { width } = await boxOf(parts.first())
  const start = await dayAtRest(page)
  const [left = 0] = await lefts()
  let there = start
  const staysInLine = async (distance: number, over: Locator): Promise<void> => {
    await pan(page, distance, 0, over)
    there = await dayAtRest(page, there)
    const moved = there - start
    const [first = 0, ...others] = await lefts()
    expect(Math.abs(first - (left - moved * width))).toBeLessThan(2)
    expect(others).toEqual([first, first])
  }
  await staysInLine(width, page.locator(ALL_DAY_ROW))
  await staysInLine(-width, page.locator(GRID))
})

test('has more days to pan to, however far a pan goes', async ({ page }) => {
  const grid = page.locator(GRID)
  const { width } = await boxOf(page.locator(`${GRID} .nt-day-header`).first())
  await expect.poll(async () => grid.evaluate((el) => el.scrollLeft / el.clientWidth)).toBeGreaterThan(1)
  const start = await dayAtRest(page)
  await pan(page, width * 300, 0)
  const there = await dayAtRest(page, start)
  expect(movedBy(300)).toContain(there - start)
  // The grid makes more days to that side once it is at rest. The next pan needs them.
  await expect
    .poll(async () => grid.evaluate((el) => el.scrollWidth - el.clientWidth - el.scrollLeft))
    .toBeGreaterThan(width * 300)
  await pan(page, width * 300, 0)
  expect(movedBy(300)).toContain((await dayAtRest(page, there)) - there)
})

test('stays where it is when a control at its edge takes the focus', async ({ page }) => {
  const grid = page.locator(GRID)
  const at = async (): Promise<number[]> => grid.evaluate((el) => [el.scrollLeft, el.scrollTop])
  const [, top = 0] = await at()
  const start = await dayAtRest(page)
  await pan(page, 300, 100)
  await dayAtRest(page, start)
  const before = await at()
  expect(before[1]).toBe(top + 100)
  await page.getByRole('button', { name: 'Collapse all-day events' }).focus()
  expect(await at()).toEqual(before)
})

/** WebKit can draw the grid before the stylesheet arrives. */
async function reloadWithLateStyles(page: Page): Promise<void> {
  await page.route('**/*.css', async (route) => {
    await setTimeout(300)
    await route.fallback()
  })
  await page.reload()
}

test('opens on the current month when the styles come after the first draw', async ({ page }) => {
  await page.keyboard.press('m')
  const today = page.locator(`[data-month-scroll] [data-date="${day(0)}"]`)
  await expect(today).toBeInViewport()
  await reloadWithLateStyles(page)
  await expect(today).toBeInViewport()
})

test('opens on the morning, also when the styles come after the first draw', async ({ page }) => {
  await reloadWithLateStyles(page)
  const grid = page.locator(GRID)
  const hour = page.locator(`${GRID} .nt-hours`)
  // Half past seven of the 24 hours is at the top.
  await expect
    .poll(async () => (await grid.evaluate((el) => el.scrollTop)) / (await boxOf(hour)).height)
    .toBeCloseTo(7.5 / 24, 1)
})
