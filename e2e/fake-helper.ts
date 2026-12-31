#!/usr/bin/env node
/**
 * Records requests for Contacts access and supplies local contacts and places in tests.
 */
import { readFileSync, renameSync, writeFileSync } from 'node:fs'

export interface MacData {
  contacts?: { name: string; email: string }[]
  /** True until macOS has asked about the contacts. */
  contactsUnasked?: boolean
  writes: { command: string; request: unknown }[]
}

const file = process.env['MYCAL_E2E_MAC_DATA'] ?? ''
const data = JSON.parse(readFileSync(file, 'utf8')) as MacData
const [command = ''] = process.argv.slice(2)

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
    default:
      throw new Error(`Unknown command ${command}`)
  }
}

process.stdout.write(JSON.stringify(result()))
