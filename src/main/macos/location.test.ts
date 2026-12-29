import { Effect } from 'effect'
import { expect, it, onTestFinished, vi } from 'vitest'

import type { HelperFailed } from '../../shared/errors'
import { macModule } from './location'

function readFailure(secondaryDates: () => string): HelperFailed {
  const open = vi.spyOn(process, 'dlopen').mockImplementation((module) => {
    Object.assign(module, { exports: { secondaryDates } })
  })
  onTestFinished(() => open.mockRestore())
  const read = macModule('location.node').secondaryDates('hebrew', 'en-GB', 20768)
  return Effect.runSync(Effect.flip(read))
}

it.each(['not JSON', '[]'])('rejects an unreadable or incomplete date block: %s', (answer) => {
  expect(readFailure(() => answer)).toMatchObject({ _tag: 'HelperFailed', command: 'secondaryDates' })
})

it('keeps the native calendar error in the typed failure', () => {
  const failure = readFailure(() => {
    throw new Error('Calendar unavailable')
  })
  expect(failure).toMatchObject({ _tag: 'HelperFailed', message: 'Calendar unavailable' })
})
