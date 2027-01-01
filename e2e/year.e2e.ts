import type { Locator, Page } from '@playwright/test'

import { resize } from './app'
import { boxOf, calendarEvents, clickMenuItem, eventDetails, expect, pan, settingsAt, signIn, test } from './app'

const daysIn = (year: number): number => (new Date(year, 1, 29).getMonth() === 1 ? 366 : 365)

const january = (page: Page, year: number): Locator =>
  page.locator(`[data-year-scroll] .nt-month[data-date="${year}-01"]`)

test('loads the selected year’s event dots and opens the corresponding day', async ({ google, page }) => {
  const year = new Date().getFullYear()
  const date = `${year + 1}-01-12`
  google.calendars[0]?.events.push({
    id: 'rehearsal',
    summary: 'Rehearsal',
    start: { dateTime: new Date(year + 1, 0, 12, 12).toISOString() },
    end: { dateTime: new Date(year + 1, 0, 12, 13).toISOString() },
  })
  await signIn(page)
  await page.keyboard.press('y')
  await expect(page.locator('#title')).toHaveText(String(year))
  await page.locator('#next').click()
  const day = january(page, year + 1).locator(`[data-date="${date}"] .nt-day-top`)
  const dots = async (): Promise<string> => day.evaluate((el) => getComputedStyle(el, '::after').backgroundImage)
  await expect.poll(dots).toContain('radial-gradient')
  await page.locator('#prev').click()
  await expect(january(page, year)).toBeVisible()
  await expect(day).toHaveCount(0)
  await page.locator('#next').click()
  await expect.poll(dots).toContain('radial-gradient')
  await day.locator('.nt-day-number').click()
  await expect(calendarEvents(page, 'Rehearsal')).toBeVisible()
})

test('shows both dates throughout the year and opens a day from its secondary number', async ({ app, page }) => {
  await page.keyboard.press('y')
  await clickMenuItem(app, 'settings')
  const panel = await settingsAt(page, 'Calendar')
  await panel.getByRole('combobox', { name: 'Secondary calendar' }).click()
  await page.getByRole('option', { name: 'Hijri (Umm al-Qura)', exact: true }).click()
  await panel.getByRole('radio', { name: 'العربية' }).click()
  await page.keyboard.press('Escape')

  const year = new Date().getFullYear()
  const dates = page.locator('.nt-day-number .secondary-date')
  await expect(page.locator('#title .secondary-date')).toHaveText(/[٠-٩]/u)
  await expect(dates).toHaveCount(daysIn(year))
  await page.locator('#next').click()
  await expect(dates).toHaveCount(daysIn(year + 1))
  const last = page.locator(`[data-date="${year + 1}-12-31"] .nt-day-number .secondary-date`)
  await expect(last).toHaveText(/^[٠-٩]+$/u)
  const label = await last.getAttribute('title')
  await last.click()
  await expect(page.locator('#view')).toHaveText('Day')
  await expect(page.locator(`.nt-day-header[data-date="${year + 1}-12-31"] .secondary-date`)).toHaveText(label ?? '')
})

test('shows a found event with its details beside it after a start in the year view', async ({ app, page }) => {
  await signIn(page)
  await page.keyboard.press('y')
  await expect(page.locator('#view')).toHaveText('Year')
  await page.reload()
  await expect(page.locator('[data-year-scroll]')).toBeVisible()
  await page.keyboard.press('w')
  await expect(calendarEvents(page, 'Lunch')).toBeVisible()
  await clickMenuItem(app, 'command-menu')
  await page.getByRole('combobox', { name: 'Command', exact: true }).fill('lunch')
  await page.getByRole('option', { name: /Lunch/u }).click()
  const details = eventDetails(page).filter({ hasText: 'Lunch' })
  await expect(details).toBeVisible()
  const event = await boxOf(calendarEvents(page, 'Lunch'))
  // On its left or its right, whichever has room.
  const gap = async (): Promise<number> => {
    const { x, width } = await boxOf(details)
    return Math.min(Math.abs(x - event.x - event.width), Math.abs(event.x - x - width))
  }
  await expect.poll(gap).toBeLessThan(20)
})

test('tabs between months and moves between days with the arrow keys', async ({ app, page }) => {
  const year = new Date().getFullYear()
  await page.keyboard.press('y')
  await page.locator('#next').click()
  const grid = page.locator('[data-year-scroll]')
  const day = (date: string): Locator => grid.locator(`[data-date="${year + 1}-${date}"] .nt-day-number`)
  await expect(grid.locator('.nt-day-number[tabindex="0"]')).toHaveCount(12)
  await expect(grid.getByRole('table', { name: 'January' })).toBeVisible()
  await day('01-01').press('Tab')
  await expect(grid.getByRole('link', { name: 'February', exact: true })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(day('02-01')).toBeFocused()
  await page.keyboard.press('ArrowLeft')
  await expect(day('01-31')).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(day('02-07')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.locator('#view')).toHaveText('Day')
  await page.keyboard.press('y')
  await clickMenuItem(app, 'settings')
  await (await settingsAt(page, 'Calendar')).getByRole('switch', { name: 'Show weekends' }).click()
  await page.keyboard.press('Escape')
  await expect(grid.locator('.nt-day-number[tabindex="0"]')).toHaveCount(12)
  await grid.getByRole('link', { name: 'March', exact: true }).press('Enter')
  await expect(page.locator('#view')).toHaveText('Month')
  await expect(page.locator('#title')).toContainText('March')
})

test('shows only January through December of the selected year, even in a tall window', async ({ app, page }) => {
  const year = new Date().getFullYear()
  await resize(app, page, 1750, 1050)
  await page.keyboard.press('y')
  await page.locator('#next').click()
  const grid = page.locator('[data-year-scroll]')
  await expect(page.locator('#title')).toHaveText(String(year + 1))
  await expect(grid.getByRole('table')).toHaveCount(12)
  await expect(january(page, year + 1)).toBeInViewport()
  const december = grid.locator(`.nt-month[data-date="${year + 1}-12"]`)
  await expect(december).toBeInViewport({ ratio: 1 })
  const area = await boxOf(grid)
  const lastDay = await boxOf(december.locator('.nt-day-number').last())
  expect(lastDay.y + lastDay.height - area.y).toBeGreaterThan(area.height * 0.85)
  expect(await grid.evaluate((el) => el.scrollHeight - el.clientHeight)).toBe(0)
  await pan(page, 0, 1200, grid)
  await expect(january(page, year + 1)).toBeInViewport()
  await page.locator('#today').click()
  await expect(page.locator('#title')).toHaveText(String(year))
})
