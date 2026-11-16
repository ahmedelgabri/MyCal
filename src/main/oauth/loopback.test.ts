import { afterEach, describe, expect, it } from 'vitest'

import { startLoopbackReceiver, type LoopbackReceiver } from './loopback'

async function redirect(to: LoopbackReceiver, query: string): Promise<Response> {
  return fetch(`http://127.0.0.1:${to.port}/?${query}`)
}

describe('loopback receiver', () => {
  let receiver: LoopbackReceiver | undefined

  afterEach(() => receiver?.close())

  it('resolves with the code when the state matches', async () => {
    receiver = await startLoopbackReceiver('s1')
    await redirect(receiver, 'code=abc&state=s1')
    await expect(receiver.code).resolves.toBe('abc')
  })

  it('rejects when the state does not match', async () => {
    receiver = await startLoopbackReceiver('s1')
    await redirect(receiver, 'code=abc&state=other')
    await expect(receiver.code).rejects.toThrow('state mismatch')
  })

  it('rejects with the provider error description', async () => {
    receiver = await startLoopbackReceiver('s1')
    await redirect(receiver, 'error=access_denied&error_description=User+said+no&state=s1')
    await expect(receiver.code).rejects.toThrow('User said no')
  })

  it('ignores requests to other paths such as the favicon', async () => {
    receiver = await startLoopbackReceiver('s1')
    const favicon = await fetch(`http://127.0.0.1:${receiver.port}/favicon.ico`)
    expect(favicon.status).toBe(404)

    await redirect(receiver, 'code=abc&state=s1')
    await expect(receiver.code).resolves.toBe('abc')
  })
})
