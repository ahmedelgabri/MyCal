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

function handledByCaller(): void {
  // Whoever awaits the code sees the rejection; this only marks it as handled early.
}

/**
 * Listens on 127.0.0.1 only, so other machines on the network cannot
 * deliver a code. The port is picked by the OS.
 */
export async function startLoopbackReceiver(expectedState: string): Promise<LoopbackReceiver> {
  const { promise: code, resolve: resolveCode, reject: rejectCode } = Promise.withResolvers<string>()
  // The redirect can arrive before the caller awaits `code`. Without this,
  // Node reports that early rejection as unhandled.
  code.catch(handledByCaller)

  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    // Browsers also ask for /favicon.ico; only the root path is the redirect.
    if (url.pathname !== '/') {
      res.writeHead(404).end()
      return
    }

    const params = url.searchParams
    const error = params.get('error')
    const received = params.get('code')
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })

    if (params.get('state') !== expectedState) {
      res.end(page('Sign-in failed: the response did not match this request.'))
      rejectCode(new Error('OAuth state mismatch'))
    } else if (error !== null) {
      res.end(page('Sign-in was cancelled or failed. You can close this tab.'))
      rejectCode(new Error(`OAuth error: ${params.get('error_description') ?? error}`))
    } else if (received === null) {
      res.end(page('Sign-in failed: no code in the response.'))
      rejectCode(new Error('OAuth redirect had no code'))
    } else {
      res.end(page('Signed in. You can close this tab.'))
      resolveCode(received)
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

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve)
  })
  const { port } = server.address() as AddressInfo

  return { port, code, close }
}
