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
  /** macOS Contacts: whether MyCal may read it, and the people in it. Asking turns `notDetermined` into `granted`. */
  contactsStatus?: string
  contacts?: { name?: string; email: string }[]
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
      return { status: data.status }
    case 'request-access': {
      // As when the user clicks Allow in the macOS prompt.
      if (data.status === 'notDetermined') data.status = 'granted'
      writeFileSync(file, JSON.stringify(data))
      return { status: data.status }
    }
    case 'calendars':
      return data.calendars
    case 'contacts-status':
      return { status: data.contactsStatus ?? 'notDetermined' }
    case 'contacts-request': {
      // As when the user clicks Allow in the macOS prompt.
      if ((data.contactsStatus ?? 'notDetermined') === 'notDetermined') data.contactsStatus = 'granted'
      writeFileSync(file, JSON.stringify(data))
      return { status: data.contactsStatus }
    }
    case 'contacts': {
      if (data.contactsStatus !== 'granted') throw new Error('MyCal has no access to Contacts')
      const { text, limit } = JSON.parse(readFileSync(0, 'utf8')) as { text: string; limit: number }
      const has = (value: string | undefined): boolean => value?.toLowerCase().includes(text.toLowerCase()) === true
      return (data.contacts ?? []).filter((contact) => has(contact.name) || has(contact.email)).slice(0, limit)
    }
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
