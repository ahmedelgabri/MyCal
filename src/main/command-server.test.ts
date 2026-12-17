import fs from 'node:fs/promises'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'

import { beforeAll, describe, expect, it } from '@effect/vitest'
import { Effect } from 'effect'
import { TestClock } from 'effect/testing'

import { eventTable, updateHint } from '../cli/format'
import type { CommandCalendar } from '../shared/commands'
import type { CalendarEvent } from '../shared/types'
import { commandEvent, serveCommands, sourceIdsOf } from './command-server'

beforeAll(() => {
  process.env['TZ'] = 'Europe/Amsterdam'
})

const event: CalendarEvent = {
  id: 'standup',
  sourceId: 'google:me@example.com/work',
  title: 'Standup',
  start: '2026-11-18T09:00:00.000Z',
  end: '2026-11-18T09:30:00.000Z',
  allDay: false,
  busy: true,
  recurring: false,
  editable: true,
  videoUrl: 'https://meet.google.com/abc-defg-hij',
}
const work: CommandCalendar = { sourceId: event.sourceId, title: 'Work', account: 'me@example.com', color: '#3b78e7' }

describe('commandEvent', () => {
  it('names and colors an event as the sidebar does, with times a script can read and a link to it', () => {
    expect(commandEvent(event, new Map([[work.sourceId, work]]))).toEqual({
      title: 'Standup',
      // One hour ahead of UTC in Amsterdam in November.
      start: '2026-11-18T10:00:00+01:00',
      end: '2026-11-18T10:30:00+01:00',
      allDay: false,
      calendar: 'Work',
      color: '#3b78e7',
      calendarColor: '#3b78e7',
      meeting: 'https://meet.google.com/abc-defg-hij',
      link: 'mycal://event?source=google%3Ame%40example.com%2Fwork&id=standup&start=2026-11-18T09%3A00%3A00.000Z',
      // The short ID, the same in each release, so scripts can keep it.
      calendarId: '95764d6f61',
      id: 'standup',
    })
  })
})

describe('sourceIdsOf', () => {
  const home = 'google:me@example.com/home'
  const known = [event.sourceId, home]

  it('finds calendars by short ID, and by source ID for scripts written before short IDs', () => {
    expect(sourceIdsOf(['95764d6f61', home], known)).toEqual(new Set([event.sourceId, home]))
  })

  it('names an ID no calendar has', () => {
    expect(sourceIdsOf(['95764d6f61', 'nope'], known)).toBe(
      'No calendar has the ID nope. `mycal calendars` lists them.',
    )
  })
})

describe('serveCommands', () => {
  it.effect('survives a client disconnecting mid-request and rejects oversized requests', () =>
    Effect.scoped(
      Effect.gen(function* () {
        const dir = yield* Effect.acquireRelease(
          Effect.tryPromise(async () => fs.mkdtemp(path.join(os.tmpdir(), 'mycal-cmd-'))),
          (created) => Effect.ignore(Effect.tryPromise(async () => fs.rm(created, { recursive: true, force: true }))),
        )
        const socketPath = path.join(dir, 'mycal.sock')
        yield* serveCommands({
          socket: socketPath,
          updateVersion: () => '0.4.1',
          calendarsFile: path.join(dir, 'calendars.json'),
          heldEvents: () => Effect.succeed([]),
          menuBar: () => Effect.succeed({ title: '', days: [] }),
          refresh: Effect.sleep('50 millis'),
          open: () => {
            // unused in test
          },
        })
        // Connect, ask for a refresh, and immediately destroy the socket.
        yield* Effect.callback<void>((resume) => {
          const client = net.createConnection(socketPath, () => {
            client.write(`${JSON.stringify({ _tag: 'next', refresh: true })}\n`)
            client.destroy()
            resume(Effect.void)
          })
        })
        // Send an oversized line without a newline; the server answers with an error instead of accumulating forever.
        const reply = yield* Effect.callback<string, Error>((resume) => {
          let data = ''
          const client = net.createConnection(socketPath, () => {
            client.write('x'.repeat(70_000))
          })
          client.setEncoding('utf8')
          client.on('data', (chunk: string) => {
            data += chunk
          })
          client.once('end', () => {
            resume(Effect.succeed(data))
          })
          client.once('error', (error) => {
            resume(Effect.fail(error))
          })
          return Effect.sync(() => {
            client.destroy()
          })
        })
        expect(reply).toContain('The request is too long.')
        // A client that connects and never finishes a line is dropped once the request timeout elapses.
        let idleClosed = false
        const idle = net.createConnection(socketPath)
        idle.resume()
        idle.once('close', () => {
          idleClosed = true
        })
        yield* Effect.callback<void>((resume) => {
          setImmediate(() => {
            resume(Effect.void)
          })
        }).pipe(
          Effect.andThen(TestClock.adjust('10 seconds')),
          Effect.repeat({ until: () => idleClosed }),
          Effect.ensuring(
            Effect.sync(() => {
              idle.destroy()
            }),
          ),
        )
        expect(idleClosed).toBe(true)
      }),
    ),
  )
})

it('only announces a ready release to an interactive CLI, never to a JSON consumer or a pipe', () => {
  const terminal = { isTTY: true }
  const pipe = { isTTY: false }
  expect(updateHint('0.4.1', false, [terminal, terminal, terminal])).toContain('MyCal 0.4.1')
  expect(updateHint('0.4.1', true, [terminal, terminal, terminal])).toBeNull()
  expect(updateHint('0.4.1', false, [terminal, pipe, terminal])).toBeNull()
  expect(updateHint('0.4.1', false, [terminal, terminal, pipe])).toBeNull()
})

describe('eventTable', () => {
  it('strips ANSI escapes and control characters from event fields', () => {
    const formatted = eventTable(
      [
        {
          ...commandEvent(event, new Map([[work.sourceId, work]])),
          title: 'Sync\u001B[31m\nAlert\u0007',
          location: '\u001B]52;c;abc\u0007Room 1',
        },
      ],
      new Date(2026, 10, 18),
      1,
      false,
    )
    expect(formatted).not.toContain('\u001B')
    expect(formatted).not.toContain('\u0007')
    expect(formatted).toContain('Sync Alert')
    expect(formatted).toContain('Room 1')
  })
})
