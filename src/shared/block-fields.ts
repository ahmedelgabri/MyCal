import type { BlockMode, EventFields } from './types'

/** What the block on the other calendar shows. It always blocks time, even if the original is free. */
export function blockFields(fields: EventFields, mode: BlockMode): EventFields {
  const { title, start, end, allDay, location, description } = fields
  return mode === 'details'
    ? { title, start, end, allDay, location, description, busy: true }
    : { title: 'Busy', start, end, allDay, busy: true }
}
