import type { Page } from '@playwright/test'

import type { CalendarApi } from '../src/shared/api'
import { installE2eCalendar, test as base } from './app'
import { EMAIL_ICLOUD, PASSWORD_ICLOUD, startFakeICloud, type FakeICloud } from './fake-icloud'
import type { DesktopApp } from './webkit'

export const test = base.extend<{ dav: FakeICloud }>({
  dav: async ({}, use) => {
    const server = await startFakeICloud()
    try {
      await use(server)
    } finally {
      await server.close()
    }
  },
  icloudUrl: async ({ dav }, use) => {
    await use(dav.url)
  },
})

export const directSignIn = async (page: Page): ReturnType<CalendarApi['connectICloud']> =>
  page.evaluate(async ({ email, password }) => window.e2eCalendar.connectICloud(email, password), {
    email: EMAIL_ICLOUD,
    password: PASSWORD_ICLOUD,
  })

/** MyCal's next start with the same profile: runs `use` in its window, then quits it. */
export async function afterRestart(
  launchApp: () => Promise<DesktopApp>,
  pageErrors: string[],
  use: (page: Page) => Promise<void>,
): Promise<void> {
  const restarted = await launchApp()
  try {
    await restarted.context().addInitScript(installE2eCalendar)
    const page = await restarted.firstWindow()
    // A window that loaded before the script was in place gets the handle here.
    await page.waitForLoadState()
    await page.evaluate(installE2eCalendar)
    page.on('pageerror', (error) => pageErrors.push(error.message))
    await use(page)
  } finally {
    await restarted.close()
  }
}
