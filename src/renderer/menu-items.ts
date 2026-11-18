import { meetingLink } from '../shared/meeting'
import type { CalendarChoice, CalendarEvent, ContextMenuItem, WorkingLocation } from '../shared/types'

const SEPARATOR: ContextMenuItem = { separator: true }

/** Drops separators at the ends and next to each other, so optional groups can be left out freely. */
function tidy(items: ContextMenuItem[]): ContextMenuItem[] {
  return items.filter((item, i, all) => {
    if (!('separator' in item)) return true
    const previous = all[i - 1]
    return i > 0 && i < all.length - 1 && previous !== undefined && !('separator' in previous)
  })
}

export interface EventMenuContext {
  moveTargets: CalendarChoice[]
  blockTargets: CalendarChoice[]
  /** The event's calendar accepts new events. */
  canDuplicate: boolean
}

/** Item IDs: join, edit, duplicate, move:<source id>, block, remove-block, copy-link, delete. */
export function eventMenu(event: CalendarEvent, context: EventMenuContext): ContextMenuItem[] {
  const meeting = meetingLink(event)
  const items: ContextMenuItem[] = []
  if (meeting) items.push({ id: 'join', label: `Join ${meeting.app?.name ?? 'meeting'}` }, SEPARATOR)
  if (event.editable) items.push({ id: 'edit', label: 'Edit…' })
  if (context.canDuplicate && !event.blockOf) items.push({ id: 'duplicate', label: 'Duplicate' })
  if (event.editable && context.moveTargets.length > 0) {
    items.push({
      id: 'move',
      label: 'Change calendar',
      submenu: context.moveTargets.map((c) => ({ id: `move:${c.sourceId}`, label: c.label })),
    })
  }
  items.push(SEPARATOR)
  if (event.blockOf) items.push({ id: 'remove-block', label: 'Remove block' })
  else if (context.blockTargets.length > 0) items.push({ id: 'block', label: 'Block on…' })
  if (event.url !== undefined && event.url !== '') items.push({ id: 'copy-link', label: 'Copy link' })
  if (event.editable && !event.blockOf) items.push(SEPARATOR, { id: 'delete', label: 'Delete' })
  return tidy(items)
}

/** Item IDs: home, office, other, remove. The current kind is shown checked by being disabled. */
export function workingLocationMenu(current: WorkingLocation): ContextMenuItem[] {
  return [
    { id: 'home', label: 'Home', enabled: current !== 'home' },
    { id: 'office', label: 'Office…' },
    { id: 'other', label: 'Other location…' },
    SEPARATOR,
    { id: 'remove', label: 'Remove for this day' },
  ]
}

/** Item IDs: new. */
export function emptyTimeMenu(): ContextMenuItem[] {
  return [{ id: 'new', label: 'New event…' }]
}

export interface CalendarMenuContext {
  visible: boolean
  writable: boolean
  isDefault: boolean
  /** Undefined for a calendar MyCal shows no notifications for, such as one on this Mac. */
  muted?: boolean
}

/** Item IDs: only, toggle, color, mute, default. */
export function calendarMenu(context: CalendarMenuContext): ContextMenuItem[] {
  return tidy([
    { id: 'only', label: 'Show only this calendar' },
    { id: 'toggle', label: context.visible ? 'Hide' : 'Show' },
    SEPARATOR,
    { id: 'color', label: 'Change color…' },
    ...(context.muted === undefined
      ? []
      : [{ id: 'mute', label: context.muted ? 'Turn notifications on' : 'Turn notifications off' }]),
    ...(context.writable
      ? [
          {
            id: 'default',
            label: context.isDefault ? 'Default for new events' : 'Make default for new events',
            enabled: !context.isDefault,
          },
        ]
      : []),
  ])
}
