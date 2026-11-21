import type { Meta, StoryObj } from '@storybook/react-vite'
import type { JSX } from 'react'

const COLORS = [
  ['canvas', 'The ground of the window'],
  ['side', 'The sidebar'],
  ['card', 'A raised part of the window'],
  ['surface', 'A dialog, a popover, a menu'],
  ['field', 'A field, and a quiet button'],
  ['line', 'A hairline'],
  ['line-strong', 'The edge of a field'],
  ['text', 'Text'],
  ['text-2', 'Text of less weight'],
  ['text-3', 'The faintest text'],
  ['accent', 'The button that acts'],
  ['on-accent', 'Text on that button'],
  ['link', 'Text that opens a page'],
  ['now', 'Today, and the line of the present time'],
  ['bad', 'An error, and an action that removes'],
  ['hover', 'Under the pointer'],
  ['selected', 'The chosen one'],
  ['ring', 'Keyboard focus'],
] as const

const RADII = ['r-s', 'r-m', 'r-l', 'r-xl'] as const

function Tokens(): JSX.Element {
  return (
    <div className="grid max-w-3xl gap-8 p-6 text-sm">
      <section className="grid grid-cols-2 gap-x-8 gap-y-3">
        {COLORS.map(([name, use]) => (
          <div key={name} className="flex items-center gap-3">
            <span
              className="size-9 shrink-0 rounded-(--mc-r-m) shadow-[inset_0_0_0_1px_var(--mc-line-strong)]"
              style={{ background: `var(--mc-${name})` }}
            />
            <span className="grid">
              <code>--mc-{name}</code>
              <span className="text-(--mc-text-2)">{use}</span>
            </span>
          </div>
        ))}
      </section>
      <section className="flex gap-6">
        {RADII.map((name) => (
          <div key={name} className="grid justify-items-center gap-2">
            <span
              className="size-16 bg-(--mc-field) shadow-[inset_0_0_0_1px_var(--mc-line-strong)]"
              style={{ borderRadius: `var(--mc-${name})` }}
            />
            <code>--mc-{name}</code>
          </div>
        ))}
        <div className="grid justify-items-center gap-2">
          <span className="size-16 rounded-(--mc-r-l) bg-(--mc-surface) shadow-(--mc-shadow)" />
          <code>--mc-shadow</code>
        </div>
      </section>
      <section className="grid gap-1">
        <span className="font-(family-name:--mc-display) text-2xl font-semibold">November 2026</span>
        <span>Design review, Tuesday 24 November, 14:00 to 15:00</span>
        <code>--mc-display, --mc-font</code>
      </section>
    </div>
  )
}

const meta = { title: 'Tokens', component: Tokens } satisfies Meta<typeof Tokens>
export default meta

export const All: StoryObj<typeof meta> = {}
