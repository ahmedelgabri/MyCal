import { Effect, Schema } from 'effect'
import { describe, expect, it } from 'vitest'

import { helperJson, runHelper } from './eventkit'

describe('runHelper', () => {
  it('does not crash when the helper exits before reading its input', async () => {
    // `true` ignores stdin and exits at once, so writing a large input hits a closed pipe (EPIPE).
    await expect(Effect.runPromise(runHelper('/usr/bin/true', [], 'x'.repeat(4 * 1024 * 1024)))).resolves.toBe('')
  })
})

describe('helperJson', () => {
  // `echo` prints its argument, as the helper prints its answer.
  const Status = Schema.Struct({ status: Schema.Literals(['granted', 'denied']) })

  it('reads an answer with its schema', async () => {
    await expect(Effect.runPromise(helperJson('/bin/echo', ['{"status":"granted"}'], Status))).resolves.toEqual({
      status: 'granted',
    })
  })

  it('fails with HelperFailed on an answer MyCal cannot read', async () => {
    const failure = await Effect.runPromise(Effect.flip(helperJson('/bin/echo', ['{"status":"later"}'], Status)))
    expect(failure._tag).toBe('HelperFailed')
    expect(failure.message).toContain('MyCal cannot read')
  })
})
