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

/** What a redirect brought: the text for the browser tab, and the code or why there is none. */
function redirectOutcome(
  params: URLSearchParams,
  expectedState: string,
): { text: string; code: Effect.Effect<string, SignInFailed> } {
  const error = params.get('error')
  const received = params.get('code')
  if (params.get('state') !== expectedState) {
    return {
      text: 'Sign-in failed: the response did not match this request.',
      code: Effect.fail(failed('OAuth state mismatch')),
    }
  }
  if (error !== null) {
    return {
      text: 'Sign-in was cancelled or failed. You can close this tab.',
      code: Effect.fail(failed(`OAuth error: ${params.get('error_description') ?? error}`)),
    }
  }
  if (received === null) {
    return {
      text: 'Sign-in failed: no code in the response.',
      code: Effect.fail(failed('OAuth redirect had no code')),
    }
  }
  return { text: 'Signed in. You can close this tab.', code: Effect.succeed(received) }
}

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

          const outcome = redirectOutcome(url.searchParams, expectedState)
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
          res.end(page(outcome.text))
          Deferred.doneUnsafe(code, outcome.code)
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
