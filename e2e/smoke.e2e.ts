import { once } from 'node:events'

import {
  dragAcrossEmptyTime,
  expect,
  lastLane,
  shownDays,
  signIn,
  slideEnded,
  test,
  today,
  yearDots,
  boxOf,
  calendarEvents,
  clickMenuItem,
  DAY_NUMBER,
  EVENT,
} from './app'

/** How far it is, in pixels, from January of a year to January of the next in the year view. */
const yearHeight = async (page: import('@playwright/test').Page, year: number): Promise<number> =>
  page.evaluate((from) => {
    const [top = Number.NaN, next = Number.NaN] = [from, from + 1].map(
      (of) => document.querySelector(`[role="table"][data-date="${of}-01"]`)?.getBoundingClientRect().top,
    )
    return next - top
  }, year)

const dates = async (page: import('@playwright/test').Page): Promise<string> => (await shownDays(page)).join(',')

/** An event card's left edge and width; zeros until it is drawn. */
async function eventBox(page: import('@playwright/test').Page, title: string): Promise<{ x: number; width: number }> {
  const found = await calendarEvents(page, title).boundingBox()
  return found ?? { x: 0, width: 0 }
}

test('shows events from a signed-in Google account', async ({ page }) => {
  await signIn(page)
  await expect(calendarEvents(page, 'Standup')).toBeVisible()
  await expect(calendarEvents(page, 'Lunch')).toBeVisible()
})

test('moves between weeks with the buttons and the keyboard', async ({ page }) => {
  const thisWeek = await dates(page)
  await page.locator('#next').click()
  await slideEnded(page)
  const nextWeek = await dates(page)
  expect(nextWeek).not.toBe(thisWeek)

  await page.keyboard.press('k')
  await expect.poll(async () => dates(page)).toBe(thisWeek)
  await page.keyboard.press('j')
  await expect.poll(async () => dates(page)).toBe(nextWeek)
  await page.locator('#today').click()
  await expect.poll(async () => dates(page)).toBe(thisWeek)
})

test('switches between day, week and month views', async ({ page }) => {
  await page.keyboard.press('m')
  await expect(page.locator('.nt-day-number').first()).toBeVisible()
  await page.keyboard.press('d')
  await expect.poll(async () => shownDays(page)).toHaveLength(1)
  await page.keyboard.press('w')
  await expect.poll(async () => shownDays(page)).toHaveLength(7)
})

test('opens the new event form after dragging across empty time, and still navigates', async ({ page }) => {
  await signIn(page)
  await dragAcrossEmptyTime(page)

  await expect(page.getByRole('dialog')).toContainText('New event')
  await page.keyboard.press('Escape')

  const before = await dates(page)
  await page.locator('#next').click()
  await expect.poll(async () => dates(page)).not.toBe(before)
})

test('creates an event on double-click, not on a single click', async ({ page }) => {
  await signIn(page)
  const lane = await lastLane(page)
  await lane.click({ position: { x: 20, y: 300 } })
  await expect(page.getByRole('dialog')).toHaveCount(0)

  await lane.dblclick({ position: { x: 20, y: 300 } })
  await expect(page.getByRole('dialog')).toContainText('New event')
})

test('collapses and expands the all-day row', async ({ page, google }) => {
  const day = new Date().toISOString().slice(0, 10)
  const next = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10)
  for (const name of ['Holiday', 'Birthday', 'Conference']) {
    google.calendars[0]?.events.push({ id: name, summary: name, start: { date: day }, end: { date: next } })
  }
  await signIn(page)
  // FullCalendar keeps events behind "+N more" in the page, hidden, so only visible ones count.
  const allDayTitles = page.locator(EVENT, { hasText: /^(Holiday|Birthday|Conference)$/u }).filter({ visible: true })
  await expect(allDayTitles).toHaveCount(3)

  await page.getByRole('button', { name: 'Collapse all-day events' }).click()
  // One row per day; with three events that row is the "3 more" link.
  await expect(allDayTitles).toHaveCount(0)
  await expect(page.getByText('3 more', { exact: true })).toBeVisible()

  await page.getByRole('button', { name: 'Show all all-day events' }).click()
  await expect(allDayTitles).toHaveCount(3)
})

test('draws an event over a longer one it overlaps, at nearly the full width', async ({ page, google }) => {
  google.calendars[0]?.events.push({
    id: 'workshop',
    summary: 'Workshop',
    start: { dateTime: today(8) },
    end: { dateTime: today(17) },
  })
  await signIn(page)
  const box = async (title: string): Promise<{ x: number; width: number }> => eventBox(page, title)
  await expect(calendarEvents(page, 'Workshop')).toBeVisible()
  // FullCalendar first puts the two side by side; MyCal's own layout comes a frame later. So both boxes
  // are read again until they are at rest: the same right edge.
  const rightEdges = async (): Promise<number> => {
    const [workshop, standup] = [await box('Workshop'), await box('Standup')]
    return Math.abs(standup.x + standup.width - (workshop.x + workshop.width))
  }
  await expect.poll(rightEdges).toBeLessThan(1)
  // Standup starts later, so it sits on top, a step in from the left, at nearly the full width.
  const [workshop, standup] = [await box('Workshop'), await box('Standup')]
  expect(standup.x).toBeGreaterThan(workshop.x)
  expect(standup.width).toBeGreaterThan(workshop.width * 0.8)
})

test('shows the whole year, marks days that have events and opens a day from its number', async ({ page, google }) => {
  const year = new Date().getFullYear()
  google.calendars[0]?.events.push({
    id: 'next-year',
    summary: 'Conference',
    start: { date: `${year + 1}-02-10` },
    end: { date: `${year + 1}-02-11` },
  })
  await signIn(page)
  await page.keyboard.press('y')
  await expect(page.locator('#title')).toHaveText(String(year))
  await expect(page.locator(`[role="table"][data-date="${year}-01"]`)).toBeInViewport()
  // Standup and Lunch are today: two dots for the day, and no events drawn. Next year is not loaded yet.
  const todayKey = today(12).slice(0, 10)
  await expect.poll(async () => yearDots(page)).toEqual({ [todayKey]: 2 })
  await expect(page.locator(EVENT)).toHaveCount(0)

  await page.locator('#next').click()
  await expect(page.locator('#title')).toHaveText(String(year + 1))
  await page.locator('#today').click()
  await expect(page.locator('#title')).toHaveText(String(year))

  // The months scroll on into the next year, and back up to January's name.
  await page.mouse.move(400, 400)
  await page.mouse.wheel(0, await yearHeight(page, year))
  await expect(page.locator('#title')).toHaveText(String(year + 1))
  // Only the year in view is loaded; the next year's dots come when the scroll rests there.
  await expect.poll(async () => yearDots(page)).toEqual({ [`${year + 1}-02-10`]: 1 })
  await page.locator('#today').click()
  await page.mouse.wheel(0, -200)
  await expect(page.getByText('January').first()).toBeInViewport()
  await page.locator('#today').click()

  await page.locator(`[data-year-scroll] [data-date="${todayKey}"]`).getByRole('link').first().click()
  await expect(page.getByRole('button', { name: 'View' })).toHaveText('Day')
  await expect(calendarEvents(page, 'Standup')).toBeVisible()
})

test('slides to the next week, and replaces it in place when macOS asks for less motion', async ({ page }) => {
  const sliding = async (): Promise<number> =>
    page.evaluate(
      () => [...document.querySelectorAll('[data-pan-x] > *')].flatMap((part) => part.getAnimations()).length,
    )
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.locator('#next').click()
  expect(await sliding()).toBe(0)

  await page.emulateMedia({ reducedMotion: 'no-preference' })
  // Classic moves in 150 ms; slowed down here, so the look at it does not come too late.
  await page.evaluate(() => {
    document.documentElement.style.setProperty('--mc-d-move', '5000ms')
  })
  await page.locator('#next').click()
  expect(await sliding()).toBeGreaterThan(0)
})

test('keeps two events at the same time in their day in the month view, one under the other', async ({
  page,
  google,
}) => {
  google.calendars[0]?.events.push({
    id: 'same-time',
    summary: 'Team call',
    start: { dateTime: today(12) },
    end: { dateTime: today(13) },
  })
  await signIn(page)
  await page.keyboard.press('m')
  // Both are in the week view too: wait for the month view, or the events measured are about to go.
  await expect(page.locator('[data-month-scroll]')).toBeVisible()
  const lefts = async (): Promise<number[]> =>
    Promise.all(['Team call', 'Lunch'].map(async (title) => (await boxOf(calendarEvents(page, title))).x))
  await expect(async () => {
    const [call, lunch] = await lefts()
    expect(call).toBe(lunch)
  }).toPass()
})

test('scrolls on into the next year in a wide window, where a year takes little room', async ({ app, page }) => {
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0]?.setSize(1750, 1000)
  })
  const year = new Date().getFullYear()
  await page.keyboard.press('y')
  await expect(page.locator('#title')).toHaveText(String(year))
  await expect(page.locator(`[role="table"][data-date="${year}-01"]`)).toBeInViewport()
  await page.mouse.move(900, 500)
  await page.mouse.wheel(0, await yearHeight(page, year))
  await expect(page.locator('#title')).toHaveText(String(year + 1))
  await page.mouse.wheel(0, await yearHeight(page, year + 1))
  await expect(page.locator('#title')).toHaveText(String(year + 2))
})

test('keeps the year in view when the window gets wider in the year view', async ({ app, page }) => {
  const year = new Date().getFullYear()
  await page.keyboard.press('y')
  await expect(page.locator('#title')).toHaveText(String(year))
  // Wider, a row holds more months, so the years get shorter after the window has its new size.
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0]?.setSize(1750, 1000)
  })
  await expect.poll(async () => page.evaluate(() => window.innerWidth)).toBe(1750)
  await expect(page.locator(`[role="table"][data-date="${year}-01"]`)).toBeInViewport()
  await expect(page.locator('#title')).toHaveText(String(year))
})

test('closes to the menu bar on ⌘Q and keeps running there, until quit completely', async ({ app, page }) => {
  await signIn(page)
  await clickMenuItem(app, 'to-menu-bar')
  await expect.poll(() => app.windows().length).toBe(0)
  await app.evaluate(({ app: electron }) => {
    electron.emit('activate')
  })
  await (await app.firstWindow()).locator(DAY_NUMBER).first().waitFor()

  const quit = once(app.process(), 'exit')
  await clickMenuItem(app, 'quit-completely')
  await quit
})

test('opens one window when asked for a window twice at once', async ({ app, page }) => {
  await page.close()
  const windows = await app.evaluate(async ({ app: electron, BrowserWindow }) => {
    // The Dock icon and a notification click, at the same moment.
    electron.emit('activate')
    electron.emit('activate')
    await new Promise((resolve) => {
      setTimeout(resolve, 1000)
    })
    return BrowserWindow.getAllWindows().length
  })
  expect(windows).toBe(1)
})
