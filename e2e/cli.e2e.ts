import { spawnSync, type SpawnSyncReturns } from 'node:child_process'
import path from 'node:path'

import { calendarEvents, expect, nextChannel, signIn, test } from './app'
import { tauriCli } from './tauri-path'

test('the command uses its own socket and rejects links to the other app', async ({ app, page }) => {
  // Probe from a different process than the desktop, while the window is hidden.
  const native = { exports: {} }
  process.dlopen(native, path.resolve('resources/bin/channel.node'))
  const guard = native.exports as { check: (directory: string, next: boolean, probe: boolean) => string }
  expect(guard.check(app.profile, !nextChannel, true)).toContain('Quit MyCal Completely')
  expect(guard.check(app.profile, nextChannel, true)).toBe('')
  const name = nextChannel ? 'mycal-next' : 'mycal'
  const other = nextChannel ? 'mycal' : 'mycal-next'
  const env = {
    ...process.env,
    MYCAL_E2E: '1',
    MYCAL_SOCKET: path.join(app.profile, 'mycal.sock'),
    MYCAL_NEXT_SOCKET: path.join(app.profile, 'mycal-next.sock'),
  }
  const run = (...args: string[]): SpawnSyncReturns<string> =>
    spawnSync(nextChannel ? tauriCli : process.execPath, nextChannel ? args : ['out/cli/mycal.mjs', ...args], {
      env,
      encoding: 'utf8',
      timeout: 5000,
    })
  const read = (...args: string[]): string => {
    const result = run(...args)
    expect(result.stderr).toBe('')
    expect(result.status).toBe(0)
    return result.stdout
  }
  expect(read('--version')).toContain(name + ' ')
  expect(read('--help')).toContain(name + '://event')
  expect(read('skill', 'show')).toContain(name + ' events')
  await signIn(page)
  await expect(calendarEvents(page, 'Standup')).toBeVisible()
  expect(read('calendars', '--json')).toContain('"version": 2')
  expect(read('next', '--json')).toContain('"next":')
  const rows = JSON.parse(read('events', '--json')) as { events: { title: string; link: string }[] }
  const link = rows.events.find((event) => event.title === 'Standup')?.link
  if (link?.startsWith(name + '://event?') !== true) throw new Error('Missing local event link')
  const refused = run('open', link.replace(name + '://', other + '://'))
  expect(refused.status).toBe(1)
  expect(refused.stdout).toBe('')
  expect(refused.stderr).toContain(name + '://event')
  expect(read('open', link)).toBe('')
  await expect(page.getByRole('dialog')).toContainText('Standup')
})
