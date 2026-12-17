import { it } from '@effect/vitest'
import { Effect } from 'effect'
import { expect } from 'vitest'

import { davReport } from './dav'

it.effect('rejects a truncated iCloud report as a bad answer, not a defect', () =>
  Effect.gen(function* () {
    const response = new Response('<multistatus xmlns="DAV:"><response>', { status: 207 })
    const error = yield* Effect.flip(davReport(response))
    expect(error._tag).toBe('BadAnswer')
  }),
)
