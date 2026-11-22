import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { beforeAll, describe, expect, it, vi } from 'vitest'

import { createEventKit, helperFields, normalizeMacEvent, run, type HelperEvent } from './eventkit'

describe('Mac event normalization', () => {
  beforeAll(() => {
    // All-day dates depend on the local time zone, like EventKit itself.
    process.env['TZ'] = 'Europe/Amsterdam'
  })

  const timed: HelperEvent = {
    id: 'e1@1795010400',
    calendarId: 'CAL-1',
    title: 'Haircut',
    start: '2026-11-18T13:00:00Z',
    end: '2026-11-18T13:45:00Z',
    allDay: false,
    busy: true,
    recurring: false,
    editable: true,
    location: '',
  }

  it('tags events with the Mac calendar as source', () => {
    expect(normalizeMacEvent(timed)).toEqual({
      id: 'e1@1795010400',
      sourceId: 'mac:CAL-1',
      title: 'Haircut',
      start: '2026-11-18T13:00:00.000Z',
      end: '2026-11-18T13:45:00.000Z',
      allDay: false,
      busy: true,
      recurring: false,
      editable: true,
      location: undefined,
      description: undefined,
      url: undefined,
    })
  })

  it('turns an all-day event ending at 23:59:59 into an exclusive end date', () => {
    // 2026-11-20 00:00 to 23:59:59 in Amsterdam, written in UTC.
    const event = normalizeMacEvent({
      ...timed,
      allDay: true,
      start: '2026-11-19T23:00:00Z',
      end: '2026-11-20T22:59:59Z',
    })
    expect(event).toMatchObject({ start: '2026-11-20', end: '2026-11-21', allDay: true })
  })

  it('turns an all-day event ending at the next midnight into the same exclusive end date', () => {
    const event = normalizeMacEvent({
      ...timed,
      allDay: true,
      start: '2026-11-19T23:00:00Z',
      end: '2026-11-20T23:00:00Z',
    })
    expect(event).toMatchObject({ start: '2026-11-20', end: '2026-11-21' })
  })

  it('names untitled events', () => {
    expect(normalizeMacEvent({ ...timed, title: '' }).title).toBe('(no title)')
  })
})

describe('helper fields', () => {
  const fields = {
    title: 'Haircut',
    start: '2026-11-18T13:00:00Z',
    end: '2026-11-18T13:45:00Z',
    allDay: false,
    busy: true,
    description: 'Short',
  }

  it('sends notes for new events', () => {
    expect(helperFields(fields).notes).toBe('Short')
  })

  it('leaves notes out when they did not change, so rich notes in Calendar survive', () => {
    expect(helperFields(fields, fields)).not.toHaveProperty('notes', expect.anything())
    expect(helperFields({ ...fields, description: 'Longer' }, fields).notes).toBe('Longer')
  })
})

describe('run', () => {
  it('does not crash when the helper exits before reading its input', async () => {
    // `true` ignores stdin and exits at once, so writing a large input hits a closed pipe (EPIPE).
    await expect(run('/usr/bin/true', [], 1000, 'x'.repeat(4 * 1024 * 1024))).resolves.toBe('')
  })
})

describe('asking for access', () => {
  it.runIf(process.platform === 'darwin')(
    'waits for the answer to the macOS question, however long it takes',
    async () => {
      const folder = mkdtempSync(path.join(os.tmpdir(), 'mycal-ask-'))
      const helper = path.join(folder, 'helper.sh')
      // A helper whose question takes longer to answer than MyCal waits for any other command.
      writeFileSync(
        helper,
        `#!/bin/sh
case "$1" in
  request-access|contacts-request) sleep 0.4; echo '{"status":"granted"}';;
  status) echo '{"status":"granted"}';;
  calendars) echo '[]';;
esac
`,
      )
      chmodSync(helper, 0o755)
      const kit = createEventKit(helper, undefined, 100)

      await expect(kit.requestAccess()).resolves.toEqual({ access: 'granted', calendars: [] })
      await expect(kit.contactsAccess(true)).resolves.toBe('granted')
      rmSync(folder, { recursive: true })
    },
  )

  it.runIf(process.platform === 'darwin')(
    'stops waiting for the place when macOS does not answer, as with MyCal off in Location Services',
    async () => {
      const folder = mkdtempSync(path.join(os.tmpdir(), 'mycal-place-'))
      const helper = path.join(folder, 'helper.sh')
      writeFileSync(
        helper,
        `#!/bin/sh
case "$1" in
  location-status) echo '{"status":"notDetermined"}';;
  location) sleep 30;;
esac
`,
      )
      chmodSync(helper, 0o755)
      const kit = createEventKit(helper, undefined, 100, 300)

      // Node ends the helper and names the command that failed.
      await expect(kit.place(true)).rejects.toThrow(/location/u)
      rmSync(folder, { recursive: true })
    },
  )
})

describe('watch', () => {
  // The helper only runs on macOS; elsewhere MyCal does not watch.
  it.runIf(process.platform === 'darwin')('starts the watcher again when it stops after running a while', async () => {
    const folder = mkdtempSync(path.join(os.tmpdir(), 'mycal-watch-'))
    const starts = path.join(folder, 'starts')
    const helper = path.join(folder, 'helper.sh')
    // A helper that reports one change, runs for a moment and dies.
    writeFileSync(helper, `#!/bin/sh\necho start >> "${starts}"\necho changed\nsleep 0.05\n`)
    chmodSync(helper, 0o755)
    const onChange = vi.fn<() => void>()

    createEventKit(helper, { minUptimeMs: 20, delayMs: 10 }).watch(onChange)
    await vi.waitFor(() => {
      expect(readFileSync(starts, 'utf8').trim().split('\n').length).toBeGreaterThanOrEqual(3)
    })
    // Without the helper the next start fails at once, which ends the restarts.
    rmSync(folder, { recursive: true })
  })
})
