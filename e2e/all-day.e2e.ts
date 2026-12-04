import type { Page } from '@playwright/test'

import { boxOf, day, expect, GRID, pan, signIn, test, calendarEvents, EVENT } from './app'

/** How many all-day lines the row has room for. */
const linesInRow = async (page: Page): Promise<number> =>
  page.locator('[data-pan-x] .nt-day-row').evaluate((cells) => {
    const row = cells.closest('[role="row"]')
    const line = cells.querySelector('[role="listitem"]')
    return row && line ? Math.round(row.getBoundingClientRect().height / line.getBoundingClientRect().height) : 0
  })

interface Watched {
  lane: Element | null
  frames: number
  changes: string[]
}
/** Notes the row as it is, and from now on each frame and each change of a height in it. */
const watchRow = async (page: Page): Promise<void> =>
  page.evaluate(() => {
    const lane = document.querySelector('[data-pan-x] .nt-day-row')
    const watch: Watched = { lane, frames: 0, changes: [] }
    ;(globalThis as unknown as { rowWatch: Watched }).rowWatch = watch
    const started = performance.now()
    const scroller = lane?.closest('[data-pan-x]')
    if (scroller) {
      new MutationObserver((records) => {
        for (const { type, target } of records) {
          const at = Math.round(performance.now() - started)
          const height = target instanceof HTMLElement ? target.style.minHeight || target.style.maxHeight : ''
          watch.changes.push(`${at} ${type} ${height}`)
        }
      }).observe(scroller, { subtree: true, childList: true, attributes: true, attributeFilter: ['style'] })
    }
    const count = (): void => {
      watch.frames += 1
      requestAnimationFrame(count)
    }
    requestAnimationFrame(count)
  })

/** The row's lines, and what explains them: its own height, the days' heights, and what changed since `watchRow`. */
const rowState = async (page: Page): Promise<Record<string, unknown>> => {
  const lines = await linesInRow(page)
  const seen = await page.evaluate(() => {
    const { lane, frames, changes } = (globalThis as unknown as { rowWatch: Watched }).rowWatch
    const now = document.querySelector<HTMLElement>('[data-pan-x] .nt-day-row')
    const scroller = now?.closest<HTMLElement>('[data-pan-x]')
    const days = [...(now?.querySelectorAll('[role="cell"]') ?? [])].map((cell) =>
      Number((cell.querySelector<HTMLElement>('[style*="min-height"]')?.style.minHeight ?? '').replace('px', '')),
    )
    return {
      sameRow: lane === now,
      max: now?.style.maxHeight,
      days: days.length,
      tallest: Math.max(0, ...days),
      scrollLeft: scroller?.scrollLeft,
      scrollWidth: scroller?.scrollWidth,
      frames,
      changes: changes.length,
      lastChanges: changes.slice(-12),
    }
  })
  return { lines, ...seen }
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
  await expect(page.locator(`${EVENT}:visible`, { hasText: 'Put trash out' })).toBeVisible()
  // The one event, and an empty line to click in.
  await expect.poll(async () => linesInRow(page)).toBe(2)

  // A week with nothing in the row: it is still tall enough for the chevron in its corner.
  await page.locator('#next').click()
  await expect(page.locator(`${EVENT}:visible`, { hasText: 'Put trash out' })).not.toBeInViewport()
  await expect.poll(async () => chevronBelowRow(page)).toBeLessThanOrEqual(0)

  await watchRow(page)
  await page.locator('#next').click()
  // On a failure this prints what the row was made of (#284).
  await expect.poll(async () => rowState(page)).toMatchObject({ lines: 5 })
  await expect(calendarEvents(page, 'Trade fair 4')).toBeInViewport()

  // Panned back by trackpad, the row gives the room back.
  await pan(page, -(await boxOf(page.locator(GRID))).width / 7, 0, 14)
  await expect(page.locator(`${EVENT}:visible`, { hasText: 'Put trash out' })).toBeInViewport()
  await expect.poll(async () => linesInRow(page)).toBe(2)
})
