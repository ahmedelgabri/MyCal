import { describe, expect, it } from 'vitest'

import type { CalendarEvent, ContextMenuItem } from '../shared/types'
import { calendarMenu, eventMenu } from './menu-items'

const labels = (items: ContextMenuItem[]): string[] => items.map((item) => ('separator' in item ? '—' : item.label))

/** The items with a check mark. */
const marked = (items: ContextMenuItem[]): ContextMenuItem[] =>
  items.filter((item) => 'checked' in item && item.checked === true)

const meeting: CalendarEvent = {
  id: 'e1',
  sourceId: 'google:me@x.com/me@x.com',
  title: 'Planning',
  start: '2026-11-18T09:00:00.000Z',
  end: '2026-11-18T10:00:00.000Z',
  allDay: false,
  busy: true,
  recurring: false,
  editable: true,
  url: 'https://calendar.google.com/event?eid=1',
  videoUrl: 'https://meet.google.com/abc-defg-hij',
}

const team = {
  sourceId: 'google:me@x.com/team',
  title: 'Team',
  account: { id: 'google:me', name: 'me@x.com', from: 'Google' },
  color: '#0b8043',
}

describe('eventMenu', () => {
  it('offers everything for an event the user owns', () => {
    expect(labels(eventMenu(meeting, { moveTargets: [team], blockTargets: [team], canDuplicate: true }))).toEqual([
      'Join Google Meet',
      '—',
      'Edit…',
      'Duplicate',
      'Change calendar',
      '—',
      'Block on…',
      '—',
      'Delete',
    ])
  })

  it('leaves nothing, not even a separator, for an invitation from someone else with nothing to do', () => {
    const invite = { ...meeting, editable: false, videoUrl: undefined }
    expect(labels(eventMenu(invite, { moveTargets: [], blockTargets: [], canDuplicate: false }))).toEqual([])
  })

  it('offers only removal for a block', () => {
    const block = { ...meeting, url: undefined, videoUrl: undefined, blockOf: { sourceId: 'mac:A', id: 'x' } }
    expect(labels(eventMenu(block, { moveTargets: [team], blockTargets: [team], canDuplicate: true }))).toEqual([
      'Edit…',
      'Change calendar',
      '—',
      'Remove block',
    ])
  })
})

describe('calendarMenu', () => {
  it('offers to make a writable calendar the default, unless it already is', () => {
    expect(
      labels(
        calendarMenu({
          visible: true,
          writable: true,
          isDefault: false,
          muted: false,
          inMenuBar: true,
          canRename: false,
        }),
      ),
    ).toEqual([
      'Show only this calendar',
      'Hide',
      '—',
      'Change color…',
      'Turn notifications off',
      'Hide from menu bar',
      'Make default for new events',
    ])
    expect(
      calendarMenu({
        visible: false,
        writable: true,
        isDefault: true,
        muted: false,
        inMenuBar: true,
        canRename: false,
      }).at(-1),
    ).toMatchObject({
      enabled: false,
    })
    expect(
      labels(
        calendarMenu({
          visible: false,
          writable: false,
          isDefault: false,
          muted: true,
          inMenuBar: false,
          canRename: false,
        }),
      ),
    ).toEqual(['Show only this calendar', 'Show', '—', 'Change color…', 'Turn notifications on', 'Show in menu bar'])
  })
})

describe('an invitation in the right-click menu', () => {
  it('offers the answers under "Going?" and marks the one given', () => {
    const invite = { ...meeting, response: 'maybe' as const }
    const going = eventMenu(invite, { moveTargets: [], blockTargets: [], canDuplicate: false })
    expect(labels(going)).toContain('Going?')
    expect(labels(marked(going))).toEqual(['Maybe'])
  })
})
