import { ALL_DAY_ROW, expect, GRID, pan, test } from './app'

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
