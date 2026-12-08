import { Schema } from 'effect'

/**
 * Calendar IDs as `mycal calendars` prints them; a source ID is taken too, for scripts written before.
 * `calendars` names the ones to answer from, in place of every calendar, or of the menu bar's for `next`;
 * `skip` leaves some out.
 */
const CalendarIds = Schema.optional(Schema.Array(Schema.String))

/**
 * What the `mycal` command asks the running MyCal: one request per connection, as one line of JSON, and
 * one line of JSON back. `from` and `to` are instants; `refresh` asks the accounts before answering.
 */
export const CommandRequestSchema = Schema.Union([
  Schema.TaggedStruct('events', {
    from: Schema.String,
    to: Schema.String,
    refresh: Schema.Boolean,
    calendars: CalendarIds,
    skip: CalendarIds,
  }),
  Schema.TaggedStruct('next', { refresh: Schema.Boolean, calendars: CalendarIds, skip: CalendarIds }),
  Schema.TaggedStruct('calendars', {}),
  Schema.TaggedStruct('open', { link: Schema.String }),
])
export type CommandRequest = typeof CommandRequestSchema.Type

/** Bumped when a field changes meaning or goes; a new field keeps the version. */
export const COMMAND_VERSION = 2

/** An event as the command prints it with `--json`. */
export interface CommandEvent {
  title: string
  /** An instant with this Mac's offset, such as 2026-11-28T09:00:00+01:00; a date for an all-day event. */
  start: string
  /** The end; for an all-day event, the day after the last one, as calendars write it. */
  end: string
  allDay: boolean
  calendar: string
  /** The color MyCal shows the event in, such as #3b78e7. */
  color: string
  /** The color of its calendar, which an event's own color can differ from. */
  calendarColor: string
  location?: string
  /** The link to join the event's call. */
  meeting?: string
  /** A mycal:// link that opens the event in MyCal. */
  link: string
  /** The ID of its calendar, as `mycal calendars` prints it. */
  calendarId: string
  id: string
}

/**
 * A calendar as the window lists it. The window sends the list, as only it knows the names and colors the
 * sidebar shows.
 */
export const CommandCalendarSchema = Schema.Struct({
  sourceId: Schema.String,
  title: Schema.String,
  /** The account it belongs to, such as an address; none for a calendar named alone. */
  account: Schema.optional(Schema.String),
  color: Schema.String,
})
export type CommandCalendar = typeof CommandCalendarSchema.Type

/** A calendar as the command prints it: a short ID in place of the source ID, which is long to type. */
export type ListedCalendar = { calendarId: string } & Omit<CommandCalendar, 'sourceId'>

/**
 * Whether the `mycal` command is on PATH: linked from Settings into `dir`, linked by Homebrew, not
 * installed, or not in this build (a development build has none).
 */
export interface CommandLineStatus {
  state: 'none' | 'installed' | 'homebrew' | 'unavailable'
  dir: string
}

export type CommandAnswer =
  | { ok: true; events: CommandEvent[] }
  | { ok: true; next: CommandEvent | null }
  | { ok: true; calendars: ListedCalendar[] }
  | { ok: true; opened: true }
  | { ok: false; error: string }
