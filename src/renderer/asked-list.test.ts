import { Effect } from 'effect'
import { AtomRegistry } from 'effect/reactivity'
import { describe, expect, it, vi } from 'vitest'

import { answerOf, askAgain, askedList } from './asked-list'

describe('askAgain', () => {
  it('asks again when a request for the list still runs, as that one may be from before a change', async () => {
    const before = Promise.withResolvers<string[]>()
    const ask = vi.fn<() => Promise<string[]>>()
    ask.mockResolvedValueOnce(['a', 'b'])
    ask.mockReturnValueOnce(before.promise)
    ask.mockResolvedValueOnce(['a'])
    const registry = AtomRegistry.make()
    const list = askedList(Effect.promise(ask))
    await Effect.runPromise(askAgain(registry, list))

    // A refresh starts; b is removed while it runs, and the list is asked for again.
    const running = Effect.runPromise(askAgain(registry, list))
    const afterRemoval = Effect.runPromise(askAgain(registry, list))
    before.resolve(['a', 'b'])
    await Promise.all([running, afterRemoval])

    expect(registry.get(answerOf(list))).toEqual(['a'])
  })
})
