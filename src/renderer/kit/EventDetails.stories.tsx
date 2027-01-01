import type { Meta, StoryObj } from '@storybook/react-vite'
import { Effect } from 'effect'
import type { JSX } from 'react'
import { expect, within } from 'storybook/test'

import type { CalendarEvent } from '../../shared/types'
import { detailActions } from '../menu-items'
import { EventDetails } from './EventDetails'
import type { DetailsOptions } from './EventDetails'
import { withSteps } from './overlay-story'

const meta = { title: 'Overlays/Event details', parameters: { layout: 'fullscreen' } } satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

const nothing = (): undefined => undefined
const ANCHOR = new DOMRect(20, 20, 140, 60)

const OPTIONS: DetailsOptions = {
  describeSource: (id) => ({
    calendar: id === 'icloud:home' ? 'Home' : 'Work',
    account: 'lena@studio.example',
    color: '#3b78e7',
  }),
  use24Hour: () => true,
  actions: (event) => detailActions(event, { edit: nothing, remove: nothing, unblock: nothing, block: nothing }),
  onReply: nothing,
  copy: () => Effect.void,
}

const EVENT: CalendarEvent = {
  id: 'review',
  sourceId: 'google:work',
  title: 'Design review',
  start: '2026-11-24T14:00:00+01:00',
  end: '2026-11-24T15:00:00+01:00',
  allDay: false,
  busy: true,
  recurring: false,
  editable: true,
}

export const Plain: Story = {
  render: (): JSX.Element => <EventDetails event={EVENT} anchor={ANCHOR} options={OPTIONS} onClose={nothing} />,
}

function details(event: CalendarEvent): Story {
  return {
    render: (): JSX.Element => <EventDetails event={event} anchor={ANCHOR} options={OPTIONS} onClose={nothing} />,
  }
}

const BLOCK = {
  ...EVENT,
  sourceId: 'icloud:home',
  title: 'Busy',
  editable: false,
  blockOf: { sourceId: EVENT.sourceId, id: EVENT.id },
}

export const BlockedOn = details({
  ...EVENT,
  blocks: [{ sourceId: BLOCK.sourceId, id: 'busy', mode: 'busy', stopped: 'failing' }],
})
export const FollowingBlock: Story = {
  ...details(BLOCK),
  ...withSteps((root) =>
    Effect.tryPromise(async () => {
      const body = within(root)
      await expect(body.getByRole('button', { name: 'Remove block' })).toBeInTheDocument()
      await expect(body.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument()
    }),
  ),
}
export const ChangedBlock = details({ ...BLOCK, editable: true, blockStopped: 'changed' })
export const RetryBlock = details({ ...BLOCK, blockStopped: 'failing' })
export const PendingWrite = details({ ...EVENT, pending: true })
export const RoomReplies = details({
  ...EVENT,
  rooms: [
    { email: 'studio@studio.example', name: 'Studio B', response: 'declined' },
    { email: 'sunroom@studio.example', name: 'Sunroom', response: 'pending' },
  ],
})

/** An invitation with a call, a place, guests and a link to open it in Google Calendar. */
export const Invitation: Story = {
  render: (): JSX.Element => (
    <EventDetails
      event={{
        ...EVENT,
        response: 'pending',
        location: 'Keizersgracht 566, Amsterdam',
        rooms: [{ email: 'room4@resource.calendar.google.com', name: 'Room 4, second floor', response: 'accepted' }],
        videoUrl: 'https://meet.google.com/abc-defg-hij',
        url: 'https://calendar.google.com/event?eid=abc',
        description: 'Agenda\n1. The new event form\n2. Themes\nNotes: https://docs.example.com/review',
        guests: [
          { email: 'maya@client.example', name: 'Maya Okafor', response: 'accepted', organizer: true },
          { email: 'lena@studio.example', name: 'Lena', response: 'pending', self: true },
          { email: 'jonas@studio.example', response: 'declined' },
        ],
      }}
      anchor={ANCHOR}
      options={OPTIONS}
      onClose={nothing}
    />
  ),
}

/** A Zoom call: its ID from the link and its passcode from the invitation, each copied with a click. */
export const MeetingIdAndPasscode: Story = {
  render: (): JSX.Element => (
    <EventDetails
      event={{
        ...EVENT,
        location: 'https://studio.zoom.us/j/81234567890?pwd=bXlzZWNyZXQ',
        description: 'Join Zoom Meeting\nMeeting ID: 812 3456 7890\nPasscode: 4f9Kq2',
      }}
      anchor={ANCHOR}
      options={OPTIONS}
      onClose={nothing}
    />
  ),
}

export const DirectICloudInvitation: Story = {
  render: (): JSX.Element => (
    <EventDetails
      event={{ ...EVENT, sourceId: 'icloud:personal/cal', editable: false, response: 'pending', replyable: true }}
      anchor={ANCHOR}
      options={{ ...OPTIONS, actions: () => [] }}
      onClose={nothing}
    />
  ),
}

export const ICloudInvitation: Story = {
  render: (): JSX.Element => (
    <EventDetails
      event={{ ...EVENT, sourceId: 'icloud:lena/personal', editable: false, response: 'pending' }}
      anchor={ANCHOR}
      options={{ ...OPTIONS, actions: () => [] }}
      onClose={nothing}
    />
  ),
}

/** No text may run out of the popover, and the popover stays inside the window. */
export const LongText: Story = {
  render: (): JSX.Element => (
    <EventDetails
      event={{
        ...EVENT,
        title: 'A title that is far too long for one line of the popover and has to go on to the next one',
        location: `https://meet.example.com/join/${'a1b2c3d4'.repeat(20)}`,
        description: 'Agenda\n'.repeat(80),
      }}
      anchor={ANCHOR}
      options={OPTIONS}
      onClose={nothing}
    />
  ),
}
