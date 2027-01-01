import type { Meta, StoryObj } from '@storybook/react-vite'
import { Effect } from 'effect'
import type { JSX } from 'react'
import { expect, waitFor, within } from 'storybook/test'

import { stopClock } from '../../.storybook/look'
import { DraftsPage } from './design/Drafts'
import { Mockup as Page } from './design/Mockup'
import { withSteps } from './kit/overlay-story'
import { MOCKUP_NOW } from './kit/window/story-data'

const meta = { title: 'Design', parameters: { layout: 'fullscreen' } } satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

/** The calendars stand on Friday 20 November 2026 at 11:18, so the same events are past at every visit. */
export const Mockup: Story = {
  beforeEach: (): (() => void) => stopClock(MOCKUP_NOW),
  render: (): JSX.Element => <Page />,
  ...withSteps((root) =>
    Effect.tryPromise(async () => {
      const canvas = within(root)
      // The full-screen calendar can render correctly while its embedded frame clips the toolbar.
      const year = canvas.getByText('Year view', { selector: 'h2' }).closest('section')
      const toolbar = year?.querySelector('header')
      await expect(toolbar).toHaveProperty('clientWidth', year?.clientWidth)
      await expect(canvas.getByLabelText('Up next')).toHaveTextContent('in 30 min')
      await waitFor(async () => expect(canvas.getByRole('tab', { name: 'About' })).toBeVisible())
      await expect(canvas.getByRole('link', { name: 'Update Ready' })).toHaveAttribute(
        'href',
        './?path=/story/window-whole-window--update-ready',
      )
    }),
  ),
}

export const Drafts: Story = { render: DraftsPage }
