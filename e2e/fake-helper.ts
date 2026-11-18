#!/usr/bin/env node
/**
 * Stands in for native/eventkit-helper in end-to-end tests, with the same commands and JSON. Calendars and
 * events come from the file in MYCAL_E2E_MAC_DATA, and writes are appended to it so tests can check them.
 */
import { readFileSync, watch, writeFileSync } from 'node:fs'

export interface MacData {
  status: string
  calendars: { id: string; title: string; source: string; color: string; writable: boolean }[]
  events: { id: string; calendarId: string; start: string; end: string; [field: string]: unknown }[]
  writes: { command: string; request: unknown }[]
}

const file = process.env['MYCAL_E2E_MAC_DATA'] ?? ''
const data = JSON.parse(readFileSync(file, 'utf8')) as MacData
const [command = '', ...args] = process.argv.slice(2)

/** Like the real helper: a line for every change, until MyCal closes the input. */
function watchData(): void {
  if (data.status !== 'granted') throw new Error('No access to calendars')
  watch(file, () => {
    process.stdout.write('changed\n')
  })
  process.stdin.resume()
  process.stdin.on('end', () => process.exit(0))
}

function result(): unknown {
  switch (command) {
    case 'status':
    case 'request-access':
      return { status: data.status }
    case 'calendars':
      return data.calendars
    // No fake event repeats yet.
    case 'rule':
      return { other: false }
    case 'events': {
      const [start = '', end = ''] = args
      return data.events.filter((e) => e.start < end && e.end > start)
    }
    // Creating and moving need real EventKit IDs and times back; add them when a test needs them.
    case 'delete':
    case 'set-color': {
      const request = JSON.parse(readFileSync(0, 'utf8')) as Record<string, unknown>
      data.writes.push({ command, request })
      writeFileSync(file, JSON.stringify(data))
      return { ok: true }
    }
    default:
      throw new Error(`Unknown command ${command}`)
  }
}

if (command === 'watch') watchData()
else process.stdout.write(JSON.stringify(result()))
