import http from 'node:http'
import type { AddressInfo } from 'node:net'

import { Deferred, Effect, type Scope } from 'effect'

import { SignInFailed } from '../../shared/errors'

export interface LoopbackReceiver {
  port: number
  /** The authorization code from the provider redirect. */
  code: Effect.Effect<string, SignInFailed>
}

const TIMEOUT_MS = 5 * 60 * 1000

const page = (message: string): string =>
  `<!doctype html><meta charset="utf-8"><title>Calendar</title><p>${message}</p>`

const failed = (message: string): SignInFailed => new SignInFailed({ message })

/**
 * Listens on 127.0.0.1 only, so other machines on the network cannot deliver a code. The port is picked
 * by the OS. The server takes one redirect, and is closed when the scope ends.
 */
export const loopbackReceiver = (expectedState: string): Effect.Effect<LoopbackReceiver, never, Scope.Scope> =>
  Effect.gen(function* () {
    const code = yield* Deferred.make<string, SignInFailed>()
    const server = yield* Effect.acquireRelease(
      Effect.callback<http.Server>((resume) => {
        const listening = http.createServer((req, res) => {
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
            Deferred.doneUnsafe(code, Effect.fail(failed('OAuth state mismatch')))
          } else if (error !== null) {
            res.end(page('Sign-in was cancelled or failed. You can close this tab.'))
            Deferred.doneUnsafe(code, Effect.fail(failed(`OAuth error: ${params.get('error_description') ?? error}`)))
          } else if (received === null) {
            res.end(page('Sign-in failed: no code in the response.'))
            Deferred.doneUnsafe(code, Effect.fail(failed('OAuth redirect had no code')))
          } else {
            res.end(page('Signed in. You can close this tab.'))
            Deferred.doneUnsafe(code, Effect.succeed(received))
          }
          listening.close()
        })
        listening.listen(0, '127.0.0.1', () => {
          resume(Effect.succeed(listening))
        })
      }),
      (listening) =>
        Effect.sync(() => {
          listening.close()
        }),
    )
    const { port } = server.address() as AddressInfo

    return {
      port,
      code: Deferred.await(code).pipe(
        Effect.timeoutOrElse({ duration: TIMEOUT_MS, orElse: () => Effect.fail(failed('Sign-in timed out')) }),
      ),
    }
  })
