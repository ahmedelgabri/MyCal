import type { Meta, StoryObj } from '@storybook/react-vite'
import type { JSX } from 'react'

import type { ContextMenuItem } from '../../shared/types'
import { Button } from './Button'
import { Dialog, DialogActions } from './Dialog'
import { TextField } from './Field'
import { Cross } from './icons'
import { Link } from './Link'
import { Menu } from './Menu'
import { Banner, Toast, ToastButton } from './Notice'
import { Popover } from './Popover'

const meta = { title: 'Overlays', parameters: { layout: 'fullscreen' } } satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

const nothing = (): undefined => undefined

const LONG =
  'https://meet.example/a-very-long-link-with-no-space-in-it-that-is-wider-than-any-dialog-or-popover-in-the-app'

const EVENT_MENU: ContextMenuItem[] = [
  { id: 'edit', label: 'Edit…', icon: 'edit' },
  { id: 'duplicate', label: 'Duplicate', icon: 'duplicate' },
  {
    id: 'move',
    label: 'Change calendar',
    icon: 'calendar',
    submenu: [
      { id: 'team', label: 'Team offsites' },
      { id: 'home', label: 'Home' },
    ],
  },
  { id: 'block', label: 'Block on…', icon: 'calendar', enabled: false },
  { separator: true },
  { heading: true, label: 'Going?' },
  { id: 'yes', label: 'Yes', checked: true },
  { id: 'maybe', label: 'Maybe' },
  { id: 'no', label: 'No' },
  { separator: true },
  { id: 'delete', label: 'Delete', icon: 'trash', danger: true, keys: '⌫' },
]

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

export const Form: Story = {
  render: (): JSX.Element => (
    <Dialog
      title="Add a calendar from a link"
      description="For a calendar that somebody publishes: holidays, a team, a school. MyCal can show it but not change it."
      width="form"
      keepOnClickOutside
      onClose={nothing}
    >
      <TextField aria-label="Link" placeholder="https://… or webcal://…" />
      <TextField aria-label="Name" placeholder="The calendar's own name" />
      <DialogActions>
        <Button>Cancel</Button>
        <Button look="primary">Add</Button>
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

export const MenuAtAPoint: Story = {
  render: (): JSX.Element => <Menu items={EVENT_MENU} at={{ x: 40, y: 40 }} onClose={nothing} />,
}

export const Message: Story = {
  render: (): JSX.Element => <Toast action={<ToastButton>Undo</ToastButton>}>Deleted “Design review”</Toast>,
}

export const Banners: Story = {
  render: (): JSX.Element => (
    <>
      <Banner
        actions={
          <>
            <Button size="s">Copy Homebrew command</Button>
            <Button size="s" look="quiet">
              Release notes
            </Button>
            <Button size="icon-s" look="quiet" aria-label="Later">
              <Cross />
            </Button>
          </>
        }
      >
        <strong>MyCal 0.2.0-241 is out.</strong> You have 0.2.0-236.
      </Banner>
      <Banner urgent actions={<Button size="s">Sign in again</Button>}>
        <strong>lena@studio.example is signed out.</strong> Its events may be out of date, and changes wait until you
        sign in.
      </Banner>
    </>
  ),
}
