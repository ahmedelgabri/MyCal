import type { Meta, StoryObj } from '@storybook/react-vite'
import { useState, type JSX } from 'react'

import type { ThemeName } from '../settings'
import { ThemePicker } from './ThemePicker'

const meta = { title: 'Primitives/Theme picker' } satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

function Picker(): JSX.Element {
  const [theme, setTheme] = useState<ThemeName>('classic')
  return (
    <div className="w-[26rem]">
      <ThemePicker value={theme} onChange={setTheme} />
    </div>
  )
}

/** Each picture is drawn with its own theme's tokens, whatever theme the toolbar has. Click one. */
export const Themes: Story = { render: (): JSX.Element => <Picker /> }
