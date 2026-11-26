import { Effect } from 'effect'
import { expect, it, vi } from 'vitest'

import { davClient } from './dav'
import { requestPrincipal } from './discovery'

const run = Effect.runPromise
const credentials = { email: 'scratch@example.com', password: 'test-password' }
const discover = async (send: typeof fetch): Promise<{ url: string; response: Response }> =>
  run(requestPrincipal(davClient(credentials, send)))

it('preserves PROPFIND and credentials on a redirect to an iCloud partition', async () => {
  const send = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.redirect('https://p42-caldav.icloud.com:443/principal', 307))
    .mockResolvedValueOnce(new Response('<test/>', { status: 207 }))
  const result = await discover(send)
  expect(result.url).toBe('https://p42-caldav.icloud.com/principal')
  expect(result.response.status).toBe(207)
  for (const [, init] of send.mock.calls) {
    expect(init).toMatchObject({
      method: 'PROPFIND',
      redirect: 'manual',
    })
    const headers = new Headers(init?.headers)
    expect(headers.get('Depth')).toBe('0')
    expect(headers.get('Authorization')).toBe(
      `Basic ${Buffer.from('scratch@example.com:test-password').toString('base64')}`,
    )
    expect(init?.body).toContain('current-user-principal')
  }
})

it.each([
  'https://caldav.icloud.com.example.org/',
  'http://caldav.icloud.com/',
  'https://caldav.icloud.com:9443/',
  'https://user@caldav.icloud.com/',
])('does not forward credentials to %s', async (location) => {
  const send = vi.fn<typeof fetch>().mockResolvedValue(Response.redirect(location))
  await expect(discover(send)).rejects.toThrow('redirect')
  expect(send).toHaveBeenCalledTimes(1)
})

it('falls back to the root only when the discovery route is unsupported', async () => {
  const send = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(new Response(null, { status: 405 }))
    .mockResolvedValueOnce(new Response(null, { status: 401 }))
  const result = await discover(send)
  expect(result.url).toBe('https://caldav.icloud.com/')
  expect(result.response.status).toBe(401)
  expect(send).toHaveBeenCalledTimes(2)
})
