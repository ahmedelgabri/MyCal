import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { _electron as electron, test as base, expect, type ElectronApplication, type Page } from '@playwright/test'

import type { ContextMenuItem } from '../src/shared/types'
import { startFakeGoogle, type FakeCalendar, type FakeGoogle } from './fake-google'

const ROOT = path.resolve(import.meta.dirname, '..')

/** Today at a local time, as an ISO instant, so fixtures land in the week the app opens on. */
export function today(hours: number, minutes = 0): string {
  const d = new Date()
  d.setHours(hours, minutes, 0, 0)
  return d.toISOString()
}

export const EMAIL = 'e2e@example.com'

/**
 * FullCalendar 7.1.5's time grid applies new sizes inside its own ResizeObserver callback, so Chromium reports
 * this on some page loads. It is harmless: the browser delivers the rest of the notifications on the next frame.
 * A bare time grid outside MyCal's layout, with no options, shows it too. Every other page error fails a test.
 */
const KNOWN_LIBRARY_ERRORS = new Set(['ResizeObserver loop completed with undelivered notifications.'])

/** The calendars the fake Google account has unless a test sets its own. */
export function defaultCalendars(): FakeCalendar[] {
  return [
    {
      id: EMAIL,
      summary: EMAIL,
      backgroundColor: '#4285f4',
      accessRole: 'owner',
      primary: true,
      events: [
        { id: 'standup', summary: 'Standup', start: { dateTime: today(9, 30) }, end: { dateTime: today(10) } },
        {
          id: 'lunch',
          summary: 'Lunch',
          start: { dateTime: today(12) },
          end: { dateTime: today(13) },
          transparency: 'transparent',
          colorId: '6',
        },
      ],
    },
    { id: 'team', summary: 'Team', backgroundColor: '#0b8043', accessRole: 'owner', events: [] },
  ]
}

interface Fixtures {
  google: FakeGoogle
  app: ElectronApplication
  page: Page
  /** Errors the page reported; every test fails if any are left at the end. */
  pageErrors: string[]
}

/**
 * Starts the built app in test mode: a throwaway profile, the fake Google server and the fake EventKit
 * helper. Nothing reaches real calendars, tokens or the Keychain.
 */
export const test = base.extend<Fixtures>({
  // oxlint-disable-next-line no-empty-pattern -- Playwright fixtures take their dependencies by destructuring.
  google: async ({}, use) => {
    const google = await startFakeGoogle(EMAIL, defaultCalendars())
    await use(google)
    await google.close()
  },

  // oxlint-disable-next-line no-empty-pattern -- Playwright fixtures take their dependencies by destructuring.
  pageErrors: async ({}, use) => {
    const errors: string[] = []
    await use(errors)
    expect(
      errors.filter((error) => !KNOWN_LIBRARY_ERRORS.has(error)),
      'the page reported errors',
    ).toEqual([])
  },

  app: async ({ google }, use) => {
    const userData = await mkdtemp(path.join(os.tmpdir(), 'mycal-e2e-'))
    const macData = path.join(userData, 'mac-data.json')
    await writeFile(macData, JSON.stringify({ status: 'notDetermined', calendars: [], events: [], writes: [] }))

    const app = await electron.launch({
      args: [ROOT],
      cwd: ROOT,
      env: {
        ...process.env,
        MYCAL_E2E: '1',
        MYCAL_E2E_USER_DATA: userData,
        MYCAL_E2E_GOOGLE_URL: google.url,
        MYCAL_E2E_HELPER: path.join(ROOT, 'e2e', 'fake-helper.ts'),
        MYCAL_E2E_MAC_DATA: macData,
      },
    })
    await use(app)
    await app.close()
    await rm(userData, { recursive: true, force: true })
  },

  page: async ({ app, pageErrors }, use) => {
    // Some browser errors, like ResizeObserver loops, arrive only as `error` events, not as exceptions.
    await app.context().addInitScript(() => {
      const errors: string[] = []
      Object.assign(window, { e2eErrors: errors })
      window.addEventListener('error', (event) => {
        errors.push(event.message)
      })
      window.addEventListener('unhandledrejection', (event) => {
        errors.push(String(event.reason))
      })
    })
    const page = await app.firstWindow()
    // The first load may start before the script above is in place.
    await page.reload()
    page.on('pageerror', (error) => pageErrors.push(error.message))
    page.on('console', (message) => {
      if (message.type() === 'error') pageErrors.push(message.text())
    })
    await page.getByRole('columnheader').first().waitFor()
    await use(page)
    pageErrors.push(...(await page.evaluate(() => (window as unknown as { e2eErrors: string[] }).e2eErrors)))
  },
})

export { expect }

/** Signs in to the fake Google account through the real sign-in flow and waits for its calendars. */
export async function signIn(page: Page): Promise<void> {
  await page.locator('#add-account summary').click()
  await page.locator('[data-provider="google"]').click()
  await expect(page.locator('#account-list')).toContainText(EMAIL)
}

/** Drags down across empty time in the last day column, the way a user creates an event. */
export async function dragAcrossEmptyTime(page: Page): Promise<void> {
  const lane = page.getByRole('row', { name: 'Timed' }).getByRole('cell').last()
  const box = await lane.boundingBox()
  if (!box) throw new Error('The time grid has no day columns')
  const x = box.x + box.width / 2
  const y = box.y + box.height * 0.7
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x, y + 40, { steps: 5 })
  await page.mouse.up()
}

type MenuEntry = Exclude<ContextMenuItem, { separator: true }>

/** What test mode leaves in the main process instead of showing a menu; see src/main/context-menu.ts. */
interface PendingMenu {
  items: ContextMenuItem[]
  choose: (id: string | null) => void
}

/**
 * Waits for the right-click menu the app asked for and picks an item by its labels, such as
 * `['Change calendar', 'Team · e2e@example.com']`. In test mode the main process keeps the menu instead of
 * showing it. Returns the top-level labels, with separators as "—".
 */
export async function chooseFromMenu(app: ElectronApplication, labels: string[]): Promise<string[]> {
  await expect
    .poll(async () => app.evaluate(() => (globalThis as { e2eContextMenu?: unknown }).e2eContextMenu !== undefined))
    .toBe(true)
  const items = await app.evaluate(() => (globalThis as { e2eContextMenu?: PendingMenu }).e2eContextMenu?.items ?? [])
  let level: ContextMenuItem[] = items
  let picked: MenuEntry | undefined
  for (const label of labels) {
    picked = level.find((item): item is MenuEntry => !('separator' in item) && item.label === label)
    if (!picked) throw new Error(`No menu item "${label}"`)
    level = picked.submenu ?? []
  }
  const id = picked?.id ?? null
  await app.evaluate((_electron, chosen) => {
    ;(globalThis as { e2eContextMenu?: PendingMenu }).e2eContextMenu?.choose(chosen)
  }, id)
  return items.map((item) => ('separator' in item ? '—' : item.label))
}
