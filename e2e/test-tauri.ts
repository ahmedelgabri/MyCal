import { execFile, execFileSync, spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createInterface } from 'node:readline'
import { promisify } from 'node:util'

import { startFakeGoogle } from './fake-google.ts'
import type { MacData } from './fake-helper.ts'
import { startFakeICloud } from './fake-icloud.ts'
import { tauriBinary, tauriCli } from './tauri-path.ts'

// A test bundle opened from Finder must not fall through to the real profile.
const standalone = spawnSync(tauriBinary, ['--cli', '--version'], {
  env: { ...process.env, MYCAL_E2E: '0' },
  encoding: 'utf8',
})
if (standalone.status !== 1 || !standalone.stderr.includes('isolated MyCal profile'))
  throw new Error('Unconfigured test bundle did not refuse startup')

const email = 'e2e@example.com'
const time = (hour: number): { dateTime: string } => ({
  dateTime: new Date(new Date().setHours(hour, 0, 0, 0)).toISOString(),
})
const google = await startFakeGoogle(email, [
  {
    id: email,
    summary: email,
    backgroundColor: '#4285f4',
    accessRole: 'owner',
    primary: true,
    events: [{ id: 'standup', summary: 'Standup', start: time(9), end: time(10) }],
  },
])
const cloud = await startFakeICloud()
const profile = await mkdtemp(path.join(os.tmpdir(), 'mycal-tauri-'))
const mac = path.join(profile, 'mac.json')
const env = {
  ...process.env,
  MYCAL_E2E: '1',
  MYCAL_E2E_USER_DATA: profile,
  MYCAL_E2E_HELPER: path.resolve('e2e/fake-helper.ts'),
  MYCAL_E2E_MAC_DATA: mac,
  MYCAL_E2E_GOOGLE_URL: google.url,
  MYCAL_E2E_ICLOUD_URL: cloud.url,
}
async function cli(...args: string[]): Promise<string> {
  // oxlint-disable-next-line typescript/strict-void-return -- Node exposes a custom Promise overload for execFile.
  const { stdout, stderr } = await promisify(execFile)(tauriCli, args, {
    env,
    timeout: 5000,
  })
  if (stderr !== '') throw new Error(stderr)
  return stdout
}

let standup = ''
async function reopen(): Promise<void> {
  const { events } = JSON.parse(await cli('events', '--json')) as { events: { title: string; link: string }[] }
  const event = events.find((item) => item.title === 'Standup')
  if (event?.link.startsWith('mycal-tauri://event?') !== true) throw new Error('CLI lost the calendar in background')
  standup = event.link
  await cli('open', standup)
}
async function collect(lines: AsyncIterable<string>): Promise<string[]> {
  const results: string[] = []
  for await (const line of lines) {
    results.push(line)
    if (line === 'MYCAL_TEST background') await reopen()
  }
  return results
}

async function run(...args: string[]): Promise<void> {
  const app = spawn(tauriBinary, args, { env, timeout: 45_000 })
  const done = once(app, 'close')
  let errors = ''
  app.stderr.setEncoding('utf8').on('data', (data: string) => {
    errors += data
  })
  try {
    const results = await collect(createInterface({ input: app.stdout }))
    await done
    if (app.exitCode !== 0 || errors !== '' || results.join() !== 'MYCAL_TEST background,MYCAL_TEST ok')
      throw new Error(`Exit: ${app.exitCode ?? app.signalCode} ${errors} ${results.join('; ')}`)
  } finally {
    if (app.exitCode === null && app.signalCode === null) app.kill()
    await done
  }
}

/** Deliver real Apple Events, not argv. Don't register a handler for anyone's links or calendar files. */
async function coldOpens(): Promise<void> {
  const bundle = path.join(profile, 'Launch.app')
  const plist = path.join(bundle, 'Contents', 'Info.plist')
  execFileSync('/bin/cp', ['-R', path.resolve(tauriBinary, '../../..'), bundle])
  execFileSync('plutil', ['-replace', 'CFBundleIdentifier', '-string', `test.mycal.launch.${process.pid}`, plist])
  execFileSync('plutil', ['-remove', 'CFBundleURLTypes', plist])
  execFileSync('plutil', ['-remove', 'CFBundleDocumentTypes', plist])
  execFileSync('codesign', ['--force', '-s', '-', bundle])
  const file = path.join(profile, 'arrival.ics')
  await writeFile(
    file,
    'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:arrival\r\nSUMMARY:Arrival\r\nDTSTART:20270101T120000Z\r\nDTEND:20270101T130000Z\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n',
  )
  const variables = Object.entries(env)
    .filter(([name]) => name.startsWith('MYCAL_E2E') || name === 'PATH' || name === 'TMPDIR')
    .flatMap(([name, value]) => ['--env', `${name}=${value}`])
  const launch = async (target: string, expected: string): Promise<void> => {
    const output = path.join(profile, 'launch.log')
    await writeFile(output, '')
    // oxlint-disable-next-line typescript/strict-void-return -- Node exposes a custom Promise overload for execFile.
    await promisify(execFile)(
      '/usr/bin/open',
      ['-n', '-W', '-g', '-j', '-a', bundle, ...variables, '--stdout', output, target],
      { timeout: 30_000 },
    )
    const actual = await readFile(output, 'utf8')
    if (actual.trim() !== `MYCAL_TEST ${expected}`) throw new Error(`Cold open expected ${expected}, got ${actual}`)
  }
  await launch(standup, 'ok')
  await launch('mycal-tauri://event', 'invalid')
  await launch(file, 'import')
}

try {
  await writeFile(
    mac,
    JSON.stringify({
      status: 'granted',
      calendars: [{ id: 'home', title: 'Home', source: 'iCloud', color: '#ff2d55', writable: true }],
      events: [],
      writes: [],
    }),
  )
  await writeFile(path.join(profile, 'window-import.json'), JSON.stringify({ 'transfer-check': 'present' }))
  await run()
  await run('--background')
  await coldOpens()
  const saved = JSON.parse(await readFile(mac, 'utf8')) as MacData
  if (saved.events.length > 0 || saved.writes.map((write) => write.command).join() !== 'create,update,delete')
    throw new Error('EventKit writes')
  process.stdout.write(
    'WKWebView: grid, Google, iCloud, EventKit writes, import, shortcuts, settings, views, resize, CLI, reopen, cold link and .ics, background restart and shutdown passed.\n',
  )
} finally {
  await Promise.all([cloud.close(), google.close(), rm(profile, { recursive: true, force: true })])
}
