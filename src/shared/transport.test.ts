import { expect, it } from '@effect/vitest'
import { Schema } from 'effect'

import { REQUEST_ARGS } from './api'
import { packArgs } from './transport'

const roundTrip = (args: unknown[]): unknown[] => {
  const wire = JSON.parse(JSON.stringify(packArgs(args))) as ReturnType<typeof packArgs>
  return wire.args.map((value, index) => (wire.missing.includes(index) ? undefined : value))
}

it('keeps missing middle arguments distinct from explicit clears across JSON', () => {
  const deletion = ['calendar', 'event', 'start', 'all', undefined, 'revision', 'uid']
  expect(Schema.decodeUnknownSync(REQUEST_ARGS.deleteEvent)(roundTrip(deletion))).toEqual(deletion)
  expect(Schema.decodeUnknownSync(REQUEST_ARGS.saveGoogleClient)(roundTrip([null]))).toEqual([null])
})
