import { meetingLink } from '../shared/meeting'
import { canReplyTo, isICloudSource } from '../shared/sources'
import type { CalendarChoice, CalendarEvent, ContextMenuItem, InviteReply, WorkingLocation } from '../shared/types'
import { canDelete, isChangedBlock } from './editing'
import type { PopoverAction } from './kit/EventDetails'
import { LOCAL_ZONE } from './settings'

const SEPARATOR: ContextMenuItem = { separator: true }

const REPLIES: { reply: InviteReply; label: string }[] = [
  { reply: 'accepted', label: 'Yes' },
  { reply: 'maybe', label: 'Maybe' },
  { reply: 'declined', label: 'No' },
]

/** Drops separators at the ends and next to each other, so optional groups can be left out freely. */
function tidy(items: ContextMenuItem[]): ContextMenuItem[] {
  return items.filter((item, i, all) => {
    if (!('separator' in item)) return true
    const previous = all[i - 1]
    return i > 0 && i < all.length - 1 && previous !== undefined && !('separator' in previous)
  })
}

export function zoneMenu(zone: string): ContextMenuItem[] {
  return [
    { id: 'rename', label: 'Rename…' },
    { id: 'remove', label: 'Remove', enabled: zone !== LOCAL_ZONE },
  ]
}

export function detailActions(
  event: CalendarEvent,
  actions: {
    edit: () => void
    remove: () => void
    unblock: () => void
    block: (() => void) | undefined
  },
): PopoverAction[] {
  if (event.pending === true) return []
  if (event.blockOf && !isChangedBlock(event)) {
    return [{ id: 'remove-block', label: 'Remove block', run: actions.unblock }]
  }
  const buttons: PopoverAction[] = []
  if (!event.blockOf && event.editable) buttons.push({ id: 'edit', label: 'Edit', run: actions.edit })
  if (canDelete(event)) buttons.push({ id: 'delete', label: 'Delete', run: actions.remove })
  if (!event.blockOf && actions.block) buttons.push({ id: 'block', label: 'Block on…', run: actions.block })
  return buttons
}

export interface EventMenuContext {
  moveTargets: CalendarChoice[]
  blockTargets: CalendarChoice[]
  /** The event's calendar accepts new events. */
  canDuplicate: boolean
  /** The key that deletes the open event, as macOS writes it. */
  deleteKey?: string
}

/** Item IDs: join, edit, duplicate, move:<source id>, block, remove-block, reply:<answer>, delete. */
export function eventMenu(event: CalendarEvent, context: EventMenuContext): ContextMenuItem[] {
  if (isICloudSource(event.sourceId) && event.pending === true) return []
  const meeting = meetingLink(event)
  const items: ContextMenuItem[] = []
  if (meeting) items.push({ id: 'join', label: `Join ${meeting.app?.name ?? 'meeting'}`, icon: 'video' }, SEPARATOR)
  if (event.editable) items.push({ id: 'edit', label: 'Edit…', icon: 'edit' })
  if (context.canDuplicate && !event.blockOf) items.push({ id: 'duplicate', label: 'Duplicate', icon: 'duplicate' })
  if (event.editable && context.moveTargets.length > 0) {
    items.push({
      id: 'move',
      label: 'Change calendar',
      icon: 'calendar',
      submenu: context.moveTargets.map((c) => ({
        id: `move:${c.sourceId}`,
        label: c.account ? `${c.title} · ${c.account.name}` : c.title,
      })),
    })
  }
  items.push(SEPARATOR)
  // A block changed elsewhere is deleted as an event, below.
  if (event.blockOf && !isChangedBlock(event)) items.push({ id: 'remove-block', label: 'Remove block' })
  if (!event.blockOf && context.blockTargets.length > 0)
    items.push({ id: 'block', label: 'Block on…', icon: 'calendar' })
  if (canReplyTo(event)) {
    items.push(
      SEPARATOR,
      { heading: true, label: 'Going?' },
      ...REPLIES.map(({ reply, label }) => ({ id: `reply:${reply}`, label, checked: event.response === reply })),
    )
  }
  if (canDelete(event) && (!event.blockOf || isChangedBlock(event)))
    items.push(SEPARATOR, {
      id: 'delete',
      label: 'Delete',
      icon: 'trash',
      danger: true,
      ...(context.deleteKey === undefined ? {} : { keys: context.deleteKey }),
    })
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
  return [{ id: 'new', label: 'New event…', icon: 'plus' }]
}

export interface CalendarMenuContext {
  visible: boolean
  writable: boolean
  isDefault: boolean
  muted: boolean
  /** Its events show in the menu bar. */
  inMenuBar: boolean
  /** A calendar from a link: its name is MyCal's own, so the user can change it. */
  canRename: boolean
}

/** Item IDs: only, toggle, rename, color, mute, menu-bar, default. */
export function calendarMenu(context: CalendarMenuContext): ContextMenuItem[] {
  return tidy([
    { id: 'only', label: 'Show only this calendar' },
    { id: 'toggle', label: context.visible ? 'Hide' : 'Show' },
    SEPARATOR,
    ...(context.canRename ? [{ id: 'rename', label: 'Rename…' }] : []),
    { id: 'color', label: 'Change color…' },
    { id: 'mute', label: context.muted ? 'Turn notifications on' : 'Turn notifications off' },
    { id: 'menu-bar', label: context.inMenuBar ? 'Hide from menu bar' : 'Show in menu bar' },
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
