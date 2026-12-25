// Cold starts of the built app in test mode, with a signed-in profile that holds 3,000 events.
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { _electron as electron, type ElectronApplication } from '@playwright/test'

import { EVENT, signIn, test } from '../../e2e/app'

const ROOT = path.join(import.meta.dirname, '..', '..')
const day = 24 * 3600_000

async function launch(env: Record<string, string>): Promise<ElectronApplication> {
  // oxlint-disable-next-line node/no-process-env -- the app needs the test's own environment, as in e2e/app.ts.
  return electron.launch({ args: [ROOT], cwd: ROOT, env: { ...process.env, ...env } as Record<string, string> })
}

test('measure cold starts', async ({ google }) => {
  test.setTimeout(600_000)
  const base = new Date()
  base.setHours(8, 0, 0, 0)
  google.calendars[0]?.events.push(
    ...Array.from({ length: 3000 }, (_, i) => {
      const start = base.getTime() + (Math.floor(i / 25) - 60) * day + (i % 25) * 20 * 60_000
      return {
        id: `e${i}`,
        summary: `Event ${i}`,
        start: { dateTime: new Date(start).toISOString() },
        end: { dateTime: new Date(start + 45 * 60_000).toISOString() },
      }
    }),
  )
  const userData = await mkdtemp(path.join(os.tmpdir(), 'mycal-measure-'))
  const macDir = await mkdtemp(path.join(os.tmpdir(), 'mycal-measure-mac-'))
  const macFile = path.join(macDir, 'mac-data.json')
  await writeFile(macFile, JSON.stringify({ status: 'notDetermined', calendars: [], events: [], writes: [] }))
  const env = {
    MYCAL_E2E: '1',
    MYCAL_E2E_USER_DATA: userData,
    MYCAL_E2E_GOOGLE_URL: google.url,
    MYCAL_E2E_HELPER: path.join(ROOT, 'e2e', 'fake-helper.ts'),
    MYCAL_E2E_MAC_DATA: macFile,
    MYCAL_E2E_GOOGLE_CLIENT: 'built-in',
  }
  // Set-up: skip the welcome, sign in, let the store fill.
  const setup = await launch(env)
  const first = await setup.firstWindow()
  await first.evaluate(() => localStorage.setItem('welcome-seen', 'yes'))
  await first.reload()
  await signIn(first)
  await first.locator(EVENT).first().waitFor({ timeout: 60_000 })
  await first.waitForTimeout(3000)
  const reference = process.env.MYCAL_ELECTRON_REFERENCE
  const storage = reference ? await first.evaluate(() => ({ ...localStorage })) : undefined
  await setup.close()
  if (reference && storage) {
    try {
      const { compare } = await import('./compare')
      const standup = google.calendars[0]?.events.find((event) => event.id === 'standup')
      if (!standup) throw new Error('Expected the Standup fixture')
      await compare(reference, env, storage, standup)
    } finally {
      await rm(userData, { recursive: true, force: true })
      await rm(macDir, { recursive: true, force: true })
    }
    return
  }

  /** One cold start: time to the window and to the first event, then memory once it has settled. */
  const coldStart = async (): Promise<Record<string, number>> => {
    const t0 = Date.now()
    const app = await launch(env)
    const page = await app.firstWindow()
    const window = Date.now() - t0
    await page.locator(EVENT).first().waitFor({ timeout: 60_000 })
    const firstEvent = Date.now() - t0
    await page.waitForTimeout(3000)
    const metrics = await app.evaluate(({ app: electronApp }) => electronApp.getAppMetrics())
    const memoryMB = Math.round(metrics.reduce((sum, m) => sum + m.memory.workingSetSize, 0) / 1024)
    const events = await page.locator(EVENT).count()
    await app.close()
    return { window, firstEvent, memoryMB, events }
  }
  // One start after another: starts at once would measure each other.
  const starts = async (left: number): Promise<Record<string, number>[]> =>
    left === 0 ? [] : [await coldStart(), ...(await starts(left - 1))]
  console.log(`MEASURE ${JSON.stringify(await starts(5))}`)
  await rm(userData, { recursive: true, force: true })
  await rm(macDir, { recursive: true, force: true })
})
