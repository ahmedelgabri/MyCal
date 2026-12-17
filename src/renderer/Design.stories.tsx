import type { Meta, StoryObj } from '@storybook/react-vite'
import type { JSX } from 'react'

import { stopClock } from '../../.storybook/look'
import { DraftsPage } from './design/Drafts'
import { Mockup as Page } from './design/Mockup'
import { MOCKUP_NOW } from './kit/window/story-data'

const meta = { title: 'Design', parameters: { layout: 'fullscreen' } } satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

/** The calendars stand on Friday 20 November 2026 at 11:18, so the same events are past at every visit. */
export const Mockup: Story = {
  beforeEach: (): (() => void) => stopClock(MOCKUP_NOW),
  render: (): JSX.Element => <Page />,
}

export const Drafts: Story = { render: DraftsPage }
