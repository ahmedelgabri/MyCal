import type { JSX, KeyboardEvent, ReactNode } from 'react'

import { cn } from './cn'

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

function moveRadio<Value extends string>(
  event: KeyboardEvent<HTMLButtonElement>,
  options: Choice<Value>[],
  index: number,
  onChange: (value: Value) => void,
): void {
  const step =
    event.key === 'ArrowRight' || event.key === 'ArrowDown'
      ? 1
      : event.key === 'ArrowLeft' || event.key === 'ArrowUp'
        ? -1
        : 0
  if (step === 0 || options.length === 0) return
  event.preventDefault()
  const nextIndex = (index + step + options.length) % options.length
  const next = options[nextIndex]
  if (!next) return
  onChange(next.value)
  const group = event.currentTarget.closest('[role="radiogroup"]')
  const target = group?.querySelectorAll<HTMLButtonElement>('[role="radio"]')[nextIndex]
  target?.focus()
}

function RadioButton<Value extends string>({
  option,
  options,
  index,
  checked,
  focusable,
  onChange,
  className,
  children,
}: {
  option: Choice<Value>
  options: Choice<Value>[]
  index: number
  checked: boolean
  focusable: boolean
  onChange: (value: Value) => void
  className: string
  children: ReactNode
}): JSX.Element {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={checked}
      data-checked={checked ? '' : undefined}
      tabIndex={focusable ? 0 : -1}
      onClick={() => onChange(option.value)}
      onKeyDown={(event) => moveRadio(event, options, index, onChange)}
      className={className}
    >
      {children}
    </button>
  )
}

/** One of a few, each on a line of its own: for choices that need a sentence. */
export function Choices<Value extends string>({
  label,
  value,
  options,
  onChange,
  className,
}: Props<Value>): JSX.Element {
  const hasSelected = options.some((option) => option.value === value)
  return (
    <div role="radiogroup" aria-label={label} className={cn('grid gap-2 text-(length:--mc-control-text)', className)}>
      {options.map((option, index) => {
        const checked = option.value === value
        return (
          <label key={option.value} className="flex items-start gap-2">
            <RadioButton
              option={option}
              options={options}
              index={index}
              checked={checked}
              focusable={checked || (!hasSelected && index === 0)}
              onChange={onChange}
              className="mt-px flex size-4 shrink-0 items-center justify-center rounded-full bg-(--mc-button) shadow-[inset_0_0_0_1px_var(--mc-line-strong)] outline-none focus-visible:ring-2 focus-visible:ring-(--mc-ring) data-checked:bg-(--mc-accent) data-checked:shadow-none"
            >
              {checked && <span className="size-2 rounded-full bg-(--mc-on-accent)" />}
            </RadioButton>
            <span className="grid">
              {option.label}
              {option.hint !== undefined && <span className="text-(--mc-text-2)">{option.hint}</span>}
            </span>
          </label>
        )
      })}
    </div>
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
  const hasSelected = options.some((option) => option.value === value)
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={cn(
        'mc-seg relative inline-flex gap-0.5 rounded-(--mc-r-m) bg-(--mc-field) p-0.5',
        small ? 'text-xs' : 'text-(length:--mc-control-text)',
        className,
      )}
    >
      {hasSelected && (
        <span
          aria-hidden
          className="mc-seg-thumb absolute rounded-[calc(var(--mc-r-m)-2px)] bg-(--mc-surface) shadow-[0_0_0_1px_var(--mc-line-strong)]"
        />
      )}
      {options.map((option, index) => {
        const checked = option.value === value
        return (
          <RadioButton
            key={option.value}
            option={option}
            options={options}
            index={index}
            checked={checked}
            focusable={checked || (!hasSelected && index === 0)}
            onChange={onChange}
            className={cn(
              'relative flex items-center justify-center rounded-[calc(var(--mc-r-m)-2px)] whitespace-nowrap text-(--mc-text-2) outline-none select-none focus-visible:ring-2 focus-visible:ring-(--mc-ring) data-checked:font-medium data-checked:text-(--mc-text)',
              small ? 'h-auto px-2 py-0.5' : 'h-[calc(var(--mc-control-h)-4px)] px-2.5',
            )}
          >
            {option.label}
          </RadioButton>
        )
      })}
    </div>
  )
}
