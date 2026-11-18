import type { Page } from '@playwright/test'

import { expect, signIn, test, today } from './app'

const day = (fromToday: number): string =>
  new Date(Date.parse(`${today(12).slice(0, 10)}T12:00:00`) + fromToday * 86_400_000).toISOString().slice(0, 10)

/** How many all-day lines the row has room for. */
const linesInRow = async (page: Page): Promise<number> =>
  page.locator('[data-pan-x] .nt-day-row').evaluate((cells) => {
    const row = cells.closest('[role="row"]')
    const line = cells.querySelector('[role="listitem"]')
    return row && line ? Math.round(row.getBoundingClientRect().height / line.getBoundingClientRect().height) : 0
  })

/** Pans the week view back with the trackpad, a day at a time. */
async function panDaysBack(page: Page, days: number): Promise<void> {
  const grid = await page.locator('[data-pan-x][data-pan-y]').boundingBox()
  if (!grid) throw new Error('The time grid is missing')
  await page.mouse.move(grid.x + grid.width / 2, grid.y + grid.height / 2)
  await page.mouse.wheel(-grid.width / 7, 0)
  await page.waitForTimeout(40)
  if (days > 1) await panDaysBack(page, days - 1)
}

/** How far the chevron's lower edge is under the row's; nothing of it is cut off at zero or less. */
const chevronBelowRow = async (page: Page): Promise<number> =>
  page.locator('.nt-all-day-toggle').evaluate((chevron) => {
    const row = chevron.closest('[role="row"]')
    return chevron.getBoundingClientRect().bottom - (row?.getBoundingClientRect().bottom ?? 0)
  })

test('keeps the all-day row as tall as the days in view need, not as the fullest day far away', async ({
  page,
  google,
}) => {
  google.calendars[0]?.events.push(
    { id: 'trash', summary: 'Put trash out', start: { date: day(0) }, end: { date: day(1) } },
    ...[1, 2, 3, 4].map((n) => ({
      id: `fair-${n}`,
      summary: `Trade fair ${n}`,
      start: { date: day(14) },
      end: { date: day(15) },
    })),
  )
  await signIn(page)
  await expect(page.locator('.nt-event:visible', { hasText: 'Put trash out' })).toBeVisible()
  // The one event, and an empty line to click in.
  await expect.poll(async () => linesInRow(page)).toBe(2)

  // A week with nothing in the row: it is still tall enough for the chevron in its corner.
  await page.locator('#next').click()
  await expect(page.locator('.nt-event:visible', { hasText: 'Put trash out' })).not.toBeInViewport()
  await expect.poll(async () => chevronBelowRow(page)).toBeLessThanOrEqual(0)

  await page.locator('#next').click()
  await expect(page.locator('.nt-event', { hasText: 'Trade fair 4' })).toBeInViewport()
  await expect.poll(async () => linesInRow(page)).toBe(5)

  // Panned back by trackpad, the row gives the room back.
  await panDaysBack(page, 14)
  await expect(page.locator('.nt-event:visible', { hasText: 'Put trash out' })).toBeInViewport()
  await expect.poll(async () => linesInRow(page)).toBe(2)
})
