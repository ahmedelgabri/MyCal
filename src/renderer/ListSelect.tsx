import type { JSX } from 'react'

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './components/ui/select'

/** A list to pick one option from, named by `label` for screen readers and tests. */
export function ListSelect<Value extends string>({
  label,
  name,
  value,
  options,
  onChange,
  className,
}: {
  label: string
  name?: string
  value: Value
  options: { label: string; value: Value }[]
  onChange: (value: Value) => void
  className?: string
}): JSX.Element {
  return (
    <Select
      name={name}
      items={options}
      value={value}
      onValueChange={(next) => {
        if (next !== null) onChange(next)
      }}
    >
      <SelectTrigger aria-label={label} className={className}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
