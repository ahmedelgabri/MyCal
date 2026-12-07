import { renameSync, writeFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import {
  _electron as electron,
  test as base,
  expect,
  type ElectronApplication,
  type Locator,
  type Page,
} from '@playwright/test'

import type { EventKey } from '../src/shared/types'
import { startFakeGoogle, type FakeCalendar, type FakeEvent, type FakeGoogle } from './fake-google'
import type { MacData } from './fake-helper'

const ROOT = path.resolve(import.meta.dirname, '..')

/** Today at a local time, as an ISO instant, so fixtures land in the week the app opens on. */
export function today(hours: number, minutes = 0): string {
  const d = new Date()
  d.setHours(hours, minutes, 0, 0)
  return d.toISOString()
}

/** The date so many days from today, as Google writes an all-day date. */
export function day(fromToday: number): string {
  const d = new Date()
  d.setHours(12, 0, 0, 0)
  d.setDate(d.getDate() + fromToday)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export const EMAIL = 'e2e@example.com'

/** A Google event today, from one hour to another. */
export const timedEvent = (id: string, summary: string, from: number, to: number): FakeEvent => ({
  id,
  summary,
  start: { dateTime: today(from) },
  end: { dateTime: today(to) },
})

/**
 * Half an hour that starts `minutes` from now: sooner than the events every test has, so it is the next
 * one. A test it would put into tomorrow is skipped.
 */
export function eventSoon(id: string, summary: string, minutes: number, more: Partial<FakeEvent> = {}): FakeEvent {
  const start = Date.now() + minutes * 60_000
  test.skip(new Date(start).getDate() !== new Date().getDate(), 'The event would start tomorrow')
  return {
    id,
    summary,
    start: { dateTime: new Date(start).toISOString() },
    end: { dateTime: new Date(start + 30 * 60_000).toISOString() },
    ...more,
  }
}

export const HOME: MacData['calendars'][number] = {
  id: 'home',
  title: 'Home',
  source: 'iCloud',
  color: '#ff2d55',
  writable: true,
}
export const FAMILY: MacData['calendars'][number] = {
  id: 'family',
  title: 'Family',
  source: 'iCloud',
  color: '#34c759',
  writable: true,
}

/** macOS Calendar with access given, and one empty calendar in it: Home. */
export const MAC_HOME: MacData = { status: 'granted', calendars: [HOME], events: [], writes: [] }

/**
 * An event on Home today, from one hour to another, as the EventKit helper gives it.
 *
 * @deprecated Calendars on this Mac go away on 1 January 2027 (#233). Remove this with them.
 */
export const macEvent = (id: string, title: string, from: number, to: number): MacData['events'][number] => ({
  id,
  calendarId: 'home',
  title,
  start: today(from),
  end: today(to),
  allDay: false,
  busy: true,
  recurring: false,
  editable: true,
})

/**
 * FullCalendar 7.1.5's time grid applies new sizes inside its own ResizeObserver callback, so Chromium reports
 * this on some page loads. It is harmless: the browser delivers the rest of the notifications on the next frame.
 * A bare time grid outside MyCal's layout, with no options, shows it too. Every other page error fails a test.
 */
const KNOWN_LIBRARY_ERRORS = new Set(['ResizeObserver loop completed with undelivered notifications.'])

function defaultCalendars(): FakeCalendar[] {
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
  icloudUrl: string | undefined
  /** False starts MyCal as a downloaded build: without a Google client ID and secret. */
  hasGoogleClient: boolean
  /** What macOS Calendar holds at the start. By default MyCal has no access to it. */
  macCalendar: MacData
  /** The release version MyCal claims to be. Without it MyCal is a build from source, which is never out of date. */
  appVersion: string | undefined
  /** True starts MyCal as a new user sees it: with the welcome. By default the welcome was seen before. */
  welcome: boolean
  /** True shows the notice about calendars on this Mac going away. By default it was seen today. */
  macNotice: boolean
  /** The file the fake helper reads; writing it is a change in macOS Calendar. */
  macFile: string
  /** `blocks.json` as an older MyCal left it: which event each block was made from. */
  blockLinks: { source: EventKey; target: EventKey; mode: 'busy' | 'details' }[]
  launchApp: () => Promise<ElectronApplication>
  app: ElectronApplication
  page: Page
  /** Errors the page reported; every test fails if any are left at the end. */
  pageErrors: string[]
}

/**
 * Writes the fake macOS data in one step, a new file renamed over the old one: the fake helper that reads
 * it meanwhile would otherwise get half of it.
 */
export function writeMacData(file: string, data: MacData): void {
  const next = `${file}.next`
  writeFileSync(next, JSON.stringify(data))
  renameSync(next, file)
}

/**
 * The tests' own handle on the main process, as `window.e2eCalendar`: the app's requests are Effects,
 * which a test page cannot run. Each request answers its value, or throws with the main process's message.
 */
export function installE2eCalendar(): void {
  Object.assign(window, {
    e2eCalendar: new Proxy(
      {},
      {
        get:
          (_target, name: string) =>
          async (...args: unknown[]): Promise<unknown> => {
            const send = (window.calendarBridge as unknown as Record<string, (...sent: unknown[]) => Promise<unknown>>)[
              name
            ]
            const answer = (await send?.(...args)) as {
              ok: boolean
              value?: unknown
              error?: { fields: { message?: string } }
            }
            if (answer.ok) return answer.value
            throw new Error(answer.error?.fields.message ?? 'The request failed')
          },
      },
    ),
  })
}

/**
 * Starts the built app in test mode: a throwaway profile, the fake Google server and the fake EventKit
 * helper. Nothing reaches real calendars, tokens or the Keychain.
 */
export const test = base.extend<Fixtures>({
  google: async ({}, use) => {
    const google = await startFakeGoogle(EMAIL, defaultCalendars())
    await use(google)
    await google.close()
  },

  pageErrors: async ({}, use) => {
    const errors: string[] = []
    await use(errors)
    expect(
      errors.filter((error) => !KNOWN_LIBRARY_ERRORS.has(error)),
      'the page reported errors',
    ).toEqual([])
  },

  hasGoogleClient: [true, { option: true }],
  welcome: [false, { option: true }],
  macNotice: [false, { option: true }],
  appVersion: [undefined, { option: true }],
  icloudUrl: [undefined, { option: true }],
  macCalendar: [{ status: 'notDetermined', calendars: [], events: [], writes: [] }, { option: true }],
  blockLinks: [[], { option: true }],

  macFile: async ({ macCalendar }, use) => {
    const folder = await mkdtemp(path.join(os.tmpdir(), 'mycal-e2e-mac-'))
    const file = path.join(folder, 'mac-data.json')
    writeMacData(file, macCalendar)
    await use(file)
    await rm(folder, { recursive: true, force: true })
  },

  launchApp: async ({ google, hasGoogleClient, macFile, appVersion, icloudUrl, blockLinks }, use) => {
    const userData = await mkdtemp(path.join(os.tmpdir(), 'mycal-e2e-'))
    if (blockLinks.length > 0) writeFileSync(path.join(userData, 'blocks.json'), JSON.stringify(blockLinks))
    await use(async () =>
      electron.launch({
        args: [ROOT],
        cwd: ROOT,
        env: {
          ...process.env,
          MYCAL_E2E: '1',
          MYCAL_E2E_USER_DATA: userData,
          MYCAL_E2E_GOOGLE_URL: google.url,
          ...(icloudUrl === undefined ? {} : { MYCAL_E2E_ICLOUD_URL: icloudUrl }),
          MYCAL_E2E_HELPER: path.join(ROOT, 'e2e', 'fake-helper.ts'),
          MYCAL_E2E_MAC_DATA: macFile,
          MYCAL_E2E_GOOGLE_CLIENT: hasGoogleClient ? 'built-in' : 'none',
          ...(appVersion === undefined ? {} : { MYCAL_E2E_VERSION: appVersion }),
        },
      }),
    )
    await rm(userData, { recursive: true, force: true })
  },

  app: async ({ launchApp }, use, testInfo) => {
    const app = await launchApp()
    // Playwright's `trace` option covers the browsers it starts, not Electron. A failure that happens only
    // in CI can then be seen step by step: CI keeps test-results/ when a test fails.
    await app.context().tracing.start({ screenshots: true, snapshots: true })
    let quit = false
    app.process().once('exit', () => {
      quit = true
    })
    await use(app)
    const failed = testInfo.status !== testInfo.expectedStatus
    // A test that quits MyCal leaves no window to trace.
    if (!quit) {
      await app.context().tracing.stop(failed ? { path: testInfo.outputPath('trace.zip') } : {})
    }
    await app.close()
  },

  page: async ({ app, pageErrors, welcome, macNotice }, use) => {
    await app.context().addInitScript(installE2eCalendar)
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
    // At both loads of the start below, not after: a test that reloads the page is at MyCal's next start.
    // Set at the first load only, it was undone when MyCal marked the welcome as seen before the reload.
    await app.context().addInitScript(
      ({ seen, noticed }) => {
        if (sessionStorage.getItem('e2e-started') !== null) return
        if (seen) localStorage.setItem('welcome-seen', 'yes')
        else localStorage.removeItem('welcome-seen')
        if (noticed) localStorage.setItem('mac-notice-shown', new Date().toLocaleDateString('sv'))
        else localStorage.removeItem('mac-notice-shown')
      },
      { seen: !welcome, noticed: !macNotice },
    )
    const page = await app.firstWindow()
    // The same on every machine: things animate, whatever this Mac's "Reduce motion" says.
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    // The first load may start before the script above is in place.
    await page.reload()
    await page.evaluate(() => {
      sessionStorage.setItem('e2e-started', 'yes')
    })
    page.on('pageerror', (error) => pageErrors.push(error.message))
    page.on('console', (message) => {
      if (message.type() === 'error') pageErrors.push(message.text())
    })
    // Not by role: a dialog open at the start hides the calendar from role queries.
    await page.locator(DAY_NUMBER).first().waitFor()
    // FullCalendar draws the days first and gives them their widths a moment later. Until then every day
    // drawn counts as in view and positions are a little off, so a test that measures at once reads wrong.
    await expect.poll(async () => (await shownDays(page)).length).toBe(DAYS_AT_START)
    await use(page)
    // A test that quits MyCal has no page left to ask.
    if (page.isClosed()) return
    pageErrors.push(...(await page.evaluate(() => (window as unknown as { e2eErrors: string[] }).e2eErrors)))
  },
})

export { expect }

/** Signs in to the fake Google account through the real sign-in flow and waits for its calendars. */
export async function signIn(page: Page): Promise<void> {
  await page.locator('#add-account').click()
  const flow = accountFlow(page)
  await flow.getByRole('button', { name: /^Google, signed in from MyCal/u }).click()
  // The account's calendars, all to be shown.
  await flow.getByRole('button', { name: /^Show \d+ calendars?$/u }).click()
  // Gone for good, not only on its way out: a dialog that still leaves takes the clicks meant for the calendar.
  await expect(page.locator('[data-dialog]')).toHaveCount(0)
  await expect(page.locator('#account-list')).toContainText(EMAIL)
}

/** The steps that add calendars, opened from "Add an account" in the sidebar. */
export const accountFlow = (page: Page): Locator => page.getByRole('dialog', { name: 'Add an account' })

/** Adds a calendar from a link through the account flow, as far as the flow lets it. */
export async function addLink(page: Page, link: string): Promise<Locator> {
  await page.locator('#add-account').click()
  const flow = accountFlow(page)
  await flow.getByRole('button', { name: /^A calendar from a link/u }).click()
  await flow.getByLabel('Link to the calendar').fill(link)
  await flow.getByRole('button', { name: 'Check the link' }).click()
  return flow
}

export async function pick(scope: Locator, label: string, option: string): Promise<void> {
  await scope.getByLabel(label).click()
  await scope.page().getByRole('option', { name: option, exact: true }).click()
}

/** A delete reaches the account only when the time for "Undo" is over: a look for it must wait that long. */
export const AFTER_UNDO = { timeout: 10_000 }

/** Picks one of a few choices that are all in view. */
export async function choose(scope: Locator, label: string, option: string): Promise<void> {
  await scope.getByRole('radiogroup', { name: label }).getByRole('radio', { name: option, exact: true }).click()
}

/**
 * The text of each match that is in view sideways in the calendar. The day and week views draw more days
 * than fit, for panning, so a plain locator also finds the days off to both sides.
 */
export async function inView(page: Page, selector: string): Promise<string[]> {
  return page.evaluate((sel) => {
    // The pannable grid when there is one: day headers also slide out of view behind the hour labels.
    const area = (
      document.querySelector('[data-pan-x][data-pan-y]') ?? document.querySelector('#calendar')
    )?.getBoundingClientRect()
    if (!area) return []
    return [...document.querySelectorAll(sel)]
      .filter((el) => {
        const box = el.getBoundingClientRect()
        const middle = box.left + box.width / 2
        return middle > area.left && middle < area.right
      })
      .map((el) => el.textContent)
  }, selector)
}

/** The week view MyCal starts in shows this many days. */
const DAYS_AT_START = 7

/** The number of a day at the head of its column. */
export const DAY_NUMBER = '[data-day-number]'

export const shownDays = async (page: Page): Promise<string[]> => inView(page, DAY_NUMBER)

/** Waits for a step's slide to end: read in the middle, the days are where the slide has them, not where they end. */
export async function slideEnded(page: Page): Promise<void> {
  await page.evaluate(async () => Promise.all(document.getAnimations().map(async (animation) => animation.finished)))
}

/** An event in the calendar: a button that the calendar describes to screen readers as an "event". */
export const EVENT = '[aria-roledescription="event"]'

/** Where the user works on a day, drawn in the all-day row. The calendar describes it as such. */
export const WORKING_LOCATION = '[aria-roledescription="working location"]'

/** The sidebar: the one complementary landmark of the window. */
export const sidebar = (page: Page): Locator => page.getByRole('complementary')

/** The popover with the details of the event that was clicked. */
export const eventDetails = (page: Page): Locator => page.getByRole('dialog')

/** The events drawn, or those with `title` in their text. More days are drawn than are in view. */
export const calendarEvents = (page: Page, title?: string | RegExp): Locator =>
  page.locator(EVENT, title === undefined ? undefined : { hasText: title })

/** The last day column in view, where tests click on empty time. */
export async function lastLane(page: Page): Promise<Locator> {
  const lanes = page.getByRole('row', { name: 'Timed' }).getByRole('cell')
  const inViewNow = await lanes.evaluateAll((cells) => {
    const area = document.querySelector('[data-pan-x][data-pan-y]')?.getBoundingClientRect()
    return cells.map((cell) => {
      const box = cell.getBoundingClientRect()
      const middle = box.left + box.width / 2
      return area !== undefined && middle > area.left && middle < area.right
    })
  })
  return lanes.nth(inViewNow.lastIndexOf(true))
}

type Box = NonNullable<Awaited<ReturnType<Locator['boundingBox']>>>

/** Where an element is on screen; an error when it is not there. */
export async function boxOf(element: Locator): Promise<Box> {
  const box = await element.boundingBox()
  if (!box) throw new Error(`Not on screen: ${String(element)}`)
  return box
}

/** The grid that pans both ways in the day and week views. */
export const GRID = '[data-pan-x][data-pan-y]'

/** The all-day row of the day and week views, which pans sideways with the grid. */
export const ALL_DAY_ROW = '[data-pan-x] .nt-day-row'

/** Moves the trackpad over the middle of the grid, or of what else is given, in `steps` equal moves. */
export async function pan(page: Page, x: number, y: number, steps = 1, over = page.locator(GRID)): Promise<void> {
  const box = await boxOf(over)
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.wheel(x, y)
  await page.waitForTimeout(20)
  if (steps > 1) await pan(page, x, y, steps - 1, over)
}

/** Presses the mouse at a point, moves it down by `by` pixels and lets go. */
export async function dragDown(page: Page, from: { x: number; y: number }, by: number): Promise<void> {
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(from.x, from.y + by, { steps: 6 })
  await page.mouse.up()
}

export async function dragAcrossEmptyTime(page: Page): Promise<void> {
  const box = await boxOf(await lastLane(page))
  await dragDown(page, { x: box.x + box.width / 2, y: box.y + box.height * 0.7 }, 40)
}

/** How many pixels an hour is tall in the time grid. */
export async function hourHeight(page: Page): Promise<number> {
  const eight = await boxOf(page.locator('.nt-slot-label', { hasText: '08:00' }))
  const nine = await boxOf(page.locator('.nt-slot-label', { hasText: '09:00' }))
  return nine.y - eight.y
}

/** Opens the form for a new event, on empty time in the last day in view. */
export async function openNewEvent(page: Page): Promise<Locator> {
  await (await lastLane(page)).dblclick({ position: { x: 20, y: 300 } })
  return page.getByRole('dialog', { name: 'New event' })
}

/** Creates an event from the form, on empty time in the last day in view. */
export async function createEvent(page: Page, title: string): Promise<void> {
  const form = await openNewEvent(page)
  await form.getByPlaceholder('Add title').fill(title)
  await form.getByRole('button', { name: 'Save' }).click()
  await expect(form).toBeHidden()
}

/** Opens the form of an event in the calendar, from its details. */
export async function openEditEvent(page: Page, title: string): Promise<Locator> {
  await calendarEvents(page, title).click()
  await page.getByRole('button', { name: 'Edit' }).click()
  return page.getByRole('dialog', { name: 'Edit event' })
}

/** Deletes an event in the calendar from its details, past the question whether to. */
export async function deleteEvent(page: Page, title: string): Promise<void> {
  await calendarEvents(page, title).click()
  await page.getByRole('button', { name: 'Delete' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click()
  await expect(calendarEvents(page, title)).toHaveCount(0)
}

/**
 * Picks an item from the open menu by its labels, such as `['Change calendar', 'Team · e2e@example.com']`,
 * clicking through submenus the way a user does. Returns the first menu's labels, with separators as "—".
 */
export async function chooseFromMenu(page: Page, labels: string[]): Promise<string[]> {
  const first = page.getByRole('menu').first()
  await first.waitFor()
  const shown = await first
    .locator(':scope > *')
    .evaluateAll((els) => els.map((el) => (el.getAttribute('role') === 'separator' ? '—' : (el.textContent ?? ''))))
  // One level at a time: each submenu only exists once its parent item is clicked.
  for (const [depth, label] of labels.entries()) {
    // oxlint-disable-next-line no-await-in-loop -- see above.
    await page.getByRole('menu').nth(depth).getByRole('menuitem', { name: label, exact: true }).click()
  }
  return shown
}

export async function clickMenuItem(app: ElectronApplication, itemId: string): Promise<void> {
  await app.evaluate(({ Menu }, id) => {
    Menu.getApplicationMenu()?.getMenuItemById(id)?.click()
  }, itemId)
}

export interface ShownNotification {
  title: string
  body: string
  action?: string
}

/** What MyCal's recording stand-in for the Mac keeps in the main process, see src/main/desktop.ts. */
interface DesktopRecord {
  notifications: (ShownNotification & { onClick: () => void; onAction: () => void })[]
  clipboard: string | null
  opened: string[]
  menuBar: { title: string; days: { heading?: string; items: { label: string }[] }[] }
  pickInMenuBar: (id: string) => void
}

/** Closes every window, as the user does before MyCal goes on in the menu bar. */
export async function closeAllWindows(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ BrowserWindow }) => {
    for (const win of BrowserWindow.getAllWindows()) win.close()
  })
  await expect.poll(() => app.windows().length).toBe(0)
}

/**
 * What this run would have done to the Mac outside MyCal's window: the notifications it would have
 * shown, what it would have copied, the links it would have opened, and what the menu bar icon would
 * show. None of it happened.
 */
export async function desktop(app: ElectronApplication): Promise<{
  notifications: ShownNotification[]
  clipboard: string
  opened: string[]
  /** The menu's lines: a day's heading as `# Today`, an event by its label. */
  menuBar: { title: string; items: string[] }
}> {
  return app.evaluate(() => {
    const { notifications, clipboard, opened, menuBar } = (globalThis as unknown as { mycalE2E: DesktopRecord })
      .mycalE2E
    return {
      menuBar: {
        title: menuBar.title,
        items: menuBar.days.flatMap((listed) => [
          ...(listed.heading === undefined ? [] : [`# ${listed.heading}`]),
          ...listed.items.map((item) => item.label),
        ]),
      },
      notifications: notifications.map(({ title, body, action }) => ({
        title,
        body,
        ...(action === undefined ? {} : { action }),
      })),
      clipboard: clipboard ?? '',
      opened,
    }
  })
}

/** Picks the event with this ID in the menu bar icon's menu. */
export async function pickInMenuBar(app: ElectronApplication, id: string): Promise<void> {
  await app.evaluate((_electron, eventId) => {
    ;(globalThis as unknown as { mycalE2E: DesktopRecord }).mycalE2E.pickInMenuBar(eventId)
  }, id)
}

export async function clickNotification(
  app: ElectronApplication,
  index: number,
  part: 'body' | 'button',
): Promise<void> {
  await app.evaluate(
    (_electron, [at, which]) => {
      const notice = (globalThis as unknown as { mycalE2E: DesktopRecord }).mycalE2E.notifications[at]
      if (which === 'button') notice?.onAction()
      else notice?.onClick()
    },
    [index, part] as const,
  )
}

/** The number of dots under each day that has any in the year view, by day as `YYYY-MM-DD`. */
export async function yearDots(page: Page): Promise<Record<string, number>> {
  return page.evaluate(() => {
    const days: Record<string, number> = {}
    for (const cell of document.querySelectorAll<HTMLElement>('[data-year-scroll] [role="cell"][data-date]')) {
      const top = cell.querySelector('.nt-day-top')
      const dots = top ? (getComputedStyle(top, '::after').backgroundImage.match(/radial-gradient/gu) ?? []) : []
      if (dots.length > 0) days[cell.dataset['date'] ?? ''] = dots.length
    }
    return days
  })
}

export const calendarRow = (page: Page, title: string): Locator =>
  page.locator('#account-list [data-source-id]', { hasText: title })

/** The Settings dialog, at one of its sections. It must be open. */
export async function settingsAt(page: Page, section: string): Promise<Locator> {
  const dialog = page.getByRole('dialog', { name: 'Settings' })
  await dialog.getByRole('tab', { name: section }).click()
  return dialog
}

/** Turns on guest suggestions from the account's Google contacts. Settings stay open at Events. */
export async function suggestFromGoogleContacts(app: ElectronApplication, page: Page): Promise<Locator> {
  await clickMenuItem(app, 'settings')
  const settings = await settingsAt(page, 'Events')
  await settings.getByRole('switch', { name: 'Suggest guests from Google contacts' }).click()
  await page
    .getByRole('dialog', { name: 'Suggest guests from Google contacts' })
    .getByRole('button', { name: 'Continue' })
    .click()
  return settings
}
