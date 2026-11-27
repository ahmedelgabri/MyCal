import { desktop, eventDetails, eventSoon, expect, pickInMenuBar, signIn, test } from './app'

test('shows the next event in the menu bar, opens one from its menu, and leaves out hidden calendars', async ({
  app,
  page,
  google,
}) => {
  google.calendars[0]?.events.push(eventSoon('review', 'Review', 2))
  await signIn(page)

  await expect.poll(async () => (await desktop(app)).menuBar.title).toMatch(/^Review in [12] min$/u)
  // The events every test has are listed too while they have not ended.
  const { items } = (await desktop(app)).menuBar
  expect(items).toContainEqual(expect.stringMatching(/^\d{1,2}:\d\d Review$/u))

  await pickInMenuBar(
    app,
    items.findIndex((label) => label.endsWith(' Review')),
  )
  await expect(eventDetails(page).getByRole('heading', { name: 'Review' })).toBeVisible()
  await page.keyboard.press('Escape')

  const own = page.locator('[data-source-id$="/e2e@example.com"]')
  await own.getByRole('checkbox').click()
  await expect.poll(async () => (await desktop(app)).menuBar.title).toBe('')
  await own.getByRole('checkbox').click()
  await expect.poll(async () => (await desktop(app)).menuBar.title).toMatch(/^Review in/u)

  await own.click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Hide from menu bar' }).click()
  await expect.poll(async () => (await desktop(app)).menuBar).toEqual({ title: '', items: [] })
})
