import type { Meta, StoryObj } from '@storybook/react-vite'
import type { JSX } from 'react'

/** The design mockup, the spec for the UI. Served by Storybook from docs/design; a relative path works on the published site too. */
const meta = { title: 'Design/Mockup', parameters: { layout: 'fullscreen' } } satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

export const Mockup: Story = {
  render: (): JSX.Element => (
    <iframe
      title="MyCal design mockup"
      src="design/directions.html"
      style={{ width: '100%', height: '100vh', border: 0 }}
    />
  ),
}
