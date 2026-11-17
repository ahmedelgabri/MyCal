import fs from 'node:fs/promises'
import path from 'node:path'

import type { BlockMode, CalendarEvent, EventFields, EventKey } from '../shared/types'

export interface BlockLink {
  source: EventKey
  target: EventKey
  mode: BlockMode
}

export const sameKey = (a: EventKey, b: EventKey): boolean => a.sourceId === b.sourceId && a.id === b.id

/** What the block on the other calendar shows. It always blocks time, even if the original is free. */
export function blockFields(fields: EventFields, mode: BlockMode): EventFields {
  const { title, start, end, allDay, location, description } = fields
  return mode === 'details'
    ? { title, start, end, allDay, location, description, busy: true }
    : { title: 'Busy', start, end, allDay, busy: true }
}

/** Marks blocks as read-only (they move with their original) and lists each original's blocks. */
export function annotateBlocks(events: CalendarEvent[], links: BlockLink[]): CalendarEvent[] {
  if (links.length === 0) return events
  return events.map((event) => {
    const asTarget = links.find((l) => sameKey(l.target, event))
    const asSource = links.filter((l) => sameKey(l.source, event)).map((l) => l.target)
    return {
      ...event,
      ...(asTarget ? { blockOf: asTarget.source, editable: false } : {}),
      ...(asSource.length > 0 ? { blocks: asSource } : {}),
    }
  })
}

/**
 * Block links live in one JSON file next to the accounts. Automatic sync will also tag the
 * events themselves; until then this file is how MyCal knows which events are blocks.
 */
export interface LinkStore {
  list: () => Promise<BlockLink[]>
  add: (link: BlockLink) => Promise<void>
  forSource: (source: EventKey) => Promise<BlockLink[]>
  /** Drops every link that has this event as original or as block. */
  removeEvent: (key: EventKey) => Promise<void>
  /** After the original moved to another calendar, its blocks stay linked to it. */
  renameSource: (from: EventKey, to: EventKey) => Promise<void>
  /** Mac event IDs include the start time, so a moved block gets a new ID. Applied in one write. */
  renameTargets: (renames: { from: EventKey; to: EventKey }[]) => Promise<void>
}

export function createLinkStore(file: string): LinkStore {
  async function read(): Promise<BlockLink[]> {
    try {
      return JSON.parse(await fs.readFile(file, 'utf8')) as BlockLink[]
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
      throw error
    }
  }

  async function write(links: BlockLink[]): Promise<void> {
    await fs.mkdir(path.dirname(file), { recursive: true })
    const tmp = `${file}.tmp`
    await fs.writeFile(tmp, JSON.stringify(links, null, 2))
    await fs.rename(tmp, file)
  }

  return {
    list: read,
    async add(link) {
      await write([...(await read()), link])
    },
    async forSource(source) {
      return (await read()).filter((l) => sameKey(l.source, source))
    },
    async removeEvent(key) {
      await write((await read()).filter((l) => !sameKey(l.source, key) && !sameKey(l.target, key)))
    },
    async renameSource(from, to) {
      await write((await read()).map((l) => (sameKey(l.source, from) ? { ...l, source: to } : l)))
    },
    async renameTargets(renames) {
      if (renames.length === 0) return
      await write(
        (await read()).map((l) => {
          const rename = renames.find(({ from }) => sameKey(l.target, from))
          return rename ? { ...l, target: rename.to } : l
        }),
      )
    },
  }
}
