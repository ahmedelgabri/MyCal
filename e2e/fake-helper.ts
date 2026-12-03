#!/usr/bin/env node
/**
 * Stands in for native/eventkit-helper in end-to-end tests, with the same commands and JSON. Calendars and
 * events come from the file in MYCAL_E2E_MAC_DATA, and writes are appended to it so tests can check them.
 */
import { readFileSync, renameSync, watch, writeFileSync } from 'node:fs'
import path from 'node:path'

export interface MacData {
  status: string
  calendars: { id: string; title: string; source: string; color: string; writable: boolean }[]
  events: { id: string; calendarId: string; start: string; end: string; [field: string]: unknown }[]
  writes: { command: string; request: unknown }[]
  /** True makes the user click "Don't Allow" when macOS asks for the calendars. */
  refuses?: true
  /** Commands that fail, as when EventKit does not answer. */
  fails?: string[]
  /** macOS Contacts: whether MyCal may read it, and the people in it. Asking turns `notDetermined` into `granted`. */
  contactsStatus?: string
  /** Location Services: whether MyCal may know where the Mac is, and where that is. Asking turns `notDetermined` into `granted`. */
  locationStatus?: string
  place?: { latitude: number; longitude: number }
  contacts?: { name?: string; email: string }[]
  /** What Apple Maps has, as a search answers: each place whose name or address has the text. */
  mapPlaces?: { title: string; subtitle: string }[]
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

/** What the user clicks in the macOS prompt: Allow, or "Don't Allow". */
const answer = (): string => (data.refuses === true ? 'denied' : 'granted')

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

/** `location-status` only says whether MyCal may know the place; `location ask` asks first, as macOS does, and `location read` never asks. */
function place(): unknown {
  const before = data.locationStatus ?? 'notDetermined'
  if (command === 'location-status') return { status: before }
  // As when the user clicks Allow in the macOS prompt. Written only then: a write of data read earlier would
  // undo what a test wrote in the meantime.
  if (before === 'notDetermined' && args[0] === 'ask') {
    data.locationStatus = 'granted'
    save()
  }
  return { status: data.locationStatus, ...(data.locationStatus === 'granted' ? data.place : {}) }
}

function mapPlaces(): unknown {
  const text = (args[0] ?? '').toLowerCase()
  return (data.mapPlaces ?? []).filter((p) => `${p.title} ${p.subtitle}`.toLowerCase().includes(text))
}

/** The commands about macOS Contacts. */
function contactsResult(): unknown {
  switch (command) {
    case 'contacts-status':
      return { status: data.contactsStatus ?? 'notDetermined' }
    case 'contacts-request': {
      // As when the user clicks Allow in the macOS prompt.
      if ((data.contactsStatus ?? 'notDetermined') === 'notDetermined') data.contactsStatus = 'granted'
      save()
      return { status: data.contactsStatus }
    }
    case 'contacts': {
      if (data.contactsStatus !== 'granted') throw new Error('MyCal has no access to Contacts')
      const { text, limit } = JSON.parse(readFileSync(0, 'utf8')) as { text: string; limit: number }
      const has = (value: string | undefined): boolean => value?.toLowerCase().includes(text.toLowerCase()) === true
      return (data.contacts ?? []).filter((contact) => has(contact.name) || has(contact.email)).slice(0, limit)
    }
    default:
      throw new Error(`Not a contacts command: ${command}`)
  }
}

function result(): unknown {
  switch (command) {
    case 'status':
      return { status: data.status }
    case 'request-access': {
      if (data.status === 'notDetermined') data.status = answer()
      save()
      return { status: data.status }
    }
    case 'calendars':
      return data.calendars
    case 'contacts-status':
    case 'contacts-request':
    case 'contacts':
      return contactsResult()
    // No fake event repeats yet.
    case 'rule':
      return { other: false }
    case 'events': {
      const [start = '', end = ''] = args
      return data.events.filter((e) => e.start < end && e.end > start)
    }
    case 'places':
      return mapPlaces()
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

if (data.fails?.includes(command) === true) throw new Error('EventKit did not answer')
if (command === 'watch') watchData()
else process.stdout.write(JSON.stringify(command.startsWith('location') ? place() : result()))
