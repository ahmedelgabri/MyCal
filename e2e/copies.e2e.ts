import type { Page } from '@playwright/test'

import { calendarRow, day, expect, signIn, test, today, EVENT, eventDetails } from './app'
import type { FakeGoogle } from './fake-google'

/** The same invitation on both of the account's calendars, as when a team calendar is invited too. */
function addInvitation(google: FakeGoogle, time: { start: object; end: object }): void {
  for (const calendar of google.calendars) {
    calendar.events.push({
      id: `planning-${calendar.id}`,
      iCalUID: 'planning@example.com',
      summary: 'Planning',
      ...time,
    })
  }
}

const cards = async (page: Page): Promise<{ x: number; y: number; width: number; height: number }[]> =>
  page.locator(`${EVENT}:visible`, { hasText: 'Planning' }).evaluateAll((events) =>
    events.map((event) => {
      const { x, y, width, height } = event.getBoundingClientRect()
      return { x, y, width, height }
    }),
  )

/** The middle of the card that is furthest in, which is the one on top. */
function middleOfTop(found: { x: number; y: number; width: number; height: number }[]): [number, number] {
  const top = found.toSorted((a, b) => a.x - b.x).at(-1)
  if (!top) throw new Error('No card on screen')
  return [top.x + top.width / 2, top.y + top.height / 2]
}

/** How far the second card is from the first: to the right, down, and taller. */
function offsets(found: { x: number; y: number; height: number }[]): number[] {
  const [under, top] = found.toSorted((a, b) => a.x - b.x)
  if (!under || !top) return []
  return [Math.round(top.x - under.x), Math.round(top.y - under.y), Math.round(top.height - under.height)]
}

test('stacks the copies of one event as cards in the time grid, each a step in from the one under it', async ({
  page,
  google,
}) => {
  addInvitation(google, { start: { dateTime: today(14) }, end: { dateTime: today(15) } })
  await signIn(page)
  await expect(page.locator(`${EVENT}:visible`, { hasText: 'Planning' })).toHaveCount(2)
  // Same place and height; the top card starts 9 px further in, so the edge of the one under it shows.
  await expect.poll(async () => offsets(await cards(page))).toEqual([9, 0, 0])
  await expect(page.getByRole('img', { name: 'On 2 calendars' })).toBeVisible()

  // A click on the stack opens the top card: the copy on the calendar listed first in the sidebar.
  const [x, y] = middleOfTop(await cards(page))
  await page.mouse.click(x, y)
  await expect(eventDetails(page).getByText('e2e@example.com', { exact: true })).toBeVisible()
  await page.keyboard.press('Escape')

  // With the other calendar dragged above it in the sidebar, that one's copy is on top.
  await calendarRow(page, 'Team').dragTo(calendarRow(page, 'e2e@example.com'), { targetPosition: { x: 40, y: 3 } })
  await expect(page.locator('#account-list [data-source-id]').first()).toHaveText('Team')
  await page.mouse.click(x, y)
  await expect(eventDetails(page).getByText('Team, e2e@example.com', { exact: true })).toBeVisible()
})

test('draws one bar with a stripe per copy in the month view and the all-day row', async ({ page, google }) => {
  addInvitation(google, { start: { date: day(0) }, end: { date: day(1) } })
  await signIn(page)
  const bars = page.locator(`${EVENT}:visible`, { hasText: 'Planning' })
  await expect(bars).toHaveCount(1)
  await expect(bars).toHaveAttribute('data-copies', '2')

  await page.keyboard.press('m')
  await expect(bars).toHaveCount(1)
  await expect(bars).toHaveAttribute('data-copies', '2')

  // Hiding one calendar leaves one copy, which is then an event like any other.
  await page.locator('[data-source-id$="/team"]').getByRole('checkbox').click()
  await expect(bars).toHaveCount(1)
  await expect(bars).not.toHaveAttribute('data-copies')
})
