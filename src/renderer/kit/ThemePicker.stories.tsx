import type { Meta, StoryObj } from '@storybook/react-vite'
import type { JSX } from 'react'

import { useToolbarTheme } from '../../../.storybook/toolbar-theme'
import { ThemePicker } from './ThemePicker'

const meta = { title: 'Primitives/Theme picker' } satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

function Picker(): JSX.Element {
  const [theme, setTheme] = useToolbarTheme()
  return (
    <div className="w-[26rem]">
      <ThemePicker value={theme} onChange={setTheme} />
    </div>
  )
}

/** Each picture is drawn with its own theme's tokens. Click one: the theme of the toolbar changes with it. */
export const Themes: Story = { render: (): JSX.Element => <Picker /> }

function Row(): JSX.Element {
  const [theme, setTheme] = useToolbarTheme()
  return (
    <div className="w-[34rem]">
      <ThemePicker across={4} value={theme} onChange={setTheme} />
    </div>
  )
}

/** Four in a row, as Settings shows them. */
export const InARow: Story = { render: (): JSX.Element => <Row /> }
