import { expect, test } from '@playwright/test'

test('the standalone calendar opens on the sample week and returns to it with Today', async ({ page }) => {
  await page.goto('./')
  const calendar = page.locator('#calendar')
  await page.locator('.marketing-window').scrollIntoViewIfNeeded()
  await expect(calendar.getByText('Launch planning').first()).toBeInViewport()
  await page.locator('#prev').click()
  await expect(calendar.getByText('Project kickoff').first()).toBeInViewport()
  await page.locator('#today').click()
  await expect(calendar.getByText('Launch planning').first()).toBeInViewport()
  await page.locator('#next').click()
  await expect(calendar.getByText('Go live').first()).toBeInViewport()
})

test('the theme picker and demos work on a phone without Storybook', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('./')
  await page.getByRole('radio', { name: 'Pebble' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'pebble')
  await page.getByRole('radio', { name: '15:45' }).click()
  await expect(page.getByText('At 15:45, the next event is Friday demo.')).toBeAttached()
  await page.getByRole('searchbox', { name: 'Try a date' }).fill('tomorrow')
  await expect(page.locator('output')).toContainText('November 21, 2026')
  await page.getByRole('link', { name: 'How it works' }).click()
  await expect(page.getByRole('heading', { name: /Choose what to share/u })).toBeInViewport()
})
