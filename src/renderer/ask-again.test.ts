import { QueryClient } from '@tanstack/react-query'
import { describe, expect, it, vi } from 'vitest'

import { askAgain } from './ask-again'

const LIST = ['list']

describe('askAgain', () => {
  it('asks again when a request for the list still runs, as that one may be from before a change', async () => {
    const before = Promise.withResolvers<string[]>()
    const queryFn = vi.fn<() => Promise<string[]>>()
    queryFn.mockResolvedValueOnce(['a', 'b'])
    queryFn.mockReturnValueOnce(before.promise)
    queryFn.mockResolvedValueOnce(['a'])
    const client = new QueryClient()
    const query = { queryKey: LIST, queryFn }
    await askAgain(client, query)

    // A refresh starts; b is removed while it runs, and the list is asked for again.
    const running = askAgain(client, query)
    const afterRemoval = askAgain(client, query)
    before.resolve(['a', 'b'])
    await Promise.all([running, afterRemoval])

    expect(client.getQueryData(LIST)).toEqual(['a'])
  })
})
