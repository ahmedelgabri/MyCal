import http from 'node:http'
import type { AddressInfo } from 'node:net'

export interface LoopbackReceiver {
  port: number
  /** Resolves with the authorization code from the provider redirect. */
  code: Promise<string>
  close(): void
}

const TIMEOUT_MS = 5 * 60 * 1000

const page = (message: string): string =>
  `<!doctype html><meta charset="utf-8"><title>Calendar</title><p>${message}</p>`

/**
 * Listens on 127.0.0.1 only, so other machines on the network cannot
 * deliver a code. The port is picked by the OS.
 */
export async function startLoopbackReceiver(expectedState: string): Promise<LoopbackReceiver> {
  let resolveCode!: (code: string) => void
  let rejectCode!: (err: Error) => void
  const code = new Promise<string>((resolve, reject) => {
    resolveCode = resolve
    rejectCode = reject
  })
  // The redirect can arrive before the caller awaits `code`. Without this,
  // Node reports that early rejection as unhandled.
  code.catch(() => {})

  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    // Browsers also ask for /favicon.ico; only the root path is the redirect.
    if (url.pathname !== '/') {
      res.writeHead(404).end()
      return
    }

    const params = url.searchParams
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })

    if (params.get('state') !== expectedState) {
      res.end(page('Sign-in failed: the response did not match this request.'))
      rejectCode(new Error('OAuth state mismatch'))
    } else if (params.get('error')) {
      res.end(page('Sign-in was cancelled or failed. You can close this tab.'))
      rejectCode(new Error(`OAuth error: ${params.get('error_description') ?? params.get('error')}`))
    } else if (params.get('code')) {
      res.end(page('Signed in. You can close this tab.'))
      resolveCode(params.get('code')!)
    } else {
      res.end(page('Sign-in failed: no code in the response.'))
      rejectCode(new Error('OAuth redirect had no code'))
    }
    close()
  })

  const timer = setTimeout(() => {
    rejectCode(new Error('Sign-in timed out'))
    close()
  }, TIMEOUT_MS)

  function close(): void {
    clearTimeout(timer)
    server.close()
  }

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo

  return { port, code, close }
}
