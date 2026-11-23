import type { Page } from '@playwright/test'

import { boxOf, day, expect, GRID, pan, signIn, test, calendarEvents, EVENT } from './app'

/** How many all-day lines the row has room for. */
const linesInRow = async (page: Page): Promise<number> =>
  page.locator('[data-pan-x] .nt-day-row').evaluate((cells) => {
    const row = cells.closest('[role="row"]')
    const line = cells.querySelector('[role="listitem"]')
    return row && line ? Math.round(row.getBoundingClientRect().height / line.getBoundingClientRect().height) : 0
  })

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
  await expect(page.locator(`${EVENT}:visible`, { hasText: 'Put trash out' })).toBeVisible()
  // The one event, and an empty line to click in.
  await expect.poll(async () => linesInRow(page)).toBe(2)

  // A week with nothing in the row: it is still tall enough for the chevron in its corner.
  await page.locator('#next').click()
  await expect(page.locator(`${EVENT}:visible`, { hasText: 'Put trash out' })).not.toBeInViewport()
  await expect.poll(async () => chevronBelowRow(page)).toBeLessThanOrEqual(0)

  await page.locator('#next').click()
  await expect(calendarEvents(page, 'Trade fair 4')).toBeInViewport()
  await expect.poll(async () => linesInRow(page)).toBe(5)

  // Panned back by trackpad, the row gives the room back. Two weeks in one flick: a one-column flick
  // moves a whole week now, so the old 14 little steps would have gone back 14 weeks.
  await pan(page, -(await boxOf(page.locator(GRID))).width * 2, 0)
  await expect(page.locator(`${EVENT}:visible`, { hasText: 'Put trash out' })).toBeInViewport()
  await expect.poll(async () => linesInRow(page)).toBe(2)
})
