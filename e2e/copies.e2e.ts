import type { Page } from '@playwright/test'

import { calendarRow, expect, signIn, test, today } from './app'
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
  page.locator('.nt-event:visible', { hasText: 'Planning' }).evaluateAll((events) =>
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
  await expect(page.locator('.nt-event:visible', { hasText: 'Planning' })).toHaveCount(2)
  // Same place and height; the top card starts 6 px further in, so the edge of the one under it shows.
  await expect.poll(async () => offsets(await cards(page))).toEqual([6, 0, 0])

  // A click on the stack opens the top card: the copy on the calendar listed first in the sidebar.
  const [x, y] = middleOfTop(await cards(page))
  await page.mouse.click(x, y)
  await expect(page.locator('.popover-muted').first()).toHaveText('e2e@example.com')
  await page.keyboard.press('Escape')

  // With the other calendar dragged above it in the sidebar, that one's copy is on top.
  await calendarRow(page, 'Team').dragTo(calendarRow(page, 'e2e@example.com'), { targetPosition: { x: 40, y: 3 } })
  await expect(page.locator('#account-list [data-source-id]').first()).toHaveText('Team')
  await page.mouse.click(x, y)
  await expect(page.locator('.popover-muted').first()).toHaveText('Team · e2e@example.com')
})

test('draws one bar with a stripe per copy in the month view and the all-day row', async ({ page, google }) => {
  const day = today(12).slice(0, 10)
  const next = new Date(Date.parse(`${day}T12:00:00`) + 86_400_000).toISOString().slice(0, 10)
  addInvitation(google, { start: { date: day }, end: { date: next } })
  await signIn(page)
  const bars = page.locator('.nt-event:visible', { hasText: 'Planning' })
  await expect(bars).toHaveCount(1)
  await expect(bars).toHaveAttribute('data-copies', '2')

  await page.keyboard.press('m')
  await expect(bars).toHaveCount(1)
  await expect(bars).toHaveAttribute('data-copies', '2')

  // Hiding one calendar leaves one copy, which is then an event like any other.
  await page.locator('[data-source-id$="/team"] .account-toggle').click()
  await expect(bars).toHaveCount(1)
  await expect(bars).not.toHaveAttribute('data-copies')
})
