import { Radio } from '@base-ui/react/radio'
import { RadioGroup } from '@base-ui/react/radio-group'
import { cn } from 'cn'
import type { JSX } from 'react'

export interface Choice<Value extends string> {
  value: Value
  label: string
  /** One line under the label that says what the choice does. */
  hint?: string
}

interface Props<Value extends string> {
  /** What the choice is about, for screen readers and tests. */
  label: string
  value: Value
  options: Choice<Value>[]
  onChange: (value: Value) => void
  className?: string
}

/** One of a few, each on a line of its own: for choices that need a sentence. */
export function Choices<Value extends string>({
  label,
  value,
  options,
  onChange,
  className,
}: Props<Value>): JSX.Element {
  return (
    <RadioGroup
      aria-label={label}
      value={value}
      onValueChange={onChange}
      className={cn('grid gap-2 text-(length:--mc-control-text)', className)}
    >
      {options.map((option) => (
        <label key={option.value} className="flex items-start gap-2">
          <Radio.Root
            value={option.value}
            className="mt-px flex size-4 shrink-0 items-center justify-center rounded-full bg-(--mc-button) shadow-[inset_0_0_0_1px_var(--mc-line-strong)] outline-none focus-visible:ring-2 focus-visible:ring-(--mc-ring) data-checked:bg-(--mc-accent) data-checked:shadow-none"
          >
            <Radio.Indicator className="size-2 rounded-full bg-(--mc-on-accent)" />
          </Radio.Root>
          <span className="grid">
            {option.label}
            {option.hint !== undefined && <span className="text-(--mc-text-2)">{option.hint}</span>}
          </span>
        </label>
      ))}
    </RadioGroup>
  )
}

/** One of two or three short words, all in view: a view, a theme, busy or free. */
export function Segmented<Value extends string>({
  label,
  value,
  options,
  onChange,
  small = false,
  className,
}: Props<Value> & {
  /** For a line in a list, where a full-size control would make the line taller. */
  small?: boolean
}): JSX.Element {
  return (
    <RadioGroup
      aria-label={label}
      value={value}
      onValueChange={onChange}
      className={cn(
        'mc-seg relative inline-flex gap-0.5 rounded-(--mc-r-m) bg-(--mc-field) p-0.5 text-(length:--mc-control-text)',
        small && 'text-xs',
        className,
      )}
    >
      {options.some((option) => option.value === value) && (
        <span
          aria-hidden
          className="mc-seg-thumb absolute rounded-[calc(var(--mc-r-m)-2px)] bg-(--mc-surface) shadow-[0_0_0_1px_var(--mc-line-strong)]"
        />
      )}
      {options.map((option) => (
        <Radio.Root
          key={option.value}
          value={option.value}
          className={cn(
            'relative flex h-[calc(var(--mc-control-h)-4px)] items-center justify-center rounded-[calc(var(--mc-r-m)-2px)] px-2.5 whitespace-nowrap text-(--mc-text-2) outline-none select-none focus-visible:ring-2 focus-visible:ring-(--mc-ring) data-checked:font-medium data-checked:text-(--mc-text)',
            small && 'h-auto px-2 py-0.5',
          )}
        >
          {option.label}
        </Radio.Root>
      ))}
    </RadioGroup>
  )
}
