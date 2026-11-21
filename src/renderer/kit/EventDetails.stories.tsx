import type { Meta, StoryObj } from '@storybook/react-vite'
import type { JSX } from 'react'

import type { CalendarEvent } from '../../shared/types'
import { EventDetails } from './EventDetails'
import type { DetailsOptions } from './EventDetails'

const meta = { title: 'Overlays/Event details', parameters: { layout: 'fullscreen' } } satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

const nothing = (): undefined => undefined
const later = async (): Promise<void> => undefined
const ANCHOR = new DOMRect(20, 20, 140, 60)

const OPTIONS: DetailsOptions = {
  describeSource: () => ({ calendar: 'Work', account: 'lena@studio.example', color: '#3b78e7' }),
  use24Hour: () => true,
  actions: () => [
    { label: 'Edit', run: later },
    { label: 'Delete', run: later },
    { label: 'Block on…', run: later },
  ],
  onReply: nothing,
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

/** An invitation with a call, a place, guests and a link to open it in Google Calendar. */
export const Invitation: Story = {
  render: (): JSX.Element => (
    <EventDetails
      event={{
        ...EVENT,
        response: 'pending',
        location: 'Room 4, second floor',
        videoUrl: 'https://meet.google.com/abc-defg-hij',
        url: 'https://calendar.google.com/event?eid=abc',
        description: 'Agenda\n1. The new event form\n2. Themes',
        guests: [
          { email: 'alicia@analog.example', name: 'Alicia Pérez', response: 'accepted', organizer: true },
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
