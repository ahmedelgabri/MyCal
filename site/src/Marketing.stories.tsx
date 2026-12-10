import type { Meta, StoryObj } from '@storybook/react-vite'
import type { JSX } from 'react'

import { stopClock, useStoryLook } from '../../.storybook/look'
import { MOCKUP_NOW } from '../../src/renderer/kit/window/story-data'
import { Marketing as Page } from './Marketing'

/** The page at the root of the published site (#293). The toolbar sets its theme and the hour of its sky. */
const meta = { title: 'Site', parameters: { layout: 'fullscreen' } } satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

function Site(): JSX.Element {
  const look = useStoryLook()
  return <Page hour={look.hour} />
}

export const Marketing: Story = {
  beforeEach: (): (() => void) => stopClock(MOCKUP_NOW),
  render: (): JSX.Element => <Site />,
}
