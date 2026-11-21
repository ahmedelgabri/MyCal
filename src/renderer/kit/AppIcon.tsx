import { Radio } from '@base-ui/react/radio'
import { RadioGroup } from '@base-ui/react/radio-group'
import type { JSX } from 'react'

import { HORIZON, ICON_SIZE, ICONS, LINES, SUN, TILE, type IconColors } from '../app-icon'
import type { ThemeName } from '../settings'
import { THEMES } from './ThemePicker'

/** MyCal's icon in one set of colors: the tile with the sun on its horizon. */
export function AppIcon({ colors, size }: { colors: IconColors; size: number }): JSX.Element {
  const { ground, land, sun } = colors
  return (
    <svg
      viewBox={`0 0 ${ICON_SIZE} ${ICON_SIZE}`}
      // As styles, not attributes: the stylesheet gives every svg a size and a stroke, and it wins over attributes.
      style={{ width: size, height: size, stroke: 'none', flex: 'none' }}
      aria-hidden
    >
      {/* The colors are styles, so one that follows light and dark with light-dark() works too. */}
      <path d={TILE} style={{ fill: ground }} />
      <path d={SUN} style={{ fill: sun }} fillRule="evenodd" />
      <path d={LINES} style={{ fill: land }} />
      <rect
        x={HORIZON.x}
        y={HORIZON.y}
        width={HORIZON.width}
        height={HORIZON.height}
        rx={HORIZON.radius}
        style={{ fill: land }}
      />
    </svg>
  )
}

/**
 * The drawing without its tile, for the logo beside the name. It takes its two colors from
 * `--logo-sun` and `--logo-land`, which each theme sets.
 */
export function Mark({ className }: { className?: string }): JSX.Element {
  return (
    <svg viewBox="96 83 835 833" className={className} style={{ stroke: 'none' }} aria-hidden>
      <path d={SUN} fill="var(--logo-sun)" fillRule="evenodd" />
      <path d={LINES} fill="var(--logo-land)" />
      <rect
        x={HORIZON.x}
        y={HORIZON.y}
        width={HORIZON.width}
        height={HORIZON.height}
        rx={HORIZON.radius}
        fill="var(--logo-land)"
      />
    </svg>
  )
}

/** Which icon the Dock shows: the theme's own, or one theme's whatever the theme is. */
export type IconChoice = 'theme' | ThemeName

/** An icon's light and dark side by side, as the Dock shows one or the other. */
function Pair({ theme }: { theme: ThemeName }): JSX.Element {
  return (
    <span className="flex gap-1">
      <AppIcon colors={ICONS[theme].light} size={36} />
      <AppIcon colors={ICONS[theme].dark} size={36} />
    </span>
  )
}

/**
 * The icons to pick from, each as its light and dark pair. The first choice follows the theme; `theme`
 * is the one MyCal has now, so that choice shows what it gives today.
 */
export function IconPicker({
  value,
  theme,
  onChange,
}: {
  value: IconChoice
  theme: ThemeName
  onChange: (icon: IconChoice) => void
}): JSX.Element {
  const choices: { value: IconChoice; label: string; shown: ThemeName }[] = [
    { value: 'theme', label: 'As the theme', shown: theme },
    ...THEMES.map(({ name, label }) => ({ value: name, label, shown: name })),
  ]
  return (
    <RadioGroup
      aria-label="Icon"
      value={value}
      onValueChange={onChange}
      className="grid grid-cols-5 gap-2 text-(length:--mc-control-text)"
    >
      {choices.map((choice) => (
        <Radio.Root
          key={choice.value}
          value={choice.value}
          aria-label={choice.label}
          className="grid justify-items-center gap-1 rounded-(--mc-r-l) p-2 shadow-[inset_0_0_0_1px_var(--mc-line)] outline-none select-none hover:bg-(--mc-hover) focus-visible:ring-2 focus-visible:ring-(--mc-ring) data-checked:bg-(--mc-selected) data-checked:shadow-[inset_0_0_0_1.5px_var(--mc-accent)]"
        >
          <Pair theme={choice.shown} />
          <span className="text-xs">{choice.label}</span>
        </Radio.Root>
      ))}
    </RadioGroup>
  )
}
