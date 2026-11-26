import { Radio } from '@base-ui/react/radio'
import { RadioGroup } from '@base-ui/react/radio-group'
import { useState } from 'react'
import type { JSX } from 'react'

import type { EditScope } from '../../../shared/types'
import { Button } from '../Button'
import { Dialog, DialogActions } from '../Dialog'
import { Tick } from '../icons'
import type { Close } from './FormDialog'

const SCOPES: { value: EditScope; label: string }[] = [
  { value: 'this', label: 'This event' },
  { value: 'all', label: 'All events' },
]

/** Asks what to delete of a repeating event, named by its title: one red button deletes what is ticked. */
export function DeleteRecurring({ title, onAnswer }: { title: string; onAnswer: Close<EditScope> }): JSX.Element {
  const [scope, setScope] = useState<EditScope>('this')
  return (
    <Dialog
      title={`Delete “${title}”?`}
      description="It repeats. Choose what to delete."
      onClose={() => {
        onAnswer(null)
      }}
    >
      <RadioGroup aria-label="What to delete" value={scope} onValueChange={setScope} className="grid gap-px">
        {SCOPES.map(({ value, label }) => (
          <Radio.Root
            key={value}
            value={value}
            className="flex min-h-7 items-center justify-between rounded-(--mc-r-s) px-2 text-(length:--mc-control-text) outline-none select-none hover:bg-(--mc-hover) focus-visible:ring-2 focus-visible:ring-(--mc-ring) data-checked:bg-(--mc-selected)"
          >
            {label}
            <Radio.Indicator>
              <Tick className="size-3.5 stroke-2 text-(--mc-accent)" />
            </Radio.Indicator>
          </Radio.Root>
        ))}
      </RadioGroup>
      <DialogActions>
        <Button
          onClick={() => {
            onAnswer(null)
          }}
        >
          Cancel
        </Button>
        <Button
          look="danger"
          onClick={() => {
            onAnswer(scope)
          }}
        >
          Delete
        </Button>
      </DialogActions>
    </Dialog>
  )
}
