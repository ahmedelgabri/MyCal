import type { Meta, StoryObj } from '@storybook/react-vite'
import type { JSX } from 'react'

import type { ContextMenuItem } from '../../shared/types'
import { calendarMenu, emptyTimeMenu, eventMenu, workingLocationMenu, zoneMenu } from '../menu-items'
import { Button } from './Button'
import { Dialog, DialogActions } from './Dialog'
import { Link } from './Link'
import { Menu } from './Menu'
import { SignedOutNotice, Toast, ToastButton } from './Notice'
import { Popover } from './Popover'
import { UpdateNotice } from './UpdateNotice'
import { LAUNCH } from './window/story-data'
import { UPDATE } from './window/story-data'

const meta = { title: 'Overlays', parameters: { layout: 'fullscreen' } } satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

const nothing = (): undefined => undefined

const LONG =
  'https://meet.example/a-very-long-link-with-no-space-in-it-that-is-wider-than-any-dialog-or-popover-in-the-app'

function menu(items: ContextMenuItem[]): Story {
  return { render: (): JSX.Element => <Menu items={items} at={{ x: 40, y: 40 }} onClose={nothing} /> }
}

const CALENDAR = { visible: true, writable: true, isDefault: false, muted: false, inMenuBar: true, canRename: false }
const DESTINATION = { sourceId: 'google:lena/offsites', title: 'Team offsites', color: '#1e8e5a' }

export const Question: Story = {
  render: (): JSX.Element => (
    <Dialog title="Delete “Design review”?" onClose={nothing}>
      <DialogActions>
        <Button>Cancel</Button>
        <Button look="danger">Delete</Button>
      </DialogActions>
    </Dialog>
  ),
}

/** No text may run out of a dialog: a word with no space in it breaks. */
export const DialogWithLongText: Story = {
  render: (): JSX.Element => (
    <Dialog title={`Remove ${LONG}?`} description={LONG} onClose={nothing}>
      <DialogActions>
        <Button>Cancel</Button>
        <Button look="danger">Remove</Button>
      </DialogActions>
    </Dialog>
  ),
}

export const EventDetails: Story = {
  render: (): JSX.Element => (
    <Popover anchor={new DOMRect(40, 40, 140, 60)} side="right" label="Design review" onClose={nothing}>
      <strong className="text-sm font-medium">Design review</strong>
      <span className="text-(--mc-text-2)">Tuesday 24 November, 14:00 to 15:00</span>
      <Link href={LONG}>{LONG}</Link>
    </Popover>
  ),
}

export const MenuAtAPoint = menu(
  eventMenu(LAUNCH, {
    canDuplicate: true,
    moveTargets: [DESTINATION],
    blockTargets: [DESTINATION],
    deleteKey: '⌫',
  }),
)
export const DefaultCalendarMenu = menu(calendarMenu({ ...CALENDAR, isDefault: true }))
export const MutedCalendarMenu = menu(calendarMenu({ ...CALENDAR, muted: true, inMenuBar: false }))
export const FeedMenu = menu(calendarMenu({ ...CALENDAR, writable: false, canRename: true }))
export const WorkingLocationMenu = menu(workingLocationMenu('home'))
export const EmptyTimeMenu = menu(emptyTimeMenu())
export const LocalZoneMenu = menu(zoneMenu('local'))
export const OtherZoneMenu = menu(zoneMenu('America/Los_Angeles'))

export const Message: Story = {
  render: (): JSX.Element => <Toast action={<ToastButton>Undo</ToastButton>}>Deleted “Design review”</Toast>,
}

export const Banners: Story = {
  render: (): JSX.Element => (
    <>
      <UpdateNotice update={UPDATE} onRestart={nothing} onDismiss={nothing} />
      <SignedOutNotice account={{ provider: 'google', email: 'lena@studio.example' }} onSignIn={nothing} />
      <SignedOutNotice account={{ provider: 'icloud', email: 'lena@example.test' }} onSignIn={nothing} />
    </>
  ),
}
