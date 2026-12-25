#!/usr/bin/env node
/**
 * Stands in for native/eventkit-helper in end-to-end tests, with the same commands and JSON. Calendars and
 * events come from the file in MYCAL_E2E_MAC_DATA, and writes are appended to it so tests can check them.
 */
import { readFileSync, renameSync, watch, writeFileSync } from 'node:fs'
import path from 'node:path'

export interface MacData {
  status: string
  contacts?: { name: string; email: string }[]
  /** True until macOS has asked about the contacts. */
  contactsUnasked?: boolean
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
  // The folder, not the file: each write puts a new file in its place, and a watch on the old one sees no more.
  watch(path.dirname(file), (_event, name) => {
    if (name === path.basename(file)) process.stdout.write('changed\n')
  })
  process.stdin.resume()
  process.stdin.on('end', () => process.exit(0))
}

/** In one step, a new file renamed over the old one: another helper that reads meanwhile would get half of it. */
function save(): void {
  const next = `${file}.${process.pid}.next`
  writeFileSync(next, JSON.stringify(data))
  renameSync(next, file)
}

function record(request: unknown): void {
  data.writes.push({ command, request })
  save()
}

/** Adds an event as the real helper does, and returns it as EventKit would have it. */
function create(): unknown {
  const request = JSON.parse(readFileSync(0, 'utf8')) as {
    calendarId: string
    fields: { title: string; start: string; end: string; allDay: boolean }
  }
  const created = {
    // As EventKit's IDs with MyCal's suffix: the event, then the start of the occurrence.
    id: `created-${data.events.length + 1}@${request.fields.start}`,
    calendarId: request.calendarId,
    ...request.fields,
    busy: true,
    recurring: false,
    editable: true,
  }
  data.events.push(created)
  record(request)
  return created
}

/** Changes an event as EventKit does: its ID ends in its start in seconds, so a new start gives a new ID. */
function update(): unknown {
  const request = JSON.parse(readFileSync(0, 'utf8')) as {
    eventId: string
    fields: { title: string; start: string; end: string; allDay: boolean }
  }
  const event = data.events.find((e) => e.id.slice(0, e.id.lastIndexOf('@')) === request.eventId)
  if (!event) throw new Error('Event not found')
  Object.assign(event, request.fields, { id: `${request.eventId}@${Date.parse(request.fields.start) / 1000}` })
  record(request)
  return event
}

/** Moves an event to another calendar; the event keeps its EventKit identifier here. */
function move(): unknown {
  const request = JSON.parse(readFileSync(0, 'utf8')) as { eventId: string; calendarId: string }
  const event = data.events.find((e) => e.id.slice(0, e.id.lastIndexOf('@')) === request.eventId)
  if (!event) throw new Error('Event not found')
  event.calendarId = request.calendarId
  record(request)
  return event
}

/** Records a change; a delete also takes the event away. */
function write(request: Record<string, unknown>): unknown {
  if (command === 'delete') {
    data.events = data.events.filter((e) => e.id.slice(0, e.id.lastIndexOf('@')) !== request['eventId'])
  }
  record(request)
  return { ok: true }
}

const contactsStatus = (): string => {
  if (data.contactsUnasked === true) return 'notDetermined'
  return data.contacts ? 'granted' : 'denied'
}

function contacts(): MacData['contacts'] {
  const { text } = JSON.parse(readFileSync(0, 'utf8')) as { text: string }
  if (contactsStatus() !== 'granted') return []
  return data.contacts?.filter((person) => person.name.toLowerCase().includes(text.toLowerCase())) ?? []
}

function result(): unknown {
  switch (command) {
    case 'status':
      return { status: data.status }
    case 'request-access': {
      // As when the user clicks Allow in the macOS prompt.
      if (data.status === 'notDetermined') data.status = 'granted'
      save()
      return { status: data.status }
    }
    case 'calendars':
      return data.calendars
    case 'contacts-request':
      // As when the user clicks Allow in the macOS prompt.
      delete data.contactsUnasked
      record(null)
      return { status: contactsStatus() }
    case 'contacts-status':
      return { status: contactsStatus() }
    case 'location-status':
    case 'location':
      return { status: 'notDetermined' }
    case 'contacts':
      return contacts()
    case 'places':
      return []
    // No fake event repeats yet.
    case 'rule':
      return { other: false }
    case 'events': {
      const [start = '', end = ''] = args
      return data.events.filter((e) => e.start < end && e.end > start)
    }
    case 'create':
      return create()
    case 'update':
      return update()
    case 'move':
      return move()
    case 'delete':
    case 'set-color':
      return write(JSON.parse(readFileSync(0, 'utf8')) as Record<string, unknown>)
    default:
      throw new Error(`Unknown command ${command}`)
  }
}

if (command === 'watch') watchData()
else process.stdout.write(JSON.stringify(result()))
