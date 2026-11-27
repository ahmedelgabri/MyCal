import { execFile } from 'node:child_process'
import path from 'node:path'

import type { ElectronApplication } from '@playwright/test'

import { eventDetails, eventSoon, expect, signIn, test } from './app'

const COMMAND = path.join(import.meta.dirname, '..', 'out', 'cli', 'mycal.mjs')

/** The socket of this run's MyCal, in its own profile. */
const socketOf = async (app: ElectronApplication): Promise<string> =>
  path.join(await app.evaluate(({ app: electron }) => electron.getPath('userData')), 'mycal.sock')

/** Runs `mycal` as a shell would, against this run's MyCal; what it printed and its exit code. */
async function mycal(socket: string, ...args: string[]): Promise<{ stdout: string; stderr: string; code: number }> {
  const env: NodeJS.ProcessEnv = { ...process.env, MYCAL_SOCKET: socket }
  // This run's MyCal is started by the test, never by the command.
  delete env['MYCAL_APP']
  return new Promise((resolve) => {
    execFile(process.execPath, [COMMAND, ...args], { env }, (error, stdout, stderr) => {
      resolve({ stdout, stderr, code: error ? Number(error.code ?? 1) : 0 })
    })
  })
}

test('lists the events for scripts and people, names the next one, and opens an event', async ({
  app,
  page,
  google,
}) => {
  google.calendars[0]?.events.push(eventSoon('review', 'Review', 2, { location: 'Room 4' }))
  await signIn(page)
  const socket = await socketOf(app)

  await expect.poll(async () => (await mycal(socket, 'next')).stdout).toMatch(/^Review in [12] min\n$/u)
  const { stdout } = await mycal(socket, 'events', '--json')
  const { version, events } = JSON.parse(stdout) as { version: number; events: Record<string, unknown>[] }
  expect(version).toBe(1)
  const review = events.find((event) => event['title'] === 'Review')
  expect(review).toMatchObject({
    allDay: false,
    calendar: 'e2e@example.com',
    color: expect.stringMatching(/^#[0-9a-f]{6}$/iu),
    location: 'Room 4',
    link: expect.stringMatching(/^mycal:\/\/event\?/u),
    start: expect.stringMatching(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d[+-]\d\d:\d\d$/u),
  })
  // Printed for a script, the agenda has no colors.
  expect((await mycal(socket, 'agenda')).stdout).toMatch(/^\d\d:\d\d–\d\d:\d\d {2}Review {2}\(e2e@example\.com\)$/mu)

  await expect.poll(async () => (await mycal(socket, 'open', String(review?.['link']))).code).toBe(0)
  await expect(eventDetails(page).getByRole('heading', { name: 'Review' })).toBeVisible()
})

test('says what is wrong, with an exit code a script can read', async ({ app }) => {
  const socket = await socketOf(app)
  expect(await mycal(socket, 'agenda', 'someday')).toMatchObject({
    code: 1,
    stderr: expect.stringContaining('Not a day'),
  })
  expect(await mycal(socket, 'open', 'https://example.com')).toMatchObject({
    code: 1,
    stderr: expect.stringContaining('no link to an event'),
  })
  await app.close()
  expect(await mycal(socket, 'next')).toMatchObject({ code: 2, stderr: expect.stringContaining('not running') })
})
