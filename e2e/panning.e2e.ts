import { ALL_DAY_ROW, day, expect, GRID, pan, signIn, test } from './app'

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

test('prepares a full week on each side before the first pan', async ({ page }) => {
  const grid = page.locator(GRID)
  await expect
    .poll(async () =>
      grid.evaluate((el) => Math.min(el.scrollLeft, el.scrollWidth - el.clientWidth - el.scrollLeft) / el.clientWidth),
    )
    .toBeGreaterThanOrEqual(1)
})

test('pans the same over the all-day row as over the hours, and the rows stay over their days', async ({ page }) => {
  const scrolls = async (): Promise<number[]> =>
    page.locator('[data-pan-x]').evaluateAll((els) => els.map((el) => el.scrollLeft))
  const left = await page.locator(GRID).evaluate((grid) => grid.scrollLeft)
  await pan(page, 100, 0, page.locator(ALL_DAY_ROW))

  // The day header, the all-day row and the hours.
  await expect.poll(scrolls).toEqual([left + 100, left + 100, left + 100])
  await page.waitForTimeout(300)
  expect(await scrolls()).toEqual([left + 100, left + 100, left + 100])
})
