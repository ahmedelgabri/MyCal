import { Radio } from '@base-ui/react/radio'
import { RadioGroup } from '@base-ui/react/radio-group'
import { cn } from 'cn'
import type { JSX } from 'react'

import type { ThemeName } from '../settings'

/** The themes, with a line on what each is like. */
export const THEMES: { name: ThemeName; label: string; note: string }[] = [
  { name: 'classic', label: 'Classic', note: 'Plain and quiet.' },
  { name: 'daylight', label: 'Daylight', note: 'Cool paper, a warm sun.' },
  { name: 'pebble', label: 'Pebble', note: 'Soft, round, one violet.' },
  { name: 'dial', label: 'Dial', note: 'Hairlines and a serif.' },
]

/**
 * A small picture of the window in one theme. It carries the theme's mark, so everything in it takes
 * that theme's own tokens: the picture is right for any theme added later, with no drawing of its own.
 */
function Preview({ name }: { name: ThemeName }): JSX.Element {
  return (
    <span
      data-theme={name}
      aria-hidden
      className="grid h-[74px] grid-cols-[30%_1fr] overflow-hidden rounded-(--mc-r-m) bg-(--mc-canvas) shadow-[inset_0_0_0_1px_var(--mc-line)]"
    >
      <span className="grid content-start gap-1 bg-(--mc-side) p-1.5">
        <i className="h-1 w-2/3 rounded-full bg-(--mc-text-3)" />
        <i className="h-1 w-full rounded-full bg-(--mc-line-strong)" />
        <i className="h-1 w-4/5 rounded-full bg-(--mc-line-strong)" />
      </span>
      <span className="m-(--mc-main-inset) grid grid-cols-3 gap-1 rounded-[calc(var(--mc-main-r)/3)] bg-(--mc-grid) p-1.5">
        <i className="mt-2 h-5 rounded-[calc(var(--mc-ev-r)/2)] bg-[color-mix(in_oklab,var(--mc-accent)_30%,var(--mc-grid))]" />
        <i className="mt-5 h-7 rounded-[calc(var(--mc-ev-r)/2)] bg-[color-mix(in_oklab,var(--mc-now)_30%,var(--mc-grid))]" />
        <i className="mt-1 h-4 rounded-[calc(var(--mc-ev-r)/2)] bg-(--mc-accent)" />
      </span>
    </span>
  )
}

/**
 * The themes as pictures to pick from: one of them holds. Four across, the cards are too narrow for their
 * notes, which wrap unevenly and push the names apart; there one line under them gives the chosen one's.
 */
export function ThemePicker({
  value,
  onChange,
  across = 2,
}: {
  value: ThemeName
  onChange: (theme: ThemeName) => void
  /** How many stand in a row: two where there is room for large pictures, four in a wide, low place. */
  across?: 2 | 4
}): JSX.Element {
  const wide = across === 4
  const chosen = THEMES.find((theme) => theme.name === value)
  const group = (
    <RadioGroup
      aria-label="Theme"
      value={value}
      onValueChange={onChange}
      className={cn('grid gap-2.5 text-(length:--mc-control-text)', across === 4 ? 'grid-cols-4' : 'grid-cols-2')}
    >
      {THEMES.map(({ name, label, note }) => (
        <Radio.Root
          key={name}
          value={name}
          aria-label={label}
          className="grid gap-1.5 rounded-(--mc-r-l) p-2 text-left shadow-[inset_0_0_0_1px_var(--mc-line)] outline-none select-none hover:bg-(--mc-hover) focus-visible:ring-2 focus-visible:ring-(--mc-ring) data-checked:bg-(--mc-selected) data-checked:shadow-[inset_0_0_0_1.5px_var(--mc-accent)]"
        >
          <Preview name={name} />
          <span className="grid px-0.5">
            <b className="font-semibold">{label}</b>
            {!wide && <small className="text-xs text-(--mc-text-2)">{note}</small>}
          </span>
        </Radio.Root>
      ))}
    </RadioGroup>
  )
  if (!wide || !chosen) return group
  return (
    <div className="grid gap-2">
      {group}
      <p className="text-xs text-(--mc-text-2)">
        <b className="font-semibold text-(--mc-text)">{chosen.label}:</b> {chosen.note.toLowerCase()}
      </p>
    </div>
  )
}
