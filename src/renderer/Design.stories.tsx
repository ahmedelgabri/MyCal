import type { Meta, StoryObj } from '@storybook/react-vite'
import { Effect } from 'effect'
import type { JSX } from 'react'
import { expect, userEvent, within } from 'storybook/test'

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
  play: async ({ canvas }) => {
    // The full-screen calendar can render correctly while its embedded frame clips the toolbar.
    const year = canvas.getByText('Year view', { selector: 'h2' }).closest('section')
    const toolbar = year?.querySelector('header')
    return expect(toolbar).toHaveProperty('clientWidth', year?.clientWidth)
  },
}

export const Drafts: Story = {
  beforeEach: (): (() => void) => stopClock(MOCKUP_NOW),
  render: DraftsPage,
  ...withSteps((root) =>
    Effect.tryPromise(async () => {
      const page = within(root)
      await userEvent.click(await page.findByRole('button', { name: 'Dismiss update' }))
      await userEvent.click(page.getByRole('menuitem', { name: /Restart to Update/u }))
      await expect(page.getByText(/Restart selected/u)).toBeVisible()
      await userEvent.click(page.getByRole('button', { name: 'Reset preview' }))
    }),
  ),
}
