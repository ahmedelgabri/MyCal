import type { Meta, StoryObj } from '@storybook/react-vite'
import { useState, type JSX } from 'react'

import { ICONS } from '../app-icon'
import { AppIcon, IconPicker, Mark, type IconChoice } from './AppIcon'
import { THEMES } from './ThemePicker'

const meta = { title: 'Brand/App icon' } satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

/** Each theme's icon for a light and a dark Mac, and at the sizes macOS shows it: 48, 32 and 16 points. */
export const EveryTheme: Story = {
  render: (): JSX.Element => (
    <div className="grid gap-5 text-(length:--mc-control-text)">
      {THEMES.map(({ name, label }) => (
        <div key={name} className="flex items-center gap-4">
          <span className="w-16 font-medium">{label}</span>
          <AppIcon colors={ICONS[name].light} size={96} />
          <AppIcon colors={ICONS[name].dark} size={96} />
          <AppIcon colors={ICONS[name].light} size={48} />
          <AppIcon colors={ICONS[name].dark} size={32} />
          <AppIcon colors={ICONS[name].light} size={16} />
        </div>
      ))}
    </div>
  ),
}

function Picker(): JSX.Element {
  const [icon, setIcon] = useState<IconChoice>('theme')
  return <IconPicker value={icon} theme="classic" onChange={setIcon} />
}

/** The choice in Settings, in the light or dark of the toolbar. "Theme" shows the icon of the theme MyCal has. */
export const Choice: Story = { render: (): JSX.Element => <Picker /> }

/** The drawing without its tile, as the logo has it. Its colors come from the theme in the toolbar. */
export const TheMark: Story = {
  render: (): JSX.Element => (
    <span className="logo">
      <Mark className="size-12" />
    </span>
  ),
}
