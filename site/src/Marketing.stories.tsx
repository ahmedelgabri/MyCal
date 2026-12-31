import './marketing.css'
import type { Meta, StoryObj } from '@storybook/react-vite'
import type { JSX } from 'react'

import { stopClock } from '../../.storybook/look'
import { useToolbarTheme } from '../../.storybook/toolbar-theme'
import { UP_NEXT_NOW } from '../../src/renderer/kit/window/story-data'
import { Marketing as Page } from './Marketing'
import { Trial } from './Trial'

const meta = { title: 'Site', parameters: { layout: 'fullscreen' } } satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

function Site(): JSX.Element {
  const [theme, setTheme] = useToolbarTheme()
  return (
    <Page theme={theme} onThemeChange={setTheme}>
      <Trial />
    </Page>
  )
}

export const Marketing: Story = {
  beforeEach: (): (() => void) => stopClock(UP_NEXT_NOW),
  render: (): JSX.Element => <Site />,
}
