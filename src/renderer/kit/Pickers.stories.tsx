import type { Meta, StoryObj } from '@storybook/react-vite'
import type { JSX } from 'react'

import { type, withSteps } from './overlay-story'
import { ColorPicker, ZonePicker } from './Pickers'

const meta = { title: 'Overlays/Pickers', parameters: { layout: 'fullscreen' } } satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

const nothing = (): undefined => undefined
const ANCHOR = new DOMRect(120, 30, 24, 24)

export const CalendarColor: Story = {
  render: (): JSX.Element => <ColorPicker anchor={ANCHOR} current="#039be5" close={nothing} />,
}

/** Type "san" or "gmt+2" to search. */
export const TimeZone: Story = {
  render: (): JSX.Element => <ZonePicker anchor={ANCHOR} use24Hour close={nothing} />,
}

/** "san" typed: the zones whose city starts so, each with its offset and the time there now. */
export const TimeZoneFound: Story = {
  render: (): JSX.Element => <ZonePicker anchor={ANCHOR} use24Hour close={nothing} />,
  ...withSteps(async (root) => type(root, 'Search time zones', 'san')),
}
