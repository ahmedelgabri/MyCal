import type { Meta, StoryObj } from '@storybook/react-vite'
import type { JSX } from 'react'

import { stopClock } from '../../.storybook/look'
import { Mockup as Page } from './design/Mockup'
import { MOCKUP_NOW } from './kit/window/story-data'

/**
 * The design mockup, the spec for the UI, drawn with the kit. Designs not built yet are drafts in plain
 * HTML, served by Storybook from docs/design; a relative path works on the published site too.
 */
const meta = { title: 'Design', parameters: { layout: 'fullscreen' } } satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

/** The calendars stand on Friday 20 November 2026 at 11:18, so the same events are past at every visit. */
export const Mockup: Story = {
  beforeEach: (): (() => void) => stopClock(MOCKUP_NOW),
  render: (): JSX.Element => <Page />,
}

const draft = (title: string, src: string): Story => ({
  render: (): JSX.Element => <iframe title={title} src={src} style={{ width: '100%', height: '100vh', border: 0 }} />,
})

export const Drafts: Story = draft('MyCal design drafts', 'design/drafts.html')

/** The page at the root of the published site, before it is built (#293). */
export const Marketing: Story = draft('MyCal marketing page draft', 'design/marketing.html')
